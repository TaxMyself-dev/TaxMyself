// Container-aware Node metrics; no process/host configuration is changed.
// Pause only new email work. Existing leases/jobs finish normally.
export function hasEmailMemoryHeadroom(
  limit = process.constrainedMemory() || 0,
  available = (process as typeof process & { availableMemory?: () => number }).availableMemory?.() ?? NaN,
): boolean {
  // Unconstrained/local environments do not provide a reliable container limit.
  if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(available) || available < 0) return true;
  const reserve = Math.min(512 * 1024 * 1024, limit / 4);
  return available >= reserve;
}
