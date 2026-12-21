import { BadGatewayException, PayloadTooLargeException } from '@nestjs/common';
import * as archiver from 'archiver';
import { Workbook } from 'exceljs';
import { ExtractedDocument } from '../documents/extracted-document.entity';
import { summarizeHome } from './home-beta.model';

type Payment = ReturnType<typeof summarizeHome>['rows'][number];

export async function buildHomeZip(
  docs: ExtractedDocument[],
  rows: Payment[],
  download: (id: number) => Promise<{ buffer: Buffer; filename: string }>,
) {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('מסמכי הוצאות', { views: [{ rightToLeft: true }] });
  const missing = workbook.addWorksheet('ללא קובץ', { views: [{ rightToLeft: true }] });
  sheet.addRow(['תאריך', 'ספק', 'סכום', 'מטבע', 'סיווג', 'מצב', 'קובץ']);
  missing.addRow(['תאריך', 'תנועה', 'סכום', 'מטבע', 'סיווג', 'מצב']);
  for (const row of rows) {
    if (row.kind !== 'business' || !['paper', 'missing'].includes(row.evidence)) continue;
    missing.addRow([
      row.date,
      row.name,
      Math.abs(row.amount),
      row.currency,
      row.subCategory,
      row.evidence === 'paper' ? 'מסמך פיזי' : 'חסר מסמך',
    ]);
  }
  const files = new Map<string, { name: string; buffer: Buffer }>();
  let size = 0;
  for (const d of docs) {
    let file = files.get(d.driveFileId);
    if (!file) {
      const { buffer, filename } = await download(d.id);
      if (!buffer?.length) throw new BadGatewayException('לא ניתן להוריד את אחד המסמכים');
      size += buffer.length;
      if (size > 100 * 1024 ** 2) throw new PayloadTooLargeException();
      const ext = filename.match(/\.(pdf|jpe?g|png|webp)$/i)?.[0] || '.bin';
      const label = (d.supplier || 'מסמך').replace(/[^\p{L}\p{N} -]/gu, '_').slice(0, 55);
      const folder = d.matchedTransactionId ? 'מסמכים משויכים' : 'מסמכים ללא תנועה';
      file = { name: folder + '/' + d.date + '_' + label + '_' + d.id + ext, buffer };
      files.set(d.driveFileId, file);
    }
    sheet.addRow([
      d.date,
      d.supplier,
      d.amount == null ? null : Number(d.amount),
      d.currency || 'ILS',
      d.subCategory,
      d.status === 'approved' ? 'אושר' : 'ממתין לאישור',
      file.name,
    ]);
  }
  for (const tab of workbook.worksheets) {
    tab.getRow(1).font = { bold: true };
    tab.columns.forEach((col, i) => {
      col.width = i === 6 ? 55 : 22;
    });
  }
  const report = await workbook.xlsx.writeBuffer();
  const zip = archiver('zip', { zlib: { level: 5 } });
  const chunks: Buffer[] = [];
  const completed = new Promise<Buffer>((resolve, reject) => {
    zip.on('data', (chunk) => chunks.push(chunk));
    zip.once('error', reject);
    zip.once('end', () => resolve(Buffer.concat(chunks)));
  });
  for (const file of files.values()) zip.append(file.buffer, { name: file.name });
  zip.append(Buffer.from(report), { name: 'ריכוז הוצאות.xlsx' });
  await Promise.all([completed, zip.finalize()]);
  return completed;
}
