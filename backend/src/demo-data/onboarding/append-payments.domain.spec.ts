import { missingOnboardingPayments } from './append-payments.domain';
import { waitingOnboardingFixture } from './registration.fixture';
describe('additive twenty-payment demo expansion', () => {
  it.each(['exempt', 'licensed'] as const)(
    '%s preserves stable old IDs and inserts missing rows only',
    (key) => {
      const fixture = waitingOnboardingFixture(key),
        original = fixture.payments.slice(0, key === 'exempt' ? 8 : 12);
      const additions = missingOnboardingPayments(
        key,
        original.map((p) => p.fixtureId),
      );
      expect(additions).toHaveLength(20 - original.length);
      expect(additions.every((p) => p.amount < 0)).toBe(true);
      expect(
        additions.every(
          (p) => !original.some((old) => old.fixtureId === p.fixtureId),
        ),
      ).toBe(true);
      expect(
        missingOnboardingPayments(
          key,
          fixture.payments.map((p) => p.fixtureId),
        ),
      ).toEqual([]);
    },
  );
  it('refuses unrelated and duplicate existing IDs instead of deleting or overwriting them', () => {
    expect(() =>
      missingOnboardingPayments('exempt', ['unrelated-user-payment']),
    ).toThrow('UNEXPECTED');
    expect(() =>
      missingOnboardingPayments('exempt', [
        'onboarding-exempt-payment-1',
        'onboarding-exempt-payment-1',
      ]),
    ).toThrow('UNEXPECTED');
  });
});
