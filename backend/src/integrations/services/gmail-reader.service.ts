import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { EmailAccountContext, EmailMessage, EmailPart, EmailProvider } from '../providers/email-provider';
import { EmailRuleBlockedError } from '../../email-intake/email-routing.policy';
import { EmailProviderError } from '../providers/email-provider.error';
import { UserIntegration } from '../entities/user-integration.entity';
import { IntegrationProvider, IntegrationStatus } from '../enums/integrations.enums';
import { matchesAccountingDocumentKeyword } from '../utils/accounting-document-keywords.util';
import {
  GmailKeywordMatchSource,
  GmailPdfScanOutcome,
  GmailSkipReason,
  PdfContentScanAccumulator,
  SkippedAttachmentsAccumulator,
  tagGmailSyncError,
} from '../utils/gmail-sync-logging.util';
import { extractPdfText, PdfTextExtractionOutcome } from '../utils/pdf-text-extraction.util';

import { UserIntegrationsService } from './user-integrations.service';
import { emailImageAssetReason } from '../utils/email-image-asset';
import { decideEmailIntake } from '../utils/email-intake-decision';
import { EmailMessageCache } from '../providers/email-message-cache';
import { gmailScan } from '../providers/gmail-initial-scan';
import { pipelineTrace } from '../../email-intake/email-pipeline.telemetry';
import { extractDocumentLinks } from '../../email-intake/links/link-policy';

/**
 * Default Gmail search when the caller does not pass one. Deliberately broad:
 * the priority is to never miss a real receipt, so the search does NOT
 * require receipt/invoice keywords — junk is filtered per-attachment below,
 * and the real receipt-vs-not decision belongs to the Claude analysis phase.
 */
export const DEFAULT_GMAIL_QUERY = 'newer_than:90d';

/** Extensions we consider candidate receipt documents. */
const DOCUMENT_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png'];

/** Filename fragments that mark email assets rather than documents. */
const ASSET_NAME_PATTERN = /(?:^|[\/_. -])(logo|icon|banner|signature|templogo)(?:[\d_. -]|$)/i;

/** Tiny technical image payloads with no accounting signal are not documents. */
const MIN_TECHNICAL_IMAGE_BYTES = 256;

/** contentBase64 responses get large fast — keep the page size modest. */
const DEFAULT_MAX_RESULTS = 10;
const MAX_MAX_RESULTS = 25;

/** messages.list page size — 500 is the Gmail API maximum. */
const LIST_PAGE_SIZE = 500;

/** Guard against pathological/malicious MIME nesting. */
const MAX_MIME_DEPTH = 20;

/** Extraction outcomes that end the PDF-content fallback without a match. */
const PDF_OUTCOME_TO_SCAN_OUTCOME: Record<
  Exclude<PdfTextExtractionOutcome, 'EXTRACTED'>,
  GmailPdfScanOutcome
> = {
  NO_TEXT: GmailPdfScanOutcome.NO_TEXT,
  PASSWORD_REQUIRED: GmailPdfScanOutcome.PASSWORD_REQUIRED,
  TOO_LARGE: GmailPdfScanOutcome.TOO_LARGE,
  FAILED: GmailPdfScanOutcome.FAILED,
  UNAVAILABLE: GmailPdfScanOutcome.UNAVAILABLE,
};

/**
 * Simple boolean gate (no scoring): an attachment is a likely accounting
 * document when the filename, the email subject, OR the snippet/body names one
 * (see ACCOUNTING_DOCUMENT_KEYWORDS — the single shared list, also used for
 * PDF text below). Each field is matched independently so a keyword is never
 * accidentally formed across field boundaries.
 *
 * Returns WHICH field matched (or null) — the reader records it on the
 * accepted attachment so production logs can answer "why was this imported?".
 */
export function findKeywordMatchSource(
  filename: string | null | undefined,
  subject: string | null | undefined,
  snippetOrBody: string | null | undefined,
): GmailKeywordMatchSource | null {
  if (matchesAccountingDocumentKeyword(filename)) return GmailKeywordMatchSource.FILENAME;
  if (matchesAccountingDocumentKeyword(subject)) return GmailKeywordMatchSource.SUBJECT;
  if (matchesAccountingDocumentKeyword(snippetOrBody)) return GmailKeywordMatchSource.BODY;
  return null;
}

/** Back-compatible boolean form of findKeywordMatchSource. */
export function isLikelyInvoiceOrReceiptAttachment(
  filename: string | null | undefined,
  subject: string | null | undefined,
  snippetOrBody: string | null | undefined,
): boolean {
  return findKeywordMatchSource(filename, subject, snippetOrBody) !== null;
}

export interface GmailAttachmentFile {
  messageId: string;
  threadId: string | null;
  subject: string | null;
  from: string | null;
  date: string | null;
  attachmentId: string | null;
  filename: string;
  mimeType: string | null;
  size: number;
  /**
   * Which source carried the accounting-document keyword — 'pdf-content' means
   * the metadata said nothing and the PDF's own text rescued the file.
   */
  matchedBy: GmailKeywordMatchSource;
  /**
   * Raw file bytes. Internal representation — the controller serializes to
   * base64 for now; a later phase streams these to Google Drive instead.
   */
  content: Buffer;
}

export interface GmailAttachmentsResult {
  query: string;
  messagesFound: number;
  messagesWithAttachments: number;
  attachmentsFound: number;
  skippedWithoutFilename: number;
  /** Attachments dropped by the receipt-likeness filter (logos, inline assets, tiny images...). */
  skippedIrrelevant: number;
  /** Of `attachmentsFound`, how many were rescued by their PDF text. */
  matchedByPdfContent: number;
  attachments: GmailAttachmentFile[];
}

/** One scanned message, as yielded by scanMessages(). */
export interface GmailMessageScanResult {
  messageId: string;
  /** Receipt-candidate attachments of this one message (may be empty). */
  attachments: GmailAttachmentFile[];
  skippedWithoutFilename: number;
  skippedIrrelevant: number;
  /** Of `attachments`, how many matched only on their extracted PDF text. */
  matchedByPdfContent: number;
  /** True when the message could not be fetched/parsed — logged, attachments empty. */
  failed: boolean;
  reviewRequired?: number;
  aiReviewQueued?: number;
}

/**
 * Phase C — Gmail Reader. Searches the connected Google account's mailbox for
 * candidate receipt/invoice emails and downloads their attachments.
 * It does NOT upload to Drive, call Claude, or create documents/expenses —
 * it only returns the downloaded files to the backend caller.
 */
@Injectable()
export class GmailReaderService {
  private readonly logger = new Logger(GmailReaderService.name);
  // Only derived source data, never an access grant. Same lifetime as Gmail MIME.
  private readonly linkSources = new EmailMessageCache<{url: string; sender: string | null}>(120_000, 2048, 4 * 1024 * 1024);

  private readonly attachmentSources = new EmailMessageCache<{
    id: string; filename: string; sender: string | null;
  }>(120_000, 1024, 2 * 1024 * 1024);

  private attachmentKey(integration: UserIntegration, messageId: string, path: string) {
    const run = gmailScan.getStore()?.reads.runId ?? pipelineTrace.getStore()?.runId;
    if (!run || integration.provider !== IntegrationProvider.GOOGLE) return;
    return JSON.stringify([run, this.sourceKey(integration, messageId, path)]);
  }

  private sourceKey(integration: UserIntegration, messageId: string, path: string) {
    const account = this.accountContext(integration);
    return JSON.stringify([account.environment, account.firebaseId, integration.id, account.connectedAccountId, messageId, path]);
  }

  constructor(
    private readonly userIntegrationsService: UserIntegrationsService,
    private readonly emailProvider: EmailProvider,
  ) {}

  /**
   * Streams the user's mailbox message by message: searches Gmail for `query`
   * (default: receipts heuristic), pages through the FULL result set via
   * nextPageToken, and yields each message's downloaded attachments as soon
   * as they are ready. Memory holds one message's attachments at a time, so
   * this is the entry point for large imports (initial import, nightly sync)
   * — callers import each yielded batch before pulling the next.
   *
   * `maxMessages` bounds the scan; omit it to scan every match.
   * Per-message failures are logged and yielded with failed=true — one broken
   * message never aborts the scan.
   *
   * `skipStats` (optional) collects EXPECTED attachment skips for the run's
   * single aggregated SKIPPED SUMMARY — passing it replaces the old per-skip
   * DEBUG lines. Bulk callers (initial import, nightly sync) supply one.
   * `pdfStats` (optional) does the same for the PDF-content fallback.
   */
  /** Durable scanner: metadata and MIME paths, never a buffered mailbox scan. */
  async durablePage(integration: UserIntegration, query: string, cursor?: string) {
    this.assertUsableIntegration(integration);
    const initial = integration.provider === IntegrationProvider.GOOGLE && gmailScan.getStore() &&
      /^after:\d+ before:\d+(?: filename:pdf| has:attachment)?$/.test(query);
    return this.emailProvider.listMessages(this.accountContext(integration), query, initial ? 500 : 50, cursor);
  }
  async durableMessageBatch(integration: UserIntegration, ids: readonly string[]) {
    this.assertUsableIntegration(integration);
    return this.emailProvider.getMessageBatch(this.accountContext(integration), ids);
  }

  // Consume a fresh group as one operation. Only the derived part descriptors
  // leave this method. Recheck consent, live membership and each sender after
  // fetching, even when the response was too large for the MIME cache.
  async initialAttachmentBatch(integration: UserIntegration, ids: readonly string[]) {
    const result = new Map<string, Awaited<ReturnType<GmailReaderService['durableParts']>>>();
    if (!gmailScan.getStore() || integration.provider !== IntegrationProvider.GOOGLE ||
        ids.length < 2 || ids.length > 5 || !this.emailProvider.assertCachedAccess)
      throw new EmailProviderError('ACCESS');
    const messages = await this.durableMessageBatch(integration, ids);
    const checks = await Promise.allSettled(ids.map(async id => {
      const message = messages.get(id);
      if (!message || message.id !== id) return;
      const senderEmail = message.payload.headers?.find(h => h.name?.toLowerCase() === 'from')?.value;
      try {
        await this.emailProvider.assertCachedAccess!({ ...this.accountContext(integration), senderEmail });
      } catch (error) {
        // A sender rule can change during a read. Re-evaluate that message
        // on the single path, where a blocked item is durably filtered.
        if (error instanceof EmailRuleBlockedError) return;
        throw error;
      }
      return message;
    }));
    for (const check of checks) if (check.status === 'rejected') throw check.reason;
    for (const check of checks) {
      if (check.status !== 'fulfilled' || !check.value) continue;
      const message = check.value;
      try {
        result.set(message.id, await this.durableParts(integration, message.id, message, 'attachments'));
      } catch (error) {
        // Let the ordinary single-message path handle malformed MIME in isolation.
        if (!(error instanceof EmailProviderError) || error.category !== 'CONTRACT') throw error;
      }
    }
    return result;
  }

  async durableParts(integration: UserIntegration, messageId: string, prefetched?: EmailMessage, source: 'attachments' | 'links' | 'both' = 'both', retryLinks?: () => void) {
    this.assertUsableIntegration(integration);
    const account = this.accountContext(integration);
    if (source === 'attachments' && integration.provider === IntegrationProvider.GOOGLE) account.attachmentDiscovery = true;
    const message = prefetched?.id === messageId ? prefetched : await this.emailProvider.getMessage(account, messageId);
    const parts: Array<{path:string;filename:string;mimeType:string;skip?:string;metadata?:Record<string,any>}> = [];
    const header=(key:string)=>message.payload.headers?.find(h=>h.name?.toLowerCase()===key)?.value;
    const subject = header('subject');
    const snippet = message.snippet ?? null;
    const walk = (part: EmailPart, path: string, depth: number) => {
      if (depth > MAX_MIME_DEPTH) throw new EmailProviderError('CONTRACT');
      if (part.parts?.length) { part.parts.forEach((child,index)=>walk(child,path+'.'+index,depth+1)); return; }
      if (!part.body?.attachmentId && !part.body?.data) return;
      const mime = part.mimeType?.toLowerCase() || '';
      const ext = this.getExtension(part.filename || '');
      const format = mime==='application/pdf'||ext==='pdf'?'pdf':mime==='image/png'||ext==='png'?'png':mime==='image/jpeg'||['jpg','jpeg'].includes(ext)?'jpg':null;
      if (!format) { if(part.filename) parts.push({path,filename:part.filename.slice(0,500),mimeType:mime,skip:'UNSUPPORTED_TYPE'}); return; }
      const metadataSignal = !!findKeywordMatchSource(part.filename ?? '', subject, snippet);
      const verdict = this.isLikelyReceiptAttachment(part, metadataSignal, format);
      if (!verdict.reason && message.id === messageId && part.body.attachmentId && !part.body.data) {
        const key = this.attachmentKey(integration, messageId, path);
        if (key) this.attachmentSources.remember(key, {
          id: part.body.attachmentId, filename: part.filename || 'attachment-' + path, sender: header('from') || null,
        });
      }
      parts.push({...(verdict.reason ? { skip: verdict.reason } : {}),metadata:{...(format !== 'pdf' ? { accountingContext: metadataSignal } : {}),gmailThreadId:message.threadId,gmailSubject:header('subject'),gmailFrom:header('from'),gmailDate:header('date')},path,filename:(part.filename||('attachment-'+path+'.'+format)).replace(/[\\/\x00-\x1f]/g,'-').slice(0,500),mimeType:format==='pdf'?'application/pdf':format==='png'?'image/png':'image/jpeg'});
    };
    if (source !== 'links') walk(message.payload,'root',0);
    if (source === 'attachments') return parts;
    let links: ReturnType<typeof extractDocumentLinks>;
    try { links = extractDocumentLinks(message); }
    catch (error) {
      // A malformed body must not discard independently discovered attachments.
      if (!retryLinks) throw error;
      retryLinks();
      return parts;
    }
    for (const link of links) {
      if (!link.skip && message.id === messageId && integration.provider === IntegrationProvider.GOOGLE && pipelineTrace.getStore()?.runId) {
        this.linkSources.remember(this.sourceKey(integration, messageId, link.path), {
          url: link.url, sender: header('from') || null,
        });
      }
      parts.push({
        path:link.path,filename:'linked-document.pdf',mimeType:'application/pdf',
        ...(link.skip ? {skip:link.skip} : {}),
        metadata:{gmailThreadId:message.threadId,gmailSubject:header('subject'),gmailFrom:header('from'),gmailDate:header('date'),documentLink:link.url,documentLinkLabel:link.label,linkDeferred:link.deferred,...(link.edition ? { linkEdition:link.edition } : {})},
      });
    }
    return parts;
  }
  async assertLinkedSource(integration:UserIntegration,messageId:string,path:string):Promise<string>{
    this.assertUsableIntegration(integration);
    if (integration.provider === IntegrationProvider.GOOGLE && pipelineTrace.getStore()?.runId && this.emailProvider.assertCachedAccess) {
      const source = this.linkSources.peek(this.sourceKey(integration, messageId, path));
      if (source) {
        await this.emailProvider.assertCachedAccess({ ...this.accountContext(integration), senderEmail: source.sender });
        return source.url;
      }
    }
    // Cold start, eviction or provider without a source guard: verify from MIME.
    const parts=await this.durableParts(integration,messageId,undefined,'links');
    const part=parts.find(p=>p.path===path&&p.path.startsWith('link:'));
    if(!part?.metadata?.documentLink || part.skip)throw new EmailProviderError('CONTRACT');
    return String(part.metadata.documentLink);
  }
  async durableDownload(integration: UserIntegration, messageId: string, path: string): Promise<Buffer> {
    this.assertUsableIntegration(integration);
    const account=this.accountContext(integration);
    // Only a locator from verified MIME. The provider checks consent, sender,
    // active ownership and quota on the actual download. Never cache file bytes.
    const key = this.attachmentKey(integration, messageId, path);
    const ref = key && this.attachmentSources.take(key);
    if (ref) account.senderEmail = ref.sender;
    let message = ref ? undefined : await this.emailProvider.getMessage(account, messageId);
    const download = async () => {
      if (!message) {
        if (!ref) throw new EmailProviderError('CONTRACT');
        return this.emailProvider.downloadAttachment(account, messageId, ref.id, ref.filename);
      }
      account.senderEmail=message.payload.headers?.find(header=>header.name?.toLowerCase()==='from')?.value || null;
      if(!/^root(?:\.\d+)*$/.test(path))throw new EmailProviderError('CONTRACT');
      let part=message.payload;
      for(const index of path.split('.').slice(1)) { if(!/^\d+$/.test(index)||!part.parts?.[Number(index)])throw new EmailProviderError('CONTRACT'); part=part.parts[Number(index)]; }
      part={...part,filename:part.filename||('attachment-'+path)};
      const content=await this.downloadPartContent(account,messageId,part);
      if(!content)throw new EmailProviderError('CONTRACT'); return content;
    };
    try { return await download(); }
    catch (error) {
      // Gmail attachment IDs can rotate. Refresh MIME once, never replay auth/rate-limit failures.
      if (!(error instanceof EmailProviderError) || error.category !== 'NOT_FOUND') throw error;
      message = await this.emailProvider.getMessage(account,messageId,{fresh:true});
      return download();
    }

  }
  async *scanMessages(
    integration: UserIntegration,
    options: {
      query?: string;
      maxMessages?: number;
      skipStats?: SkippedAttachmentsAccumulator;
      pdfStats?: PdfContentScanAccumulator;
      isAlreadyImported?: (content: Buffer) => Promise<boolean>;
    } = {},
  ): AsyncGenerator<GmailMessageScanResult> {
    this.assertUsableIntegration(integration);
    const account = this.accountContext(integration);

    const query = options.query?.trim() || DEFAULT_GMAIL_QUERY;
    const maxMessages = options.maxMessages;
    this.logger.debug(
      `Gmail scan starting for integration=${integration.id} ` +
        `account=${integration.accountEmail ?? 'unknown'} query="${query}"` +
        (maxMessages ? ` maxMessages=${maxMessages}` : ''),
    );

    let pageToken: string | undefined;
    let scanned = 0;
    const aiBudget = { remaining: 10 };
    const seenPageTokens = new Set<string>();
    do {
      const remaining = maxMessages ? maxMessages - scanned : LIST_PAGE_SIZE;
      const page = await this.listMessagesPage(
        account,
        query,
        Math.min(LIST_PAGE_SIZE, remaining),
        pageToken,
      );
      pageToken = page.nextPageToken;
      if (pageToken && seenPageTokens.has(pageToken)) throw new EmailProviderError('CONTRACT');
      if (pageToken) seenPageTokens.add(pageToken);

      for (const messageId of page.ids) {
        scanned += 1;
        try {
          const collected = await this.collectMessageAttachments(
            account,
            messageId,
            options.skipStats,
            options.pdfStats,
            aiBudget,
            options.isAlreadyImported,
          );
          yield { messageId, failed: false, ...collected };
        } catch (error: any) {
          if (error instanceof EmailProviderError && error.category === 'AUTH') {
            throw error;
          }
          // One broken message must not fail the whole scan — contained,
          // counted (messagesFailed) and surfaced in the run's FINISH log.
          this.logger.warn(
            `Gmail sync stage=LOAD_MESSAGE failed for message ${messageId}: ` +
              `${error?.message ?? error}`,
          );
          yield {
            messageId,
            failed: true,
            attachments: [],
            skippedWithoutFilename: 0,
            skippedIrrelevant: 0,
            matchedByPdfContent: 0,
          };
        }
        if (maxMessages && scanned >= maxMessages) return;
      }
    } while (pageToken);
  }

  /**
   * Phase C test helper: scans up to `maxResults` (clamped 1–25) messages and
   * returns every attachment buffered in one result — fine at this size, NOT
   * for bulk imports (use scanMessages there).
   */
  async fetchAttachments(
    integration: UserIntegration,
    options: { query?: string; maxResults?: number } = {},
  ): Promise<GmailAttachmentsResult> {
    const query = options.query?.trim() || DEFAULT_GMAIL_QUERY;
    const maxMessages = Math.min(
      Math.max(1, options.maxResults ?? DEFAULT_MAX_RESULTS),
      MAX_MAX_RESULTS,
    );

    const result: GmailAttachmentsResult = {
      query,
      messagesFound: 0,
      messagesWithAttachments: 0,
      attachmentsFound: 0,
      skippedWithoutFilename: 0,
      skippedIrrelevant: 0,
      matchedByPdfContent: 0,
      attachments: [],
    };

    // This helper has no orchestrator to emit the run summary, so it owns one.
    const pdfStats = new PdfContentScanAccumulator();

    for await (const scan of this.scanMessages(integration, { query, maxMessages, pdfStats })) {
      result.messagesFound += 1;
      result.skippedWithoutFilename += scan.skippedWithoutFilename;
      result.skippedIrrelevant += scan.skippedIrrelevant;
      result.matchedByPdfContent += scan.matchedByPdfContent;
      if (scan.attachments.length === 0) continue;

      result.messagesWithAttachments += 1;
      result.attachmentsFound += scan.attachments.length;
      result.attachments.push(...scan.attachments);

    }

    this.logger.debug(
      `Gmail scan complete for integration=${integration.id}: ` +
        `${result.messagesFound} messages, ${result.messagesWithAttachments} with attachments, ` +
        `${result.attachmentsFound} receipt candidates returned ` +
        `(${result.matchedByPdfContent} matched on PDF text), ` +
        `${result.skippedIrrelevant} irrelevant attachments skipped, ` +
        `${result.skippedWithoutFilename} parts skipped (no filename)`,
    );
    if (pdfStats.hasScans()) {
      this.logger.debug(pdfStats.format());
    }

    return result;
  }

  private assertUsableIntegration(integration: UserIntegration): void {
    if (integration.status !== IntegrationStatus.ACTIVE || integration.connectionBackend !== 'COMPOSIO' || !integration.connectedAccountId) {
      throw tagGmailSyncError(new BadRequestException('Reconnect the Gmail account.'), 'LOAD_INTEGRATION', false);
    }
  }

  private accountContext(integration: UserIntegration): EmailAccountContext {
    return { ...(integration.provider === IntegrationProvider.MICROSOFT ? { toolkit: 'outlook' as const } : {}), firebaseId: integration.firebaseId, connectedAccountId: integration.connectedAccountId, environment: process.env.COMPOSIO_ENVIRONMENT };
  }

  private async listMessagesPage(account: EmailAccountContext, query: string, maxResults: number, pageToken?: string): Promise<{ ids: string[]; nextPageToken?: string }> {
    return this.emailProvider.listMessages(account, query, maxResults, pageToken);
  }

  /**
   * Fetches one message, walks its MIME tree and downloads the attachments
   * that look like receipt/invoice documents (see isLikelyReceiptAttachment).
   */
  private async collectMessageAttachments(
    account: EmailAccountContext,
    messageId: string,
    skipStats?: SkippedAttachmentsAccumulator,
    pdfStats?: PdfContentScanAccumulator,
    aiBudget = { remaining: 10 },
    isAlreadyImported?: (content: Buffer) => Promise<boolean>,
  ): Promise<{
    attachments: GmailAttachmentFile[];
    skippedWithoutFilename: number;
    skippedIrrelevant: number;
    matchedByPdfContent: number;
    reviewRequired: number;
    aiReviewQueued: number;
  }> {
    const message = await this.emailProvider.getMessage(account, messageId);

    account = {...account, senderEmail: message.payload.headers?.find(header=>header.name?.toLowerCase()==='from')?.value || null};

    const header = (name: string): string | null =>
      message.payload?.headers?.find((h) => h.name?.toLowerCase() === name)?.value ?? null;

    const parts: EmailPart[] = [];
    let skippedWithoutFilename = 0;
    const walk = (part: EmailPart | undefined, depth: number): void => {
      if (!part || depth > MAX_MIME_DEPTH) return;
      const hasBody = !!part.body?.attachmentId || !!part.body?.data;
      if (hasBody && part.filename) {
        parts.push(part);
      } else if (hasBody && part.body?.attachmentId && !part.filename) {
        skippedWithoutFilename += 1;
        // Expected skip — aggregated into the run's SKIPPED SUMMARY, not logged
        // per message. No filename to offer as an example, by definition.
        skipStats?.record(GmailSkipReason.MISSING_FILENAME);
      }
      for (const child of part.parts ?? []) {
        walk(child, depth + 1);
      }
    };
    walk(message.payload ?? undefined, 0);

    const subject = header('subject');
    // Gmail's short plaintext preview of the message body — the body signal
    // already available in this reader flow (no extra fetch/decoding needed).
    const snippet = message.snippet ?? null;
    const attachments: GmailAttachmentFile[] = [];
    let skippedIrrelevant = 0;
    let matchedByPdfContent = 0;
    let reviewRequired = 0;
    let aiReviewQueued = 0;
    // Expected skips are aggregated into the run's single SKIPPED SUMMARY
    // (see SkippedAttachmentsAccumulator) — never one log line per attachment,
    // which would flood production during a multi-year import.
    const skip = (filename: string, reason: GmailSkipReason): void => {
      skippedIrrelevant += 1;
      skipStats?.record(reason, filename);
    };

    for (const part of parts) {
      const filename = part.filename as string;

      // Stage 1 — metadata gate, before spending a download on it.
      const verdict = this.isLikelyReceiptAttachment(part, !!findKeywordMatchSource(filename, subject, snippet));
      if (!verdict.ok) {
        skip(filename, verdict.reason as GmailSkipReason);
        continue;
      }

      const ext = this.getExtension(filename);
      const metadataMatch = findKeywordMatchSource(filename, subject, snippet);
      const content = await this.downloadPartContent(account, messageId, part);
      if (!content) continue;
      if (ext === 'pdf' && !this.looksLikePdf(content)) { skip(filename, GmailSkipReason.PDF_INVALID); continue; }
      // Tiny images without any accounting signal remain obvious technical noise.
      if (ext !== 'pdf' && content.length < MIN_TECHNICAL_IMAGE_BYTES && !metadataMatch) { skip(filename, GmailSkipReason.IMAGE_TOO_SMALL); continue; }
      if (ext !== 'pdf' && await emailImageAssetReason(
        content, filename, ext === 'png' ? 'image/png' : 'image/jpeg', !!metadataMatch,
      )) {
        skip(filename, GmailSkipReason.DECORATIVE_IMAGE);
        continue;
      }
      const extraction = ext === 'pdf' ? await extractPdfText(content, this.logger) : undefined;
      let matchedBy = metadataMatch;
      if (extraction && !metadataMatch) {
        if (extraction.outcome === 'EXTRACTED') {
          const matches = matchesAccountingDocumentKeyword(extraction.text);
          pdfStats?.record(matches ? GmailPdfScanOutcome.MATCHED : GmailPdfScanOutcome.NO_KEYWORD, filename);
          if (matches) { matchedBy = GmailKeywordMatchSource.PDF_CONTENT; matchedByPdfContent++; }
        } else pdfStats?.record(PDF_OUTCOME_TO_SCAN_OUTCOME[extraction.outcome], filename, extraction.error);
      }
      const alreadyImported = !matchedBy
        && !!isAlreadyImported && await isAlreadyImported(content);
      const decision = decideEmailIntake({ keyword: !!matchedBy, pdf: extraction, bytes: content.length,
        aiEnabled: true, remaining: alreadyImported ? 1 : aiBudget.remaining });
      if (decision.kind === 'review_required') {
        if (extraction?.outcome === 'PASSWORD_REQUIRED') {
          matchedBy = GmailKeywordMatchSource.PASSWORD_REQUIRED;
        } else {
        reviewRequired++;
        // Kept in the source mailbox; importer persists an incomplete run and does not advance its cursor.
        skip(filename, GmailSkipReason.REVIEW_REQUIRED);
        continue;
        }
      }
      if (decision.kind === 'ai_review') {
        matchedBy = GmailKeywordMatchSource.AI_REVIEW;
        if (!alreadyImported) { aiBudget.remaining--; aiReviewQueued++; }
      }
      attachments.push({
        messageId,
        threadId: message.threadId ?? null,
        subject,
        from: header('from'),
        date: header('date'),
        attachmentId: part.body?.attachmentId ?? null,
        filename,
        mimeType: ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : 'image/jpeg',
        size: content.length,
        matchedBy,
        content,
      });
    }

    return { attachments, skippedWithoutFilename, skippedIrrelevant, matchedByPdfContent, reviewRequired, aiReviewQueued };
  }

  /**
   * Metadata-level junk gate, run before downloading. Intentionally permissive:
   * it only drops obvious non-documents (email assets, tiny files, unsupported
   * types) — whether a candidate is truly a receipt is decided later by the
   * Claude analysis phase, so email subject and keywords play no role here.
   * PDFs: extension + size decide (mimeType is ignored, some providers send
   * PDFs as application/octet-stream). Images: not an inline asset and
   * substantial enough to be a scan/photo.
   */
  private isLikelyReceiptAttachment(
    part: EmailPart,
    metadataSignal = false,
    ext = this.getExtension(part.filename ?? ''),
  ): { ok: boolean; reason?: GmailSkipReason } {
    const filename = part.filename ?? '';

    if (!DOCUMENT_EXTENSIONS.includes(ext)) {
      return { ok: false, reason: GmailSkipReason.UNSUPPORTED_EXTENSION };
    }
    if (ASSET_NAME_PATTERN.test(filename) && !findKeywordMatchSource(filename, null, null)) {
      return { ok: false, reason: GmailSkipReason.ASSET_FILENAME };
    }

    // body.size is Gmail's decoded size estimate; 0/undefined means unknown —
    // in that case defer to the post-download size check.
    const declaredSize = part.body?.size ?? 0;

    if (ext === 'pdf') {
      if (declaredSize > 0 && declaredSize < 32) {
        return { ok: false, reason: GmailSkipReason.PDF_TOO_SMALL };
      }
      return { ok: true };
    }

    if (this.isInlineAsset(part)) {
      return { ok: false, reason: GmailSkipReason.INLINE_ASSET };
    }
    if (declaredSize > 0 && declaredSize < MIN_TECHNICAL_IMAGE_BYTES && !metadataSignal) {
      return { ok: false, reason: GmailSkipReason.IMAGE_TOO_SMALL };
    }
    return { ok: true };
  }

  /** A generic image name alone is common for photographed receipts. */
  private isInlineAsset(part: EmailPart): boolean {
    const disposition = part.headers?.find(h => h.name?.toLowerCase() === 'content-disposition')?.value ?? '';
    const kind = disposition.split(';', 1)[0].trim().toLowerCase();
    if (kind === 'inline') return true;
    if (kind === 'attachment') return false;
    const contentId = part.headers?.find(h => h.name?.toLowerCase() === 'content-id')?.value;
    return !!contentId?.trim() && /^(image|inline|oleobject)[0-9]+[.](png|jpe?g|gif|bmp)$/i.test(part.filename ?? '');
  }

  private getExtension(filename: string): string {
    const dot = filename.lastIndexOf('.');
    return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : '';
  }

  /** PDFs start with %PDF- (allow a little leading junk some generators add). */
  private looksLikePdf(content: Buffer): boolean {
    return content.subarray(0, 1024).includes('%PDF-');
  }

  /** Inline bytes and provider downloads share the existing filtering pipeline. */
  private async downloadPartContent(account: EmailAccountContext, messageId: string, part: EmailPart): Promise<Buffer> {
    if (part.body?.data) return Buffer.from(part.body.data, 'base64url');
    if (part.body?.attachmentId) {
      return this.emailProvider.downloadAttachment(account, messageId, part.body.attachmentId, part.filename || 'attachment');
    }
    // A declared attachment without retrievable content is a failed message, not a skip.
    throw new EmailProviderError('CONTRACT');
  }
}
