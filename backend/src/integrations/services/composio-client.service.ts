import { gmailScan } from '../providers/gmail-initial-scan';
import { onboardingDemoKey } from '../../demo-data/onboarding/access';
import { gmailBatchBody, parseGmailMessageBatch } from '../providers/gmail-message-batch';
import { pipelineTimed, pipelineTrace } from '../../email-intake/email-pipeline.telemetry';
import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { EmailAccountContext, EmailToolkit } from '../providers/email-provider';
import { emailAccessErrorFields, emailAccessScope, recordEmailAccess } from './email-access-audit';
import { EmailProviderError } from '../providers/email-provider.error';

export const GMAIL_READ_TOOLS = [
  'GMAIL_FETCH_EMAILS', 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
  'GMAIL_GET_ATTACHMENT', 'GMAIL_WHO_AM_I',
] as const;
export type GmailReadTool = typeof GMAIL_READ_TOOLS[number];
export const OUTLOOK_READ_TOOLS = [
  'OUTLOOK_GET_PROFILE', 'OUTLOOK_LIST_MESSAGES', 'OUTLOOK_GET_MESSAGE',
  'OUTLOOK_LIST_OUTLOOK_ATTACHMENTS', 'OUTLOOK_DOWNLOAD_OUTLOOK_ATTACHMENT',
] as const;
export type OutlookReadTool = typeof OUTLOOK_READ_TOOLS[number];
export type EmailReadTool = GmailReadTool | OutlookReadTool;

interface ConnectedAccount {
  id: string;
  status: string;
  isDisabled: boolean;
  toolkit: { slug: string };
  authConfig: { id: string; isComposioManaged: boolean; isDisabled: boolean };
}

/** Small SDK seam for deterministic unit tests; never expose the SDK to callers. */
export interface ComposioSdk {
  connectedAccounts: {
    link(userId: string, authConfigId: string, options: { callbackUrl: string; allowMultiple: boolean }): Promise<{ id: string; redirectUrl: string }>;
    list(options: { userIds: string[]; authConfigIds: string[]; toolkitSlugs: string[]; cursor?: string; limit: number }): Promise<{ items: ConnectedAccount[]; nextCursor?: string }>;
    get(id: string): Promise<unknown>;
    delete(id: string): Promise<unknown>;
  };
  tools: { execute(slug: string, body: { userId: string; connectedAccountId: string; version: string; arguments: Record<string, unknown> }, options: { signal: AbortSignal }): Promise<unknown> };
}

export function objectValue(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new EmailProviderError('CONTRACT');
  return value as Record<string, any>;
}

@Injectable()
export class ComposioClientService {
  private sdk?: ComposioSdk;
  private readonly gmailReadAccountChecks = new Map<string, Promise<boolean>>();
  private operations = 0;
  private readonly timings: Record<string, { calls: number; failures: number; sumMs: number; maxMs: number }> = {};
  timingSnapshot() { return structuredClone(this.timings); }
  private async measured<T>(operation: string, action: () => Promise<T>): Promise<T> {
    const timing = this.timings[operation] ||= { calls: 0, failures: 0, sumMs: 0, maxMs: 0 };
    timing.calls++; const start = Date.now();
    try { return await action(); } catch (error) { timing.failures++; throw error; }
    finally {
      const ms = Date.now() - start; timing.sumMs += ms; timing.maxMs = Math.max(timing.maxMs, ms);
      if (++this.operations % 100 === 0) this.logger.log(JSON.stringify({ event: 'email.provider.timing', phaseSumsOverlap: true, operations: this.timingSnapshot() }));
    }
  }
  private readonly logger = new Logger(ComposioClientService.name);

  environment(): string {
    const environment = process.env.COMPOSIO_ENVIRONMENT;
    if (!['dev', 'prod'].includes(environment)) throw new EmailProviderError('CONFIG');
    if (process.env.NODE_ENV !== 'production' && environment === 'prod') throw new EmailProviderError('CONFIG');
    return environment;
  }

  assertEnabled(): void {
    this.environment();
  }

  userId(firebaseId: string): string {
    // Includes scheduled imports, link creation and owner-scoped retries.
    if (onboardingDemoKey(firebaseId))
      throw new EmailProviderError('ACCESS', { providerCode: 'SYNTHETIC_MAILBOX' });
    return `keepintax:${this.environment()}:${createHash('sha256').update(firebaseId).digest('hex')}`;
  }

  authConfigId(toolkit: EmailToolkit = 'gmail'): string {
    const value = process.env[toolkit === 'outlook' ? 'COMPOSIO_OUTLOOK_AUTH_CONFIG_ID' : 'COMPOSIO_GMAIL_AUTH_CONFIG_ID'];
    if (!value) throw new EmailProviderError('CONFIG');
    return value;
  }

  protected client(): ComposioSdk {
    this.assertEnabled();
    if (!this.sdk) {
      const apiKey = process.env.COMPOSIO_API_KEY;
      if (!apiKey) throw new EmailProviderError('CONFIG');
      // Lazy loading keeps an unconfigured integration inert. SDK 0.29 requires Node >=22.22.3.
      const { Composio } = require('@composio/core');
      this.sdk = new Composio({ apiKey, dangerouslyAllowAutoUploadDownloadFiles: false });
    }
    return this.sdk;
  }

  async link(firebaseId: string, callbackUrl: string, toolkit: EmailToolkit = 'gmail'): Promise<{ id: string; redirectUrl: string }> {
    try {
      const result = await this.client().connectedAccounts.link(this.userId(firebaseId), this.authConfigId(toolkit), { callbackUrl, allowMultiple: true });
      const url = new URL(result.redirectUrl);
      if (url.protocol !== 'https:' || url.hostname !== 'connect.composio.dev' || !result.id) throw new EmailProviderError('CONTRACT');
      return result;
    } catch (error) { const safe = this.safeError(error); this.logFailure('account_link', toolkit, safe); throw safe; }
  }

  async assertAccount(account: EmailAccountContext, mode: boolean | 'gmail-read' = true): Promise<boolean> {
    const verify = () => this.measured('account_lookup', () => this.lookupAccount(account, mode !== false));
    // Lifecycle checks and other toolkits never join an existing read.
    if (mode !== 'gmail-read' || (account.toolkit || 'gmail') !== 'gmail') return verify();

    const scope = emailAccessScope.getStore();
    const key = JSON.stringify([
      account.environment, account.firebaseId, account.connectedAccountId,
      process.env.COMPOSIO_GMAIL_AUTH_CONFIG_ID, scope?.integrationId, scope?.runId,
      pipelineTrace.getStore()?.runId, gmailScan.getStore()?.reads.runId,
    ]);
    const pending = this.gmailReadAccountChecks.get(key);
    if (pending) return pending;

    // Only pending requests share ownership proof. No positive or negative TTL.
    const check = verify();
    this.gmailReadAccountChecks.set(key, check);
    try {
      return await check;
    } finally {
      this.gmailReadAccountChecks.delete(key);
    }
  }

  private async lookupAccount(account: EmailAccountContext, requireActive: boolean): Promise<boolean> {
    const toolkit = account.toolkit || 'gmail';
    try {
      if (account.environment !== this.environment()) throw new EmailProviderError('ACCESS', { providerCode: 'ACCOUNT_ENVIRONMENT_MISMATCH' });
      if (!account.connectedAccountId) throw new EmailProviderError('ACCESS', { providerCode: 'ACCOUNT_ID_MISSING' });
      // get(id) does not return user ownership. A user-scoped list proves membership.
      let cursor: string | undefined;
      const seen = new Set<string>();
      const tracePage = emailAccessScope.getStore()?.page;
      if (tracePage) recordEmailAccess(this.logger, { event: 'email.provider.account_check', outcome: 'started', toolkit });
      do {
        const page = await this.client().connectedAccounts.list({ userIds: [this.userId(account.firebaseId)], authConfigIds: [this.authConfigId(toolkit)], toolkitSlugs: [toolkit], cursor, limit: 100 });
        const match = page.items.find(item => item.id === account.connectedAccountId);
        if (match) {
          if (match.toolkit.slug !== toolkit || match.authConfig.id !== this.authConfigId(toolkit) || !match.authConfig.isComposioManaged)
            throw new EmailProviderError('ACCESS', { providerCode: 'ACCOUNT_AUTH_CONFIG_MISMATCH' });
          if (requireActive && (match.authConfig.isDisabled || match.isDisabled))
            throw new EmailProviderError('ACCESS', { providerCode: match.authConfig.isDisabled ? 'AUTH_CONFIG_DISABLED' : 'ACCOUNT_DISABLED' });
          if (requireActive && match.status !== 'ACTIVE') {
            const expired = ['EXPIRED', 'REVOKED'].includes(match.status);
            throw new EmailProviderError(expired ? 'AUTH' : 'ACCESS', { providerCode: expired ? 'ACCOUNT_' + match.status : 'ACCOUNT_NOT_ACTIVE' });
          }
          if (tracePage) recordEmailAccess(this.logger, { event: 'email.provider.account_check', outcome: 'verified', toolkit });
          return true;
        }
        cursor = page.nextCursor || undefined;
        if (cursor && seen.has(cursor)) throw new EmailProviderError('CONTRACT');
        if (cursor) seen.add(cursor);
      } while (cursor);
      if (!requireActive) return false;
      throw new EmailProviderError('ACCESS', { providerCode: 'ACCOUNT_NOT_IN_SCOPED_RESULTS' });
    } catch (error) { const safe = this.safeError(error); this.logFailure('account_lookup', toolkit, safe); throw safe; }
  }

  async execute(account: EmailAccountContext, tool: EmailReadTool, args: Record<string, unknown>): Promise<Record<string, any>> {
    return emailAccessScope.run({ ...emailAccessScope.getStore(), tool }, () =>
      pipelineTimed('MAIL_PROVIDER_' + tool, () => this.measured(tool, () => this.executeRead(account, tool, args))));
  }
  private async executeRead(account: EmailAccountContext, tool: EmailReadTool, args: Record<string, unknown>): Promise<Record<string, any>> {
    const toolkit = account.toolkit || 'gmail';
    const allowed: readonly string[] = toolkit === 'outlook' ? OUTLOOK_READ_TOOLS : GMAIL_READ_TOOLS;
    if (!allowed.includes(tool)) throw new EmailProviderError('ACCESS');
    const gmailMessage = toolkit === 'gmail' && tool === 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID';
    const measureRead = gmailMessage && pipelineTrace.getStore()?.stage === 'READ';
    const verify = () => toolkit === 'gmail' && tool !== 'GMAIL_WHO_AM_I'
      ? this.assertAccount(account, 'gmail-read') : this.assertAccount(account);
    if (measureRead) await pipelineTimed('GMAIL_ACCOUNT_CHECK', verify);
    else await verify();
    const version = process.env[toolkit === 'outlook' ? 'COMPOSIO_OUTLOOK_TOOLKIT_VERSION' : 'COMPOSIO_GMAIL_TOOLKIT_VERSION'];
    if (!version || !/^\d{8}_\d+$/.test(version)) {
      const error = new EmailProviderError('CONFIG', { providerCode: 'TOOLKIT_VERSION_MISSING_OR_INVALID' });
      this.logFailure('tool_configuration', toolkit, error, tool);
      throw error;
    }
    const fetch = () => this.fetchTool(account, toolkit, tool, version, args);
    if (emailAccessScope.getStore()?.page) {
      recordEmailAccess(this.logger, { event: 'email.provider.page_request', outcome: 'started', toolkit });
      const result = await fetch();
      recordEmailAccess(this.logger, { event: 'email.provider.page_request', outcome: 'completed', toolkit });
      return result;
    }
    return measureRead ? pipelineTimed('GMAIL_MESSAGE_FETCH', fetch) : fetch();
  }

  private async fetchTool(account: EmailAccountContext, toolkit: EmailToolkit, tool: EmailReadTool, version: string, args: Record<string, unknown>) {
    for (let attempt = 0; ; attempt++) {
      let layer = 'composio_request';
      try {
        const result = objectValue(await this.client().tools.execute(tool, {
          userId: this.userId(account.firebaseId), connectedAccountId: account.connectedAccountId,
          version, arguments: { ...args, ...(tool === 'GMAIL_WHO_AM_I' ? {} : { user_id: 'me' }) },
        }, { signal: AbortSignal.timeout(30_000) }));
        if (result.successful !== true) {
          layer = 'tool_result';
          const reason = typeof result.error === 'string' ? result.error.toLowerCase() : '';
          const providerCode = this.providerReason(reason);
          const category = providerCode === 'invalid_api_key' ? 'CONFIG'
            : providerCode === 'invalid_grant' || providerCode === 'invalidauthenticationtoken' ? 'AUTH'
            : providerCode || /unauthorized|access denied|permission/.test(reason) ? 'ACCESS' : 'TRANSIENT';
          throw new EmailProviderError(category, { providerCode: providerCode || 'UNCLASSIFIED' });
        }
        return objectValue(result.data);
      } catch (error) {
        const safe = this.safeError(error);
        this.logFailure('tool_execute', toolkit, safe, tool, attempt + 1, layer);
        if (!['RATE_LIMIT', 'TRANSIENT'].includes(safe.category) || attempt >= 2) throw safe;
        const scan = toolkit === 'gmail' && gmailScan.getStore();
        if (scan && safe.category === 'RATE_LIMIT') throw safe;
        await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
        if (scan) await scan.reads.budget.take(tool === 'GMAIL_FETCH_EMAILS' ? 5 : tool === 'GMAIL_GET_ATTACHMENT' ? 20 : 60);
      }
    }
  }

  async fetchGmailMessageBatch(account: EmailAccountContext, ids: readonly string[], download: (url: string) => Promise<Buffer>, metadata = false) {
    const scope = gmailScan.getStore();
    if (account.environment !== this.environment() || (!scope && (account.environment !== 'dev' || metadata)) ||
        (scope && ids.length > 5) || (account.toolkit && account.toolkit !== 'gmail')) throw new EmailProviderError('ACCESS');
    const binaryBody = gmailBatchBody(ids, metadata);
    await pipelineTimed('GMAIL_BATCH_ACCOUNT_CHECK', () => this.assertAccount(account, 'gmail-read'));
    const apiKey = process.env.COMPOSIO_API_KEY;
    if (!apiKey) throw new EmailProviderError('CONFIG');
    return pipelineTimed('GMAIL_MESSAGE_BATCH_FETCH', async () => {
      const response = await pipelineTimed('GMAIL_BATCH_PROXY_HTTP', () => fetch('https://backend.composio.dev/api/v3.1/tools/execute/proxy', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        body: JSON.stringify({ endpoint: 'https://gmail.googleapis.com/batch/gmail/v1', method: 'POST',
          user_id: this.userId(account.firebaseId), connected_account_id: account.connectedAccountId, binary_body: binaryBody }),
      }));
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'));
        throw new EmailProviderError('RATE_LIMIT', { httpStatus: 429,
          ...(Number.isFinite(seconds) && seconds > 0 ? { retryMs: seconds * 1000 } : {}) });
      }
      if (!response.ok) throw this.safeError({status: response.status});
      const result = objectValue(await response.json());
      if (result.status !== 200) throw this.safeError({status: result.status});
      const contentType = Object.entries(result.headers || {}).find(([key]) => key.toLowerCase() === 'content-type')?.[1];
      const type = typeof contentType === 'string' ? contentType : result.binary_data?.content_type;
      if (typeof type !== 'string' || !/^multipart\/mixed\b/i.test(type)) throw new EmailProviderError('CONTRACT');
      const body = typeof result.data === 'string' ? result.data
        : typeof result.binary_data?.url === 'string' ? (await pipelineTimed('GMAIL_BATCH_RESPONSE_DOWNLOAD', () => download(result.binary_data.url))).toString('utf8') : null;
      if (body === null) throw new EmailProviderError('CONTRACT');
      return parseGmailMessageBatch(ids, type, body, metadata);
    }).catch(error => { const safe = this.safeError(error); this.logFailure('batch_proxy_execute', 'gmail', safe); throw safe; });
  }

  async findMailboxConnections(account: EmailAccountContext, mailboxId: string, knownIds: ReadonlySet<string>): Promise<{ ids: string[]; unresolved: boolean }> {
    if (account.environment !== this.environment() || !mailboxId) throw new EmailProviderError('ACCESS');
    const toolkit = account.toolkit || 'gmail';
    const authConfigId = this.authConfigId(toolkit);
    const microsoft = toolkit === 'outlook';
    const version = process.env[microsoft ? 'COMPOSIO_OUTLOOK_TOOLKIT_VERSION' : 'COMPOSIO_GMAIL_TOOLKIT_VERSION'];
    if (!version || !/^\d{8}_\d+$/.test(version)) throw new EmailProviderError('CONFIG');
    const matches = new Set<string>();
    let unresolved = false;
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await this.client().connectedAccounts.list({
        userIds: [this.userId(account.firebaseId)], authConfigIds: [authConfigId],
        toolkitSlugs: [toolkit], cursor, limit: 100,
      }).catch(error => { throw this.safeError(error); });
      for (const candidate of page.items) {
        if (knownIds.has(candidate.id)) continue;
        if (candidate.toolkit.slug !== toolkit || candidate.authConfig.id !== authConfigId ||
            !candidate.authConfig.isComposioManaged) throw new EmailProviderError('ACCESS');
        // The scoped list proves ownership. Try the identity tool even on inactive
        // entries, since an unreadable entry cannot be ruled out as this mailbox.
        try {
          const response = await this.fetchTool(
            { ...account, connectedAccountId: candidate.id }, toolkit,
            microsoft ? 'OUTLOOK_GET_PROFILE' : 'GMAIL_WHO_AM_I', version,
            microsoft ? { select: ['id'] } : {},
          );
          const subject = microsoft ? response.id : objectValue(response.data).sub;
          if (typeof subject !== 'string' || !subject) throw new EmailProviderError('CONTRACT');
          if (subject === mailboxId) matches.add(candidate.id);
        } catch {
          unresolved = true;
        }
      }
      cursor = page.nextCursor || undefined;
      if (cursor) {
        if (cursors.has(cursor)) throw new EmailProviderError('CONTRACT');
        cursors.add(cursor);
      }
    } while (cursor);
    return { ids: [...matches], unresolved };
  }

  async remove(account: EmailAccountContext): Promise<void> {
    const owned = await this.assertAccount(account, false);
    const accounts = this.client().connectedAccounts;
    if (owned) {
      try {
        await accounts.delete(account.connectedAccountId);
      } catch (error) {
        const failure = this.safeError(error);
        if (failure.category !== 'NOT_FOUND') {
          this.logFailure('account_remove', account.toolkit || 'gmail', failure);
          throw failure;
        }
      }
    }

    // The owner-scoped list can omit an existing connection. Verify removal by ID.
    try {
      await accounts.get(account.connectedAccountId);
    } catch (error) {
      const failure = this.safeError(error);
      if (failure.category === 'NOT_FOUND') return;
      this.logFailure('confirm_account_removed', account.toolkit || 'gmail', failure);
      throw failure;
    }
    // Never delete a connection without ownership proof or report it as removed.
    const failure = new EmailProviderError(owned ? 'TRANSIENT' : 'ACCESS');
    this.logFailure('confirm_account_removed', account.toolkit || 'gmail', failure);
    throw failure;
  }

  private logFailure(operation: string, toolkit: string, error: EmailProviderError, tool?: string, attempt?: number, layer?: string): void {
    recordEmailAccess(this.logger, { event: 'email.provider.failure', operation, toolkit,
      tool: tool ?? emailAccessScope.getStore()?.tool, attempt, layer, ...emailAccessErrorFields(error) }, true);
  }

  private providerReason(input: unknown): string | undefined {
    if (typeof input !== 'string') return;
    const reason = input.slice(0, 4096).toLowerCase();
    if (reason.includes('invalid api key')) return 'invalid_api_key';
    if (reason.includes('insufficient authentication scopes')) return 'access_token_scope_insufficient';
    return ['invalid_grant', 'invalidauthenticationtoken', 'access_token_scope_insufficient',
      'insufficientpermissions', 'erroraccessdenied',
      'authorization_requestdenied', 'forbidden'].find(code => reason.includes(code));
  }

  private safeError(error: unknown): EmailProviderError {
    if (error instanceof EmailProviderError) return error;
    const value = error as { status?: number; message?: string; error?: { message?: string } } | undefined;
    const status = Number(value?.status);
    const providerCode = this.providerReason(value?.error?.message) ?? this.providerReason(value?.message);
    const category = providerCode === 'invalid_api_key' ? 'CONFIG'
      : status === 401 || status === 403 ? 'ACCESS' : status === 404 ? 'NOT_FOUND' : status === 429 ? 'RATE_LIMIT' : 'TRANSIENT';
    return new EmailProviderError(category, {
      ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { httpStatus: status } : {}),
      ...(providerCode ? { providerCode } : {}),
    });
  }
}
