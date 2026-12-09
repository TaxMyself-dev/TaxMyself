export function retryAfterSeconds(
  headers: any,
  now = Date.now(),
): number | undefined {
  const raw =
    typeof headers?.get === 'function'
      ? headers.get('retry-after')
      : headers?.['retry-after'];
  if (raw === undefined || raw === null || String(raw).trim() === '')
    return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(String(raw));
  return Number.isFinite(date) ? Math.max(0, (date - now) / 1000) : undefined;
}
