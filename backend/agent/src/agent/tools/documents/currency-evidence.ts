import type { DocumentAnalysis } from "./document-analysis-schema";

const validIssuer = (id: string | null) => {
  const digits = id?.replaceAll(/[ -]/gu, "") ?? "";

  if (!/^\d{9}$/u.test(digits) || /^0+$/u.test(digits)) {
    return false;
  }

  let sum = 0;

  for (let index = 0; index < digits.length; index += 1) {
    const product = Number(digits.charAt(index)) * (1 + (index % 2));
    sum += product > 9 ? product - 9 : product;
  }

  return sum % 10 === 0;
};

const consistentTax = (row: DocumentAnalysis["invoices"][number]) => {
  if (
    row.amount === null ||
    row.amount <= 0 ||
    row.vat === null ||
    row.vat <= 0
  ) {
    return false;
  }

  const rate = row.printed_vat_rate;

  if (rate !== 17 && rate !== 18) {
    return false;
  }

  const base = row.vat_taxable_base ?? row.amount_before_vat;

  const expected =
    base === null ? (row.amount * rate) / (100 + rate) : (base * rate) / 100;

  return Math.abs(expected - row.vat) <= 0.020001;
};

/**
 * Identify a tentative ILS amount. Validation of the full invoice and
 * corroboration against a scoped transaction are separate mandatory gates.
 * @returns Whether the host can check the suggestion.
 * @param result - Structured extracted evidence from one file.
 */
export const canSuggestIls = (result: DocumentAnalysis): boolean => {
  const [row] = result.invoices;

  if (result.decision !== "accounting" || result.invoices.length !== 1) {
    return false;
  }

  if (
    row.currency !== null ||
    row.issuer_country !== "IL" ||
    row.foreign_currency_evidence !== false
  ) {
    return false;
  }

  const address = row.issuer_address?.trim() ?? "";

  if (
    !/\p{L}{2}/u.test(address) ||
    /^(?:israel|ישראל)$/iu.test(address) ||
    !validIssuer(row.supplier_id)
  ) {
    return false;
  }

  if (
    !["invoice", "tax_invoice_receipt", "receipt"].includes(
      row.document_type
    ) ||
    row.date === null ||
    row.date_uncertain
  ) {
    return false;
  }

  return consistentTax(row);
};
