/** Phase sums overlap when concurrent; wall time is measured independently. */
export class EmailPullMetrics {
  private readonly started = Date.now();
  private readonly phases: Record<string, { calls: number; failures: number; sumMs: number; maxMs: number }> = {};
  async measure<T>(phase: string, operation: () => Promise<T>): Promise<T> {
    const entry = this.phases[phase] ||= { calls: 0, failures: 0, sumMs: 0, maxMs: 0 };
    entry.calls++; const start = Date.now();
    try { return await operation(); } catch (error) { entry.failures++; throw error; }
    finally { const ms = Date.now()-start; entry.sumMs += ms; entry.maxMs = Math.max(entry.maxMs, ms); }
  }
  snapshot() { return { wallMs: Date.now()-this.started, phaseSumsOverlap: true, phases: this.phases }; }
}

/** One scanner owns the process-wide slot; separate bounded metadata/download waves. */
export function emailScanConcurrency(): number {
  const value = Number(process.env.EMAIL_SCAN_CONCURRENCY ?? 4);
  return Number.isInteger(value) && value >= 1 && value <= 8 ? value : 4;
}

/** Keep free slots busy without retaining an unbounded mailbox/file queue.
 * Stop admission on an unexpected failure, but settle all already-started work.
 */
export async function settleEmailPool<T>(items: T[], concurrency: number,
  operation: (item: T) => Promise<void>, canStart: () => boolean = () => true,
): Promise<PromiseSettledResult<void>[]> {
  const results: PromiseSettledResult<void>[] = [];
  let next = 0, failed = false;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!failed && canStart()) {
      const index = next++;
      if (index >= items.length) return;
      try { await operation(items[index]); results[index] = { status: 'fulfilled', value: undefined }; }
      catch (reason) { failed = true; results[index] = { status: 'rejected', reason }; }
    }
  }));
  return results.filter(Boolean);
}
