import {
  onboardingWindow,
  onboardingIncludes,
  onboardingDateSql,
} from './onboarding-window';
describe('initial classification calendar window', () => {
  it('uses Jerusalem day and rolls over years', () => {
    expect(onboardingWindow(new Date('2026-12-31T23:30:00Z'))).toEqual({
      from: '2026-11-01',
      to: '2027-01-01',
    });
    expect(onboardingWindow(new Date('2026-12-12T10:00:00Z'))).toEqual({
      from: '2026-10-01',
      to: '2026-12-12',
    });
  });
  it('includes both endpoints and rejects earlier, later and invalid dates', () => {
    const now = new Date('2026-12-12T10:00:00Z');
    for (const date of ['2026-10-01', '2026-12-12'])
      expect(onboardingIncludes(date, now)).toBe(true);
    for (const date of ['2026-09-30', '2026-12-13', '', new Date(NaN)])
      expect(onboardingIncludes(date, now)).toBe(false);
    expect(onboardingDateSql('c', now)).toContain(
      "c.transactionDate >= '2026-10-01'",
    );
    expect(() => onboardingDateSql('c;DROP', now)).toThrow();
  });
});
