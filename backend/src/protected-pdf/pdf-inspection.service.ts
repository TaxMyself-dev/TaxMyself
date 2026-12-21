import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { runIsolatedPdfParser } from './pdf-parser-process';

export type PdfInspection =
  | { kind: 'readable'; pages: number }
  | { kind: 'password_required' | 'invalid' | 'limit' };
const MAX_BYTES = 10 * 1024 * 1024;

// Process-wide admission is opt-in until Linux measurements select a default.
let active = 0;
const waiters: Array<() => void> = [];
async function acquire(): Promise<() => void> {
  const raw = process.env.PDF_INSPECTION_MAX_CONCURRENCY;
  if (!raw) return () => undefined;
  const cap = Number(raw);
  if (!Number.isInteger(cap) || cap < 1 || cap > 8)
    throw new Error('Invalid PDF_INSPECTION_MAX_CONCURRENCY');
  if (active >= cap)
    await new Promise<void>((resolve) => waiters.push(resolve));
  else active++;
  return () => {
    const next = waiters.shift();
    if (next) next();
    else active--;
  };
}

@Injectable()
export class PdfInspectionService {
  private readonly logger = new Logger(PdfInspectionService.name);
  // Weak buffer identity avoids retaining a second corpus of private documents.
  // Hash also prevents reuse after mutation. Results never cross a process/API.
  private readonly inspections = new WeakMap<
    Buffer,
    { hash: string; pending: Promise<PdfInspection> }
  >();
  async inspect(bytes: Buffer): Promise<PdfInspection> {
    if (!bytes?.length || bytes.subarray(0, 5).toString() !== '%PDF-')
      return { kind: 'invalid' };
    if (bytes.length > MAX_BYTES) return { kind: 'limit' };
    const hash = createHash('sha256').update(bytes).digest('hex');
    const cached = this.inspections.get(bytes);
    if (cached?.hash === hash) {
      const start = performance.now();
      const result = await cached.pending;
      this.logger.debug(
        JSON.stringify({
          event: 'pdf.inspection.reused',
          waitMs: performance.now() - start,
        }),
      );
      return { ...result };
    }
    const pending = this.inspectOnce(bytes);
    const entry = { hash, pending };
    this.inspections.set(bytes, entry);
    try {
      const result = await pending;
      // A file might be transiently unavailable. Never cache a timeout/limit/error.
      if (
        !['readable', 'password_required'].includes(result.kind) &&
        this.inspections.get(bytes) === entry
      )
        this.inspections.delete(bytes);
      return { ...result };
    } catch (error) {
      if (this.inspections.get(bytes) === entry) this.inspections.delete(bytes);
      throw error;
    }
  }
  private async inspectOnce(bytes: Buffer): Promise<PdfInspection> {
    const queuedAt = performance.now();
    const release = await acquire();
    const queueWaitMs = performance.now() - queuedAt;
    let released = false;
    const releaseOnce = () => {
      if (!released) {
        released = true;
        release();
      }
    };
    try {
      const result = await runIsolatedPdfParser(
        bytes,
        'inspect',
        15000,
        (d) =>
          this.logger.debug(
            JSON.stringify({ event: 'pdf.inspection', queueWaitMs, ...d }),
          ),
        releaseOnce,
      );
      if (result.kind === 'readable') return result;
      if (result.kind === 'password_required' || result.kind === 'limit')
        return { kind: result.kind };
      return { kind: 'invalid' };
    } catch (error) {
      releaseOnce();
      throw error;
    }
  }
}
