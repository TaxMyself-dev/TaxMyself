import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
export interface PerformanceSample {
  phase: string;
  ms: number;
  failure?: string;
}
// Never forward an exception, message, SQL or provider payload to a probe.
const safeCodes = new Set([
  'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE',
  'ER_LOCK_WAIT_TIMEOUT', 'ER_LOCK_DEADLOCK', 'ER_CON_COUNT_ERROR', 'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_SEQUENCE_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  'TimeoutError', 'AbortError', 'SyntaxError', 'PREVIEW_MODEL_UNAVAILABLE',
  'PREVIEW_MODEL_INCOMPLETE', 'MODEL_NOT_CONFIGURED', 'BULK_ROW_SET_INVALID',
  'PREVIEW_INPUT_TOO_LARGE', 'CONSENT_CHANGED', 'PROFILE_CHANGED', 'BANKING_CHANGED',
]);
export function diagnosticCode(error: any): string {
  try {
    for (const value of [error?.code, error?.cause?.code, error?.message, error?.name])
      if (safeCodes.has(value)) return value;
  } catch { /* even malformed thrown objects must pass through unchanged */ }
  return 'UNKNOWN';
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
  let failure: string | undefined;
  try {
    return await work();
  } catch (error) {
    failure = diagnosticCode(error);
    throw error;
  } finally {
    try {
      sink({ phase, ms: performance.now() - start, ...(failure && { failure }) });
    } catch {
      /* observation must not affect work */
    }
  }
}
