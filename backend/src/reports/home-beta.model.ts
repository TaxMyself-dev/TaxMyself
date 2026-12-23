import { BadRequestException } from '@nestjs/common';
import { isCardFxFee } from '../transactions/utils/card-fx-fee';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { SubCategory } from '../bookkeeping/sub-category.entity';
import { ExtractedDocument, ExtractedDocStatus, ExtractedDocumentType } from '../documents/extracted-document.entity';
import { ExpenseReportScope } from '../enum';

export function homePeriod(key: string) {
  if (typeof key !== 'string' || !/^20\d{2}-(01|03|05|07|09|11)$/.test(key))
    throw new BadRequestException('תקופה לא תקינה');
  const [year, month] = key.split('-').map(Number);
  return { from: key + '-01', until: new Date(Date.UTC(year, month + 1, 1)).toISOString().slice(0, 10) };
}

export type HomePayment = FullTransactionCache & {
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
  const partner = (d?: ExtractedDocument) => {
    const p = byId.get(d?.pairedWithDocumentId);
    return p && p.pairedWithDocumentId === d.id ? p : null;
  };
  const rows = payments.map((c) => {
    const s = c.slim;
    const cardFxFee = isCardFxFee(c.merchantName);
    const scope = s?.reportScope ?? c.reportScope;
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
    const rejected = documentId && doc.status === ExtractedDocStatus.REJECTED;
    const evidence = rejected ? 'rejected' : documentId
      ? 'linked'
      : kind === 'business' && !s?.matchedDocumentId && !s?.confirmed && !c.confirmed
      ? 'missing'
      : 'unknown';
    const editable = !(blocked || c.isLocked || c.confirmed || s?.isLocked || s?.confirmed);
    return {
      id: c.externalTransactionId,
      transactionId: s?.id ?? null,
      date: c.transactionDate,
      name: c.merchantName,
      category: s?.category ?? c.category,
      subCategory: s?.subCategory ?? c.subCategory,
      amount: Number(c.amount),
      currency: c.currency || 'ILS',
      originalAmount: cardFxFee || c.originalAmount == null ? null : Number(c.originalAmount),
      originalCurrency: cardFxFee ? null : c.originalCurrency ?? null,
      cardFxFee,
      billName: c.billName,
      billId: c.billId,
      paymentIdentifier: c.paymentIdentifier,
      sourceRecordId: c.sourceRecordId,
      sourceType: c.source?.sourceType,
      annual: scope === ExpenseReportScope.ANNUAL || s?.reviewDisposition === 'annual',
      kind,
      evidence,
      documentId,
      editable: editable && (!doc || (doc.status === ExtractedDocStatus.PENDING_REVIEW && !doc.confirmedExpenseId)),
      documentIds: documentId ? [documentId, partner(doc)?.id].filter(Boolean) : [],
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
