import { resolve as resolvePath } from 'path';
import PDFDocument = require('pdfkit');
import { WaitingDocument } from './registration.fixture';

/** Local deterministic rendering only; no OCR, email, Drive or paid AI. */
export async function syntheticReceiptPdf(
  document: WaitingDocument,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({
      size: 'A4',
      margin: 52,
      info: {
        Title: 'SYNTHETIC DEMO RECEIPT',
        CreationDate: new Date(document.documentDate + 'T00:00:00Z'),
        ModDate: new Date(document.documentDate + 'T00:00:00Z'),
        Creator: 'Keepintax webinar',
        Producer: 'Keepintax webinar',
      },
    });
    const chunks: Buffer[] = [];
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('error', reject);
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf
      .fontSize(22)
      .text(
        document.paymentFixtureId
          ? 'DEMO ONLY - SYNTHETIC RECEIPT'
          : 'DEMO ONLY - UNPAID INVOICE',
      );
    pdf
      .moveDown()
      .fontSize(12)
      .text('Not a tax document. No payment was made.');
    pdf.moveDown().text(`Document: ${document.fixtureId}`);
    pdf.text(`Date: ${document.documentDate}`);

    pdf.moveDown().text('Services / goods: 1 unit');
    pdf
      .font(resolvePath(__dirname, '../../../assets/fonts/Simpler-Regular.otf'))
      .fontSize(14)
      .text(document.description.split(' ').reverse().join(' '), {
        align: 'right',
      });
    pdf.font('Helvetica').fontSize(12).moveDown();
    pdf.text(
      `${
        document.paymentFixtureId ? 'Paid total' : 'Amount due'
      }: ${document.amount.toFixed(2)} ${document.currency}`,
    );
    if (document.breakdown) {
      pdf.text(`Before VAT: ${document.breakdown.amountBeforeVat} ILS`);
      pdf.text(`VAT: ${document.breakdown.vat} ILS`);
    } else {
      pdf.text('VAT breakdown: unknown; manual review required.');
    }
    pdf
      .moveDown()
      .text(
        'This sample was generated locally. Email access and OCR were simulated.',
      );
    pdf.end();
  });
}
