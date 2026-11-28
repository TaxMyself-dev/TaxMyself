import { BusinessType } from '../enum';
import { ExpensesService } from './expenses.service';
import { Expense } from './expenses.entity';
import { validateVatBreakdown } from './vat-breakdown';
import { ReportReviewService } from '../reports/report-review.service';

describe('actual document VAT through expense and journal', () => {
  const service = Object.assign(Object.create(ExpensesService.prototype), {
    sharedService: { getVatRateByYear: jest.fn(() => .18) },
  }) as any;
  const expense = (patch = {}) => Object.assign(new Expense(), {
    sum: 1680, documentVatAmount: 180, vatTaxableBase: 1000, vatExemptAmount: 500,
    vatPercentSnapshot: 100, taxPercentSnapshot: 100,
    accountCodeSnapshot: '60000', date: new Date('2026-01-15'), ...patch,
  });

  it('posts actual VAT and the remaining cost, with a balanced journal', async () => {
    const row = expense();
    service.recomputeExpenseTotals(row, BusinessType.LICENSED);
    expect(row.totalVatPayable).toBe(180);
    expect(row.totalTaxPayable).toBe(1500);
    const lines = await service.buildExpenseJournalLines(row);
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ accountCode: '2410', debit: 180 }),
      expect.objectContaining({ accountCode: '60000', debit: 1500, amountForTax: 1500 }),
      expect.objectContaining({ accountCode: '1100', credit: 1680 }),
    ]));
  });

  it('retains actual document VAT when recognition changes', () => {
    const row = expense({ vatPercentSnapshot: 66.67, taxPercentSnapshot: 45 });
    service.recomputeExpenseTotals(row, BusinessType.LICENSED);
    expect(row.totalVatPayable).toBe(120.01);
    expect(row.totalTaxPayable).toBe(702);
    row.vatPercentSnapshot = 100;
    service.recomputeExpenseTotals(row, BusinessType.LICENSED);
    expect(row.totalVatPayable).toBe(180);
    expect(row.documentVatAmount).toBe(180);
  });

  it('uses an explicit zero without falling back to gross VAT', () => {
    const row = expense({ documentVatAmount: 0, vatTaxableBase: 0, vatExemptAmount: 1680 });
    service.recomputeExpenseTotals(row, BusinessType.LICENSED);
    expect(row.totalVatPayable).toBe(0);
    expect(row.totalTaxPayable).toBe(1680);
  });

  it('preserves the actual document fields for an exempt business', () => {
    const row = expense();
    service.recomputeExpenseTotals(row, BusinessType.EXEMPT);
    expect(row.totalVatPayable).toBe(0);
    expect(row.totalTaxPayable).toBe(1680);
    expect(row.documentVatAmount).toBe(180);
  });

  it('recognizes zero VAT when the document VAT is unknown, preserving the unknown source', () => {
    const row = expense({ documentVatAmount: null, vatTaxableBase: null, vatExemptAmount: null });
    service.recomputeExpenseTotals(row, BusinessType.LICENSED);
    expect(row.totalVatPayable).toBe(0);
    expect(row.totalTaxPayable).toBe(1680);
    expect(row.documentVatAmount).toBeNull();
    row.documentVatAmount = 180;
    service.recomputeExpenseTotals(row, BusinessType.LICENSED);
    expect(row.totalVatPayable).toBe(180);
    expect(row.totalTaxPayable).toBe(1500);
  });

  it('normalizes all components with the same source-currency conversion', () => {
    const row = expense({ sum: 6720, originalSum: 1680, originalCurrency: 'USD' });
    service.applyVatBreakdown(row, { documentVatAmount: 180, vatTaxableBase: 1000, vatExemptAmount: 500 });
    service.recomputeExpenseTotals(row, BusinessType.LICENSED);
    expect(row).toMatchObject({ documentVatAmount: 720, vatTaxableBase: 4000, vatExemptAmount: 2000, totalVatPayable: 720 });
  });

  it.each([
    { documentVatAmount: 180, vatTaxableBase: 1100, vatExemptAmount: 500 },
    { documentVatAmount: 180, vatTaxableBase: 1000 },
    { documentVatAmount: NaN },
    { documentVatAmount: -180 },
    { documentVatAmount: 2000 },
  ])('rejects inconsistent values before posting: %j', breakdown => {
    expect(() => validateVatBreakdown(1680, breakdown)).toThrow();
  });

  it('accepts unknown split with known VAT and signed credit amounts', () => {
    expect(() => validateVatBreakdown(1680, { documentVatAmount: 180 })).not.toThrow();
    expect(() => validateVatBreakdown(-1680, { documentVatAmount: -180, vatTaxableBase: -1000, vatExemptAmount: -500 })).not.toThrow();
  });

  it('loads source document amounts and permits an explicit zero override', () => {
    const review = Object.create(ReportReviewService.prototype) as any;
    const doc = { amount: '1680', vat: '180', vatTaxableBase: '1000', vatExemptAmount: '500' };
    expect(review.documentVatBreakdown(doc, {})).toEqual({ documentVatAmount: 180, vatTaxableBase: 1000, vatExemptAmount: 500 });
    expect(review.documentVatBreakdown(doc, { documentVatAmount: 0, vatTaxableBase: 0, vatExemptAmount: 1680 })).toEqual({ documentVatAmount: 0, vatTaxableBase: 0, vatExemptAmount: 1680 });
  });
});
