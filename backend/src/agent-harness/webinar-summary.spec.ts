import { webinarSummary } from './webinar-summary';
import scenarios = require('../demo-data/onboarding/webinar.json');
import type { TransactionRow } from './agent-domain.types';
describe('webinar chat facts from currently visible data', () => {
  it.each([0, 1])(
    'computes the approved figures for profile %i and changes after manual edits',
    (i) => {
      const profile = scenarios[i];
      const rows = profile.transactions.map(
        (t, id) =>
          ({
            id,
            date: t.date,
            amount: t.amount,
            merchant: t.merchant,
            state: 'classified',
          } as TransactionRow),
      );
      const evidence = new Map<number, { personal: boolean; document: boolean }>(
        profile.transactions.map((t, id) => [
          id,
          { personal: t.kind === 'פרטי', document: !!t.document },
        ] as const),
      );
      const result = webinarSummary(rows, evidence);
      expect(result.months.map((m) => m.net)).toEqual(
        i ? [4391.56, 6001.65, 8533.90] : [4562.79, 5627.25, 5047.95],
      );
      expect(result.months[2]).toMatchObject(
        i
          ? {
              householdIn: 0,
              businessIn: 28200,
              businessOut: 10909.36,
              householdOut: 8756.74,
              subscriptions: 724.85,
            }
          : {
              householdIn: 5300,
              businessIn: 7800,
              businessOut: 3033.77,
              householdOut: 5018.28,
              subscriptions: 365.34,
            },
      );
      expect(result.missingDocuments).toEqual([
        {
          merchant: i ? 'קרביץ' : 'KSP',
          date: '2026-11-24',
          amount: i ? 349.95 : 160.95,
        },
      ]);
      const pending = profile.transactions.findIndex(
        (t) => t.kind === 'הוצאה עסקית' && !t.document,
      );
      expect(pending).toBeGreaterThanOrEqual(0);
      evidence.get(pending).document = true;
      expect(webinarSummary(rows, evidence).missingDocuments).toEqual([]);
      evidence.get(pending).personal = true;
      expect(webinarSummary(rows, evidence).months[2]).toMatchObject({
        businessOut: i ? 10559.41 : 2872.82,
      });
      expect(webinarSummary([], evidence).months).toEqual([]);
    },
  );
});
