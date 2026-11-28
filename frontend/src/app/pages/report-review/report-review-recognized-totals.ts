export function reviewRecognizedTotals(
  grossIls: number | null,
  vatPercent: number,
  taxPercent: number,
  _vatRate: number | undefined,
  exemptBusiness: boolean,
  documentVatAmount: number | null = null,
): { vatAmount: number | null; taxAmount: number | null; vatPercent: number } {
  const effectiveVatPercent = exemptBusiness ? 0 : vatPercent;
  if (grossIls == null || !Number.isFinite(grossIls)) {
    return { vatAmount: null, taxAmount: null, vatPercent: effectiveVatPercent };
  }

  // Match posting: unknown document VAT contributes zero, never a gross-derived estimate.
  const vatAmount = Math.round((documentVatAmount ?? 0) * (effectiveVatPercent / 100) * 100) / 100;
  return { vatAmount, taxAmount: Math.round((grossIls - vatAmount) * (taxPercent / 100) * 100) / 100, vatPercent: effectiveVatPercent };
}
