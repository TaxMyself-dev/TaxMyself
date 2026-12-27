import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { AuthenticatedRequest } from 'src/interfaces/authenticated-request.interface';
import {
  ExtractedDocument,
  ExtractedDocStatus,
  ExtractedDocumentType,
} from 'src/documents/extracted-document.entity';
import { RecordSource, DocumentKind } from 'src/enum';
import {
  OnboardingDemoConnections,
  decodeDemoPayload,
} from './connection.service';
import { DemoAttempt, validateRange } from './connection.domain';
import { batch, retiredReceipts, webinar } from './webinar-scenario';
import { fileKey, webinarLinks } from './webinar-links';
import { syntheticReceiptPdf } from './receipt-pdf';

@Injectable()
export class OnboardingDemoMail {
  constructor(private readonly connections: OnboardingDemoConnections) {}
  async collect(
    request: AuthenticatedRequest,
    id: string,
    input: { from?: string; to?: string; outcome?: string } = {},
  ) {
    return this.connections.withOwner(request, async (m, root, user) => {
      const scenario = webinar(root);
      const body = {
        from: input?.from ?? scenario.from,
        to: input?.to ?? scenario.to,
        outcome: input?.outcome ?? 'completed',
      };
      validateRange(body.from, body.to);
      if (!['running', 'completed', 'empty', 'failed'].includes(body.outcome))
        throw new BadRequestException('INVALID_DEMO_COLLECTION_OUTCOME');
      const row = await this.connections.attempt(m, root, id),
        payload: DemoAttempt = decodeDemoPayload(row);
      if (payload.provider === 'bank' || payload.authorization !== 'verified')
        throw new ConflictException('MAILBOX_NOT_CONNECTED');
      const [mailbox] = await m.query(
        'SELECT * FROM demo_connection_attempt WHERE id=? AND owner_uid=? AND generation=?',
        [
          this.connections.mailboxId(root, payload),
          root.owner_uid,
          root.generation,
        ],
      );
      if (!mailbox) throw new ConflictException('SYNTHETIC_MAILBOX_NOT_FOUND');
      if (payload.imported === 'completed' || payload.imported === 'empty')
        return this.connections.view(row);
      const mailboxState: DemoAttempt = decodeDemoPayload(mailbox);
      if (
        mailboxState.imported === 'running' &&
        (mailboxState.from !== body.from || mailboxState.to !== body.to)
      )
        throw new ConflictException('DEMO_COLLECTION_RUNNING');
      if (
        payload.imported === 'running' &&
        (payload.from !== body.from || payload.to !== body.to)
      )
        throw new ConflictException('DEMO_COLLECTION_RUNNING');
      payload.from = body.from;
      payload.to = body.to;
      payload.imported = body.outcome as DemoAttempt['imported'];
      if (payload.imported === 'completed') {
        const documents = scenario.documents.filter(
          (d) => d.documentDate >= body.from && d.documentDate <= body.to,
        );
        const offset = payload.progress?.completed ?? 0;
        payload.progress = batch(documents.length, offset, 4);
        payload.documents ??= [];
        for (const document of documents.slice(
          offset,
          payload.progress.completed,
        )) {
          const bytes = await syntheticReceiptPdf(document);
          const md5 = createHash('md5').update(bytes).digest('hex');
          const driveFileId = fileKey(root, document.fixtureId);
          const existing = await m.findOne(ExtractedDocument, {
            where: {
              userId: user.index,
              businessNumber: root.business_number,
              driveFileMd5: md5,
            },
          });
          if (existing) {
            payload.documents.push(existing.id);
            continue;
          }
          const saved = await m.save(
            ExtractedDocument,
            m.create(ExtractedDocument, {
              userId: user.index,
              businessNumber: root.business_number,
              driveFileId,
              driveFileMd5: md5,
              driveFileName: `${document.fixtureId}-DEMO-ONLY.pdf`,
              subIndex: 0,
              month: document.documentDate.slice(0, 7),
              supplier: document.supplier,
              date: document.documentDate,
              invoiceNumber: document.fixtureId,
              amount: document.amount.toFixed(2),
              currency: document.currency,
              description: document.description,
              ...document.breakdown,
              category: null,
              subCategory: null,
              status: ExtractedDocStatus.PENDING_REVIEW,
              documentType: document.paymentFixtureId
                ? ExtractedDocumentType.TAX_INVOICE_RECEIPT
                : ExtractedDocumentType.INVOICE,
              documentKind: DocumentKind.EXPENSE_INVOICE,
              source: RecordSource.EMAIL,
              rawResponse: JSON.stringify({
                synthetic: true,
                fixtureId: document.fixtureId,
                pipeline: 'synthetic-extraction; NO provider or OCR calls',
                previewPath: `/demo-data/onboarding/documents/${document.fixtureId}/pdf`,
              }),
              confirmedExpenseId: null,
              matchedTransactionId: null,
              uploadDate: new Date(),
            }),
          );
          payload.documents.push(saved.id);
        }
        const linked = await webinarLinks(m, root, user.index, {
          automatic: true,
        });
        const visible = linked.documents.filter((d) =>
          documents
            .slice(0, payload.progress.completed)
            .some((f) => f.fixtureId === d.id),
        );
        payload.progress.matched = visible.filter((d) => d.matched).length;
        payload.progress.review = visible.length - payload.progress.matched;
        payload.imported = !documents.length
          ? 'empty'
          : payload.progress.completed < documents.length
          ? 'running'
          : 'completed';
      }
      await this.connections.save(m, row, payload);
      await m.query(
        'UPDATE demo_connection_attempt SET payload=? WHERE id=? AND owner_uid=? AND generation=?',
        [
          JSON.stringify(payload),
          this.connections.mailboxId(root, payload),
          root.owner_uid,
          root.generation,
        ],
      );
      return this.connections.view({ ...row, payload });
    });
  }
  list(request: AuthenticatedRequest) {
    return this.connections.withOwner(request, (m, root, user) =>
      webinarLinks(m, root, user.index),
    );
  }
  match(
    request: AuthenticatedRequest,
    document: string,
    body: { generation: number; externalId: string },
  ) {
    return this.connections.withOwner(request, (m, root, user) => {
      if (
        body?.generation !== root.generation ||
        typeof body.externalId !== 'string' ||
        !document
      )
        throw new ConflictException('STALE_DEMO_EVENT');
      return webinarLinks(m, root, user.index, {
        document,
        externalId: body.externalId,
      });
    });
  }
  async document(request: AuthenticatedRequest, fixtureId: string) {
    return this.connections.withOwner(request, async (m, root, user) => {
      const scenario = webinar(root);
      const fixture = [...scenario.documents, ...retiredReceipts(root, scenario.payments)].find(
        (d) => d.fixtureId === fixtureId,
      );
      if (!fixture) throw new BadRequestException('UNKNOWN_DEMO_DOCUMENT');
      const visible = await m.findOne(ExtractedDocument, {
        where: {
          userId: user.index,
          driveFileId: `synthetic-onboarding:${root.owner_uid}:${root.generation}:${fixtureId}`,
        },
      });
      if (!visible)
        throw new BadRequestException('DEMO_DOCUMENT_NOT_COLLECTED');
      return syntheticReceiptPdf(fixture);
    });
  }
}
