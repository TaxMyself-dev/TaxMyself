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
      const evidence = new Map(
        profile.transactions.map((t, id) => [
          id,
          { personal: t.kind === 'פרטי', document: !!t.document },
        ]),
      );
      const result = webinarSummary(rows, evidence);
      expect(result.months.map((m) => m.net)).toEqual(
        i ? [15039, 16462, 18088] : [-1386, -280, -908],
      );
      expect(result.months[2]).toMatchObject(
        i
          ? {
              householdIn: 10600,
              businessIn: 24600,
              businessOut: 8077,
              householdOut: 9035,
              subscriptions: 403,
            }
          : {
              householdIn: 0,
              businessIn: 7800,
              businessOut: 3399,
              householdOut: 5309,
              subscriptions: 212,
            },
      );
      expect(result.missingDocuments).toEqual([
        {
          merchant: i ? 'KSP' : 'קרביץ',
          date: '2026-11-24',
          amount: i ? 349 : 160,
        },
      ]);
      const pending = profile.transactions.findIndex(
        (t) => t.classification === 'ידני',
      );
      evidence.get(pending).document = true;
      expect(webinarSummary(rows, evidence).missingDocuments).toEqual([]);
      evidence.get(pending).personal = true;
      expect(webinarSummary(rows, evidence).months[2]).toMatchObject({
        businessOut: i ? 7728 : 3239,
      });
      expect(webinarSummary([], evidence).months).toEqual([]);
    },
  );
});
