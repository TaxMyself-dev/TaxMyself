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
        i ? [4391.56, 6001.65, 5533.90] : [4562.79, 5627.25, 5047.95],
      );
      if (i === 1) {
        expect(result.months.reduce((sum, m) => sum + Math.round(m.businessOut * 100), 0))
          .toBe(2779819 + 300000);
      }
      expect(result.months[2]).toMatchObject(
        i
          ? {
              householdIn: 0,
              businessIn: 28200,
              businessOut: 13909.36,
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
        ...(i ? [
          { merchant: 'מוניות מפרץ חיפה', date: '2026-11-17', amount: 94.13 },
          { merchant: 'ברק אקספרס שליחויות', date: '2026-11-19', amount: 72.48 },
        ] : [
          { merchant: 'פרטנר פייבר – אינטרנט', date: '2026-11-07', amount: 99.95 },
          { merchant: 'RenderNest Cloud', date: '2026-11-14', amount: 780.46 },
        ]),
        {
          merchant: i ? 'קרביץ' : 'KSP',
          date: '2026-11-24',
          amount: i ? 349.95 : 160.95,
        },
        ...(i ? [{ merchant: 'אופק מדידות', date: '2026-11-28', amount: 3000 }] : []),
      ]);
      if (i) {
        const survey = profile.transactions.findIndex(t => t.id === 'TA3-63');
        evidence.get(survey).document = true;
        const completed = webinarSummary(rows, evidence);
        expect(completed.months).toEqual(result.months);
        expect(completed.missingDocuments).toEqual(result.missingDocuments.slice(0, 3));
      }
      const pending = profile.transactions.findIndex(
        (t) => t.id === (i ? 'TA3-19' : 'AV3-13'),
      );
      expect(pending).toBeGreaterThanOrEqual(0);
      evidence.get(pending).document = true;
      expect(webinarSummary(rows, evidence).missingDocuments).toEqual(result.missingDocuments.slice(0, 2));
      evidence.get(pending).personal = true;
      expect(webinarSummary(rows, evidence).months[2]).toMatchObject({
        businessOut: i ? 13559.41 : 2872.82,
      });
      expect(webinarSummary([], evidence).months).toEqual([]);
    },
  );
});
