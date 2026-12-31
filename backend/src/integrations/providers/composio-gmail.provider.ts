import { gmailScan } from './gmail-initial-scan';
import { plainTextOnly } from './gmail-message-batch';
import { EmailMessageCache } from './email-message-cache';
import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { UserIntegrationsService } from '../services/user-integrations.service';
import { ComposioClientService, GmailReadTool, objectValue } from '../services/composio-client.service';
import { IntegrationProvider, IntegrationStatus } from '../enums/integrations.enums';
import { EmailAccountContext, EmailMessage, EmailPart, EmailProvider } from './email-provider';
import { EmailProviderError } from './email-provider.error';
import { EmailAttachmentDownloadService } from '../services/email-attachment-download.service';
import { applySenderExclusions, EmailRuleBlockedError, EmailRulesChangedError, evaluateSender, routingSettings, senderAddress } from '../../email-intake/email-routing.policy';

@Injectable()
export class ComposioGmailProvider extends EmailProvider {
  private readonly messages = new EmailMessageCache(120_000, 128);
  constructor(private readonly composio: ComposioClientService, private readonly integrations: UserIntegrationsService, private readonly downloads: EmailAttachmentDownloadService) { super(); }

  // Share only the outstanding DB read within one scanner step. Evaluate
  // sender policy independently and drop even failed queries on settlement.
  private readonly pendingLocal = new WeakMap<object, Map<string, ReturnType<UserIntegrationsService['findByConnectedAccountId']>>>();

  private localRow(account: EmailAccountContext) {
    const load = () => this.integrations.findByConnectedAccountId(account.connectedAccountId, account.firebaseId);
    const scan = gmailScan.getStore();
    if (!scan) return load();
    let pending = this.pendingLocal.get(scan);
    if (!pending) this.pendingLocal.set(scan, pending = new Map());
    const key = JSON.stringify([account.environment, account.firebaseId, account.connectedAccountId]);
    const prior = pending.get(key);
    if (prior) return prior;
    const current = load().finally(() => pending.delete(key));
    pending.set(key, current);
    return current;
  }

  private async assertLocalAccount(account: EmailAccountContext, requireSender=false) {
    const row = await this.localRow(account);
    if (row?.provider && row.provider !== IntegrationProvider.GOOGLE) throw new EmailProviderError('AUTH');
    if (!row || row.status !== IntegrationStatus.ACTIVE || row.connectionBackend !== 'COMPOSIO') throw new EmailProviderError('AUTH');
    const settings = routingSettings((row as any).emailRouting);
    if(requireSender&&settings.rules.some(rule=>rule.action==='BLOCK')&&!senderAddress(account.senderEmail))throw new EmailProviderError('CONTRACT');
    if (evaluateSender(settings, account.senderEmail).blocked) throw new EmailRuleBlockedError();
    return settings;
  }

  private async read(account: EmailAccountContext, tool: GmailReadTool, args: Record<string, unknown>): Promise<Record<string, any>> {
    const scan = gmailScan.getStore();
    await scan?.reads.budget.take(tool === 'GMAIL_FETCH_EMAILS' ? 5 : tool === 'GMAIL_GET_ATTACHMENT' ? 20 : 60);
    const settings = await this.assertLocalAccount(account,tool==='GMAIL_GET_ATTACHMENT');
    let queryKey:string|undefined;
    if (tool === 'GMAIL_FETCH_EMAILS') {
      const effective = applySenderExclusions(String(args.query), settings);
      queryKey=createHash('sha256').update(effective).digest('hex');
      if(args.page_token){
        // Cursors bind the effective rules without rewriting the caller's frozen query.
        // Legacy unbound cursors restart once; source item identities are retained.
        const match=/^email-rules-v1\.([a-f0-9]{64})\.([A-Za-z0-9_-]+)$/.exec(String(args.page_token));
        if(!match||match[1]!==queryKey)throw new EmailRulesChangedError(String(args.query));
        args={...args,page_token:Buffer.from(match[2],'base64url').toString('utf8')};
      }
      args = {...args, query: effective};
    }
    try {
      const data=await this.composio.execute(account, tool, args);
      return queryKey&&typeof data.nextPageToken==='string'&&data.nextPageToken?{...data,nextPageToken:`email-rules-v1.${queryKey}.${Buffer.from(data.nextPageToken).toString('base64url')}`}:data;
    }
    catch (error) {
      if (error instanceof EmailProviderError && error.category === 'RATE_LIMIT') scan?.reads.budget.throttle(error.details.retryMs);
      if (error instanceof EmailProviderError && error.category === 'AUTH') {
        await this.integrations.expireConnectedAccount(account.connectedAccountId, account.firebaseId);
      }
      throw error;
    }
  }

  async listMessages(account: EmailAccountContext, query: string, limit: number, cursor?: string): Promise<{ ids: string[]; nextPageToken?: string }> {
    const data = await this.read(account, 'GMAIL_FETCH_EMAILS', { query, ids_only: true, max_results: limit, ...(cursor ? { page_token: cursor } : {}) });
    if (!Array.isArray(data.messages)) throw new EmailProviderError('CONTRACT');
    const ids = data.messages.map(item => {
      const id = objectValue(item).messageId;
      if (typeof id !== 'string' || !id) throw new EmailProviderError('CONTRACT');
      return id;
    });
    if (data.nextPageToken != null && typeof data.nextPageToken !== 'string') throw new EmailProviderError('CONTRACT');
    const reads = gmailScan.getStore()?.reads;
    if (!cursor && reads?.batch && !reads.priorityPages) {
      // Keep the complete date scan authoritative. One bounded hint page only
      // avoids header probes for likely positives. Never advance its cursor.
      reads.candidates.clear();
      reads.probe = false;
      reads.warmed = false;
      reads.hintQuery = /^after:\d+ before:\d+$/.test(query) && ids.length ? query + ' has:attachment' : undefined;
    }
    return { ids, nextPageToken: data.nextPageToken || undefined };
  }

  private messageKey(account: EmailAccountContext, messageId: string) {
    return JSON.stringify([account.environment, account.firebaseId, account.connectedAccountId, messageId]);
  }

  private async verifyCachedMembership(account: EmailAccountContext): Promise<void> {
    try { await this.composio.assertAccount(account, 'gmail-read'); }
    catch (error) {
      if (error instanceof EmailProviderError && error.category === 'AUTH')
        await this.integrations.expireConnectedAccount(account.connectedAccountId, account.firebaseId);
      throw error;
    }
  }

  async assertCachedAccess(account: EmailAccountContext): Promise<void> {
    await this.assertLocalAccount(account);
    await this.verifyCachedMembership(account);
    await this.assertLocalAccount(account, true);
  }

  async getMessage(account: EmailAccountContext, messageId: string, options?: { fresh?: boolean }): Promise<EmailMessage> {
    await this.assertLocalAccount(account);
    let loaded = false;
    const key = this.messageKey(account, messageId);
    const negative = account.attachmentDiscovery && !options?.fresh && gmailScan.getStore()?.textOnly.get(key);
    const message = negative || await this.messages.get(key, async () => {
      loaded = true;
      return this.fetchMessage(account, messageId);
    }, options?.fresh);
    // Reuse MIME, never reuse authorization. Coalesced callers also prove membership.
    if (!loaded) await this.verifyCachedMembership(account);
    const from = message.payload.headers?.find(header => header.name?.toLowerCase() === 'from')?.value;
    await this.assertLocalAccount({ ...account, senderEmail: from }, true);
    return message;
  }

  async getMessageBatch(account: EmailAccountContext, ids: readonly string[]): Promise<Map<string, EmailMessage>> {
    const messages = new Map<string, EmailMessage>();
    const scan = gmailScan.getStore();
    if ((!scan && process.env.LOCAL_EMAIL_JOBS !== 'true') || ids.length < 2) return messages;
    try {
      // The first group starts delivering files before optional discovery.
      if (scan?.reads.warmed && scan.reads.hintQuery) {
        const query = scan.reads.hintQuery;
        scan.reads.hintQuery = undefined;
        try {
          const hint = await this.read(account, 'GMAIL_FETCH_EMAILS', {query, ids_only:true, max_results:500});
          if (!Array.isArray(hint.messages)) throw new EmailProviderError('CONTRACT');
          for (const row of hint.messages.slice(0, 500)) {
            if (typeof row?.messageId === 'string') scan.reads.candidates.add(row.messageId);
          }
          scan.reads.probe = true;
        } catch (error) {
          if (error instanceof EmailProviderError && ['RATE_LIMIT','AUTH','ACCESS','CONFIG'].includes(error.category)) throw error;
          scan.reads.probe = false;
        }
      }
      if (scan) scan.reads.warmed = true;
      const unknown = scan?.reads.probe ? ids.filter(id => !scan.reads.candidates.has(id)) : [];
      if (scan && unknown.length >= 2) {
        await scan.reads.budget.take(20 * unknown.length);
        await this.assertLocalAccount(account);
        const headers = await this.composio.fetchGmailMessageBatch(account, unknown, url => this.downloads.download(url), true);
        for (const [id, data] of headers) {
          if (!unknown.includes(id) || data.id !== id || !plainTextOnly(data.payload)) continue;
          const senderEmail = data.payload.headers.find((h: any) => h.name.toLowerCase() === 'from')?.value;
          try { await this.assertLocalAccount({...account, senderEmail}, true); }
          catch (error) {
            if (error instanceof EmailRuleBlockedError) continue;
            throw error;
          }
          const negative = {id, threadId: data.threadId, payload: {headers:data.payload.headers}};
          scan.textOnly.set(this.messageKey(account, id), negative);
          messages.set(id, negative);
        }
        // Stop spending extra quota on header probes in mostly multipart mailboxes.
        if (messages.size * 3 <= unknown.length) scan.reads.probe = false;
      }
      const remaining = ids.filter(id => !messages.has(id));
      if (remaining.length < 2) return messages;
      await scan?.reads.budget.take(60 * remaining.length);
      await this.assertLocalAccount(account);
      const fetched = await this.composio.fetchGmailMessageBatch(account, remaining, url => this.downloads.download(url));
      const admit = async ([id, data]: [string, Record<string, any>]) => {
        if (!remaining.includes(id) || data.id !== id) return;
        try {
          const payload = data.payload as EmailPart;
          const senderEmail = payload.headers?.find(header => header.name.toLowerCase() === 'from')?.value;
          await this.assertLocalAccount({ ...account, senderEmail }, true);
          const message = { id, threadId: data.threadId, snippet: data.snippet, payload };
          this.messages.remember(this.messageKey(account, id), message);
          messages.set(id, message);
        } catch (error) {
          if (error instanceof EmailProviderError && ['AUTH','ACCESS','CONFIG'].includes(error.category)) throw error;
          // Missing or blocked sender data is still checked by the single path.
        }
      };
      // An initial batch has at most five members. Sender decisions share one
      // pending post-fetch row lookup, never the earlier pre-fetch decision.
      if (scan) {
        const checked = await Promise.allSettled([...fetched].map(admit));
        for (const result of checked) if (result.status === 'rejected') throw result.reason;
      } else {
        for (const entry of fetched) await admit(entry);
      }
    } catch (error) {
      // Do not amplify throttling or bypass an authorization failure with single reads.
      if (error instanceof EmailProviderError && error.category === 'RATE_LIMIT') scan?.reads.budget.throttle(error.details.retryMs);
      if (error instanceof EmailProviderError && ['RATE_LIMIT', 'AUTH', 'ACCESS', 'CONFIG'].includes(error.category)) throw error;
      // Unsupported proxy or unreadable response: recover via the normal read path.
    }
    return messages;
  }

  private async fetchMessage(account: EmailAccountContext, messageId: string): Promise<EmailMessage> {
    const data = await this.read(account, 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID', { message_id: messageId, format: 'full' });
    if (data.messageId !== messageId) throw new EmailProviderError('CONTRACT');
    const payload = objectValue(data.payload) as EmailPart;
    if (!Array.isArray(payload.parts) && !payload.body && !Array.isArray(payload.headers)) throw new EmailProviderError('CONTRACT');
    const headers = [...(payload.headers || [])];
    for (const [name, value] of [['Subject', data.subject], ['From', data.sender], ['Date', data.messageTimestamp]]) {
      if (typeof value === 'string' && !headers.some(header => header.name?.toLowerCase() === name.toLowerCase())) headers.push({ name, value });
    }
    const from=headers.find(header=>header.name?.toLowerCase()==='from')?.value;
    await this.assertLocalAccount({...account, senderEmail: from},true);
    // Fail closed if full MIME is absent; attachmentList's untyped items are not a substitute.
    return { id: messageId, threadId: data.threadId, snippet: typeof data.preview?.body === 'string' ? data.preview.body : (typeof data.messageText === 'string' ? data.messageText : undefined), payload: { ...payload, headers } };
  }

  async downloadAttachment(account: EmailAccountContext, messageId: string, attachmentId: string, filename: string): Promise<Buffer> {
    const data = await this.read(account, 'GMAIL_GET_ATTACHMENT', { message_id: messageId, attachment_id: attachmentId, file_name: filename });
    const file = objectValue(data.file);
    if (typeof file.s3url !== 'string') throw new EmailProviderError('CONTRACT');
    await this.assertLocalAccount(account,true);
    return this.downloads.download(file.s3url);
  }
}
