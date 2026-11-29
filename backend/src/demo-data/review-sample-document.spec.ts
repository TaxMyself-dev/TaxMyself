import { BusinessType } from 'src/enum';
import { expenseReviewSamples } from './expense-review-scenarios';
import { reviewDocumentAmounts, reviewSamplePdf } from './review-sample-document';
const parsePdf = require('pdf-parse/lib/pdf-parse.js');

describe('realistic synthetic source documents', () => {
  it('keeps domestic source VAT even when the purchasing business is exempt', () => {
    const sample = expenseReviewSamples(true, BusinessType.EXEMPT).find(s => s.key === '01-furniture')!;
    const amounts = reviewDocumentAmounts(sample);
    expect(amounts.vat).toBeGreaterThan(0);
    expect(amounts.amountBeforeVat + amounts.vat).toBeCloseTo(sample.amount, 2);
  });

  it.each([
    ['01-computer-january', 'TAX INVOICE / RECEIPT', 'ILS 5,900.00'],
    ['02-software', 'RECEIPT', 'USD 12.50'],
    ['04-software', 'RECEIPT', 'EUR 11.99'],
    ['01-advertising', 'TAX INVOICE', 'ILS 472.00'],
    ['06-office-groceries', 'TAX INVOICE / RECEIPT', 'ILS 94.40'],
  ])('renders a complete one-page %s document with its correct monetary values', async (key, title, total) => {
    const sample = expenseReviewSamples(true).find(s => s.key === key)!;
    // pdf.js 1.x checks Uint8Array identity inside Jest's VM realm.
    const result = await parsePdf(new Uint8Array(await reviewSamplePdf('312345678', sample)));
    expect(result.numpages).toBe(1);
    expect(result.text).toContain('DEMO ONLY - NOT A TAX DOCUMENT');
    expect(result.text).toContain(title);
    expect(result.text).toContain(total);
    expect(result.text).toContain(sample.supplierEnglish);
    expect(result.text).toContain(sample.date);
    expect(result.text).toContain('Subtotal before VAT');
    expect(result.text).toContain(sample.documentType === 'invoice' ? 'PAYMENT PENDING' : 'PAYMENT RECEIVED');
    const amounts = reviewDocumentAmounts(sample);
    expect(result.text).toContain(amounts.vat.toFixed(2));
    expect(result.text).toContain(amounts.amountBeforeVat.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','));
  });
});
