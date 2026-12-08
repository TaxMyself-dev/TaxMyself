import { AsyncLocalStorage } from 'async_hooks';

/** Request-local cancellation; never changes another request's transport options. */
export const documentExecution = new AsyncLocalStorage<AbortSignal>();
const executionDeadlines = new WeakMap<AbortSignal, number>();
export function setDocumentExecutionDeadline(
  signal: AbortSignal,
  deadline: number,
): void {
  executionDeadlines.set(signal, deadline);
}
export function assertDocumentExecution(minimumRemainingMs = 0): void {
  const deadline = executionDeadlines.get(documentExecution.getStore());
  if (
    minimumRemainingMs &&
    deadline !== undefined &&
    deadline - Date.now() < minimumRemainingMs
  )
    throw new Error('DOCUMENT_PREPARATION_BUDGET_EXHAUSTED');
  if (documentExecution.getStore()?.aborted)
    throw new Error('DOCUMENT_ROUND_CANCELLED');
}
export function documentTransportOptions() {
  const signal = documentExecution.getStore();
  assertDocumentExecution();
  return signal ? { signal, timeout: 30000, retry: false } : {};
}
export function schedulerDispatch(): boolean {
  return ['scheduler', 'tasks'].includes(
    process.env.DOCUMENT_AI_DISPATCH_MODE || '',
  );
}
