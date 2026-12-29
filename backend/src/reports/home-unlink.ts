import { BadRequestException, ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EntityManager, IsNull, Not } from 'typeorm';
import { ExtractedDocument as Doc, ExtractedDocStatus as Status } from '../documents/extracted-document.entity';
import { DocumentKind, ExpenseApprovalStatus, ExpenseReportScope } from '../enum';
import { Expense } from '../expenses/expenses.entity';
import { FullTransactionCache as Cache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction as Slim } from '../transactions/slim-transaction.entity';
import { appendLinkEvent, lockUndo } from './link-history';
import { recordDecision } from './evidence-decisions';

const reasons = ['supplier','amount','date','installment','duplicate','other'] as const;
export interface UnlinkRequest {
  businessNumber: string;
  transactionId: number;
  documentId: number;
  reason?: typeof reasons[number];
  note?: string;
  undoToken?: string;
}
export function checkUnlink(body: UnlinkRequest, undo: boolean) {
  if (!body || typeof body.businessNumber !== 'string' || !body.businessNumber.trim() ||
      ![body.transactionId,body.documentId].every(id=>Number.isSafeInteger(id) && id>0))
    throw new BadRequestException('פרטי השיוך אינם תקינים');
  if (undo) {
    if (typeof body.undoToken !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(body.undoToken))
      throw new BadRequestException('בקשת הביטול אינה תקינה');
  } else {
    if (!reasons.includes(body.reason)) throw new BadRequestException('יש לבחור סיבה לניתוק השיוך');
    if (body.note != null && (typeof body.note !== 'string' || body.note.length>500))
      throw new BadRequestException('ניתן להזין עד 500 תווים');
  }
}

function stale(): never { throw new ConflictException('השיוך השתנה או ננעל. יש לרענן את התנועות'); }

// No document deletion, accounting reversal, movement of files or change in classification.
export async function changeLink(manager: EntityManager, owner: string, userId: number, body: UnlinkRequest, undo: boolean) {
  checkUnlink(body,undo);
  const {businessNumber: business,transactionId,documentId}=body;
  const lock = {mode:'pessimistic_write' as const};
  const tx = {id:transactionId,userId:owner,businessNumber:business};
  const identity = {userId,businessNumber:business,deletedAt:IsNull()};
  const slim = await manager.findOne(Slim,{where:tx,lock});
  if (!slim || slim.userId!==owner || slim.businessNumber!==business || slim.isLocked || slim.confirmed ||
      slim.isRejected || slim.reviewDisposition || slim.matchedDocumentId !== (undo ? null : documentId)) stale();
  const doc = await manager.findOne(Doc,{where:{...identity,id:documentId},lock});
  if (!doc || doc.userId!==userId || doc.businessNumber!==business || doc.deletedAt || doc.confirmedExpenseId ||
      doc.status!==Status.PENDING_REVIEW || doc.documentKind!==DocumentKind.EXPENSE_INVOICE ||
      doc.matchedTransactionId !== (undo ? null : transactionId) || (undo && doc.matchStatus)) stale();
  const key={userId:owner,externalTransactionId:slim.externalTransactionId};
  const charge = await manager.findOne(Cache,{where:key,lock});
  if (!charge || charge.userId!==owner || charge.isLocked || charge.confirmed || !(Number(charge.amount)<0) ||
      [ExpenseReportScope.ANNUAL,ExpenseReportScope.TECHNICAL].includes(slim.reportScope ?? charge.reportScope)) stale();
  const partner = doc.pairedWithDocumentId ? await manager.findOne(Doc,{where:{...identity,id:doc.pairedWithDocumentId},lock}) : null;
  if (doc.pairedWithDocumentId && (!partner || partner.status!==Status.PAIRED || partner.confirmedExpenseId ||
      partner.pairedWithDocumentId!==documentId || (partner.matchedTransactionId!=null &&
        (undo || partner.matchedTransactionId!==transactionId)))) stale();
  const sources = [key,...[doc,partner].filter(Boolean).map(d=>({userId:owner,businessNumber:business,sourceDocumentId:d.id}))];
  if (await manager.findOne(Expense,{where:sources.flatMap(source=>[
    {...source,isReported:true},{...source,approvedAt:Not(IsNull())},{...source,approvalStatus:ExpenseApprovalStatus.APPROVED},
  ]),lock})) stale();
  const event = {owner,business,transactionId,documentId,doc,charge};
  // Bind undo to the original payment, file and partner, even if their IDs stay the same.
  const boundToken = (token: string) => JSON.stringify([token,doc.driveFileId,doc.pairedWithDocumentId,
    doc.amount,doc.currency,doc.date,doc.supplier,charge.externalTransactionId,charge.merchantName,
    charge.transactionDate,charge.amount,charge.currency,charge.originalAmount,charge.installmentNumber]);
  const undoToken = undo ? body.undoToken : randomUUID();
  let status: Doc['matchStatus'] = null;
  let paired = !!partner?.matchedTransactionId;
  if (undo) {
    const previous = await lockUndo(manager,owner,business,transactionId,documentId,boundToken(undoToken));
    const [source, suffix] = previous.previous.split(':');
    if (!['manual_link','matched','legacy'].includes(source) || (suffix && (!partner || suffix!=='paired'))) stale();
    paired = suffix==='paired';
    status = source==='legacy' ? null : source as Doc['matchStatus'];
    await appendLinkEvent(manager,{...event,action:'undo',previous:previous.previous,reason:previous.reason});
    await recordDecision(manager,owner,business,transactionId,documentId,status==='manual_link'?'accept':'auto','ביטול ניתוק','undo');
  } else {
    // Preserve an actual pre-history decision before its summary is overwritten.
    // Never reconstruct a past score from today's rules or a new merchant label.
    await manager.query(
      `INSERT INTO evidence_link_events(owner_uid,business_number,transaction_id,document_id,action,reason,created_at)
       SELECT d.owner_uid,d.business_number,d.transaction_id,d.document_id,
              IF(d.decision='auto','auto','manual'),d.reason,d.decided_at
       FROM evidence_decisions d LEFT JOIN evidence_link_events h
         ON h.owner_uid=d.owner_uid AND h.transaction_id=d.transaction_id AND h.document_id=d.document_id
       WHERE d.owner_uid=? AND d.business_number=? AND d.transaction_id=? AND d.document_id=?
         AND d.decision IN ('auto','accept') AND h.id IS NULL`,
      [owner,business,transactionId,documentId]);
    await appendLinkEvent(manager,{...event,action:'unlink',reason:body.reason,note:body.note?.trim()||undefined,
      previous:(doc.matchStatus || 'legacy') + (paired?':paired':''), undoToken:boundToken(undoToken)});
    await recordDecision(manager,owner,business,transactionId,documentId,'dismiss',body.reason);
  }
  const primary = await manager.update(Doc,{...identity,id:documentId,matchedTransactionId:undo?IsNull():transactionId},
    {matchedTransactionId:undo?transactionId:null,matchStatus:status});
  const payment = await manager.update(Slim,{...tx,matchedDocumentId:undo?IsNull():documentId},
    {matchedDocumentId:undo?documentId:null});
  if (primary.affected!==1 || payment.affected!==1) stale();
  if (paired && (await manager.update(Doc,{...identity,id:partner.id,matchedTransactionId:undo?IsNull():transactionId},
    {matchedTransactionId:undo?transactionId:null})).affected!==1) stale();
  return undo ? {ok:true} : {ok:true,undoToken,undoSeconds:10};
}
