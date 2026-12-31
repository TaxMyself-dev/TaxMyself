import { execFile } from 'node:child_process';
import sharp = require('sharp');
import { AnalysisInputError } from './document-ai.types';

const limit = 16 * 1024 * 1024;

// Original Drive bytes + checksum never change. Only re-encode on EXIF rotation,
// and use lossless PNG so narrow agorot columns survive orientation correction.
export async function orientedImage(bytes: Buffer, mimeType: string) {
  if (!['image/jpeg','image/png','image/webp'].includes(mimeType)) return { bytes, mimeType };
  try {
    const image = sharp(bytes, { limitInputPixels: 32_000_000 });
    const { orientation, pages } = await image.metadata();
    if (orientation && orientation !== 1 && (!pages || pages === 1)) {
      const rotated = await image.autoOrient().png().toBuffer();
      if (rotated.length <= limit) return { bytes: rotated, mimeType: 'image/png' };
    }
  } catch {
    // Bad or unsupported metadata must not destroy a previously usable input.
  }
  return { bytes, mimeType };
}

function renderPage(bytes: Buffer, page: number, budget: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Fixed command; all untrusted input travels over stdin, never through the shell.
    const child = execFile('/bin/sh', ['-c',
      'ulimit -v 524288 && ulimit -t 6 && exec pdftoppm -f "$1" -l "$1" -scale-to 2000 -singlefile -png -',
      'render', String(page)], {
      env: { PATH: '/usr/bin:/bin', HOME: '/nonexistent', LANG: 'C' },
      encoding: 'buffer', timeout: 8500, killSignal:'SIGKILL', maxBuffer: budget,
    }, (error, stdout) => {
      if (error || stdout.length < 8 || stdout.readUInt32BE(0) !== 0x89504e47) {
        reject(new AnalysisInputError('PDF_RENDER_FAILED'));
      } else resolve(stdout);
    });
    child.stdin?.on('error', () => {}).end(bytes);
  });
}

// Render only a retained, already inspected PDF on an explicit owner retry.
// Do not discard pages or issue a second provider call on render failure.
export async function renderForRetry(bytes: Buffer, pages: number) {
  if (!Number.isSafeInteger(pages) || pages < 1 || pages > 5 || bytes.length > 10*1024*1024)
    throw new AnalysisInputError('PDF_RENDER_LIMIT');
  const result: Buffer[] = [];
  let budget = limit;
  for (let page=1; page<=pages; page++) {
    if (budget < 1024) throw new AnalysisInputError('PDF_RENDER_LIMIT');
    const image = await renderPage(bytes,page,budget);
    budget -= image.length;
    result.push(image);
  }
  return result;
}
