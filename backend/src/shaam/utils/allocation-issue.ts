const fields = new Set([
  'invoice_date', 'invoice_issuance_date', 'invoice_type', 'invoice_reference_number',
  'customer_vat_number', 'vat_number', 'payment_amount', 'payment_amount_including_vat',
  'vat_amount', 'discount', 'amount_before_discount',
]);
const codes = new Set(['434', 'INVALID_SCOPE', 'INVALID_TOKEN']);

// Never retain a provider message, submitted value or opaque error_id.
export function allocationIssue(body: any) {
  const rows = [body?.errors, body?.message?.errors].filter(Array.isArray).flat();
  for (const row of rows) {
    const code = row?.code === 434 ? '434' : row?.code;
    const field = fields.has(row?.param) ? row.param : fields.has(row?.field) ? row.field : null;
    if (codes.has(code) || field) return { code: codes.has(code) ? code : null, field };
  }
  return { code: codes.has(body?.error_id) ? body.error_id : null, field: null };
}

// Compact representation in the existing provider_error_code column.
export function encodeIssue(body: unknown): string | null {
  const { code, field } = allocationIssue(body);
  return field ? (code ?? '') + ':' + field : code;
}

export function readIssue(value?: string | null) {
  const [code, param] = (value ?? '').split(':');
  return allocationIssue({ errors: [{ code, param }] });
}
