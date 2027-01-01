import { BadRequestException, ConflictException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EntityManager, In } from 'typeorm';
import { DocumentType } from '../enum';
import { checkAllocationNumbers, checkInvoiceDate } from '../shaam/utils/approval-preflight';
import { readIssue } from '../shaam/utils/allocation-issue';
import { DocumentDraft } from './document-draft.entity';
import { SettingDocuments } from './settingDocuments.entity';

export const usesAllocationDraft = (type: DocumentType) =>
  type === DocumentType.TAX_INVOICE || type === DocumentType.TAX_INVOICE_RECEIPT;

export type Outcome = 'NEVER_SENT' | 'PROCESSING' | 'VALIDATION_FAILED' | 'DEFINITIVE_FAILURE'
  | 'REJECTED' | 'UNKNOWN_OUTCOME' | 'APPROVED' | 'MANUAL';
export interface DraftAttempt {
  state: Outcome;
  reference?: string;
  requestId?: string;
  submittedAt?: string;
  code?: string;
  allocation?: string;
  actor?: string;
}
export interface AllocationWork {
  initial: number;
  last: DraftAttempt;
  history: DraftAttempt[];
}

// ALLOC_* rows are written only from the validated issuance form. Their editorState
// is server-owned. Never trust editor metadata received through ordinary draft APIs.
export function work(row: DocumentDraft): AllocationWork {
  if (!row || !['ALLOC_WAIT', 'ALLOC_HELD'].includes(row.status) || !row.editorState?.last)
    throw new ConflictException('Allocation draft unavailable');
  return row.editorState as AllocationWork;
}

export function summary(row: DocumentDraft) {
  const {last} = work(row);
  const state = last.state === 'PROCESSING' && Date.now() - Date.parse(last.submittedAt) > 120000
    ? 'UNKNOWN_OUTCOME' : last.state;
  const doc = row.payload.docData;
  return {
    draftId: row.id, version: row.version, businessNumber: row.businessNumber, docType: row.docType,
    recipientName: doc.recipientName, docDate: doc.docDate,
    amount: Number(((doc.totalVatApplicable ?? 0) + (doc.totalWithoutVat ?? 0)
      - (doc.totalDiscount ?? 0) + (doc.totalVat ?? 0)).toFixed(2)),
    editable: row.status === 'ALLOC_WAIT',
    allocation: {state, requestId: last.requestId ?? null, submittedAt: last.submittedAt,
      ...readIssue(last.code), providerValidation: state === 'VALIDATION_FAILED'},
    ...(state === 'MANUAL' ? {manual: {docNumber: last.reference, issuerBusinessNumber: row.businessNumber,
      docType: row.docType, recipientId: doc.recipientId, docDate: doc.docDate,
      description: row.payload.linesData.map(item => item.description).filter(Boolean).join(' | '),
      sumAftDisBefVAT: doc.totalVatApplicable + doc.totalWithoutVat - doc.totalDiscount, vatSum: doc.totalVat}} : {}),
  };
}

export async function lockedDraft(manager: EntityManager, owner: string, business: string, id: number, version: number) {
  const row = await manager.getRepository(DocumentDraft).findOne({
    where: {ownerFirebaseId: owner, businessNumber: business, id}, lock: {mode: 'pessimistic_write'},
  });
  if (!row || row.version !== version || !usesAllocationDraft(row.docType))
    throw new ConflictException('Draft changed or already issued');
  work(row);
  return row;
}

// Caller holds the series counter FOR UPDATE. A current read (not a snapshot)
// also fences ordinary issuance while an approval is outstanding or ambiguous.
export async function guardSeries(manager: EntityManager, userId: string, business: string,
  docType: DocumentType, completing?: number) {
  if (!usesAllocationDraft(docType)) return;
  const held = await manager.getRepository(DocumentDraft).findOne({
    where: {ownerFirebaseId: userId, businessNumber: business, docType, status: 'ALLOC_HELD'},
    lock: {mode: 'pessimistic_write'},
  });
  if (held && held.id !== completing)
    throw new ConflictException({code: 'ALLOCATION_SERIES_HELD',
      message: 'יש להשלים או לברר את הבקשה הקודמת בסדרת המסמכים לפני הפקה נוספת.'});
}

export async function reserve(manager: EntityManager, row: DocumentDraft, manual = false) {
  const meta = work(row);
  if (row.status !== 'ALLOC_WAIT') throw new ConflictException('Allocation already requested');
  const {ownerFirebaseId: userId, businessNumber: issuerBusinessNumber, docType} = row;
  const repo = manager.getRepository(SettingDocuments);
  const current = (type: DocumentType) => repo.findOne({
    where: {userId, issuerBusinessNumber, docType: type}, lock: {mode: 'pessimistic_write'},
  });
  const general = await current(DocumentType.GENERAL);
  const series = await current(docType);
  const next = series?.currentIndex ?? meta.initial;
  checkAllocationNumbers(issuerBusinessNumber, (general?.currentIndex ?? 1000001) + 1, next);
  if (!series) await repo.insert({userId, issuerBusinessNumber, docType, initialIndex: next, currentIndex: next});
  await guardSeries(manager, userId, issuerBusinessNumber, docType);
  // Waiting for the series lock can cross midnight after the first preflight.
  const submittedAt = new Date();
  checkInvoiceDate(row.payload.docData.docDate, submittedAt);
  if (meta.last.requestId) meta.history = [...meta.history.slice(-18), meta.last];
  meta.last = {state: manual ? 'MANUAL' : 'PROCESSING', reference: String(next),
    requestId: randomUUID(), submittedAt: submittedAt.toISOString(), actor: userId};
  row.status = 'ALLOC_HELD';
  row.version++;
  await manager.getRepository(DocumentDraft).save(row);
  return meta.last;
}

export async function listAllocationDrafts(manager: EntityManager, owner: string, business: string) {
  const rows = await manager.getRepository(DocumentDraft).find({
    where: {ownerFirebaseId: owner, businessNumber: business, status: In(['ALLOC_WAIT','ALLOC_HELD'])},
    order: {updatedAt: 'DESC', id: 'DESC'},
  });
  return rows.map(summary);
}

export function checkCompletion(row: DocumentDraft, mode: 'approved' | 'without' | 'manual', value?: string) {
  const {last} = work(row);
  if (mode === 'without' && row.status === 'ALLOC_WAIT') return null;
  if (mode === 'approved' && row.status === 'ALLOC_HELD' && last.state === 'APPROVED' &&
      last.allocation && Number.isFinite(Date.parse(last.submittedAt))) return last.allocation;
  if (mode === 'manual' && last.state === 'MANUAL' && /^[0-9]{9,50}$/.test(value ?? '') && /[1-9]/.test(value))
    return value;
  throw new BadRequestException('Invalid completion for current allocation state');
}
