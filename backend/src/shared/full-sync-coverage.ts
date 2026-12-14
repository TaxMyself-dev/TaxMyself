// Conservative optimization only. Restart/replica miss falls back to an ordinary pull.
type Coverage = { runId: string; from: string; to: string; expires: number };
const coverage = new Map<string, Coverage>();
export function recordFullSyncCoverage(
  owner: string,
  runId: string,
  from: string,
  to: string,
) {
  if (
    !runId ||
    !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(to) ||
    from > to
  )
    return;
  coverage.delete(owner);
  coverage.set(owner, { runId, from, to, expires: Date.now() + 86400000 });
  while (coverage.size > 1000) coverage.delete(coverage.keys().next().value!);
}
export function fullSyncCoverage(owner: string, runId?: string | null) {
  const found = coverage.get(owner);
  if (!found || found.expires <= Date.now() || found.runId !== runId)
    return null;
  return { from: found.from, to: found.to };
}
