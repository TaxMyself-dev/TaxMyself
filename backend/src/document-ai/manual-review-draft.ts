import { analysisContext, AnalysisJob } from './document-ai.types';

// Project an editable draft only after owner, business, file hash and claim checks.
// Keep the retained provider result intact. Do not populate matching columns.
export function manualReviewDraft(job: AnalysisJob, documentId: number) {
  if (job.purpose !== 'DOCUMENT' || job.state !== 'BLOCKED' ||
      !['INVALID_AI_RESPONSE','MANUAL_REVIEW'].includes(job.error_code) ||
      Number(job.claim_id) !== documentId) return;
  try {
    let saved = analysisContext(job.result_json);
    const original = analysisContext(job.context_json).originalPdfResult;
    if (saved.decisionReason === 'unreadable' && original) saved = analysisContext(original);
    if (saved.invoices !== null || !/^DOCUMENT_ANALYSIS_/.test(saved.technicalCode)) return;
    const evidence = analysisContext(saved.rawResponse);
    if (evidence.decision !== 'accounting' || !Array.isArray(evidence.invoices) || evidence.invoices.length !== 1) return;
    const row = evidence.invoices[0];
    if (!row || !['invoice','tax_invoice_receipt','credit_invoice','receipt'].includes(row.document_type)) return;
    const text = (value: unknown, max: number) =>
      typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null;
    const money = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1e12 ? value : null;
    const date = text(row.date,10);
    const validDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0,10) === date && !row.date_uncertain && !saved.technicalCode.includes('DATE_');
    const disputed = /VAT_MISMATCH|RATE_MISMATCH|ROUNDING_UNVERIFIED|INVALID_AMOUNT/.test(saved.technicalCode);
    return {
      ...(saved.ilsCandidate?.currency_source === 'inferred' && saved.ilsCandidate?.currency === 'ILS'
        ? {suggestedCurrency:'ILS'} : {}),
      documentId, supplier: text(row.supplier,255), supplierId: text(row.supplier_id,32),
      invoiceNumber: text(row.invoice_number,128), allocationNumber: text(row.allocation_number,32),
      documentType: row.document_type as string, date: validDate ? date : null,
      currency: typeof row.currency === 'string' && /^[A-Z]{3}$/.test(row.currency) &&
        saved.technicalCode !== 'DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED' ? row.currency as string : null,
      amount: disputed ? null : money(row.amount),
      documentVatAmount: disputed ? null : money(row.vat),
      vatTaxableBase: money(row.vat_taxable_base), vatExemptAmount: money(row.vat_exempt_amount),
    };
  } catch {
    return;
  }
}
