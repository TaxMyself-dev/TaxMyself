import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { createHash } from 'crypto';
import { capacityProfile } from './document-ai.capacity';
import { emailWorkerScope } from '../email-intake/email-worker-scope';
import {
  GoogleHttpTaskTransport,
  GoogleTaskTransport,
} from '../cloud-tasks/google-task-transport';

export const DOCUMENT_AI_TASK_TRANSPORT = Symbol('DOCUMENT_AI_TASK_TRANSPORT');
export const DOCUMENT_AI_ENQUEUE_TIMEOUT_MS = 500;
export const DOCUMENT_AI_BACKGROUND_ENQUEUE_TIMEOUT_MS = 3000;

@Injectable()
export class DocumentAiTasks {
  private readonly logger = new Logger(DocumentAiTasks.name);
  private readonly transport: GoogleTaskTransport;
  constructor(
    private readonly dataSource: DataSource,
    @Optional()
    @Inject(DOCUMENT_AI_TASK_TRANSPORT)
    transport?: GoogleTaskTransport,
  ) {
    this.transport = transport ?? new GoogleHttpTaskTransport();
  }
  enabled(): boolean {
    return process.env.DOCUMENT_AI_DISPATCH_MODE === 'tasks';
  }
  onModuleInit(): void {
    if (this.enabled()) this.configuration();
  }

  private configuration() {
    const project = process.env.DOCUMENT_AI_TASKS_PROJECT_ID || '';
    const location = process.env.DOCUMENT_AI_TASKS_LOCATION || '';
    const queue = process.env.DOCUMENT_AI_TASKS_QUEUE || '';
    const target = process.env.DOCUMENT_AI_TASKS_TARGET_URL || '';
    const audience = process.env.DOCUMENT_AI_TASKS_AUDIENCE || '';
    const email = process.env.DOCUMENT_AI_TASKS_SERVICE_ACCOUNT || '';
    const sub = process.env.DOCUMENT_AI_TASKS_SERVICE_ACCOUNT_SUB || '';
    const recoveryAudience = process.env.DOCUMENT_AI_RECOVERY_AUDIENCE || '';
    const recoveryEmail =
      process.env.DOCUMENT_AI_RECOVERY_SERVICE_ACCOUNT || '';
    const recoverySub =
      process.env.DOCUMENT_AI_RECOVERY_SERVICE_ACCOUNT_SUB || '';
    const database = process.env.DOCUMENT_AI_TASKS_EXPECTED_DATABASE || '';
    if (
      !/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(project) ||
      !/^[a-z0-9-]+$/.test(location) ||
      !/^[a-zA-Z0-9-]{1,100}$/.test(queue) ||
      !database ||
      this.dataSource.options.database !== database
    )
      throw Error('Invalid document AI task configuration/database binding');
    if (
      email === recoveryEmail ||
      [
        process.env.DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT,
        process.env.BILLING_TASKS_SERVICE_ACCOUNT,
        process.env.BILLING_CHARGE_TASKS_SERVICE_ACCOUNT,
      ].includes(email)
    )
      throw Error('AI requires isolated task and recovery identities');
    for (const account of [email, recoveryEmail]) {
      if (
        !new RegExp(
          `^[a-z][a-z0-9-]{4,28}[a-z0-9]@${project}\\.iam\\.gserviceaccount\\.com$`,
        ).test(account)
      )
        throw Error('Invalid document AI service-account identity');
    }
    if (!/^\d{10,30}$/.test(sub) || !/^\d{10,30}$/.test(recoverySub))
      throw Error('Document AI requires exact service-account unique IDs');
    for (const address of [audience, recoveryAudience]) {
      if (
        new URL(address).protocol !== 'https:' ||
        new URL(address).origin !== address
      )
        throw Error('Document AI audience must be exact HTTPS service origin');
    }
    const url = new URL(target);
    if (
      url.origin !== audience ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/internal/document-ai/task' ||
      recoveryAudience !== audience
    )
      throw Error('Invalid document AI task target/recovery audience');
    if (
      [
        process.env.BILLING_TASKS_QUEUE,
        process.env.BILLING_CHARGE_TASKS_QUEUE,
        process.env.DOCUMENT_EMAIL_TASKS_QUEUE,
      ].includes(queue)
    )
      throw Error('Document AI requires a queue separate from billing');
    return {
      parent: `projects/${project}/locations/${location}/queues/${queue}`,
      target,
      audience,
      email,
      sub,
      recoveryAudience,
      recoveryEmail,
      recoverySub,
    };
  }

  /** Bounded enqueue only; contains no document data. Caller must already have committed. */
  async enqueue(
    id: string,
    due: Date,
    generation: string,
    background = false,
    repairGeneration = '',
  ): Promise<boolean> {
    if (!this.enabled()) return false;
    if (
      !/^[a-f0-9-]{36}$/.test(id) ||
      !/^(READY|RESULT_SAVED):\d+:\d+(?::[a-f0-9-]{36})?$/.test(generation)
    )
      return false;
    // Legacy callers may supply a per-job repair suffix; it must not split wakes.
    void repairGeneration;
    return this.enqueueWake(due, background);
  }

  /** One queue-wide wake per minute, shared by producers and every repair replica. */
  async enqueueWake(due: Date, background = false): Promise<boolean> {
    if (!this.enabled()) return false;
    // Foreground issuance stays fast; retry/repair requests can tolerate a slow task API.
    const timeoutMs = background
      ? DOCUMENT_AI_BACKGROUND_ENQUEUE_TIMEOUT_MS
      : DOCUMENT_AI_ENQUEUE_TIMEOUT_MS;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    try {
      if (!Number.isFinite(due.getTime())) throw Error('INVALID_ANALYSIS_ID');
      const config = this.configuration();
      const profile = capacityProfile();
      const scheduledAt = Math.max(Date.now(), due.getTime());
      const bucket = Math.floor(scheduledAt / 60000);
      const name = createHash('sha256')
        .update(
          JSON.stringify([
            'wake-v1',
            profile.key,
            profile.provider,
            profile.model,
            emailWorkerScope(),
            bucket,
          ]),
        )
        .digest('hex');
      const task = {
        name: `${config.parent}/tasks/document-ai-${name}`,
        scheduleTime: new Date(scheduledAt).toISOString(),
        dispatchDeadline: '240s',
        httpRequest: {
          httpMethod: 'POST',
          url: config.target,
          headers: { 'Content-Type': 'application/json' },
          body: Buffer.from(JSON.stringify({ kind: 'dispatch' })).toString(
            'base64',
          ),
          oidcToken: {
            serviceAccountEmail: config.email,
            audience: config.audience,
          },
        },
      };
      await Promise.race([
        this.transport.create(config.parent, task, {
          signal: abort.signal,
          timeoutMs,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            abort.abort();
            reject(Error('TASK_ENQUEUE_TIMEOUT'));
          }, timeoutMs);
        }),
      ]);
      return true;
    } catch (error) {
      if (
        error?.response?.status === 409 &&
        error?.response?.data?.error?.status === 'ALREADY_EXISTS'
      )
        return true;
      this.logger.warn(
        JSON.stringify({ event: 'document_ai_wake_enqueue_failed' }),
      );
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async verifyAuthorization(
    header: unknown,
    recovery = false,
  ): Promise<boolean> {
    if (
      !this.enabled() ||
      typeof header !== 'string' ||
      !/^Bearer \S+$/.test(header)
    )
      return false;
    let timer: ReturnType<typeof setTimeout>;
    try {
      const config = this.configuration();
      const audience = recovery ? config.recoveryAudience : config.audience;
      const claims = await Promise.race([
        this.transport.verify(header.slice(7), audience),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error('IDENTITY_TIMEOUT')), 5000);
        }),
      ]);
      return (
        claims.aud === audience &&
        claims.email === (recovery ? config.recoveryEmail : config.email) &&
        claims.sub === (recovery ? config.recoverySub : config.sub) &&
        claims.email_verified === true &&
        ['accounts.google.com', 'https://accounts.google.com'].includes(
          claims.iss,
        ) &&
        typeof claims.exp === 'number' &&
        Number.isFinite(claims.exp) &&
        claims.exp * 1000 > Date.now()
      );
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
