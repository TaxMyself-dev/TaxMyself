import { AsyncLocalStorage } from 'async_hooks';
import { EmailStage, safePipelineError } from './email-pipeline.policy';
export interface PipelineTrace {
  runId: string; itemId?: string; stage: EmailStage;
  record: (outcome: string, input: Record<string, any>) => Promise<void>;
}
export const pipelineTrace = new AsyncLocalStorage<PipelineTrace>();
/** Elapsed round trip includes remote execution/network; it is not labelled pure waiting. */
export async function pipelineTimed<T>(reason: string, action: () => Promise<T>): Promise<T> {
  const trace = pipelineTrace.getStore();
  if (!trace) return action();
  await trace.record('DEPENDENCY_STARTED', { reason });
  const started = performance.now();
  try { const result = await action(); await trace.record('DEPENDENCY_SUCCEEDED', { reason, elapsedMs: performance.now() - started }); return result; }
  catch (error) { await trace.record('DEPENDENCY_FAILED', { reason, elapsedMs: performance.now() - started, ...safePipelineError(error) }); throw error; }
}
