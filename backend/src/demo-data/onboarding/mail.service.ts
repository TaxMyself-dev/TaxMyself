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
import { waitingOnboardingFixture } from './registration.fixture';
import { syntheticReceiptPdf } from './receipt-pdf';

@Injectable()
export class OnboardingDemoMail {
  constructor(private readonly connections: OnboardingDemoConnections) {}
  async collect(
    request: AuthenticatedRequest,
    id: string,
    body: { from: string; to: string; outcome: string },
  ) {
    validateRange(body?.from, body?.to);
    if (!['running', 'completed', 'empty', 'failed'].includes(body.outcome))
      throw new BadRequestException('INVALID_DEMO_COLLECTION_OUTCOME');
    return this.connections.withOwner(request, async (m, root, user) => {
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
        const documents = waitingOnboardingFixture(
          root.fixture_key,
        ).documents.filter(
          (d) => d.documentDate >= body.from && d.documentDate <= body.to,
        );
        payload.documents = [];
        for (const document of documents) {
          const bytes = await syntheticReceiptPdf(document);
          const md5 = createHash('md5').update(bytes).digest('hex');
          const driveFileId = `synthetic-onboarding:${root.owner_uid}:${root.generation}:${document.fixtureId}`;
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
              supplier: document.description.split(' — מסמך')[0],
              date: document.documentDate,
              invoiceNumber: document.fixtureId,
              amount: document.amount.toFixed(2),
              currency: document.currency,
              description: document.description,
              vat: null,
              amountBeforeVat: null,
              category: null,
              subCategory: null,
              status: ExtractedDocStatus.PENDING_REVIEW,
              documentType: ExtractedDocumentType.RECEIPT,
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
        if (!documents.length) payload.imported = 'empty';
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
  async document(request: AuthenticatedRequest, fixtureId: string) {
    return this.connections.withOwner(request, async (m, root, user) => {
      const fixture = waitingOnboardingFixture(root.fixture_key).documents.find(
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
