import { MatchFeedback, requireFeedback } from './match-feedback';
import { appendLinkEvent } from './link-history';
import { ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { ExtractedDocument as Doc, ExtractedDocStatus as Status, ExtractedDocumentType as Type } from '../documents/extracted-document.entity';
import { DocumentKind, ExpenseApprovalStatus, ExpenseReportScope } from '../enum';
import { Expense } from '../expenses/expenses.entity';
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
  transactionId: number;
  documentId: number;
  token: string;
  decision: 'accept' | 'dismiss';
}

export function recommendation(doc: Doc, payment: HomePayment, business: string, scorer: NameScore) {
  const s = payment.slim;
  if (!s || s.businessNumber !== business || s.matchedDocumentId || s.isRejected || s.reviewDisposition ||
      s.privateOverride || payment.privateOverride || s.hasPhysicalDocument || s.confirmed || s.isLocked ||
      payment.confirmed || payment.isLocked || !(Number(payment.amount) < 0) ||
      [ExpenseReportScope.TECHNICAL, ExpenseReportScope.ANNUAL].includes(s.reportScope ?? payment.reportScope) ||
      doc.businessNumber !== business || doc.documentKind !== DocumentKind.EXPENSE_INVOICE ||
      !types.includes(doc.documentType) || doc.status !== Status.PENDING_REVIEW || !doc.driveFileId ||
      doc.deletedAt || doc.matchedTransactionId || doc.confirmedExpenseId || doc.matchStatus) return null;
  if ((doc.documentType === Type.INVOICE_RECEIPT_PAIR) !== !!doc.pairedWithDocumentId) return null;
  const fit = assessEvidence(doc, payment, scorer, business);
  if (!fit) return null;
  const token = createHash('sha256').update(JSON.stringify([
    payment.userId, business, s.id, payment.externalTransactionId, payment.merchantName,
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
  const missing = rows.filter(r => r.kind === 'business' && r.editable && r.evidence === 'missing' &&
    r.canAttachDocument && r.transactionId).map(r => byId.get(r.id)).filter(Boolean);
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
    .filter(d => !dismissed.has(pairKey(p.slim.id,d.id)))
    .map(d => recommendation(d,p,business,scorer)).filter(Boolean)
    .sort((a,b) => b.score-a.score || a.item.documentId-b.item.documentId).map(r => r.item)]));
  return rows.map(row => suggestions.get(row.id)?.length ? {...row,recommendations:suggestions.get(row.id)} : row);
}

function stale(): never { throw new ConflictException('המסמך או התנועה השתנו. יש לרענן את הנתונים'); }
export async function decideRecommendation(manager: EntityManager, uid: string, owner: number, body: RecommendationAction) {
  const {businessNumber,transactionId,documentId,decision} = body;
  if (decision === 'dismiss') requireFeedback(body,decision);
  const lock = {mode:'pessimistic_write' as const};
  const slim = await manager.findOne(Slim,{where:{userId:uid,businessNumber,id:transactionId},lock});
  if (!slim) stale();
  const doc = await manager.findOne(Doc,{where:{userId:owner,businessNumber,id:documentId,deletedAt:IsNull()},lock});
  const identity = {userId:uid,externalTransactionId:slim.externalTransactionId};
  const cache = await manager.findOne(Cache,{where:identity,lock});
  if (!doc || !cache || !cache.category || cache.userId !== uid || slim.userId !== uid) stale();
  const subId = slim.subCategoryId ?? cache.subCategoryId;
  const sub = subId && await manager.findOne(SubCategory,{where:{id:subId}});
  if (sub?.isPrivate || (!slim.isRecognized && sub?.isPrivate !== false)) stale();
  if (doc.subCategoryId && (await manager.findOne(SubCategory,{where:{id:doc.subCategoryId}}))?.isPrivate) stale();
  const suggestion = recommendation(doc,Object.assign(cache,{slim}),businessNumber,await loadMerchantScorer(manager,uid));
  if (!suggestion || suggestion.item.token !== body.token) stale();
  if (await manager.findOne(Expense,{where:[identity,{userId:uid,businessNumber,sourceDocumentId:doc.id}].flatMap(source =>
    [{...source,isReported:true},{...source,approvalStatus:ExpenseApprovalStatus.APPROVED}]),lock})) stale();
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
