import { MatchFeedback, requireFeedback } from './match-feedback';
import { appendLinkEvent } from './link-history';
import { ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { ExtractedDocument as Doc, ExtractedDocStatus as Status, ExtractedDocumentType as Type } from '../documents/extracted-document.entity';
import { DocumentKind } from '../enum';
import { availableForMatch, evidenceIdentity, protectedExpense } from './evidence-payment';
import { paymentBusiness } from './intake-transfer';
import { sharedInvoices } from '../transactions/installment-evidence';
import { SubCategory } from '../bookkeeping/sub-category.entity';
import { SlimTransaction as Slim } from '../transactions/slim-transaction.entity';
import { FullTransactionCache as Cache } from '../transactions/full-transaction-cache.entity';
import { assessEvidence, maxEvidenceDays, NameScore } from './evidence-rank';
import { loadMerchantScorer } from './merchant-score';
import { dismissedPairs, pairKey, recordDecision } from './evidence-decisions';
import type { HomePayment, summarizeHome } from './home-beta.model';

const types = [Type.INVOICE, Type.RECEIPT, Type.TAX_INVOICE_RECEIPT, Type.INVOICE_RECEIPT_PAIR];
const day = (date: Date | string) => new Date(date).toISOString().slice(0,10);
type Row = ReturnType<typeof summarizeHome>['rows'][number];
export interface RecommendationAction extends MatchFeedback {
  businessNumber: string;
  transactionId?: number;
  externalTransactionId?: string;
  documentId: number;
  token: string;
  decision: 'accept' | 'dismiss';
}

export function recommendation(doc: Doc, payment: HomePayment, business: string, scorer: NameScore) {
  const s = payment.slim;
  if (!availableForMatch(payment,s) || (s?.businessNumber ?? payment.businessNumber ?? payment.homeBill?.businessNumber) !== business ||
      doc.businessNumber !== business || doc.documentKind !== DocumentKind.EXPENSE_INVOICE ||
      !types.includes(doc.documentType) || doc.status !== Status.PENDING_REVIEW || !doc.driveFileId ||
      doc.deletedAt || doc.matchedTransactionId || doc.confirmedExpenseId || doc.matchStatus) return null;
  if ((doc.documentType === Type.INVOICE_RECEIPT_PAIR) !== !!doc.pairedWithDocumentId) return null;
  const fit = assessEvidence(doc, payment, scorer, business);
  if (!fit) return null;
  const token = createHash('sha256').update(JSON.stringify([
    payment.userId, business, s?.id, payment.externalTransactionId, payment.merchantName,
    day(payment.transactionDate), payment.amount, payment.currency, payment.originalAmount, payment.originalCurrency,
    payment.purchaseDate && day(payment.purchaseDate), payment.installmentNumber, payment.installmentCount,
    doc.id, doc.driveFileId, doc.pairedWithDocumentId, doc.documentType, doc.supplier, doc.supplierId,
    doc.date, doc.amount, doc.currency, doc.updatedAt, fit.score,
  ])).digest('hex');
  return { score: fit.score, item: { documentId: doc.id,
    ...(doc.pairedWithDocumentId ? {invoiceId: doc.pairedWithDocumentId} : {}), supplier: doc.supplier || 'מסמך ללא שם ספק',
    amount: Number(doc.amount), currency: doc.currency || 'ILS', date: day(doc.date), days: fit.days,
    reason: fit.reason + (fit.days === 0 ? ' · באותו יום' : fit.days === 1 ? ' · פער של יום אחד' : ' · פער של ' + fit.days + ' ימים'), hasFile: true, token } };
}

// Do not expand the report/export scope or post expenses while reading Home.
export async function withRecommendations(db: DataSource, uid: string, owner: number, business: string,
  rows: Row[], payments: HomePayment[]) {
  const byId = new Map(payments.map(p => [p.externalTransactionId, p]));
  const missing = rows.filter(r => r.editable && r.evidence === 'missing' &&
    r.canAttachDocument).map(r => byId.get(r.id)).filter(Boolean);
  if (!missing.length) return rows;
  const times = missing.map(p => new Date(p.installmentNumber === 1 && p.purchaseDate || p.transactionDate).getTime());
  const window = maxEvidenceDays * 86400000;
  const documents = await db.getRepository(Doc).createQueryBuilder('d')
    .leftJoin(Doc, 'invoice', 'invoice.id=d.pairedWithDocumentId AND invoice.userId=d.userId AND invoice.businessNumber=d.businessNumber')
    .leftJoin(SubCategory, 'sub', 'sub.id=d.subCategoryId')
    .select(['d.id','d.businessNumber','d.documentKind','d.documentType','d.status','d.driveFileId','d.pairedWithDocumentId',
      'd.supplier','d.supplierId','d.date','d.amount','d.currency','d.ilsAmount','d.updatedAt'])
    .where({userId: owner, businessNumber: business, status: Status.PENDING_REVIEW, documentKind: DocumentKind.EXPENSE_INVOICE,
      deletedAt: IsNull(), matchedTransactionId: IsNull(), confirmedExpenseId: IsNull(), matchStatus: IsNull()})
    .andWhere(`(d.pairedWithDocumentId IS NULL OR (invoice.pairedWithDocumentId=d.id AND invoice.status=:paired
      AND invoice.documentType=:invoiceType AND invoice.documentKind=d.documentKind AND invoice.deletedAt IS NULL
      AND invoice.driveFileId <> '' AND invoice.confirmedExpenseId IS NULL AND invoice.matchedTransactionId IS NULL))`,
      {paired:Status.PAIRED, invoiceType:Type.INVOICE})
    .andWhere('(sub.isPrivate IS NULL OR sub.isPrivate=false)')
    .andWhere('d.date BETWEEN :start AND :end', {start:day(new Date(Math.min(...times)-window)),end:day(new Date(Math.max(...times)+window))})
    .getMany();
  if (!documents.length) return rows;
  const [scorer, dismissed] = await Promise.all([loadMerchantScorer(db,uid), dismissedPairs(db,uid,documents.map(d=>d.id), documents)]);
  const suggestions = new Map(missing.map(p => [p.externalTransactionId, documents
    .filter(d => !p.slim || !dismissed.has(pairKey(p.slim.id,d.id)))
    .map(d => recommendation(d,p,business,scorer)).filter(Boolean)
    .sort((a,b) => b.score-a.score || a.item.documentId-b.item.documentId).map(r => r.item)]));
  return rows.map(row => suggestions.get(row.id)?.length ? {...row,recommendations:suggestions.get(row.id)} : row);
}

function stale(): never { throw new ConflictException('המסמך או התנועה השתנו. יש לרענן את הנתונים'); }
export async function decideRecommendation(manager: EntityManager, uid: string, owner: number, body: RecommendationAction) {
  const {businessNumber,documentId,decision} = body;
  if (decision === 'dismiss') requireFeedback(body,decision);
  const lock = {mode:'pessimistic_write' as const};
  const slim = await manager.findOne(Slim,{where:body.transactionId
    ? {userId:uid,id:body.transactionId}
    : {userId:uid,externalTransactionId:body.externalTransactionId},lock});
  if ((slim?.id ?? null) !== (body.transactionId ?? null) || (slim && slim.userId !== uid)) stale();
  const doc = await manager.findOne(Doc,{where:{userId:owner,businessNumber,id:documentId,deletedAt:IsNull()},lock});
  const externalTransactionId = slim?.externalTransactionId ?? body.externalTransactionId;
  const cache = await manager.findOne(Cache,{where:{userId:uid,externalTransactionId},lock});
  if (!doc || !cache || cache.userId !== uid || cache.externalTransactionId !== externalTransactionId ||
      await paymentBusiness(manager,uid,slim,cache) !== businessNumber) stale();
  if (doc.subCategoryId && (await manager.findOne(SubCategory,{where:{id:doc.subCategoryId}}))?.isPrivate) stale();
  const suggestion = recommendation(doc,Object.assign(cache,{slim,businessNumber}),businessNumber,await loadMerchantScorer(manager,uid));
  if (!suggestion || suggestion.item.token !== body.token) stale();
  if (await protectedExpense(manager,uid,externalTransactionId,businessNumber,doc.id,doc.pairedWithDocumentId)) stale();
  if (slim && !slim.businessNumber && decision === 'accept') {
    await manager.update(Slim,{id:slim.id,userId:uid},{businessNumber});
  }
  const transactionId = slim?.id ?? (await manager.save(Slim,evidenceIdentity(cache,businessNumber))).id;
  if (cache.installmentNumber > 1 && (await sharedInvoices(manager,uid,businessNumber,[transactionId])).has(transactionId)) stale();
  if (await manager.findOne(Doc,{where:{userId:owner,businessNumber,matchedTransactionId:transactionId,deletedAt:IsNull()},lock})) stale();
  if (doc.pairedWithDocumentId && !await manager.findOne(Doc,{where:{id:doc.pairedWithDocumentId,userId:owner,businessNumber,
    pairedWithDocumentId:doc.id,status:Status.PAIRED,documentType:Type.INVOICE,documentKind:DocumentKind.EXPENSE_INVOICE,matchedTransactionId:IsNull(),deletedAt:IsNull(),confirmedExpenseId:IsNull()},lock})) stale();
  const jobs = await manager.query("SELECT 1 FROM document_processing_jobs WHERE owner=? AND business=? AND drive_file_id=? AND purpose='TRANSACTION_LINK' AND state IN ('RESULT_SAVED','COMPLETING') LIMIT 1",[uid,businessNumber,doc.driveFileId]);
  if (jobs.length) stale();
  await recordDecision(manager,uid,businessNumber,transactionId,documentId,decision,suggestion.item.reason);
  if (decision === 'dismiss') {
    // The decision retains the system explanation. The event records the user's response separately.
    await appendLinkEvent(manager,{owner:uid,business:businessNumber,transactionId,documentId,
      action:'dismiss',reason:body.reason,note:body.note?.trim() || undefined,score:suggestion.score,doc,charge:cache});
  } else {
    await appendLinkEvent(manager,{owner:uid,business:businessNumber,transactionId,documentId,
      action:'manual',reason:suggestion.item.reason,score:suggestion.score,doc,charge:cache});
    const a = await manager.update(Doc,{id:doc.id,userId:owner,businessNumber,matchedTransactionId:IsNull()},
      {matchedTransactionId:transactionId,matchStatus:'manual_link'});
    const b = await manager.update(Slim,{id:transactionId,userId:uid,businessNumber,matchedDocumentId:IsNull()},
      {matchedDocumentId:doc.id});
    if (a.affected !== 1 || b.affected !== 1) stale();
  }
  return {ok:true};
}
