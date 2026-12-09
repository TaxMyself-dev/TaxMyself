import PDFDocument = require('pdfkit');
import { ExtractedDocumentType } from 'src/documents/extracted-document.entity';
import type { ReviewSample } from './expense-review-scenarios';

/** Fixed synthetic 2026 fixture rate; never used for real expense calculations. */
const DEMO_VAT_RATE = 18;
export function reviewDocumentAmounts(sample: ReviewSample) {
  const gross = Math.round(sample.amount * 100);
  const exempt = sample.currency !== 'ILS' ? gross : Math.round((sample.vatExemptAmount ?? 0) * 100);
  if (gross < 0 || exempt < 0 || exempt > gross) throw new Error(`Invalid demo amounts: ${sample.key}`);
  const taxable = Math.round((gross - exempt) * 100 / (100 + DEMO_VAT_RATE));
  const vat = gross - exempt - taxable;
  return { amount: gross / 100, vat: vat / 100, vatTaxableBase: taxable / 100,
    vatExemptAmount: exempt / 100, amountBeforeVat: (taxable + exempt) / 100 };
}

export const reviewDocumentType = (sample: ReviewSample): ExtractedDocumentType =>
  sample.currency !== 'ILS' ? ExtractedDocumentType.RECEIPT
    : (sample.documentType as ExtractedDocumentType | undefined) ?? ExtractedDocumentType.TAX_INVOICE_RECEIPT;

export const reviewDocumentNumber = (businessNumber: string, sample: ReviewSample) =>
  `DEMO-${businessNumber}-${sample.scenario.startsWith('duplicate-') ? sample.key.replace(/-[ab]$/, '') : sample.key}`;

/** Same source amounts feed the PDF and the simulated extracted_document row. */
export async function reviewSamplePdf(businessNumber: string, sample: ReviewSample): Promise<Buffer> {
  const amounts = reviewDocumentAmounts(sample);
  const kind = reviewDocumentType(sample);
  const receipt = kind === ExtractedDocumentType.RECEIPT;
  const invoiceOnly = kind === ExtractedDocumentType.INVOICE;
  const title = receipt ? 'RECEIPT' : invoiceOnly ? 'TAX INVOICE' : 'TAX INVOICE / RECEIPT';
  const money = (value: number) => `${sample.currency} ${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const pdf = new PDFDocument({ size: 'A4', margin: 44,
    info: { Title: `${title} - ${sample.supplierEnglish} - DEMO`, Author: 'KeepInTax demo fixtures' } });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', chunk => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });
  const width = 507;
  const ink = '#183a44', muted = '#64757b', accent = receipt ? '#5b4c88' : '#24756b';
  const text = (value: string, x: number, y: number, size = 10, options: PDFKit.Mixins.TextOptions = {}) => {
    pdf.font('Helvetica').fontSize(size).fillColor(ink).text(value, x, y, { width, ...options });
  };
  pdf.rect(0, 0, 596, 31).fill('#fff0e9');
  pdf.font('Helvetica-Bold').fontSize(10).fillColor('#a34122')
    .text('DEMO ONLY - NOT A TAX DOCUMENT', 44, 11, { width, align: 'center' });
  pdf.roundedRect(44, 53, 40, 40, 9).fill(accent);
  pdf.font('Helvetica-Bold').fontSize(16).fillColor('white')
    .text(sample.supplierEnglish.slice(0, 2).toUpperCase(), 44, 65, { width: 40, align: 'center' });
  text(sample.supplierEnglish, 97, 56, 16, { width: 450 });
  text('Supplier sample account | billing@vendor.example', 97, 80, 9, { width: 450 });
  text(title, 44, 120, 22);
  text(reviewDocumentNumber(businessNumber, sample), 44, 151, 10);
  pdf.moveTo(44, 176).lineTo(551, 176).strokeColor('#dbe5e6').stroke();

  text('BILL TO', 44, 195, 9);
  const customer = businessNumber === '312345678' ? 'Yossi Cohen - Electrical Services'
    : businessNumber === '900000019' ? 'Yael Cohen - Creative Workshops' : 'Danny Levi - Design Studio';
  text(customer, 44, 214, 12, { width: 280 });
  text(`Demo customer reference: ${businessNumber}`, 44, 236, 9, { width: 280 });
  text('DOCUMENT DATE', 365, 195, 9, { width: 186 });
  text(sample.date, 365, 214, 12, { width: 186 });
  text(`Currency: ${sample.currency}`, 365, 236, 10, { width: 186 });
  text(sample.recurring ? `Service period: ${sample.date.slice(0, 7)}` : 'One-time business purchase', 44, 273, 10);

  pdf.rect(44, 302, width, 29).fill('#edf3f4');
  text('DESCRIPTION', 54, 312, 9, { width: 285 });
  text('QTY', 345, 312, 9, { width: 35, align: 'center' });
  text('NET AMOUNT', 390, 312, 9, { width: 151, align: 'right' });
  const rows = amounts.vatTaxableBase > 0
    ? [{ description: sample.descriptionEnglish, value: amounts.vatTaxableBase },
      ...(amounts.vatExemptAmount > 0 ? [{ description: 'VAT-exempt items in this purchase', value: amounts.vatExemptAmount }] : [])]
    : [{ description: sample.descriptionEnglish, value: amounts.amountBeforeVat }];
  rows.forEach((row, index) => {
    const y = 347 + index * 59;
    text(row.description, 54, y, 11, { width: 270, lineGap: 3 });
    text('1', 345, y, 11, { width: 35, align: 'center' });
    text(money(row.value), 390, y, 11, { width: 151, align: 'right' });
    pdf.moveTo(44, y + 44).lineTo(551, y + 44).strokeColor('#e3eaeb').stroke();
  });
  const summaryY = 488;
  const totalLine = (label: string, value: number, y: number) => {
    text(label, 270, y, 10, { width: 145 });
    text(money(value), 415, y, 11, { width: 136, align: 'right' });
  };
  totalLine('Subtotal before VAT', amounts.amountBeforeVat, summaryY);
  totalLine('VAT-taxable net', amounts.vatTaxableBase, summaryY + 25);
  totalLine(sample.currency === 'ILS' ? 'VAT-exempt net' : 'Outside Israeli VAT', amounts.vatExemptAmount, summaryY + 50);
  totalLine(sample.currency === 'ILS' ? `VAT (${DEMO_VAT_RATE}% on taxable net)` : 'Israeli VAT charged', amounts.vat, summaryY + 75);
  pdf.roundedRect(260, summaryY + 105, 291, 45, 6).fill(accent);
  pdf.font('Helvetica-Bold').fontSize(12).fillColor('white').text('TOTAL', 274, summaryY + 121, { width: 80 });
  pdf.fontSize(17).text(money(amounts.amount), 350, summaryY + 118, { width: 187, align: 'right' });

  text(invoiceOnly ? 'PAYMENT PENDING' : 'PAYMENT RECEIVED', 44, 681, 11);
  text(invoiceOnly ? 'Please pay within 30 days of the document date.'
    : `Paid on ${sample.date} | ${receipt ? 'Card ending 4488' : 'Bank transfer / card'} | ${money(amounts.amount)}`,
    44, 703, 10);
  pdf.fontSize(9).fillColor(muted).text('Fictional transaction for testing. Not valid for payment, bookkeeping or a tax claim.', 44, 755, { width });
  if (sample.currency !== 'ILS') pdf.text('Foreign subscription example: no Israeli VAT charged. Any ILS conversion is illustrative.', 44, 771, { width });
  pdf.end();
  return result;
}
