import { ConflictException } from '@nestjs/common';
import { onboardingDateSql, onboardingWindow } from '../shared/onboarding-window';

// Same reset-pinned calendar as the synthetic collector. Ordinary owners keep
// the rolling onboarding window, including its Jerusalem day cutoff.
export function classificationWindow(demo?: { webinarMonth?: string }) {
  if (!demo) return onboardingWindow();
  const month = demo.webinarMonth ?? onboardingWindow().to.slice(0, 7);
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw new ConflictException('INVALID_WEBINAR_MONTH');
  const [year, m] = month.split('-').map(Number);
  return {
    from: new Date(Date.UTC(year, m - 4, 1)).toISOString().slice(0, 10),
    to: new Date(Date.UTC(year, m - 1, 0)).toISOString().slice(0, 10),
  };
}
export function classificationDateSql(demo?: { webinarMonth?: string }) {
  if (!demo) return onboardingDateSql();
  const { from, to } = classificationWindow(demo);
  return ` AND c.transactionDate >= '${from}' AND c.transactionDate < DATE_ADD('${to}', INTERVAL 1 DAY) `;
}
