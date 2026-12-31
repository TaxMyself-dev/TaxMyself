import { Schema } from "effect";

const text = Schema.NullOr(Schema.String);
const money = Schema.NullOr(Schema.Number);

export const documentAnalysisSchema = Schema.Struct({
  decision: Schema.Literals(["accounting", "not_accounting", "uncertain"]),
  reason: Schema.Literals([
    "recognized_document",
    "irrelevant_content",
    "decorative_image",
    "unreadable",
    "ambiguous",
  ]),
  invoices: Schema.Array(
    Schema.Struct({
      document_type: Schema.Literals([
        "invoice",
        "receipt",
        "tax_invoice_receipt",
        "credit_invoice",
        "form_106",
        "tax_form",
        "contract",
        "insurance_policy",
        "license_fee",
        "unknown",
      ]),
      supplier: text,
      supplier_id: text,
      recipient_name: text,
      recipient_tax_id: text,
      recipient_address: text,
      recipient_email: text,
      recipient_phone: text,
      recipient_identity_evidence: text,
      date: text,
      date_uncertain: Schema.Boolean,
      payment_card_last4: text,
      printed_vat_rate: money,
      rounding_amount: money,
      rounding_evidence: text,
      invoice_number: text,
      allocation_number: text,
      amount: money,
      vat: money,
      amount_before_vat: money,
      vat_taxable_base: money,
      vat_exempt_amount: money,
      currency: text,
      catalog_index: Schema.NullOr(Schema.Number),
      description: text,
    })
  ),
});

/**
 * Structured evidence returned by the extraction model.
 */
export type DocumentAnalysis = typeof documentAnalysisSchema.Type;

type DocumentRow = DocumentAnalysis["invoices"][number];

const validateVat = (row: DocumentRow): void => {
  const {
    amount,
    vat,
    amount_before_vat: net,
    vat_taxable_base: base,
    vat_exempt_amount: exempt,
  } = row;

  if ((base === null) !== (exempt === null)) {
    throw new Error("DOCUMENT_ANALYSIS_INCOMPLETE_VAT_SPLIT");
  }

  if (base !== null && (amount === null || vat === null)) {
    throw new Error("DOCUMENT_ANALYSIS_INCOMPLETE_VAT_SPLIT");
  }

  if (amount === null || vat === null) {
    return;
  }

  const deltas = [Math.max(0, vat - amount)];

  if (net !== null) {
    deltas.push(Math.abs(net + vat - amount));
  }

  if (base !== null && exempt !== null) {
    deltas.push(Math.abs(base + exempt + vat - amount));
  }

  if (deltas.some((delta) => delta > 0.020001)) {
    throw new Error("DOCUMENT_ANALYSIS_VAT_MISMATCH");
  }
};

const validateRow = (row: DocumentRow, catalogLength: number): void => {
  if (
    (row.currency !== null && !/^[A-Z]{3}$/u.test(row.currency)) ||
    (row.amount !== null && row.currency === null)
  ) {
    throw new Error("DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED");
  }

  if (
    row.date !== null &&
    (!/^\d{4}-\d{2}-\d{2}$/u.test(row.date) ||
      !Number.isFinite(Date.parse(row.date)) ||
      new Date(row.date).toISOString().slice(0, 10) !== row.date)
  ) {
    throw new Error("DOCUMENT_ANALYSIS_INVALID_DATE");
  }

  if (
    row.catalog_index !== null &&
    (!Number.isInteger(row.catalog_index) ||
      row.catalog_index < 0 ||
      row.catalog_index >= catalogLength)
  ) {
    throw new Error("DOCUMENT_ANALYSIS_INVALID_CATALOG");
  }

  const amounts = [
    row.amount,
    row.vat,
    row.amount_before_vat,
    row.vat_taxable_base,
    row.vat_exempt_amount,
  ];

  if (
    amounts.some(
      (value) => value !== null && (!Number.isFinite(value) || value < 0)
    )
  ) {
    throw new Error("DOCUMENT_ANALYSIS_INVALID_AMOUNT");
  }

  validateVat(row);
};

/**
 * Check evidence before consumers can default an unknown currency to ILS.
 * @param result - The model's structured extraction.
 * @param catalogLength - Number of catalog choices supplied for this call.
 */
export const validateDocumentAnalysis = (
  result: DocumentAnalysis,
  catalogLength: number
): void => {
  if (result.invoices.length > 100) {
    throw new Error("DOCUMENT_ANALYSIS_INVALID_ENVELOPE");
  }

  const expectedDecision = {
    recognized_document: "accounting",
    irrelevant_content: "not_accounting",
    decorative_image: "not_accounting",
    unreadable: "uncertain",
    ambiguous: "uncertain",
  } as const;

  if (expectedDecision[result.reason] !== result.decision) {
    throw new Error("DOCUMENT_ANALYSIS_CONFLICTING_REASON");
  }

  const invalidNegative =
    result.decision === "not_accounting" && result.invoices.length > 0;

  const invalidPositive =
    result.decision === "accounting" && result.invoices.length === 0;

  if (invalidNegative || invalidPositive) {
    throw new Error("DOCUMENT_ANALYSIS_INVALID_ENVELOPE");
  }

  for (const row of result.invoices) {
    validateRow(row, catalogLength);
  }
};
