import { totalmem } from 'node:os';

// Shared by all updated scanners on the same database.
export const EMAIL_SCAN_RUN_LIMIT = 2;
export const EMAIL_SCAN_SOURCE_LIMIT = 8;

const EXTENDED_MEMORY = 3 * 1024 * 1024 * 1024;

/** Extended parallelism requires a measured container limit of at least 3GiB. */
export function emailScanConcurrency(limit = process.constrainedMemory() || 0): number {
  const requested = Number(process.env.EMAIL_SCAN_CONCURRENCY ?? 4);
  if (!Number.isInteger(requested) || requested < 1 || requested > 12) return 4;
  return requested > 8 && limit < EXTENDED_MEMORY ? 8 : requested;
}
function browserMemoryLimit(): number {
  const limit = process.constrainedMemory();
  if (limit) return limit;
  // Windows does not report a process constraint for this local worktree.
  if (process.platform === 'win32' && process.env.LOCAL_EMAIL_JOBS === 'true') return totalmem();
  return 0;
}

export function emailBrowserConcurrency(limit = browserMemoryLimit()): number {
  return Number(process.env.EMAIL_LINK_BROWSER_CONCURRENCY ?? 1) === 2 && limit >= EXTENDED_MEMORY ? 2 : 1;
}
