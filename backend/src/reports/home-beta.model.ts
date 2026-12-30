import { openForEvidence } from './evidence-payment';
import { BadRequestException } from '@nestjs/common';
import { isCardFxFee } from '../transactions/utils/card-fx-fee';
import { Bill } from '../transactions/bill.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { SubCategory } from '../bookkeeping/sub-category.entity';
import { ExtractedDocument, ExtractedDocStatus, ExtractedDocumentType } from '../documents/extracted-document.entity';
import { DocumentKind, ExpenseReportScope } from '../enum';

export function homePeriod(key: string, monthly = false) {
  if (typeof key === 'string' && /^20\d{2}$/.test(key))
    return { from: key + '-01-01', until: (Number(key) + 1) + '-01-01' };
  // Keep the existing YYYY-MM keys unambiguous. YYYYMmm is a single month.
  const format = monthly ? /^20\d{2}M(0[1-9]|1[0-2])$/ : /^20\d{2}-(01|03|05|07|09|11)$/;
  if (typeof key !== 'string' || !format.test(key))
    throw new BadRequestException('תקופה לא תקינה');
  const start = key.replace('M', '-');
  const [year, month] = start.split('-').map(Number);
  const until = new Date(Date.UTC(year, month - 1 + (monthly ? 1 : 2), 1));
  return { from: start + '-01', until: until.toISOString().slice(0, 10) };
}

export type HomePayment = FullTransactionCache & {
  homeBill?: Bill;
  seriesDocumentId?: number;
  slim?: SlimTransaction;
  sub?: SubCategory;
};

// A Drive download contains the entire original file. Never export a subset
// of the records in a multi-document source, even across businesses/periods.
export function safeHomeFiles<T extends Pick<ExtractedDocument, 'driveFileId' | 'id'>>(
  candidates: T[],
  siblings: Pick<ExtractedDocument, 'driveFileId' | 'id'>[],
) {
  const allowed = new Set(candidates.map((d) => d.id));
  const excluded = new Set(siblings.filter((d) => !allowed.has(d.id)).map((d) => d.driveFileId));
  const found = new Set(siblings.map((d) => d.id));
  for (const d of candidates) if (!found.has(d.id)) excluded.add(d.driveFileId);
  return { eligible: candidates.filter((d) => !excluded.has(d.driveFileId)), excludedFiles: excluded.size };
}

export function summarizeHome(payments: HomePayment[], documents: ExtractedDocument[]) {
  const byId = new Map(documents.map((d) => [d.id, d]));
  const attachments = new Map<number, number[]>();
  for (const doc of documents) {
    if (doc.status !== ExtractedDocStatus.ATTACHED || !doc.matchedTransactionId) continue;
    const ids = attachments.get(doc.matchedTransactionId) ?? [];
    ids.push(doc.id);
    attachments.set(doc.matchedTransactionId, ids);
  }
  const partner = (d?: ExtractedDocument) => {
    const p = byId.get(d?.pairedWithDocumentId);
    return p && p.pairedWithDocumentId === d.id ? p : null;
  };
  const rows = payments.map((c) => {
    const s = c.slim;
    const cardFxFee = isCardFxFee(c.merchantName);
    const scope = s?.reportScope ?? c.reportScope;
    const annual = scope === ExpenseReportScope.ANNUAL || s?.reviewDisposition === 'annual';
    const locked = c.isLocked || s?.isLocked;
    const approved = c.confirmed || s?.confirmed;
    const reportingPeriod = s?.vatReportingDate ?? c.vatReportingDate ??
      s?.annualReportingYear ?? c.annualReportingYear;
    const technical = !annual && scope === ExpenseReportScope.TECHNICAL;
    const blocked = !!(
      s?.isRejected ||
      s?.reviewDisposition ||
      [ExpenseReportScope.ANNUAL, ExpenseReportScope.TECHNICAL].includes(scope)
    );
    const kind =
      Number(c.amount) > 0
        ? 'income'
        : blocked
        ? 'other'
        : !c.category
        ? 'unclassified'
        : s?.privateOverride || c.sub?.isPrivate
        ? 'private'
        : s?.isRecognized || c.sub?.isPrivate === false
        ? 'business'
        : 'other';
    const doc = s ? byId.get(s.matchedDocumentId) : undefined;
    const documentId = doc && doc.matchedTransactionId === s.id ? doc.id : null;
    const attachedIds = [...(attachments.get(s?.id) ?? [])];
    const shared = byId.get(c.seriesDocumentId);
    if (shared && !documentId && openForEvidence(s) && c.installmentNumber > 1 &&
        [ExtractedDocStatus.APPROVED, ExtractedDocStatus.PENDING_REVIEW].includes(shared.status)) {
      attachedIds.push(shared.id);
    }
    const rejected = documentId && doc.status === ExtractedDocStatus.REJECTED;
    const noDocumentRequired = technical || kind === 'income' ||
      (kind === 'private' && s?.privateOverride && c.subCategory === 'שונות') ||
      (kind === 'business' && (cardFxFee || ['61100', '61110', '61120'].includes(c.sub?.account?.code)));
    const evidence = attachedIds.length || (documentId && !rejected)
      ? 'linked' : rejected ? 'rejected' : noDocumentRequired ? 'not-required' : 'missing';
    const editable = !(locked || approved || s?.isRejected ||
      (s?.reviewDisposition && s.reviewDisposition !== 'annual'));
    return {
      id: c.externalTransactionId,
      transactionId: s?.id ?? null,
      date: c.transactionDate,
      installmentNumber: c.installmentNumber ?? null,
      installmentCount: c.installmentCount ?? null,
      purchaseDate: c.purchaseDate ?? null,
      name: c.merchantName,
      category: s?.category ?? c.category,
      subCategory: s?.subCategory ?? c.subCategory,
      amount: Number(c.amount),
      currency: c.currency || 'ILS',
      originalAmount: cardFxFee || c.originalAmount == null ? null : Number(c.originalAmount),
      originalCurrency: cardFxFee ? null : c.originalCurrency ?? null,
      cardFxFee,
      billName: c.homeBill?.billName ?? c.billName,
      account: c.homeBill ? { id: c.homeBill.id, name: c.homeBill.billName, usage: c.homeBill.usageType } : null,
      providerCode: c.source?.aspspCode,
      lastFour: (c.source?.sourceName || c.paymentIdentifier)?.match(/(\d{4})(?!.*\d)/)?.[1],
      billId: c.billId,
      paymentIdentifier: c.paymentIdentifier,
      sourceRecordId: c.sourceRecordId,
      sourceType: c.source?.sourceType,
      annual, technical,
      canAttachDocument: !shared && openForEvidence(s) && Number(c.amount) < 0 &&
        (!!s || editable),
      kind,
      evidence,
      documentId,
      canUnlink: !!(editable && documentId && s?.businessNumber && doc.status === ExtractedDocStatus.PENDING_REVIEW &&
        !doc.confirmedExpenseId && doc.documentKind === DocumentKind.EXPENSE_INVOICE && Number(c.amount) < 0),
      sharedFromTransactionId: shared?.matchedTransactionId ?? null,
      matchStatus: documentId ? doc.matchStatus : null,
      readOnlyReason: locked ? (reportingPeriod ? 'reported' : 'locked') : approved ? 'approved' : null,
      taxPercent: s?.taxPercent ?? c.taxPercent ?? null,
      vatPercent: s?.vatPercent ?? c.vatPercent ?? null,
      editable: editable && (!doc || (doc.status === ExtractedDocStatus.PENDING_REVIEW && !doc.confirmedExpenseId)),
      documentIds: [
        ...(documentId ? [documentId, partner(doc)?.id].filter(Boolean) : []),
        ...attachedIds,
      ],
      subId: s?.subCategoryId ?? c.subCategoryId ?? null,
      ils:
        !c.currency || c.currency === 'ILS'
          ? Number(c.amount)
          : c.ilsAmount == null
          ? null
          : Number(c.ilsAmount),
    } as const;
  });
  const business = rows.filter((t) => t.kind === 'business');
  const total = business.some((t) => t.ils == null)
    ? null
    : business.reduce((sum, t) => sum + Math.round(Math.abs(t.ils) * 100), 0) / 100;
  return {
    rows,
    total,
    businessCount: business.length,
    linked: business.filter((t) => t.evidence === 'linked').length,
    missing: business.filter((t) => t.evidence === 'missing').length,
    notRequired: business.filter((t) => t.evidence === 'not-required').length,
    rejected: business.filter((t) => t.evidence === 'rejected').length,
    documents: documents.map((d) => ({
      id: d.id,
      date: d.date,
      name: d.supplier || d.driveFileName || 'מסמך',
      amount: d.amount == null ? null : Number(d.amount),
      currency: d.currency || 'ILS',
      ilsAmount: d.ilsAmount == null ? null : Number(d.ilsAmount),
      status: d.status === ExtractedDocStatus.PAIRED ? partner(d)?.status ?? d.status : d.status,
      rejectionReason: d.rejectionReason || partner(d)?.rejectionReason || null,
      type: d.documentType,
      category: d.category,
      subCategory: d.subCategory,
      pairedId: partner(d)?.id ?? null,
      transactionId: d.matchedTransactionId ?? partner(d)?.matchedTransactionId ?? null,
      standaloneExpense: d.documentKind === 'EXPENSE_INVOICE' &&
        [ExtractedDocStatus.PENDING_REVIEW, ExtractedDocStatus.APPROVED].includes(d.status) &&
        !d.matchedTransactionId && !partner(d)?.matchedTransactionId &&
        (!d.pairedWithDocumentId || d.documentType === ExtractedDocumentType.INVOICE_RECEIPT_PAIR),
      linkable: d.status === ExtractedDocStatus.PENDING_REVIEW && !d.confirmedExpenseId &&
        !d.matchedTransactionId && !!d.driveFileId && d.documentKind === 'EXPENSE_INVOICE' &&
        [ExtractedDocumentType.RECEIPT, ExtractedDocumentType.INVOICE, ExtractedDocumentType.TAX_INVOICE_RECEIPT,
         ExtractedDocumentType.INVOICE_RECEIPT_PAIR].includes(d.documentType),
      source: d.source,
      createdAt: d.createdAt,
      hasFile: !!d.driveFileId,
    })),
  };
}

export function documentMatchesPayment(doc: ExtractedDocument, row: ReturnType<typeof summarizeHome>['rows'][number]): boolean {
  const amount = Number(doc.amount);
  if (!doc.driveFileId || !(amount > 0) || (row.cardFxFee && doc.currency !== 'ILS')) return false;
  const cents = (value: number) => Math.round(Math.abs(value) * 100);
  if (row.originalCurrency === doc.currency && row.originalAmount != null)
    return cents(amount) === cents(row.originalAmount);
  if (row.currency === doc.currency) return cents(amount) === cents(row.amount);
  const ils = doc.currency === 'ILS' ? amount : doc.ilsAmount == null ? null : Number(doc.ilsAmount);
  return ils != null && row.ils != null && Math.abs(cents(ils) - cents(row.ils)) <= 100;
}
