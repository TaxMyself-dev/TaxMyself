import { ConflictException } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import {
  ExtractedDocument,
  ExtractedDocStatus,
} from 'src/documents/extracted-document.entity';
import { FullTransactionCache } from 'src/transactions/full-transaction-cache.entity';
import { SlimTransaction } from 'src/transactions/slim-transaction.entity';
import type { DemoRecord } from './connection.service';
import { webinar } from './webinar-scenario';
import { matchesWebinarMerchant } from './webinar-merchants';

export function fileKey(root: DemoRecord, id: string) {
  return `synthetic-onboarding:${root.owner_uid}:${root.generation}:${id}`;
}

// Caller holds the owner lock. Read only actual, imported rows. Never expose
// a dormant candidate (including in the mail-first / partial-bank case).
export async function webinarLinks(
  m: EntityManager,
  root: DemoRecord,
  userId: number,
  action?: { automatic?: boolean; document?: string; externalId?: string },
) {
  const scenario = webinar(root);
  const owner = { userId: root.owner_uid };
  const businessNumber = root.business_number;
  const lock = { mode: 'pessimistic_write' as const };
  const docs = await m.find(ExtractedDocument, {
    where: {
      userId,
      businessNumber,
      driveFileId: In(
        scenario.documents.map((d) => fileKey(root, d.fixtureId)),
      ),
    },
    ...(action ? { lock } : {}),
  });
  const ids = docs.flatMap(
    (d) =>
      scenario.documents.find((f) => f.fixtureId === d.invoiceNumber)
        ?.candidates ?? [],
  );
  const cache = ids.length
    ? await m.find(FullTransactionCache, {
        where: { ...owner, externalTransactionId: In(ids) },
        ...(action ? { lock } : {}),
      })
    : [];
  const slims = ids.length
    ? await m.find(SlimTransaction, {
        where: { ...owner, externalTransactionId: In(ids) },
        ...(action ? { lock } : {}),
      })
    : [];
  const documents = [];
  let accepted = false;
  for (const f of scenario.documents) {
    const doc = docs.find((d) => d.driveFileId === fileKey(root, f.fixtureId));
    if (!doc || doc.deletedAt) continue;
    const candidates = cache.filter(
      (t) =>
        f.candidates.includes(t.externalTransactionId) &&
        (!t.businessNumber || t.businessNumber === businessNumber) &&
        !t.isLocked &&
        !t.confirmed &&
        matchesWebinarMerchant(t.externalTransactionId, f.supplier, t.merchantName) &&
        matchesWebinarMerchant(t.externalTransactionId, f.supplier, doc.supplier) &&
        Number(t.amount) === -Number(doc.amount) &&
        !slims.some(
          (s) =>
            s.externalTransactionId === t.externalTransactionId &&
            (s.isRejected ||
              s.isLocked ||
              s.reviewDisposition ||
              s.confirmed ||
              s.privateOverride ||
              s.hasPhysicalDocument ||
              (s.businessNumber && s.businessNumber !== businessNumber) ||
              (s.matchedDocumentId && s.matchedDocumentId !== doc.id)),
        ),
    );
    const manual = action?.document === f.fixtureId;
    const target = manual
      ? action.externalId
      : action?.automatic && f.automatic
      ? f.paymentFixtureId
      : null;
    const t = candidates.find((c) => c.externalTransactionId === target);
    let matched =
      slims.find((s) => s.id === doc.matchedTransactionId)
        ?.externalTransactionId ?? null;
    if (manual && matched === target && matched) accepted = true;
    if (
      t &&
      !doc.matchedTransactionId &&
      !doc.confirmedExpenseId &&
      doc.status === ExtractedDocStatus.PENDING_REVIEW
    ) {
      const slim =
        slims.find((s) => s.externalTransactionId === target) ??
        (await m.save(
          SlimTransaction,
          m.create(SlimTransaction, {
            ...owner,
            externalTransactionId: target,
            sourceRecordId: t.sourceRecordId,
            billId: t.billId,
            businessNumber,
            classificationType: null,
            classificationSource: null,
            category: '',
            subCategory: '',
          }),
        ));
      await m.update(
        SlimTransaction,
        { id: slim.id, ...owner },
        { matchedDocumentId: doc.id },
      );
      await m.update(
        ExtractedDocument,
        { id: doc.id, userId, businessNumber },
        {
          matchedTransactionId: slim.id,
          matchStatus: manual ? 'manual_link' : 'matched',
        },
      );
      matched = target;
      if (manual) accepted = true;
    }
    documents.push({
      id: f.fixtureId,
      date: f.documentDate,
      supplier: doc.supplier,
      amount: Number(doc.amount),
      matched,
      status: matched
        ? 'matched'
        : !f.candidates.length
        ? 'unpaid'
        : candidates.length
        ? 'review'
        : 'waiting',
      candidates: candidates.map((c) => ({
        id: c.externalTransactionId,
        date: scenario.payments.find(
          (p) => p.fixtureId === c.externalTransactionId,
        ).transactionDate,
        amount: Number(c.amount),
        merchant: c.merchantName,
      })),
    });
  }
  if (action?.document && !accepted)
    throw new ConflictException('DEMO_MATCH_NOT_AVAILABLE');
  return { generation: root.generation, documents };
}
