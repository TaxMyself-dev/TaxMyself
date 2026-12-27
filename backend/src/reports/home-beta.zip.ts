import { BadGatewayException, PayloadTooLargeException } from '@nestjs/common';
import * as archiver from 'archiver';
import { ExtractedDocument } from '../documents/extracted-document.entity';
import { homePeriod } from './home-beta.model';

export function homeZipName(period: string) {
  const { from, until } = homePeriod(period);
  if (period.length === 4) return 'מסמכים ' + period + '.zip';
  const month = new Intl.DateTimeFormat('he-IL', { month: 'long', timeZone: 'UTC' });
  return 'מסמכים ' + month.format(Date.parse(from)) + '–' + month.format(Date.parse(until) - 1)
    + ' ' + from.slice(0, 4) + '.zip';
}

export async function buildHomeZip(
  docs: ExtractedDocument[],
  download: (id: number) => Promise<{ buffer: Buffer; filename: string }>,
) {
  const files = new Map<string, { name: string; buffer: Buffer }>();
  let size = 0;
  for (const d of docs) {
    if (files.has(d.driveFileId)) continue;
    const { buffer, filename } = await download(d.id);
    if (!buffer?.length) throw new BadGatewayException('לא ניתן להוריד את אחד המסמכים');
    size += buffer.length;
    if (size > 100 * 1024 ** 2) throw new PayloadTooLargeException();
    const ext = filename.match(/\.(pdf|jpe?g|png|webp)$/i)?.[0] || '.bin';
    const label = (d.supplier || 'מסמך').replace(/[^\p{L}\p{N} -]/gu, '_').slice(0, 55);
    const folder = d.matchedTransactionId ? 'מסמכים משויכים' : 'מסמכים ללא תנועה';
    files.set(d.driveFileId, { name: folder + '/' + d.date + '_' + label + '_' + d.id + ext, buffer });
  }
  const zip = archiver('zip', { zlib: { level: 5 } });
  const chunks: Buffer[] = [];
  const completed = new Promise<Buffer>((resolve, reject) => {
    zip.on('data', (chunk) => chunks.push(chunk));
    zip.once('error', reject);
    zip.once('end', () => resolve(Buffer.concat(chunks)));
  });
  for (const file of files.values()) zip.append(file.buffer, { name: file.name });
  await Promise.all([completed, zip.finalize()]);
  return completed;
}
