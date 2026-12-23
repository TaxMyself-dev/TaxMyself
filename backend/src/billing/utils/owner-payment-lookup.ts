/** A local cancellation option, never a statement that no money moved on another terminal. */
export function hasFreshNotFoundLookup(attempt: {
  failureCategory?: string | null; providerResponseCode?: number | null; lastReconciledAt?: Date | null;
}, now = new Date()): boolean {
  const age = now.getTime() - new Date(attempt.lastReconciledAt ?? 0).getTime();
  return attempt.failureCategory === 'LOOKUP_NOT_FOUND' && attempt.providerResponseCode === 9998 &&
    !!attempt.lastReconciledAt && age >= 0 && age < 10 * 60_000;
}
