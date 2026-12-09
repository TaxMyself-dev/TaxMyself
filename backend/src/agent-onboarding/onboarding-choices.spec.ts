// Isolate the store unit: no live Nest billing/PDF module graph is used here.
jest.mock('../agent-harness/agent-domain.service', () => ({
  AgentDomainService: class {},
}));
import { onboardingChoiceFact } from './onboarding-choices';
import { FIELDS } from './onboarding.domain';
const snapshot = (first = 'business_stage') => ({
  businessNumber: '111',
  version: { person: 1, business: 2 },
  fields: FIELDS.map((field) => ({
    ...field,
    state: field.key === first ? 'unasked' : 'known',
  })),
});
const input = (extra = {}) => ({
  businessNumber: '111',
  field: 'business_stage',
  choice: 'פעיל',
  version: { person: 1, business: 2 },
  message: 'מצב העסק: פעיל',
  operationId: 'a',
  ...extra,
});
describe('server-owned onboarding choices', () => {
  it('creates only the explicitly selected fact with exact current evidence', () => {
    expect(onboardingChoiceFact(snapshot(), input())).toMatchObject({
      field: 'business_stage',
      scope: 'business',
      value: 'פעיל',
      state: 'known',
      evidence: 'מצב העסק: פעיל',
      replaces: null,
      change: 'add',
    });
  });
  it.each([
    { businessNumber: '999' },
    { version: { person: 0, business: 2 } },
    { field: 'employees' },
    { choice: 'ערך שרירותי' },
    { message: 'טקסט חופשי אחר' },
  ])('rejects forged, stale or mismatched metadata: %j', (patch) => {
    expect(() => onboardingChoiceFact(snapshot(), input(patch))).toThrow();
  });
  it('preserves explicit skips without interpreting them as negative answers', () => {
    const field = FIELDS.find((field) => field.key === 'vehicle')!;
    expect(
      onboardingChoiceFact(
        snapshot('vehicle'),
        input({
          field: 'vehicle',
          choice: '__skip__',
          message: `אני מעדיף לדלג על השאלה: ${field.question}`,
        }),
      ),
    ).toMatchObject({ field: 'vehicle', value: null, state: 'skipped' });
  });
  it('leaves unspecified workplace combinations to the conversational agent', () => {
    expect(
      onboardingChoiceFact(
        snapshot('workplace'),
        input({
          field: 'workplace',
          choice: 'בשילוב',
          message: 'סביבת העבודה: בשילוב',
        }),
      ),
    ).toBeNull();
  });
  it('accepts a precise initial workplace without inventing a transition date', () => {
    expect(
      onboardingChoiceFact(
        snapshot('workplace'),
        input({
          field: 'workplace',
          choice: 'מהבית',
          message: 'סביבת העבודה: מהבית',
        }),
      ),
    ).toMatchObject({
      workplaceModes: ['home'],
      effectiveDate: null,
      precision: 'unknown',
    });
  });
});
