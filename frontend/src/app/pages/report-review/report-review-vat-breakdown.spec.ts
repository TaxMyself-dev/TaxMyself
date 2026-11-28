import { reviewRecognizedTotals } from './report-review-recognized-totals';
import { vatBreakdownError } from '../../services/expense-vat-breakdown';

describe('review actual document VAT', () => {
  it('shows the recognized amount from actual VAT without extra table columns', () => {
    expect(reviewRecognizedTotals(1680, 100, 100, .18, false, 180))
      .toEqual({ vatAmount: 180, taxAmount: 1500, vatPercent: 100 });
  });
  it('recognizes zero for both explicit zero and unknown VAT, including unknown rates', () => {
    expect(reviewRecognizedTotals(1680, 100, 100, .18, false, 0).vatAmount).toBe(0);
    expect(reviewRecognizedTotals(1680, 100, 100, .18, false, null).vatAmount).toBe(0);
    expect(reviewRecognizedTotals(1680, 100, 100, undefined, false, null))
      .toEqual({ vatAmount: 0, taxAmount: 1680, vatPercent: 100 });
  });
  it('applies partial recognition and handles exempt businesses', () => {
    expect(reviewRecognizedTotals(1680, 66.67, 45, .18, false, 180).vatAmount).toBe(120.01);
    expect(reviewRecognizedTotals(1680, 100, 100, .18, true, 180).taxAmount).toBe(1680);
  });
  it('does not need a statutory rate for an explicit VAT amount', () => {
    expect(reviewRecognizedTotals(1680, 100, 100, undefined, false, 180).vatAmount).toBe(180);
  });
  it('validates editable breakdown while permitting an unknown split', () => {
    expect(vatBreakdownError(1680, { documentVatAmount: 180, vatTaxableBase: 1000, vatExemptAmount: 500 })).toBeNull();
    expect(vatBreakdownError(1680, { documentVatAmount: 180 })).toBeNull();
    expect(vatBreakdownError(1680, { documentVatAmount: 180, vatTaxableBase: 1000 })).not.toBeNull();
    expect(vatBreakdownError(1680, { documentVatAmount: 180, vatTaxableBase: 1000, vatExemptAmount: 400 })).not.toBeNull();
  });
});
