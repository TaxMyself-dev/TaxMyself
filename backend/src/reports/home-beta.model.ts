import { BadRequestException } from '@nestjs/common';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { Expense } from '../expenses/expenses.entity';
import { SubCategory } from '../bookkeeping/sub-category.entity';
import { roundMoney, validateVatBreakdown } from '../expenses/vat-breakdown';
import { ApprovalStatus, DocumentKind, ExpenseApprovalStatus, RecognitionType } from '../enum';
import {
  ExtractedDocument,
  ExtractedDocStatus,
  ExtractedDocumentType,
} from '../documents/extracted-document.entity';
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

/** Only actual documented VAT. Approved rows use the posted snapshot;
 * pending rows require a resolved, recognized accounting card. */
export function homeVat(docs: Array<ExtractedDocument & { expense?: Expense }>, payments: HomePayment[]) {
  const byDocument = new Map(
    payments.filter((p) => p.slim?.matchedDocumentId).map((p) => [p.slim.matchedDocumentId, p]),
  );
  const posted = new Set<number>();
  let cents = 0,
    count = 0;
  for (const d of docs) {
    const payment = byDocument.get(d.id);
    if (
      !payment ||
      payment.slim.id !== d.matchedTransactionId ||
      d.documentKind !== DocumentKind.EXPENSE_INVOICE
    )
      continue;
    if (d.status === ExtractedDocStatus.APPROVED) {
      const e = d.expense;
      if (
        !e ||
        e.approvalStatus !== ExpenseApprovalStatus.APPROVED ||
        e.documentVatAmount == null ||
        e.totalVatPayable == null ||
        posted.has(e.id)
      )
        continue;
      posted.add(e.id);
      cents += Math.round(Number(e.totalVatPayable) * 100);
    } else {
      const sub = payment.sub;
      if (
        !sub?.account ||
        sub.isPrivate ||
        sub.approvalStatus !== ApprovalStatus.APPROVED ||
        sub.account.recognitionType !== RecognitionType.RECOGNIZED ||
        sub.account.vatPercent == null ||
        d.vat == null ||
        d.amount == null ||
        d.currency !== 'ILS' ||
        d.documentType === ExtractedDocumentType.INVOICE_RECEIPT_PAIR
      )
        continue;
      try {
        validateVatBreakdown(Number(d.amount), {
          documentVatAmount: Number(d.vat),
          vatTaxableBase: d.vatTaxableBase == null ? null : Number(d.vatTaxableBase),
          vatExemptAmount: d.vatExemptAmount == null ? null : Number(d.vatExemptAmount),
        });
      } catch {
        continue;
      }
      cents += Math.round(roundMoney((Number(d.vat) * Number(sub.account.vatPercent)) / 100) * 100);
    }
    count++;
  }
  return { count, amount: count ? cents / 100 : null };
}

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
  const rows = payments.map((c) => {
    const s = c.slim;
    const blocked = !!(
      s?.isRejected ||
      s?.reviewDisposition ||
      [ExpenseReportScope.ANNUAL, ExpenseReportScope.TECHNICAL].includes(s?.reportScope ?? c.reportScope)
    );
    const kind =
      Number(c.amount) > 0
        ? 'income'
        : blocked
        ? 'other'
        : !c.category
        ? 'unclassified'
        : c.sub?.isPrivate
        ? 'private'
        : s?.isRecognized || c.sub?.isPrivate === false
        ? 'business'
        : 'other';
    const doc = byId.get(s?.matchedDocumentId);
    const documentId = doc && doc.matchedTransactionId === s.id ? doc.id : null;
    const evidence = documentId
      ? 'linked'
      : s?.hasPhysicalDocument
      ? 'paper'
      : kind === 'business' && s?.isRecognized && !s.matchedDocumentId
      ? 'missing'
      : 'unknown';
    const editable = !(blocked || c.isLocked || c.confirmed || s?.isLocked || s?.confirmed);
    return {
      id: c.externalTransactionId,
      transactionId: s?.id ?? null,
      date: c.transactionDate,
      name: c.merchantName,
      category: c.category,
      subCategory: c.subCategory,
      amount: Number(c.amount),
      currency: c.currency || 'ILS',
      billName: c.billName,
      billId: c.billId,
      paymentIdentifier: c.paymentIdentifier,
      sourceRecordId: c.sourceRecordId,
      sourceType: c.source?.sourceType,
      kind,
      evidence,
      documentId,
      editable,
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
    paper: business.filter((t) => t.evidence === 'paper').length,
    documents: documents.map((d) => ({
      id: d.id,
      date: d.date,
      name: d.supplier || d.driveFileName || 'מסמך',
      amount: d.amount == null ? null : Number(d.amount),
      currency: d.currency || 'ILS',
      status: d.status,
      source: d.source,
      hasFile: !!d.driveFileId,
    })),
  };
}
