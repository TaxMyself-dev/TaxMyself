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
        CreationDate: new Date('2026-11-01T00:00:00Z'),
        ModDate: new Date('2026-11-01T00:00:00Z'),
        Creator: 'Keepintax DEV fixture',
        Producer: 'Keepintax DEV fixture',
      },
    });
    const chunks: Buffer[] = [];
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('error', reject);
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.fontSize(22).text('DEMO ONLY - SYNTHETIC RECEIPT');
    pdf
      .moveDown()
      .fontSize(12)
      .text('Not a tax document. No payment was made.');
    pdf.moveDown().text(`Document: ${document.fixtureId}`);
    pdf.text(`Date: ${document.documentDate}`);
    pdf.text(`Synthetic supplier: ${document.paymentFixtureId}`);
    pdf.moveDown().text('Services / goods: 1 unit');
    pdf
      .font(resolvePath(__dirname, '../../../assets/fonts/Simpler-Regular.otf'))
      .fontSize(14)
      .text(document.description.split(' ').reverse().join(' '), {
        align: 'right',
      });
    pdf.font('Helvetica').fontSize(12).moveDown();
    pdf.text(`Paid total: ${document.amount.toFixed(2)} ${document.currency}`);
    pdf.text('VAT breakdown: unknown; manual review required.');
    pdf
      .moveDown()
      .text(
        'This sample was generated locally. Email access and OCR were simulated.',
      );
    pdf.end();
  });
}
