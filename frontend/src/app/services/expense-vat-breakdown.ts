export interface ExpenseVatBreakdown {
  documentVatAmount?: number | null;
  vatTaxableBase?: number | null;
  vatExemptAmount?: number | null;
}

export function vatBreakdownError(total: number, values: ExpenseVatBreakdown): string | null {
  const amounts = [values.documentVatAmount, values.vatTaxableBase, values.vatExemptAmount];
  if (amounts.every(value => value == null)) return null;
  if (!Number.isFinite(total) || amounts.some(value => value != null &&
    (!Number.isFinite(Number(value)) || Math.abs(Number(value)) > Math.abs(total) + .01 || Number(value) * total < 0))) {
    return 'סכומי הפירוט חייבים להיות תקינים ותואמים לסכום הכולל';
  }
  const [vat, taxable, exempt] = amounts;
  if ((taxable != null || exempt != null) && amounts.some(value => value == null)) {
    return 'יש להשלים סכום חייב, סכום פטור וסכום מע״מ, או להשאיר את הפיצול ריק';
  }
  if (amounts.every(value => value != null) &&
    Math.abs(Math.round(total * 100) - amounts.reduce((sum, value) => sum + Math.round(Number(value) * 100), 0)) > 1) {
    return 'הסכום החייב, הפטור והמע״מ אינם מסתכמים לסכום הכולל';
  }
  return null;
}
