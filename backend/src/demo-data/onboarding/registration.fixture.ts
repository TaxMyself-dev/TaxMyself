import {
  BusinessFieldType,
  BusinessProprietorRole,
  BusinessType,
  EmploymentType,
  FamilyStatus,
  Gender,
  SourceType,
  UserRole,
} from 'src/enum';
import {
  DemoProfile,
  DemoStandaloneSource,
  DemoTransactionTemplate,
} from '../demo-profile.types';

import { ONBOARDING_IDENTITIES, OnboardingDemoKey, onboardingEnabled } from './access';
export { ONBOARDING_IDENTITIES, OnboardingDemoKey } from './access';

/** UI and dispatch eligibility. Writes still use the persisted owner capability. */
export function canRestartOnboardingDemo(user: { firebaseId?: string; email?: string; id?: string } | null | undefined): boolean {
  // Keep self-reset restricted to DEV. Production reset uses the existing admin action.
  return onboardingEnabled() &&
    process.env.DB_DATABASE === 'keepintax-dev' &&
    Object.entries(ONBOARDING_IDENTITIES).some(([key, identity]) =>
      user?.firebaseId === `onboarding-demo-${key}-v1` && user.email === identity.email && user.id === identity.id,
    );
}

export const WEBINAR_NAMES = { licensed: 'תמר', exempt: 'עמית' } as const;

/** Registration only. Never pass the waiting fixture to the generic seeder. */
export function onboardingRegistration(
  key: OnboardingDemoKey,
  password: string,
): DemoProfile {
  if (!Object.prototype.hasOwnProperty.call(ONBOARDING_IDENTITIES, key))
    throw new Error('UNKNOWN_ONBOARDING_DEMO');
  if (!password || password.length < 16)
    throw new Error('PRIVATE_GENERATED_PASSWORD_REQUIRED');
  const identity = ONBOARDING_IDENTITIES[key];
  const licensed = key === 'licensed';
  return {
    id: `onboarding-${key}`,
    label: licensed ? 'תמר כהן' : 'עמית ברמן',
    description:
      licensed ? 'משרד שכור בחלק מהשבוע ועבודה מהבית · חשבון עסקי וחשבון מעורב'
        : 'עריכה מהבית ועבודה כשכיר בחצי משרה · חשבון מעורב אחד',
    email: identity.email,
    password,
    syntheticOpenBanking: true,
    allowSelfReset: false,
    role: [UserRole.REGULAR],
    hasOpenBanking: false,
    user: {
      fName: WEBINAR_NAMES[key],
      lName: licensed ? 'כהן' : 'ברמן',
      id: identity.id,
      phone: licensed ? '0500000042' : '0500000041',
      gender: licensed ? Gender.FEMALE : Gender.MALE,
      dateOfBirth: '1990-01-01',
      city: 'חיפה',
      employmentStatus: licensed ? EmploymentType.SELF_EMPLOYED : EmploymentType.BOTH,
      familyStatus: FamilyStatus.SINGLE,
    },
    businesses: [
      {
        businessName: licensed
          ? 'תמר — אדריכלות'
          : 'עמית — עריכת וידאו',
        businessNumber: identity.id,
        businessType: licensed ? BusinessType.LICENSED : BusinessType.EXEMPT,
        proprietorRole: BusinessProprietorRole.PRIMARY,
        businessField: BusinessFieldType.SERVICE_PROVIDER,
      },
    ],
    bills: [],
    standaloneSources: [],
    transactions: [],
    sourceSyncStates: [],
    documents: [],
    expenses: [],
  };
}

export interface WaitingPayment extends DemoTransactionTemplate {
  fixtureId: string;
}
export interface WaitingDocument {
  breakdown?: {
    amountBeforeVat: string;
    vat: string;
    vatTaxableBase: string;
    vatExemptAmount: string;
  } | null;
  fixtureId: string;
  paymentFixtureId: string;
  documentDate: string;
  amount: number;
  currency: 'ILS';
  description: string;
  /** Identical bytes/content identity across both synthetic mailboxes. */
  contentIdentity: string;
}
export interface WaitingOnboardingFixture {
  sources: DemoStandaloneSource[];
  payments: WaitingPayment[];
  documents: WaitingDocument[];
}

/** Static data only: no active Source/cache/document rows exist before activation. */
export function waitingOnboardingFixture(
  key: OnboardingDemoKey,
): WaitingOnboardingFixture {
  if (!Object.prototype.hasOwnProperty.call(ONBOARDING_IDENTITIES, key))
    throw new Error('UNKNOWN_ONBOARDING_DEMO');
  const licensed = key === 'licensed';
  const sources: DemoStandaloneSource[] = [
    {
      sourceName: licensed ? '99420001' : '99410001',
      sourceType: SourceType.BANK_ACCOUNT,
    },
    {
      sourceName: licensed ? '9421' : '9411',
      sourceType: SourceType.CREDIT_CARD,
      isDirect: false,
    },
    ...(licensed
      ? [
          {
            sourceName: '99420002',
            sourceType: SourceType.BANK_ACCOUNT,
            connectionRole: 'spouse' as const,
          },
          {
            sourceName: '9422',
            sourceType: SourceType.CREDIT_CARD,
            isDirect: false,
            connectionRole: 'spouse' as const,
          },
          {
            sourceName: '9423',
            sourceType: SourceType.CREDIT_CARD,
            isDirect: false,
          },
        ]
      : [
          {
            sourceName: '9412',
            sourceType: SourceType.CREDIT_CARD,
            isDirect: false,
          },
        ]),
  ];
  const rows: [number, string, number][] = licensed
    ? [
        [0, 'אלון מערכות בע״מ', 5900],
        [1, 'Microsoft', -236],
        [1, 'שופרסל', -428.6],
        [0, 'אייבורי', -708],
        [2, 'סופר-פארם', -87.9],
        [3, 'איקאה', -354],
        [4, 'סלקום', -118],
        [4, 'פז', -312],
        [1, 'שופרסל', -96],
        [3, 'Microsoft', -59],
        [2, 'מועצה מקומית', 8500],
        [0, 'בנק לאומי', -29],
        [1, 'KSP', -472],
        [0, 'Jetserver', -189],
        [3, 'AnyDesk', -236],
        [1, 'אייבורי', -318],
        [1, 'FOX', -264],
        [0, 'מרכז קהילתי אופק', -780],
        [4, 'קפה לנדוור', -320],
        [1, 'KSP', -1290],
      ]
    : [
        [0, 'אורן מדיה בע״מ', 1800],
        [2, 'Adobe', -118],
        [0, 'ריג׳ס ישראל', -650],
        [1, 'דפוס אור', -84],
        [1, 'קרביץ', -94],
        [0, 'דנה כהן', 4200],
        [1, 'מכללת בית ברל', -490],
        [0, 'בנק לאומי', -19],
        [2, 'שופרסל', -286.5],
        [2, 'גן רימון', -1450],
        [2, 'FOX', -219],
        [2, 'סופר-פארם', -68],
        [2, 'פתאל', -1680],
        [1, 'קאנטרי גבעתיים', -180],
        [2, 'KSP', -249],
        [1, 'קפה לנדוור', -74],
        [0, 'בזק', -129],
        [2, 'איקאה', -399],
        [1, 'סטימצקי', -142],
        [2, 'הראל ביטוח', -96],
      ];
  const payments = rows.map(
    ([source, merchantName, amount], i): WaitingPayment => ({
      fixtureId: `onboarding-${key}-payment-${i + 1}`,
      businessNumberRef: ONBOARDING_IDENTITIES[key].id,
      paymentIdentifier: sources[source].sourceName,
      merchantName,
      amount,
      transactionDate: `2026-11-${String(i + 2).padStart(2, '0')}`,
      currency: 'ILS',
    }),
  );
  const documents = payments
    .filter((p, i) => i < (licensed ? 12 : 8) && p.amount < 0 && i % 2 === 1)
    .map((p) => ({
      fixtureId: `${p.fixtureId}-document`,
      paymentFixtureId: p.fixtureId,
      documentDate: p.transactionDate!,
      amount: -p.amount,
      currency: 'ILS' as const,
      description: `${p.merchantName} — מסמך סינתטי להדגמה בלבד`,
      contentIdentity: `${p.fixtureId}-pdf-v1`,
    }));
  return { sources, payments, documents };
}

/** No DB writes: validates a requested selection before an authenticated server activation. */
export function selectedBankFixture(
  key: OnboardingDemoKey,
  sourceNames: readonly string[],
) {
  const fixture = waitingOnboardingFixture(key);
  if (
    !sourceNames.length ||
    new Set(sourceNames).size !== sourceNames.length ||
    sourceNames.some(
      (name) => !fixture.sources.some((source) => source.sourceName === name),
    )
  )
    throw new Error('INVALID_FIXTURE_SOURCE_SELECTION');
  return {
    sources: fixture.sources.filter((s) => sourceNames.includes(s.sourceName)),
    payments: fixture.payments.filter((p) =>
      sourceNames.includes(p.paymentIdentifier!),
    ),
  };
}

// The earlier 20-payment development diagnostics have their own source roster.
// A webinar account and its card share a bill. Both bank accounts belong to Tamar.
export function webinarSources(key: OnboardingDemoKey): (DemoStandaloneSource & { includedWithAccount?: string })[] {
  const bank = (sourceName: string) => ({ sourceName, sourceType: SourceType.BANK_ACCOUNT });
  const card = (sourceName: string) => ({ sourceName, sourceType: SourceType.CREDIT_CARD, isDirect: false });
  if (key === 'exempt') return [bank('99410001'), card('9412')];
  if (key === 'licensed') return [
    bank('99420001'), { ...card('9421'), includedWithAccount: '99420001' },
    bank('99420002'), card('9423'),
  ];
  throw new Error('UNKNOWN_ONBOARDING_DEMO');
}

export function selectedWebinarSources(key: OnboardingDemoKey, names: readonly string[]) {
  const sources = webinarSources(key).filter(s => names.includes(s.sourceName));
  if (!names.length || names.length !== sources.length) throw new Error('INVALID_FIXTURE_SOURCE_SELECTION');
  return { sources };
}
