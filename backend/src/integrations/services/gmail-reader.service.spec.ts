import { EmailProvider } from '../providers/email-provider';
import {
  hebrewTextPdf,
  latinTextPdf,
  malformedPdf,
  scannedPdf,
} from '../../../test/fixtures/pdf-fixtures';
import { UserIntegration } from '../entities/user-integration.entity';
import { IntegrationStatus } from '../enums/integrations.enums';
import {
  GmailPdfScanOutcome,
  GmailSkipReason,
  PdfContentScanAccumulator,
  SkippedAttachmentsAccumulator,
} from '../utils/gmail-sync-logging.util';

// Wraps the REAL extractor so the tests exercise genuine PDF parsing while
// still being able to assert that it was never reached for files the
// deterministic checks already rejected.
jest.mock('../utils/pdf-text-extraction.util', () => {
  const actual = jest.requireActual('../utils/pdf-text-extraction.util');
  return { ...actual, extractPdfText: jest.fn(actual.extractPdfText) };
});

import { extractPdfText } from '../utils/pdf-text-extraction.util';
import { GmailReaderService } from './gmail-reader.service';

const extractPdfTextMock = extractPdfText as jest.MockedFunction<
  typeof extractPdfText
>;

// Real PDF parsing is slower than the 5s jest default.
jest.setTimeout(60_000);

const INTEGRATION = {
  id: 1,
  accountEmail: 'user@example.com',
  status: IntegrationStatus.ACTIVE,
  connectionBackend: 'COMPOSIO',
  connectedAccountId: 'ca-test',
  firebaseId: 'user-1',
  scopes: 'https://www.googleapis.com/auth/gmail.readonly',
} as UserIntegration;

/** An image large enough to clear MIN_IMAGE_BYTES (80 KB). */
const IMAGE_BYTES = Buffer.alloc(100 * 1024, 0x41);

interface TestPart {
  filename: string;
  content: Buffer;
  mimeType?: string;
  /** Overrides the declared body size (defaults to the real byte length). */
  declaredSize?: number;
  inline?: boolean;
}

function buildMessage(
  parts: TestPart[],
  subject: string | null,
  snippet: string | null,
) {
  return {
    threadId: 'thread-1',
    snippet,
    payload: {
      headers: [
        { name: 'Subject', value: subject },
        { name: 'From', value: 'sender@example.com' },
        { name: 'Date', value: 'Mon, 1 Jun 2026 10:00:00 +0300' },
      ],
      parts: parts.map((part, index) => ({
        filename: part.filename,
        mimeType: part.mimeType ?? 'application/octet-stream',
        body: {
          attachmentId: `att-${index}`,
          size: part.declaredSize ?? part.content.length,
        },
        headers: part.inline
          ? [
              {
                name: 'Content-Disposition',
                value: 'inline; filename="' + part.filename + '"',
              },
            ]
          : [],
      })),
    },
  };
}

describe('GmailReaderService — attachment filtering', () => {
  const originalEnvironment = process.env.COMPOSIO_ENVIRONMENT;
  let service: GmailReaderService;
  let attachmentsGet: jest.Mock;
  let skipStats: SkippedAttachmentsAccumulator;
  let pdfStats: PdfContentScanAccumulator;

  beforeEach(() => {
    process.env.COMPOSIO_ENVIRONMENT = 'dev';
    extractPdfTextMock.mockClear();
    service = new GmailReaderService({} as any, {} as any);
    skipStats = new SkippedAttachmentsAccumulator();
    pdfStats = new PdfContentScanAccumulator();
  });

  afterAll(() => {
    if (originalEnvironment === undefined) delete process.env.COMPOSIO_ENVIRONMENT;
    else process.env.COMPOSIO_ENVIRONMENT = originalEnvironment;
  });

  /** Runs one message through the real scan pipeline with a fake Gmail client. */
  async function scanOneMessage(
    parts: TestPart[],
    options: { subject?: string | null; snippet?: string | null; isAlreadyImported?: (content: Buffer) => Promise<boolean> } = {},
  ) {
    attachmentsGet = jest.fn(async (_account, _messageId, attachmentId: string) => {
      const index = Number(attachmentId.replace('att-', ''));
      return parts[index].content;
    });
    const provider = {
      listMessages: jest.fn().mockResolvedValue({ ids: ['msg-1'] }),
      getMessage: jest.fn().mockResolvedValue(buildMessage(parts, options.subject ?? 'Hello', options.snippet ?? 'no signal')),
      getMessageBatch: jest.fn(),
      downloadAttachment: attachmentsGet,
    } as EmailProvider;
    service = new GmailReaderService({} as any, provider);

    const results = [];
    for await (const scan of service.scanMessages(INTEGRATION, {
      skipStats,
      pdfStats,
      isAlreadyImported: options.isAlreadyImported,
    })) {
      results.push(scan);
    }
    expect(provider.listMessages).toHaveBeenCalledWith(
      expect.objectContaining({ firebaseId: 'user-1', connectedAccountId: 'ca-test', environment: 'dev' }),
      expect.any(String), expect.any(Number), undefined,
    );
    return results[0];
  }

  const skipReasons = () => skipStats.format();
  const pdfOutcomes = () => pdfStats.format();

  // --- existing metadata-based behavior, unchanged ----------------------------

  it('validates PDF readability even on a filename match', async () => {
    const pdf = await latinTextPdf('Some unrelated body copy');

    const scan = await scanOneMessage([
      { filename: 'invoice-2026-07.pdf', content: pdf },
    ]);

    expect(scan.attachments).toHaveLength(1);
    expect(scan.attachments[0].matchedBy).toBe('filename');
    expect(scan.matchedByPdfContent).toBe(0);
    expect(extractPdfTextMock).toHaveBeenCalled();
  });

  it('still imports on a subject match', async () => {
    const pdf = await latinTextPdf('Some unrelated body copy');

    const scan = await scanOneMessage(
      [{ filename: 'doc_00123.pdf', content: pdf }],
      {
        subject: 'חשבונית מס לחודש יוני',
      },
    );

    expect(scan.attachments).toHaveLength(1);
    expect(scan.attachments[0].matchedBy).toBe('subject');
    expect(extractPdfTextMock).toHaveBeenCalled();
  });

  it('still imports on a body/snippet match', async () => {
    const pdf = await latinTextPdf('Some unrelated body copy');

    const scan = await scanOneMessage(
      [{ filename: 'doc_00123.pdf', content: pdf }],
      {
        subject: 'Your monthly update',
        snippet: 'Attached is your tax invoice for June.',
      },
    );

    expect(scan.attachments).toHaveLength(1);
    expect(scan.attachments[0].matchedBy).toBe('body');
    expect(extractPdfTextMock).toHaveBeenCalled();
  });

  it('queues keyword-free JPG/JPEG/PNG for the existing AI decision', async () => {
    const scan = await scanOneMessage([
      { filename: 'photo.jpg', content: IMAGE_BYTES, mimeType: 'image/jpeg' },
      { filename: 'photo2.jpeg', content: IMAGE_BYTES, mimeType: 'image/jpeg' },
      { filename: 'photo3.png', content: IMAGE_BYTES, mimeType: 'image/png' },
    ]);

    expect(scan.attachments).toHaveLength(3);
    expect(scan.attachments.every(a => a.matchedBy === 'ai-review')).toBe(true);
    expect(scan.aiReviewQueued).toBe(3);
    expect(scan.skippedIrrelevant).toBe(0);
    expect(attachmentsGet).toHaveBeenCalledTimes(3);
    expect(extractPdfTextMock).not.toHaveBeenCalled();
    expect(skipReasons()).not.toContain(GmailSkipReason.REVIEW_REQUIRED);
  });

  it('still imports an image when the metadata names a document', async () => {
    const scan = await scanOneMessage(
      [
        {
          filename: 'receipt.jpg',
          content: IMAGE_BYTES,
          mimeType: 'image/jpeg',
        },
      ],
      { subject: 'Your receipt' },
    );

    expect(scan.attachments).toHaveLength(1);
    expect(scan.attachments[0].matchedBy).toBe('filename');
    expect(extractPdfTextMock).not.toHaveBeenCalled();
  });

  // --- new: PDF content fallback ----------------------------------------------

  it('imports a generically named PDF containing "חשבונית מס/קבלה" in its text', async () => {
    const pdf = await hebrewTextPdf('חשבונית מס/קבלה 4432 לתאריך 01/06/2026');

    const scan = await scanOneMessage(
      [{ filename: 'doc_00123.pdf', content: pdf }],
      {
        subject: 'Message from your supplier',
        snippet: 'See attached',
      },
    );

    expect(scan.attachments).toHaveLength(1);
    expect(scan.attachments[0].matchedBy).toBe('pdf-content');
    expect(scan.matchedByPdfContent).toBe(1);
    expect(pdfOutcomes()).toContain(GmailPdfScanOutcome.MATCHED);
  });

  it('imports a generically named English PDF containing "tax invoice"', async () => {
    const pdf = await latinTextPdf(
      'ACME Ltd — Tax Invoice No. 5590 — total 1,250.00',
    );

    const scan = await scanOneMessage(
      [{ filename: 'file-9981.pdf', content: pdf }],
      {
        subject: 'Your document',
        snippet: 'See attached',
      },
    );

    expect(scan.attachments).toHaveLength(1);
    expect(scan.attachments[0].matchedBy).toBe('pdf-content');
    expect(scan.matchedByPdfContent).toBe(1);
  });

  it('downloads a content-rescued attachment exactly once', async () => {
    const pdf = await latinTextPdf('ACME Ltd — Tax Invoice No. 5590');

    const scan = await scanOneMessage([
      { filename: 'file-9981.pdf', content: pdf },
    ]);

    expect(scan.attachments).toHaveLength(1);
    expect(attachmentsGet).toHaveBeenCalledTimes(1);
    // The buffer handed downstream is the one that was already downloaded.
    expect(scan.attachments[0].content.equals(pdf)).toBe(true);
  });

  it('queues readable text PDFs without accounting words for AI review', async () => {
    const pdf = await latinTextPdf(
      'Monthly newsletter — product updates and company news',
    );

    const scan = await scanOneMessage([
      { filename: 'file-9981.pdf', content: pdf },
    ]);

    expect(scan.attachments).toHaveLength(1);
    expect(scan.attachments.every(a => a.matchedBy === 'ai-review')).toBe(true);
    expect(scan.aiReviewQueued).toBe(1);
    expect(scan.skippedIrrelevant).toBe(0);
    expect(skipReasons()).not.toContain(GmailSkipReason.REVIEW_REQUIRED);
    expect(pdfOutcomes()).toContain(GmailPdfScanOutcome.NO_KEYWORD);
  });

  it('uses AI review rather than treating weak words as accounting proof', async () => {
    const pdf = await latinTextPdf(
      'Payment total amount due: 1,250. Thank you for your custom.',
    );

    const scan = await scanOneMessage(
      [{ filename: 'file-9981.pdf', content: pdf }],
      {
        subject: 'Payment total',
        snippet: 'amount due',
      },
    );

    expect(scan.attachments).toHaveLength(1);
    expect(scan.attachments.every(a => a.matchedBy === 'ai-review')).toBe(true);
    expect(scan.aiReviewQueued).toBe(1);
    expect(skipReasons()).not.toContain(GmailSkipReason.REVIEW_REQUIRED);
    expect(pdfOutcomes()).toContain(GmailPdfScanOutcome.NO_KEYWORD);
  });

  it('queues readable scanned PDFs without extractable text for AI review', async () => {
    const pdf = await scannedPdf();

    const scan = await scanOneMessage([
      { filename: 'scan_0001.pdf', content: pdf },
    ]);

    expect(scan.attachments).toHaveLength(1);
    expect(scan.attachments.every(a => a.matchedBy === 'ai-review')).toBe(true);
    expect(scan.aiReviewQueued).toBe(1);
    expect(scan.skippedIrrelevant).toBe(0);
    expect(skipReasons()).not.toContain(GmailSkipReason.REVIEW_REQUIRED);
    expect(pdfOutcomes()).toContain(GmailPdfScanOutcome.NO_TEXT);
  });

  it('a malformed PDF is contained — the rest of the message still imports', async () => {
    const broken = malformedPdf();
    const good = await latinTextPdf('unrelated');

    const scan = await scanOneMessage([
      { filename: 'file-0001.pdf', content: broken },
      { filename: 'invoice-77.pdf', content: good },
    ]);

    expect(scan.failed).toBe(false);
    expect(scan.attachments).toHaveLength(1);
    expect(scan.attachments[0].filename).toBe('invoice-77.pdf');
    expect(pdfOutcomes()).toContain(GmailPdfScanOutcome.FAILED);
    expect(skipReasons()).toContain(GmailSkipReason.REVIEW_REQUIRED);
  });

  // --- technical skips still win, and short-circuit before extraction ----------

  it('never extracts text from an unsupported file type', async () => {
    const scan = await scanOneMessage([
      { filename: 'report.docx', content: Buffer.alloc(60 * 1024, 0x41) },
    ]);

    expect(scan.attachments).toHaveLength(0);
    expect(attachmentsGet).not.toHaveBeenCalled();
    expect(extractPdfTextMock).not.toHaveBeenCalled();
    expect(skipReasons()).toContain(GmailSkipReason.UNSUPPORTED_EXTENSION);
  });

  it('never extracts text from an inline or signature asset', async () => {
    const signature = await latinTextPdf(
      'Tax Invoice — this must never be reached',
    );

    const scan = await scanOneMessage([
      { filename: 'signature.pdf', content: signature },
      {
        filename: 'image001.png',
        content: IMAGE_BYTES,
        mimeType: 'image/png',
        inline: true,
      },
    ]);

    expect(scan.attachments).toHaveLength(0);
    expect(attachmentsGet).not.toHaveBeenCalled();
    expect(extractPdfTextMock).not.toHaveBeenCalled();
    expect(skipReasons()).toContain(GmailSkipReason.ASSET_FILENAME);
    expect(skipReasons()).toContain(GmailSkipReason.INLINE_ASSET);
  });

  it('filters embedded assets during durable discovery without dropping a generic image attachment', async () => {
    const message = { ...buildMessage([
      { filename: 'image001.png', content: IMAGE_BYTES, inline: true },
      { filename: 'image002.png', content: IMAGE_BYTES },
      { filename: 'logo.png', content: IMAGE_BYTES },
      { filename: 'tiny.png', content: Buffer.alloc(120) },
      { filename: '', mimeType: 'application/pdf', content: Buffer.alloc(512) },
    ], 'Hello', null), id: 'msg-1' };
    const downloadAttachment = jest.fn();
    const reader = new GmailReaderService({} as any, { downloadAttachment } as unknown as EmailProvider);

    const parts = await reader.durableParts(INTEGRATION, message.id, message as any, 'attachments');

    expect(parts.map(({ filename, skip }) => [filename, skip])).toEqual([
      ['image001.png', GmailSkipReason.INLINE_ASSET],
      ['image002.png', undefined],
      ['logo.png', GmailSkipReason.ASSET_FILENAME],
      ['tiny.png', GmailSkipReason.IMAGE_TOO_SMALL],
      ['attachment-root.4.pdf', undefined],
    ]);
    expect(downloadAttachment).not.toHaveBeenCalled();
  });

  it('never extracts text from a PDF below the minimum size', async () => {
    const scan = await scanOneMessage([
      { filename: 'file-0001.pdf', content: Buffer.from('%PDF-1.4 tiny') },
    ]);

    expect(scan.attachments).toHaveLength(0);
    expect(extractPdfTextMock).not.toHaveBeenCalled();
    expect(skipReasons()).toContain(GmailSkipReason.PDF_TOO_SMALL);
  });

  it('never extracts text from a payload that is not really a PDF', async () => {
    const scan = await scanOneMessage([
      { filename: 'file-0001.pdf', content: Buffer.alloc(40 * 1024, 0x41) },
    ]);

    expect(scan.attachments).toHaveLength(0);
    expect(extractPdfTextMock).not.toHaveBeenCalled();
    expect(skipReasons()).toContain(GmailSkipReason.PDF_INVALID);
  });

  it('queues an ambiguous readable PDF for a single downstream AI pass only when opted in', async () => {
    process.env.GMAIL_AI_REVIEW_ENABLED = 'true';
    try {
      const scan = await scanOneMessage([{ filename: 'scan.pdf', content: await scannedPdf() }]);
      expect(scan.attachments).toHaveLength(1);
      expect(scan.attachments[0].matchedBy).toBe('ai-review');
      expect(scan.aiReviewQueued).toBe(1);
      expect(scan.reviewRequired).toBe(0);
    } finally { delete process.env.GMAIL_AI_REVIEW_ENABLED; }
  });
  it('retains a password PDF even when its filename says invoice', async () => {
    extractPdfTextMock.mockResolvedValueOnce({ outcome: 'PASSWORD_REQUIRED', text: '' });
    const scan = await scanOneMessage([{ filename: 'invoice.pdf', content: await latinTextPdf('Invoice') }]);
    expect(scan.attachments).toHaveLength(1);
    expect(scan.attachments[0].matchedBy).toBe('password-required');
    expect(scan.aiReviewQueued).toBe(0);
    expect(scan.reviewRequired).toBe(0);
  });
  it('accepts a small image with a strong accounting signal', async () => {
    const scan = await scanOneMessage([{ filename: 'invoice.png', content: Buffer.alloc(2048) }]);
    expect(scan.attachments).toHaveLength(1);
    expect(scan.attachments[0].matchedBy).toBe('filename');
  });

  it('bounds new ambiguous files while allowing already-imported files past the budget', async () => {
    process.env.GMAIL_AI_REVIEW_ENABLED = 'true';
    try {
      const pdf = await scannedPdf();
      const known = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false);
      const scan = await scanOneMessage(Array.from({ length: 12 }, (_, index) => ({ filename: 'scan-' + index + '.pdf', content: pdf })), { isAlreadyImported: known });
      expect(scan.attachments).toHaveLength(12);
      expect(scan.aiReviewQueued).toBe(10);
      expect(scan.reviewRequired).toBe(0);
    } finally { delete process.env.GMAIL_AI_REVIEW_ENABLED; }
  });
});
