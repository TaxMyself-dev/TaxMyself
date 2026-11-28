import {Inject, Injectable, Logger, Optional} from '@nestjs/common';
import {DataSource} from 'typeorm';
import {createHash} from 'crypto';
import {GoogleHttpTaskTransport, GoogleTaskTransport} from '../cloud-tasks/google-task-transport';

export const DOCUMENT_EMAIL_TASK_TRANSPORT = Symbol('DOCUMENT_EMAIL_TASK_TRANSPORT');
export const DOCUMENT_EMAIL_ENQUEUE_TIMEOUT_MS = 500;
export const DOCUMENT_EMAIL_BACKGROUND_ENQUEUE_TIMEOUT_MS = 3000;

@Injectable()
export class DocumentEmailTasks {
  private readonly logger = new Logger(DocumentEmailTasks.name);
  private readonly transport: GoogleTaskTransport;
  constructor(private readonly dataSource: DataSource,
    @Optional() @Inject(DOCUMENT_EMAIL_TASK_TRANSPORT) transport?: GoogleTaskTransport) {
    this.transport = transport ?? new GoogleHttpTaskTransport();
  }
  enabled(): boolean {
    return process.env.DOCUMENT_EMAIL_QUEUE_ENABLED === 'true' && process.env.DOCUMENT_EMAIL_QUEUE_RUNNER === 'tasks';
  }
  onModuleInit(): void { if (this.enabled()) this.configuration(); }

  private configuration() {
    const project = process.env.DOCUMENT_EMAIL_TASKS_PROJECT_ID || '';
    const location = process.env.DOCUMENT_EMAIL_TASKS_LOCATION || '';
    const queue = process.env.DOCUMENT_EMAIL_TASKS_QUEUE || '';
    const target = process.env.DOCUMENT_EMAIL_TASKS_TARGET_URL || '';
    const audience = process.env.DOCUMENT_EMAIL_TASKS_AUDIENCE || '';
    const email = process.env.DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT || '';
    const sub = process.env.DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT_SUB || '';
    const recoveryAudience = process.env.DOCUMENT_EMAIL_RECOVERY_AUDIENCE || '';
    const recoveryEmail = process.env.DOCUMENT_EMAIL_RECOVERY_SERVICE_ACCOUNT || '';
    const recoverySub = process.env.DOCUMENT_EMAIL_RECOVERY_SERVICE_ACCOUNT_SUB || '';
    const database = process.env.DOCUMENT_EMAIL_TASKS_EXPECTED_DATABASE || '';
    if (!/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(project) || !/^[a-z0-9-]+$/.test(location) ||
      !/^[a-zA-Z0-9-]{1,100}$/.test(queue) || !database || this.dataSource.options.database !== database)
      throw Error('Invalid document email task configuration/database binding');
    for (const account of [email, recoveryEmail]) {
      if (!new RegExp(`^[a-z][a-z0-9-]{4,28}[a-z0-9]@${project}\\.iam\\.gserviceaccount\\.com$`).test(account))
        throw Error('Invalid document email service-account identity');
    }
    if (!/^\d{10,30}$/.test(sub) || !/^\d{10,30}$/.test(recoverySub))
      throw Error('Document email requires exact service-account unique IDs');
    for (const address of [audience, recoveryAudience]) {
      if (new URL(address).protocol !== 'https:' || new URL(address).origin !== address)
        throw Error('Document email audience must be exact HTTPS service origin');
    }
    const url = new URL(target);
    if (url.origin !== audience || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.pathname !== '/internal/document-email/task' || recoveryAudience !== audience)
      throw Error('Invalid document email task target/recovery audience');
    if (queue === process.env.BILLING_TASKS_QUEUE || queue === process.env.BILLING_CHARGE_TASKS_QUEUE)
      throw Error('Document email requires a queue separate from billing');
    return {parent:`projects/${project}/locations/${location}/queues/${queue}`,target,audience,email,sub,
      recoveryAudience,recoveryEmail,recoverySub};
  }

  /** Bounded enqueue only; contains no mail/PDF data. Caller must already have committed. */
  async enqueue(id: number, due = new Date(), generation = 'initial', background = false): Promise<boolean> {
    if (!this.enabled()) return false;
    // Foreground issuance stays fast; retry/repair requests can tolerate a slow task API.
    const timeoutMs = background ? DOCUMENT_EMAIL_BACKGROUND_ENQUEUE_TIMEOUT_MS : DOCUMENT_EMAIL_ENQUEUE_TIMEOUT_MS;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    try {
      if (!Number.isSafeInteger(id) || id < 1 || !Number.isFinite(due.getTime())) throw Error('INVALID_OUTBOX_ID');
      const config = this.configuration();
      const name = createHash('sha256').update(`${id}:${generation}`).digest('hex');
      const task = {name:`${config.parent}/tasks/document-email-${name}`,
        scheduleTime:new Date(Math.max(Date.now(),due.getTime())).toISOString(), dispatchDeadline:'120s',
        httpRequest:{httpMethod:'POST',url:config.target,headers:{'Content-Type':'application/json'},
          body:Buffer.from(JSON.stringify({id})).toString('base64'),
          oidcToken:{serviceAccountEmail:config.email,audience:config.audience}}};
      await Promise.race([
        this.transport.create(config.parent,task,{signal:abort.signal,timeoutMs}),
        new Promise<never>((_,reject)=>{timer=setTimeout(()=>{abort.abort();reject(Error('TASK_ENQUEUE_TIMEOUT'));},timeoutMs);}),
      ]);
      return true;
    } catch(error) {
      if (error?.response?.status === 409 && error?.response?.data?.error?.status === 'ALREADY_EXISTS') return true;
      this.logger.warn(JSON.stringify({event:'document_email_enqueue_failed',jobId:id}));
      return false;
    } finally {clearTimeout(timer);}
  }

  async verifyAuthorization(header: unknown, recovery = false): Promise<boolean> {
    if (!this.enabled() || typeof header !== 'string' || !/^Bearer \S+$/.test(header)) return false;
    let timer: ReturnType<typeof setTimeout>;
    try {
      const config=this.configuration();
      const audience=recovery?config.recoveryAudience:config.audience;
      const claims=await Promise.race([this.transport.verify(header.slice(7),audience),
        new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('IDENTITY_TIMEOUT')),5000);})]);
      return claims.aud===audience && claims.email===(recovery?config.recoveryEmail:config.email) &&
        claims.sub===(recovery?config.recoverySub:config.sub) && claims.email_verified===true &&
        ['accounts.google.com','https://accounts.google.com'].includes(claims.iss) &&
        typeof claims.exp==='number' && Number.isFinite(claims.exp) && claims.exp*1000>Date.now();
    } catch {return false;} finally {clearTimeout(timer);}
  }
}
