import { onboardingRuleGroupKey } from './onboarding-recurring';

describe('onboarding recurring bank charges', () => {
  const row = {
    billId: 2,
    merchantName: 'לאומי ויזה',
    note: 'חיוב כרטיס',
  };

  it('uses the merchant and bill and ignores differences in the description', () => {
    expect(onboardingRuleGroupKey(row)).toBe(onboardingRuleGroupKey({ ...row, note: 'חיוב נוסף' }));
    expect(onboardingRuleGroupKey({ ...row, billId: 3 })).not.toBe(onboardingRuleGroupKey(row));
  });

  it.each(['לאומי דביט', 'כרטיס דיירקט', 'חיוב מיידי'])(
    'keeps %s out of the recurring group',
    (note) => expect(onboardingRuleGroupKey({ ...row, note })).toBeNull(),
  );
});
