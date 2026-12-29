import { ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { ExtractedDocument, ExtractedDocStatus, ExtractedDocumentType } from '../documents/extracted-document.entity';
import { EmailRoutingDecision } from '../email-intake/email-routing.policy';
import { DocumentKind } from '../enum';
import { Expense } from '../expenses/expenses.entity';
import { Bill } from '../transactions/bill.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { HomeFileMove } from './home-beta.move';

const lock = { mode: 'pessimistic_write' } as const;

/** Resolve the same precedence as the Home payment projection, under the payment lock. */
export async function paymentBusiness(manager: EntityManager, uid: string, slim: SlimTransaction | null, cache: FullTransactionCache) {
  const business = slim?.businessNumber ?? cache.businessNumber;
  if (business || !cache.billId) return business;
  const bill = await manager.findOne(Bill, { where: { id: cache.billId, userId: uid }, lock });
  if (!bill) throw new ConflictException();
  return bill.businessNumber;
}

/** Run in the link transaction only. The caller compensates Drive on any rollback, including a failed commit. */
export async function transferIntakeEvidence(
  manager: EntityManager, move: HomeFileMove, uid: string, current: ExtractedDocument,
  target: string, transactionId: number,
) {
  const source = current.businessNumber;
  const scope = { userId: current.userId, businessNumber: source };
  const docs = [current];
  if (current.pairedWithDocumentId || current.documentType === ExtractedDocumentType.INVOICE_RECEIPT_PAIR) {
    if (!current.pairedWithDocumentId || current.documentType !== ExtractedDocumentType.INVOICE_RECEIPT_PAIR)
      throw new ConflictException();
    const partner = await manager.findOne(ExtractedDocument, {
      where: { ...scope, id: current.pairedWithDocumentId }, lock,
    });
    if (!partner || partner.status !== ExtractedDocStatus.PAIRED ||
        partner.documentType !== ExtractedDocumentType.INVOICE || partner.pairedWithDocumentId !== current.id)
      throw new ConflictException();
    docs.push(partner);
  }
  for (const doc of docs) {
    if (doc.deletedAt || doc.confirmedExpenseId || doc.matchedTransactionId || doc.matchStatus ||
        doc.vatReportingDate || doc.documentKind !== DocumentKind.EXPENSE_INVOICE ||
        await manager.findOne(Expense, { where: { userId: uid, sourceDocumentId: doc.id }, lock }))
      throw new ConflictException();
    // Explicit per-document choices belong to their original business catalog.
    const overrides = await manager.query(
      "SELECT 1 FROM home_beta_item_override WHERE owner_uid=? AND business_number=? AND item_type='document' AND item_id=? FOR UPDATE",
      [uid, source, doc.id],
    );
    if (overrides.length) throw new ConflictException();
  }

  await move.move(manager, uid, current.userId, source, target, docs);
  const movedAt = new Date().toISOString();
  for (const doc of docs) {
    const routing: EmailRoutingDecision = {
      version: 'recipient-v1', source: 'TRANSACTION', initialBusiness: source,
      finalBusiness: target, decidedAt: movedAt, movedAt, transactionId,
      ...(doc.emailRouting ? { previous: doc.emailRouting } : {}),
    };
    const saved = await manager.update(ExtractedDocument, { ...scope, id: doc.id }, {
      businessNumber: target, emailRouting: routing,
      // An OCR catalog stamp in A must not select a private or foreign subcategory in B.
      subCategoryId: null,
    });
    if (saved.affected !== 1) throw new ConflictException();
  }
}
