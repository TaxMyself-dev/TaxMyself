/** A local cancellation option, never a statement that no money moved on another terminal. */
export function hasFreshNotFoundLookup(attempt: {
  failureCategory?: string | null; providerResponseCode?: number | null; lastReconciledAt?: Date | null;
}, now = new Date()): boolean {
  const age = now.getTime() - new Date(attempt.lastReconciledAt ?? 0).getTime();
  return attempt.failureCategory === 'LOOKUP_NOT_FOUND' && attempt.providerResponseCode === 9998 &&
    // MySQL DATETIME rounds to whole seconds and can be just ahead of the request clock.
    !!attempt.lastReconciledAt && age >= -1000 && age < 10 * 60_000;
}
