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
      issuer_country: text,
      issuer_address: text,
      foreign_currency_evidence: Schema.NullOr(Schema.Boolean),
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

const verifyRoundingLiteral = (value: number, label: string) => {
  // A percentage discount next to a rounding amount is not a second
  // rounding amount. Only accept one labelled line, never another total.
  const lines = label.split(/[;\n]/u).map((part) => part.trim());

  const rounding = lines.filter((part) =>
    /עיגול|round(?:ed|ing)?/iu.test(part)
  );

  if (
    rounding.length !== 1 ||
    lines.some(
      (part) => part !== rounding[0] && !/הנח[הת]|discount/iu.test(part)
    )
  ) {
    throw new Error("DOCUMENT_ANALYSIS_ROUNDING_UNVERIFIED");
  }

  const numbers = rounding[0]?.match(/[-+−]?\d+(?:[.,]\d+)?/gu) ?? [];
  const printed = Number(numbers[0]?.replace(",", ".").replace("−", "-"));
  const isLabel = label.length <= 100 && !rounding[0]?.includes("%");

  const isLiteral =
    numbers.length === 1 &&
    Math.abs(Math.abs(printed) - Math.abs(value)) < 0.000001;

  const signed = printed === value || /הנח[הת]|discount/iu.test(label);

  const validLiteral = isLabel && isLiteral && signed;

  if (!validLiteral || Math.abs(value) > 1) {
    throw new Error("DOCUMENT_ANALYSIS_ROUNDING_UNVERIFIED");
  }

  return printed;
};

const inclusiveVatAgrees = (row: DocumentRow) => {
  const { amount, vat, printed_vat_rate: rate } = row;

  if (amount === null || vat === null || rate === null) {
    return false;
  }

  if (rate <= 0 || rate > 100) {
    return false;
  }

  return (
    row.vat_taxable_base === null &&
    row.vat_exempt_amount === null &&
    Math.abs((amount * rate) / (100 + rate) - vat) <= 0.005001
  );
};

// The sign of a discount may differ from its effect on gross. Require printed evidence.
const printedRounding = (row: DocumentRow): number => {
  const value = row.rounding_amount;

  if (value === null || value === 0) {
    return 0;
  }

  const label = row.rounding_evidence?.trim() ?? "";
  const printed = verifyRoundingLiteral(value, label);

  // With no printed net there is nothing to adjust. Independently check
  // the inclusive VAT to the cent and keep the printed gross unchanged.
  if (row.amount_before_vat === null && inclusiveVatAgrees(row)) {
    return 0;
  }

  if (
    row.amount_before_vat === null ||
    row.vat === null ||
    row.amount === null
  ) {
    throw new Error("DOCUMENT_ANALYSIS_ROUNDING_UNVERIFIED");
  }

  // Some issuers print the signed discount itself in the rounding row.
  // Require an exact cent reconciliation, explicit totals label and matching
  // negative literal. Keep the original row (including its sign) untouched.
  if (
    value < 0 &&
    printed === value &&
    /עיגול סכומים/u.test(label) &&
    Math.abs(row.amount - row.amount_before_vat - row.vat + value) < 0.000001
  ) {
    return -value;
  }

  return value;
};

const validateVat = (row: DocumentRow): void => {
  const {
    amount,
    vat,
    amount_before_vat: net,
    vat_taxable_base: base,
    vat_exempt_amount: exempt,
  } = row;

  const rounding = printedRounding(row);

  if ((base === null) !== (exempt === null)) {
    throw new Error("DOCUMENT_ANALYSIS_INCOMPLETE_VAT_SPLIT");
  }

  if (base !== null && (amount === null || vat === null)) {
    throw new Error("DOCUMENT_ANALYSIS_INCOMPLETE_VAT_SPLIT");
  }

  if (amount === null || vat === null) {
    return;
  }

  const rate = row.printed_vat_rate;
  const taxable = base ?? net;

  const invalidRate =
    rate !== null && (!Number.isFinite(rate) || rate < 0 || rate > 100);

  const rateMismatch =
    rate !== null &&
    taxable !== null &&
    Math.abs((taxable * rate) / 100 - vat) > 0.020001;

  if (invalidRate || rateMismatch) {
    throw new Error("DOCUMENT_ANALYSIS_RATE_MISMATCH");
  }

  const deltas = [Math.max(0, vat - amount)];

  if (net !== null) {
    deltas.push(Math.abs(net + vat + rounding - amount));
  }

  if (base !== null && exempt !== null) {
    deltas.push(Math.abs(base + exempt + vat + rounding - amount));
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

const validateInvoiceDate = (row: DocumentRow, uploadedAt?: string): void => {
  if (
    ["invoice", "receipt", "tax_invoice_receipt", "credit_invoice"].includes(
      row.document_type
    )
  ) {
    if (row.date === null || row.amount === null) {
      throw new Error("DOCUMENT_ANALYSIS_MISSING_FIELDS");
    }

    if (row.date_uncertain) {
      throw new Error("DOCUMENT_ANALYSIS_DATE_UNCERTAIN");
    }

    // An old invoice is valid evidence. Ask for review instead of changing its year.
    if (uploadedAt !== undefined) {
      const age =
        (Date.parse(uploadedAt.slice(0, 10)) - Date.parse(row.date)) /
        86_400_000;

      if (age < -7 || age > 730) {
        throw new Error("DOCUMENT_ANALYSIS_DATE_REVIEW");
      }
    }
  }
};

/**
 * Check evidence before consumers can default an unknown currency to ILS.
 * @param result - The model's structured extraction.
 * @param catalogLength - Number of catalog choices supplied for this call.
 * @param uploadedAt - Optional upload timestamp for date review.
 */
export const validateDocumentAnalysis = (
  result: DocumentAnalysis,
  catalogLength: number,
  uploadedAt?: string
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

    validateInvoiceDate(row, uploadedAt);
  }
};
