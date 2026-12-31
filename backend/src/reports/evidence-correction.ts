import { Between, EntityManager, IsNull } from 'typeorm';
import { DocumentKind } from '../enum';
import { ExtractedDocument as Doc, ExtractedDocStatus as Status } from '../documents/extracted-document.entity';
import { FullTransactionCache as Cache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction as Slim } from '../transactions/slim-transaction.entity';
import { Proposal } from './evidence-delta';
import { assessEvidence, decideEvidence, evidenceFit, maxEvidenceDays, NameScore } from './evidence-rank';
import { availableForMatch, evidenceIdentity, protectedExpense } from './evidence-payment';
import { paymentBusiness } from './intake-transfer';
import { appendLinkEvent, hasUnresolvedUnlink } from './link-history';
import { recordDecision } from './evidence-decisions';

const lock = { mode: 'pessimistic_write' } as const;
const open = {
  status: Status.PENDING_REVIEW,
  documentKind: DocumentKind.EXPENSE_INVOICE,
  deletedAt: IsNull(),
  confirmedExpenseId: IsNull(),
};

function editable(doc: Doc, user: number, business: string) {
  return (
    doc &&
    doc.userId === user &&
    business &&
    doc.businessNumber === business &&
    !doc.deletedAt &&
    !doc.confirmedExpenseId &&
    doc.status === open.status &&
    doc.documentKind === open.documentKind &&
    !doc.pairedWithDocumentId &&
    doc.documentType !== 'invoice_receipt_pair'
  );
}

// Conservative veto: even another already-linked payment or document can
// indicate a repeated purchase. Only read the local price/date neighborhood.
async function unambiguous(m: EntityManager, doc: Doc, c: Cache, score: NameScore) {
  const fit = assessEvidence(doc, c, score);
  const radius = maxEvidenceDays * 86400000;
  const date = new Date(doc.date).getTime();
  const range = Between(new Date(date - radius), new Date(date + radius));
  const amount = Number(doc.amount);
  const base = { userId: c.userId, isLocked: false, confirmed: false };
  const charges = await m.find(Cache, {
    where: [
      { ...base, transactionDate: range, amount: Between(-amount - 1, -amount + 1) },
      { ...base, transactionDate: range, originalAmount: amount },
      { ...base, purchaseDate: range, originalAmount: amount },
      { ...base, transactionDate: range, originalAmount: -amount },
      { ...base, purchaseDate: range, originalAmount: -amount },
    ],
    lock,
  });
  const purchase = new Date(c.installmentCount > 1 ? c.purchaseDate : c.transactionDate).getTime();
  const from = new Date(purchase - radius).toISOString().slice(0, 10);
  const to = new Date(purchase + radius).toISOString().slice(0, 10);
  const docs = await m.find(Doc, {
    where: {
      ...open,
      userId: doc.userId,
      businessNumber: doc.businessNumber,
      date: Between(from, to),
      amount: Between(String(amount - 1), String(amount + 1)),
    },
    lock,
  });
  const rivals = [
    ...charges
      .filter(
        (x) =>
          x.externalTransactionId !== c.externalTransactionId &&
          (!x.businessNumber || x.businessNumber === doc.businessNumber),
      )
      .map((x) => assessEvidence(doc, x, score)),
    ...docs.filter((x) => x.id !== doc.id).map((x) => assessEvidence(x, c, score)),
  ].filter(Boolean);
  return decideEvidence(fit, rivals);
}

// Called inside one DB transaction. Never detach first and try to rematch later.
export async function correctEvidence(
  m: EntityManager,
  owner: string,
  user: number,
  p: Proposal,
  score: NameScore,
) {
  if (!!p.oldDocument === !!p.oldPayment) return false;
  const identity = { userId: owner, externalTransactionId: p.externalId };
  const next = await m.findOne(Slim, { where: identity, lock });
  const old = p.oldPayment ? await m.findOne(Slim, { where: { userId: owner, id: p.oldPayment }, lock }) : next;
  if (
    !old ||
    old.userId !== owner ||
    !old.businessNumber ||
    old.matchedDocumentId !== (p.oldDocument || p.documentId) ||
    (p.oldPayment && next?.matchedDocumentId) ||
    (p.oldPayment && old.id !== p.oldPayment)
  )
    return false;
  const business = old.businessNumber;
  const doc = await m.findOne(Doc, { where: { userId: user, businessNumber: business, id: p.documentId }, lock });
  const prior = p.oldDocument
    ? await m.findOne(Doc, { where: { userId: user, businessNumber: business, id: p.oldDocument }, lock })
    : doc;
  if (
    !editable(doc, user, business) ||
    !editable(prior, user, business) ||
    prior.matchStatus !== 'matched' ||
    prior.matchedTransactionId !== old.id ||
    (p.oldDocument && (doc.matchedTransactionId || doc.matchStatus))
  )
    return false;
  const charge = await m.findOne(Cache, { where: identity, lock });
  const before = p.oldPayment
    ? await m.findOne(Cache, { where: { userId: owner, externalTransactionId: old.externalTransactionId }, lock })
    : charge;
  if (
    !charge ||
    !before ||
    charge.userId !== owner ||
    before.userId !== owner ||
    charge.externalTransactionId !== p.externalId ||
    before.externalTransactionId !== old.externalTransactionId ||
    (next && (next.userId !== owner || next.externalTransactionId !== p.externalId)) ||
    !availableForMatch(before, { ...old, matchedDocumentId: null }) ||
    !availableForMatch(charge, next && { ...next, matchedDocumentId: null }) ||
    (charge.businessNumber && charge.businessNumber !== business) ||
    (before.businessNumber && before.businessNumber !== business)
  )
    return false;
  const target = await paymentBusiness(m, owner, next, charge);
  if (target && target !== business) return false;
  const fit = assessEvidence(doc, charge, score);
  const prev = assessEvidence(prior, before, score);
  const exact = evidenceFit(doc, charge);
  // Require a new strong supplier signal, not just a few points for a closer date.
  if (
    !fit?.auto ||
    !fit.supplierKey ||
    !prev ||
    prev.supplierKey ||
    exact.converted ||
    exact.gap ||
    fit.score - prev.score < 100000 ||
    score(business, prior.supplier, before.merchantName, { supplierId: prior.supplierId }) >= 2
  )
    return false;
  const keys = [owner, business, old.id, prior.id];
  const [decision] = await m.query(
    'SELECT decision FROM evidence_decisions WHERE owner_uid=? AND business_number=? AND transaction_id=? AND document_id=? FOR UPDATE',
    keys,
  );
  const [event] = await m.query(
    'SELECT action FROM evidence_link_events WHERE owner_uid=? AND business_number=? AND transaction_id=? AND document_id=? ORDER BY id DESC LIMIT 1 FOR UPDATE',
    keys,
  );
  if (decision?.decision !== 'auto' || event?.action !== 'auto') return false;
  if (
    next &&
    ((await hasUnresolvedUnlink(m, owner, next.id, doc.id)) ||
      (
        await m.query(
          'SELECT decision FROM evidence_decisions WHERE owner_uid=? AND business_number=? AND transaction_id=? AND document_id=? FOR UPDATE',
          [owner, business, next.id, doc.id],
        )
      )[0]?.decision === 'dismiss')
  )
    return false;
  if (
    (
      await m.query(
        "SELECT 1 FROM document_processing_jobs WHERE owner=? AND business=? AND drive_file_id IN (?) AND purpose='TRANSACTION_LINK' AND state IN ('RESULT_SAVED','COMPLETING') LIMIT 1 FOR UPDATE",
        [owner, business, [prior.driveFileId, doc.driveFileId]],
      )
    ).length
  )
    return false;
  if (
    (await protectedExpense(m, owner, old.externalTransactionId, business, prior.id, doc.id)) ||
    (p.oldPayment && (await protectedExpense(m, owner, p.externalId, business, doc.id))) ||
    !(await unambiguous(m, doc, charge, score))
  )
    return false;

  const linked = next ?? (await m.save(Slim, evidenceIdentity(charge, business)));
  const reason = 'תיקון שיוך אוטומטי · ' + fit.reason + ' · פער ימים ' + fit.days;
  await recordDecision(m, owner, business, linked.id, doc.id, 'auto', reason);
  await appendLinkEvent(m, {
    owner,
    business,
    transactionId: linked.id,
    documentId: doc.id,
    action: 'auto',
    previous: old.id + ':' + prior.id,
    score: fit.score,
    reason,
    doc,
    charge,
  });
  if (p.oldPayment) await m.update(Slim, old.id, { matchedDocumentId: null });
  else await m.update(Doc, prior.id, { matchedTransactionId: null, matchStatus: null });
  await m.update(Slim, linked.id, {
    matchedDocumentId: doc.id,
    ...(!linked.businessNumber ? { businessNumber: business } : {}),
  });
  await m.update(Doc, doc.id, { matchedTransactionId: linked.id, matchStatus: 'matched' });
  return true;
}
