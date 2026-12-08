import {
  OnboardingDemoKey,
  waitingOnboardingFixture,
} from './registration.fixture';
/** Additive fixture planning only. Existing rows and user-entered state are immutable. */
export function missingOnboardingPayments(
  key: OnboardingDemoKey,
  existingIds: readonly string[],
) {
  const payments = waitingOnboardingFixture(key).payments;
  const expected = new Set(payments.map((p) => p.fixtureId));
  if (
    payments.length !== 20 ||
    new Set(existingIds).size !== existingIds.length ||
    existingIds.some((id) => !expected.has(id))
  )
    throw Error('UNEXPECTED_DEMO_TRANSACTION_SET');
  return payments.filter((p) => !existingIds.includes(p.fixtureId));
}
