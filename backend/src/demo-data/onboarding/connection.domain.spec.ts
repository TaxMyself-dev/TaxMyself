import { assertDemoManifestIdentity } from './connection.domain';
import {
  assertDemoIdentity,
  assertGeneration,
  validateOutcome,
  validateRange,
  validateStart,
} from './connection.domain';
import { ONBOARDING_IDENTITIES } from './registration.fixture';
import { syntheticReceiptPdf } from './receipt-pdf';
import { webinar } from './webinar-scenario';
import { waitingOnboardingFixture } from './registration.fixture';

const environment = {
  database: 'keepintax-dev',
  actualDatabase: 'keepintax-dev',
};
const actor = { uid: 'onboarding-demo-exempt-v1', actorUid: 'onboarding-demo-exempt-v1' };
const persisted = {
  uid: actor.uid,
  email: ONBOARDING_IDENTITIES.exempt.email,
  identityNumber: ONBOARDING_IDENTITIES.exempt.id,
  role: ['REGULAR'],
  key: 'exempt',
};
describe('synthetic connection policy', () => {
  it('accepts an exact DEV owner fixture identity', () =>
    expect(() =>
      assertDemoIdentity(environment, actor, persisted),
    ).not.toThrow());
  it.each([
    'keepintax-prodcopy',
    'keepintax_prodcopy',
    'keepintax-prod',
    'production',
    '',
  ])('denies configured database %s', (database) => {
    expect(() =>
      assertDemoIdentity({ ...environment, database }, actor, persisted),
    ).toThrow();
    expect(() =>
      assertDemoIdentity(
        { ...environment, actualDatabase: database },
        actor,
        persisted,
      ),
    ).toThrow();
  });
  it('accepts production only with a matching database and profile UID', () => {
    const prod = { database: 'keepintax-prod', actualDatabase: 'keepintax-prod' };
    expect(() => assertDemoIdentity(prod, actor, persisted)).not.toThrow();
    expect(() => assertDemoIdentity(prod, { uid: 'other', actorUid: 'other' }, { ...persisted, uid: 'other' })).toThrow();
  });
  it.each([
    { email: 'ordinary-demo@example.invalid' },
    { role: ['ADMIN'] },
    { role: ['REGULAR', 'ADMIN'] },
    { uid: 'different-owner' },
    { identityNumber: '123456789' },
    { key: 'designer-sandbox' },
  ])('denies nonfixture identity %j', (patch) =>
    expect(() =>
      assertDemoIdentity(environment, actor, { ...persisted, ...patch }),
    ).toThrow(),
  );
  it.each([{ actorUid: 'other' }, { delegated: true }, { impersonated: true }])(
    'denies actor override %j',
    (patch) =>
      expect(() =>
        assertDemoIdentity(environment, { ...actor, ...patch }, persisted),
      ).toThrow(),
  );
  it('rejects stale events', () => {
    expect(() => assertGeneration(1, 2)).toThrow('STALE_DEMO_EVENT');
    expect(() => assertGeneration(2, 2)).not.toThrow();
  });
  it('validates providers, origins and provider outcomes', () => {
    for (const provider of ['bank', 'gmail'])
      for (const origin of ['settings', 'onboarding'])
        expect(() => validateStart(provider, origin)).not.toThrow();
    expect(() => validateStart('outlook', 'settings')).toThrow();
    expect(() => validateStart('real-provider', 'onboarding')).toThrow();
    expect(() => validateStart('bank', 'https://evil.invalid')).toThrow();
    expect(() => validateOutcome('pending', 'bank')).not.toThrow();
    expect(() => validateOutcome('pending', 'gmail')).toThrow();
    expect(() => validateOutcome('true', 'outlook')).toThrow();
  });
  it.each([
    ['2026-02-30', '2026-03-01'],
    ['2026-11-20', '2026-11-01'],
    ['2026-11-01', '2099-01-01'],
    ['', '2026-11-01'],
  ])('rejects invalid range %s %s', (from, to) =>
    expect(() => validateRange(from, to)).toThrow(),
  );
  it('produces identical real PDF bytes for cross-mailbox dedup without AI', async () => {
    const document = waitingOnboardingFixture('exempt').documents[0];
    const a = await syntheticReceiptPdf(document),
      b = await syntheticReceiptPdf(document);
    expect(a.subarray(0, 5).toString()).toBe('%PDF-');
    expect(a.equals(b)).toBe(true);
  });
  it('renders the licensed webinar breakdown consistently for both mailboxes', async () => {
    const doc = webinar({ fixture_key: 'licensed', business_number: 'demo' } as any, '2026-12').documents[0];
    expect(doc.breakdown).toMatchObject({ vat: '282.20', amountBeforeVat: '1567.80' });
    const first = await syntheticReceiptPdf(doc);
    expect(first.equals(await syntheticReceiptPdf(doc))).toBe(true);
    expect(first.equals(await syntheticReceiptPdf({ ...doc, breakdown: null }))).toBe(false);
  });
  it.each([
    ['exempt', 'another-firebase-uid', ONBOARDING_IDENTITIES.exempt.email],
    [
      'licensed',
      'onboarding-demo-licensed-v1',
      'different-person@example.invalid',
    ],
    [
      'other-fixture',
      'onboarding-demo-other-fixture-v1',
      'other@example.invalid',
    ],
  ])(
    'rejects altered enrollment before external identity creation: %s',
    (key, uid, email) => {
      expect(() => assertDemoManifestIdentity(key, uid, email)).toThrow(
        'INVALID_ONBOARDING_DEMO_MANIFEST',
      );
    },
  );
});
