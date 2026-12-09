import { validateVatBreakdown } from '../expenses/vat-breakdown';
import { DocumentKind } from 'src/enum';
import { ExtractedDocument, ExtractedDocStatus, ExtractedDocumentType } from './extracted-document.entity';

/**
 * D8 (Phase 4.3) — derive the OCR-pipeline routing kind from Claude's
 * document-type classification, at insert time. Same rule as the Phase-3
 * backfill (backend/scripts/migrations/2026-07-13_phase3_backfill.ts, which
 * keeps its own frozen copy):
 *
 *   expense-shaped types → EXPENSE_INVOICE  (normal approval flow)
 *   form_106 / tax_form  → ANNUAL_DOCUMENT  (never journaled — "תייק" flow)
 *   contract / unknown / null → UNIDENTIFIED (pending human triage)
 */
const EXPENSE_SHAPED = new Set<ExtractedDocumentType>([
  ExtractedDocumentType.INVOICE,
  ExtractedDocumentType.RECEIPT,
  ExtractedDocumentType.INSURANCE_POLICY,
  ExtractedDocumentType.LICENSE_FEE,
  ExtractedDocumentType.TAX_INVOICE_RECEIPT,
  ExtractedDocumentType.CREDIT_INVOICE,
  ExtractedDocumentType.INVOICE_RECEIPT_PAIR,
]);

const ANNUAL_TYPES = new Set<ExtractedDocumentType>([
  ExtractedDocumentType.FORM_106,
  ExtractedDocumentType.TAX_FORM,
]);

export function deriveDocumentKind(documentType: ExtractedDocumentType | null | undefined): DocumentKind {
  if (documentType && EXPENSE_SHAPED.has(documentType)) return DocumentKind.EXPENSE_INVOICE;
  if (documentType && ANNUAL_TYPES.has(documentType)) return DocumentKind.ANNUAL_DOCUMENT;
  return DocumentKind.UNIDENTIFIED;
}

/** Review signal based on the extracted document, before transaction or supplier fallbacks. */
export function getReviewExtractionStatus(
  doc: Pick<ExtractedDocument, 'status' | 'documentType' | 'supplier' | 'date' | 'amount'> & Partial<Pick<ExtractedDocument, 'vat' | 'vatTaxableBase' | 'vatExemptAmount'>>,
): 'complete' | 'issue' {
  if (doc.status === ExtractedDocStatus.ERROR || doc.status === ExtractedDocStatus.NO_INVOICE_FOUND) {
    return 'issue';
  }
  const kind = deriveDocumentKind(doc.documentType);
  if (kind === DocumentKind.UNIDENTIFIED) return 'issue';
  if (kind === DocumentKind.ANNUAL_DOCUMENT) return 'complete';
  try {
    validateVatBreakdown(Number(doc.amount), {
      documentVatAmount: doc.vat == null ? null : Number(doc.vat),
      vatTaxableBase: doc.vatTaxableBase == null ? null : Number(doc.vatTaxableBase),
      vatExemptAmount: doc.vatExemptAmount == null ? null : Number(doc.vatExemptAmount),
    });
  } catch { return 'issue'; }
  const validAmount = doc.amount != null && String(doc.amount).trim() !== '' && Number.isFinite(Number(doc.amount));
  return doc.supplier?.trim() && doc.date && validAmount ? 'complete' : 'issue';
}
