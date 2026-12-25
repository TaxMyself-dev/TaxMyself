import { BusinessType, EmploymentType, FamilyStatus, UserRole } from 'src/enum';
import {
  onboardingRegistration,
  ONBOARDING_IDENTITIES,
  selectedBankFixture,
  waitingOnboardingFixture,
} from './registration.fixture';
import { ONBOARDING_INTENDED_USES } from './expected-outcomes';

describe('isolated onboarding waiting fixtures', () => {
  const password = 'test-only-not-a-login-password';
  it.each(['exempt', 'licensed'] as const)(
    '%s starts with registration only',
    (key) => {
      const profile = onboardingRegistration(key, password);
      expect(profile.role).toEqual([UserRole.REGULAR]);
      expect(profile.hasOpenBanking).toBe(false);
      expect(profile.syntheticOpenBanking).toBe(true);
      expect(profile.allowSelfReset).toBe(false);
      for (const field of [
        'bills',
        'standaloneSources',
        'transactions',
        'sourceSyncStates',
        'documents',
        'expenses',
      ])
        expect(profile[field]).toEqual([]);
      expect(profile.businesses).toHaveLength(1);
      expect(profile.businesses[0].businessType).toBe(
        key === 'exempt' ? BusinessType.EXEMPT : BusinessType.LICENSED,
      );
      expect(JSON.stringify(profile)).not.toMatch(
        /consent|field_states|activity|workplace|vehicleUse/,
      );
    },
  );
  it('registers a salaried freelance editor and a self-employed architect', () => {
    const a = onboardingRegistration('exempt', password),
      b = onboardingRegistration('licensed', password);
    expect(a.email).not.toBe(b.email);
    expect(a.user.id).not.toBe(b.user.id);
    expect(a.spouse).toBeUndefined();
    expect(b.spouse).toBeUndefined();
    expect(a.label).toBe('עמית ברמן');
    expect(b.label).toBe('תמר כהן');
    expect(a.user).toMatchObject({ fName: 'עמית', lName: 'ברמן', employmentStatus: EmploymentType.BOTH });
    expect(b.user).toMatchObject({ fName: 'תמר', lName: 'כהן', employmentStatus: EmploymentType.SELF_EMPLOYED, familyStatus: FamilyStatus.SINGLE });
  });
  it.each(['exempt', 'licensed'] as const)(
    '%s has stable, unassigned provenance and partial document coverage',
    (key) => {
      const fixture = waitingOnboardingFixture(key);
      expect(fixture).toEqual(waitingOnboardingFixture(key));
      expect(fixture.sources).toHaveLength(key === 'exempt' ? 3 : 5);
      expect(fixture.payments).toHaveLength(20);
      expect(fixture.payments.filter((p) => p.amount >= 0)).toHaveLength(2);
      for (const purpose of ['business', 'private', 'clarify']) {
        expect(
          fixture.payments.filter(
            (p, i) =>
              p.amount < 0 && ONBOARDING_INTENDED_USES[key][i] === purpose,
          ),
        ).toHaveLength(6);
      }
      expect(fixture.documents).toHaveLength(key === 'exempt' ? 3 : 6);
      expect(new Set(fixture.payments.map((p) => p.fixtureId)).size).toBe(
        fixture.payments.length,
      );
      for (const payment of fixture.payments) {
        expect(
          fixture.sources.some(
            (s) => s.sourceName === payment.paymentIdentifier,
          ),
        ).toBe(true);
        expect(payment.billKey).toBeUndefined();
        expect(payment.businessNumberRef).toBe(ONBOARDING_IDENTITIES[key].id);
        expect(payment.transactionDate).toMatch(/^2026-11-\d\d$/);
      }
      expect(fixture.documents.length).toBeGreaterThan(0);
      expect(fixture.documents.length).toBeLessThan(
        fixture.payments.filter((p) => p.amount < 0).length,
      );
      expect(ONBOARDING_INTENDED_USES[key]).toHaveLength(
        fixture.payments.length,
      );
    },
  );
  it.each(['exempt', 'licensed'] as const)(
    '%s uses merchant identities without revealing purchase intent',
    (key) => {
      const fixture = waitingOnboardingFixture(key);
      for (const payment of fixture.payments) {
        expect(payment.merchantName).not.toMatch(
          /פרטי|משפח|ילדים|ללקוח|לעסק|למשרד|הבהר|שימוש|כלי עבודה|חלקי חילוף|יום נישואין/,
        );
      }
      for (const document of fixture.documents) {
        const payment = fixture.payments.find(
          (p) => p.fixtureId === document.paymentFixtureId,
        )!;
        expect(document.description).toBe(
          `${payment.merchantName} — מסמך סינתטי להדגמה בלבד`,
        );
      }
    },
  );
  it('keeps context-versus-account counterexamples without exposing intent in merchant names', () => {
    const exempt = waitingOnboardingFixture('exempt');
    expect(
      exempt.payments.find((p) => p.merchantName === 'Adobe')!
        .paymentIdentifier,
    ).toBe('9412');
    expect(
      exempt.payments.find((p) => p.merchantName === 'קאנטרי גבעתיים')!
        .paymentIdentifier,
    ).toBe('9411');
    expect(exempt.payments.some((p) => p.paymentIdentifier === '9412')).toBe(
      true,
    );
    const licensed = waitingOnboardingFixture('licensed');
    expect(
      licensed.payments.find((p) => p.merchantName === 'AnyDesk')!
        .paymentIdentifier,
    ).toBe('9422');
  });
  it('reveals only selected sources; later additions leave an existing selection stable', () => {
    const initial = selectedBankFixture('licensed', ['9421']);
    expect(initial.sources).toHaveLength(1);
    expect(initial.payments.every((p) => p.paymentIdentifier === '9421')).toBe(
      true,
    );
    selectedBankFixture('licensed', ['99420002']);
    expect(initial).toEqual(selectedBankFixture('licensed', ['9421']));
  });
  it.each([[], ['9421', '9421'], ['9411'], ['unknown']])(
    'rejects invalid selection %j',
    (...names) => {
      expect(() => selectedBankFixture('licensed', names as string[])).toThrow(
        'INVALID_FIXTURE_SOURCE_SELECTION',
      );
    },
  );
  it('requires a private password and rejects unknown profile keys', () => {
    expect(() => onboardingRegistration('exempt', '')).toThrow(
      'PRIVATE_GENERATED_PASSWORD_REQUIRED',
    );
    expect(() => onboardingRegistration('unknown' as any, password)).toThrow(
      'UNKNOWN_ONBOARDING_DEMO',
    );
  });
});
