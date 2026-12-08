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
