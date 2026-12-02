import { BadRequestException, ConflictException } from '@nestjs/common';
import { FIELDS } from './onboarding.domain';

// Authoritative allowlist. Button metadata is untrusted and never supplies facts.
const choices = [
  {
    key: 'activity',
    values: [
      'שירותי עיצוב',
      'ייעוץ',
      'צילום והפקה',
      'פיתוח ותוכנה',
      'טיפול ואימון',
    ],
  },
  { key: 'business_stage', values: ['פעיל', 'בהקמה', 'לא פעיל כרגע'] },
  { key: 'workplace', values: ['מהבית', 'ממשרד', 'בשטח', 'בשילוב'] },
  { key: 'vehicle', values: ['יש שימוש עסקי ברכב', 'אין שימוש עסקי ברכב'] },
  { key: 'employees', values: ['יש עובדים', 'אין עובדים'] },
  { key: 'partners', values: ['יש שותפים', 'אין שותפים'] },
  { key: 'international', values: ['יש פעילות בחו״ל', 'אין פעילות בחו״ל'] },
];
export interface OnboardingChoiceInput {
  businessNumber: string;
  field: string;
  choice: string;
  version: { person: number; business: number };
  message: string;
  operationId: string;
}
export function onboardingChoiceFact(
  snapshot: {
    businessNumber: string;
    version: { person: number; business: number };
    fields: readonly { key: string; state: string }[];
  },
  input: OnboardingChoiceInput,
) {
  if (snapshot.businessNumber !== input.businessNumber)
    throw new BadRequestException('Choice business mismatch');
  if (
    snapshot.version.person !== input.version.person ||
    snapshot.version.business !== input.version.business
  )
    throw new ConflictException('הפרופיל עודכן. יש לרענן את ההיכרות.');
  const next = choices.find(
    (step) =>
      snapshot.fields.find((field) => field.key === step.key)?.state ===
      'unasked',
  );
  if (next?.key !== input.field)
    throw new ConflictException('השאלה השתנתה. יש לרענן את ההיכרות.');
  const field = FIELDS.find((field) => field.key === input.field)!;
  const skipping = input.choice === '__skip__';
  if (!skipping && !next.values.includes(input.choice))
    throw new BadRequestException('בחירה לא תקינה');
  const expected = skipping
    ? `אני מעדיף לדלג על השאלה: ${field.question}`
    : `${field.label}: ${input.choice}`;
  if (input.message !== expected)
    throw new BadRequestException('הבחירה אינה תואמת להודעה');
  // A combination needs free-form detail; let the existing agent ask naturally.
  if (input.field === 'workplace' && input.choice === 'בשילוב') return null;
  const modes: Record<string, string> = {
    מהבית: 'home',
    ממשרד: 'office',
    בשטח: 'field',
  };
  return {
    field: field.key,
    scope: field.scope,
    statement: skipping ? `דילוג על ${field.label}` : expected,
    value: skipping ? null : input.choice,
    state: skipping ? ('skipped' as const) : ('known' as const),
    replaces: null,
    change: 'add' as const,
    effectiveDate: null,
    precision: 'unknown' as const,
    evidence: input.message,
    workplaceModes:
      input.field === 'workplace' && !skipping ? [modes[input.choice]] : null,
  };
}
