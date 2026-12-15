import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
export interface PerformanceSample {
  phase: string;
  ms: number;
}
const probes = new AsyncLocalStorage<(sample: PerformanceSample) => void>();
/** Opt-in, request-local numeric diagnostics only. Never records payloads or credentials. */
export const withPerformanceProbe = <T>(
  sink: (sample: PerformanceSample) => void,
  work: () => Promise<T>,
) => {
  const outer = probes.getStore();
  return probes.run(sample => {
    try { sink(sample); } catch { /* best effort */ }
    outer?.(sample);
  }, work);
};
export function recordPerformance(phase: string, ms: number) {
  try { probes.getStore()?.({ phase, ms }); } catch { /* best effort */ }
}
export async function timed<T>(
  phase: string,
  work: () => Promise<T>,
): Promise<T> {
  const sink = probes.getStore();
  if (!sink) return work();
  const start = performance.now();
  try {
    return await work();
  } finally {
    try {
      sink({ phase, ms: performance.now() - start });
    } catch {
      /* observation must not affect work */
    }
  }
}
