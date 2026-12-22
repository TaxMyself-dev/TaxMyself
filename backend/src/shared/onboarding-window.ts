/** Calendar arithmetic, including short months and leap days. */
export function monthsBefore(isoDay: string, count: number): string {
  const [year, month, day] = isoDay.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - count, 0));
  last.setUTCDate(Math.min(day, last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}

/** Current Jerusalem calendar month and the two preceding months, through today. */
export function onboardingWindow(now = new Date()) {
  const to = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const [year, month] = to.split('-').map(Number);
  const from = new Date(Date.UTC(year, month - 3, 1))
    .toISOString()
    .slice(0, 10);
  return { from, to };
}
export function onboardingDateSql(alias = 'c', now = new Date()) {
  if (!/^[a-z]+$/.test(alias)) throw new Error('INVALID_SQL_ALIAS');
  const { from, to } = onboardingWindow(now);
  return ` AND ${alias}.transactionDate >= '${from}' AND ${alias}.transactionDate < DATE_ADD('${to}', INTERVAL 1 DAY) `;
}
export function onboardingIncludes(date: Date | string, now = new Date()) {
  return transactionWithinWindow(date, onboardingWindow(now));
}
export function transactionWithinWindow(date: Date | string, window: { from: string; to: string }) {
  const day =
    date instanceof Date
      ? Number.isNaN(date.getTime())
        ? ''
        : date.toISOString().slice(0, 10)
      : String(date || '').slice(0, 10);
  const { from, to } = window;
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= from && day <= to;
}
