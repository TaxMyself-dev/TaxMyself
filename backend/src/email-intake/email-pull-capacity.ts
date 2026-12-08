const EXTENDED_MEMORY = 3 * 1024 * 1024 * 1024;

/** Extended parallelism requires a measured container limit of at least 3GiB. */
export function emailScanConcurrency(limit = process.constrainedMemory() || 0): number {
  const requested = Number(process.env.EMAIL_SCAN_CONCURRENCY ?? 4);
  if (!Number.isInteger(requested) || requested < 1 || requested > 12) return 4;
  return requested > 8 && limit < EXTENDED_MEMORY ? 8 : requested;
}
export function emailBrowserConcurrency(limit = process.constrainedMemory() || 0): number {
  return Number(process.env.EMAIL_LINK_BROWSER_CONCURRENCY ?? 1) === 2 && limit >= EXTENDED_MEMORY ? 2 : 1;
}
