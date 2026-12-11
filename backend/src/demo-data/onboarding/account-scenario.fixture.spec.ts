import { onboardingAccountScenario } from './account-scenario.fixture';
import { waitingOnboardingFixture } from './registration.fixture';
describe('explicit demo account-context scenarios', () => {
  it.each(['exempt', 'licensed'] as const)(
    '%s maps every source and has both business and household payment coverage',
    (key) => {
      const fixture = waitingOnboardingFixture(key),
        plan = onboardingAccountScenario(key);
      expect(Object.keys(plan.sourceAccounts).sort()).toEqual(
        fixture.sources.map((s) => s.sourceName).sort(),
      );
      for (const usage of ['business', 'home']) {
        const account = plan.accounts.find((a) => a.usage === usage)!;
        expect(account).toBeDefined();
        expect(
          fixture.payments.some(
            (p) =>
              p.amount < 0 &&
              plan.sourceAccounts[p.paymentIdentifier!] === account.key,
          ),
        ).toBe(true);
      }
      expect(new Set(plan.accounts.map((a) => a.name)).size).toBe(
        plan.accounts.length,
      );
    },
  );
  it('opposes the prior for selected realistic purchases without embedding answers in names', () => {
    for (const [key, merchant, usage] of [
      ['exempt', 'Adobe', 'home'],
      ['exempt', 'קאנטרי גבעתיים', 'business'],
      ['licensed', 'AnyDesk', 'home'],
    ] as const) {
      const plan = onboardingAccountScenario(key),
        p = waitingOnboardingFixture(key).payments.find(
          (p) => p.merchantName === merchant,
        )!;
      expect(plan.sourceAccounts[p.paymentIdentifier!]).toBe(usage);
    }
  });
});
