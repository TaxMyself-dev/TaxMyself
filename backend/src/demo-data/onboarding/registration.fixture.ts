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

export const ONBOARDING_IDENTITIES = {
  exempt: { id: '999410012', email: 'demo+onboarding-exempt@keepintax.local' },
  licensed: {
    id: '999410020',
    email: 'demo+onboarding-licensed@keepintax.local',
  },
} as const;
export type OnboardingDemoKey = keyof typeof ONBOARDING_IDENTITIES;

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
    label: licensed ? 'דמו אונבורדינג — עסק ובית' : 'דמו אונבורדינג — עסק בלבד',
    description:
      'זהות סינתטית חדשה; חיבורים, פרופיל עסק ושיוכים מתחילים ריקים.',
    email: identity.email,
    password,
    syntheticOpenBanking: true,
    allowSelfReset: false,
    role: [UserRole.REGULAR],
    hasOpenBanking: false,
    user: {
      fName: licensed ? 'עמית' : 'תמר',
      lName: 'הדגמה',
      id: identity.id,
      phone: licensed ? '0500000042' : '0500000041',
      gender: licensed ? Gender.MALE : Gender.FEMALE,
      dateOfBirth: '1990-01-01',
      city: 'חיפה',
      employmentStatus: EmploymentType.SELF_EMPLOYED,
      familyStatus: licensed ? FamilyStatus.MARRIED : FamilyStatus.SINGLE,
    },
    ...(licensed
      ? {
          spouse: {
            fName: 'מיכל',
            lName: 'הדגמה',
            id: '999410038',
            phone: '0500000043',
            email: 'onboarding-spouse@example.invalid',
            gender: Gender.FEMALE,
            dateOfBirth: '1991-01-01',
            employmentStatus: EmploymentType.EMPLOYEE,
          },
        }
      : {}),
    businesses: [
      {
        businessName: licensed
          ? 'עמית — שירותי מחשוב (הדגמה)'
          : 'תמר — עריכה לשונית (הדגמה)',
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
      : []),
  ];
  const rows: [number, string, number][] = licensed
    ? [
        [0, 'תשלום מלקוח — תחזוקת מחשבים', 5900],
        [1, 'מנוי תוכנה — כלי עבודה', -236],
        [1, 'קניות מזון לבית', -428.6],
        [0, 'ספק ציוד מקצועי — תיקון אצל לקוח', -708],
        [2, 'בית מרקחת — רכישה משפחתית', -87.9],
        [3, 'ציוד לבית — מדפים', -354],
        [4, 'תקשורת — חבילה משותפת', -118],
        [4, 'דלק — נדרשת הבהרת נסיעות', -312],
        [1, 'סופרמרקט — כיבוד למשרד או לבית', -96],
        [3, 'מנוי תוכנה — שימוש לא ידוע', -59],
        [2, 'תשלום שכר בן הזוג (הדגמה)', 8500],
        [0, 'עמלת חשבון מעורב', -29],
        [1, 'רכיבי מחשב — חלקי חילוף לתיקון מחשב של לקוח', -472],
        [0, 'אחסון שרת — גיבוי מחשבי לקוחות', -189],
        [4, 'רישיון תמיכה מרחוק — שירות ללקוחות העסק', -236],
        [1, 'כלי עבודה למעבדת תיקון מחשבים', -318],
        [1, 'ביגוד לילדים — קנייה למשפחה', -264],
        [0, 'קייטנת ילדים — תשלום עבור הילדים', -780],
        [4, 'מסעדה — ארוחת יום נישואין פרטית', -320],
        [1, 'חנות מחשבים — טאבלט', -1290],
      ]
    : [
        [0, 'תשלום מלקוח — עריכת מאמר', 1800],
        [1, 'מנוי תוכנת עריכה', -118],
        [0, 'שכירות עמדת עבודה', -650],
        [1, 'הדפסת הגהות ללקוח', -84],
        [1, 'ציוד משרדי — מחברות עבודה', -94],
        [0, 'תשלום מלקוח — עריכת ספר', 4200],
        [1, 'קורס עריכה מקצועי', -490],
        [0, 'עמלת חשבון עסקי', -19],
        [1, 'סופרמרקט — קניות מזון למשפחה', -286.5],
        [0, 'גן ילדים — שכר לימוד לבת', -1450],
        [1, 'ביגוד לילדים — רכישה למשפחה', -219],
        [1, 'בית מרקחת — תרופה לשימוש אישי', -68],
        [0, 'חופשה משפחתית — מלון', -1680],
        [1, 'חוג שחייה פרטי', -180],
        [1, 'חנות מחשבים — אוזניות', -249],
        [1, 'בית קפה — ארוחה', -74],
        [0, 'תקשורת — חשבון אינטרנט', -129],
        [1, 'חנות ריהוט — כיסא', -399],
        [1, 'חנות ספרים — רכישה', -142],
        [0, 'ביטוח — חיוב חודשי', -96],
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
