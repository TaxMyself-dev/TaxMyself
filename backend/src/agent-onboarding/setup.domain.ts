import { isExemptBusinessType, VATReportingType } from '../enum';
import { BadRequestException } from '@nestjs/common';
import { FactInput } from './onboarding.domain';

export interface SetupAnswers {
  businessStory?: string;
  workplaceOther?: string;
  vehicleOther?: string;
  vehicleUseOther?: string;
  materialsOther?: string;
  employeesOther?: string;

  activity: string;
  workplace: '' | 'other' | 'home' | 'office' | 'both';
  vehicle: '' | 'other' | 'yes' | 'no';
  vehicleUse: '' | 'other' | 'business' | 'private' | 'mixed';
  materials: '' | 'other' | 'yes' | 'no';
  materialDetails: string;
  employees: '' | 'other' | 'yes' | 'no';
}
export const emptySetup = (): SetupAnswers => ({
  businessStory: '',
  activity: '',
  workplace: '',
  workplaceOther: '',
  vehicle: '',
  vehicleOther: '',
  vehicleUse: '',
  vehicleUseOther: '',
  materials: '',
  materialsOther: '',
  materialDetails: '',
  employees: '',
  employeesOther: '',
});
const workplaces = { home: 'מהבית', office: 'ממשרד', both: 'מהבית וגם ממשרד' };
const vehicleUses = {
  business: 'בעיקר לעסק',
  private: 'בעיקר פרטי',
  mixed: 'עסקי ופרטי',
};
const OTHER_PREFIX = 'אחר: ';
const otherFields = [
  'workplace',
  'vehicle',
  'vehicleUse',
  'materials',
  'employees',
] as const;
const otherLabels = {
  workplace: 'מקום העבודה — פירוט אחר',
  vehicle: 'רכב — פירוט אחר',
  vehicleUse: 'השימוש ברכב — פירוט אחר',
  materials: 'רכישת מוצרים או חומרי גלם — פירוט אחר',
  employees: 'עובדים נוספים — פירוט אחר',
};
const otherValue = (text?: string): string | null =>
  text?.trim() ? OTHER_PREFIX + text.trim() : null;
export function validateSetup(value: unknown): SetupAnswers {
  const v = value as SetupAnswers;
  if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new BadRequestException('נדרש פרופיל עסק');
  if (
    Object.keys(v).some(
      (key) => !Object.prototype.hasOwnProperty.call(emptySetup(), key),
    )
  )
    throw new BadRequestException('שדה לא מוכר בפרופיל');
  for (const key of ['activity', 'materialDetails'] as const)
    if (typeof v[key] !== 'string' || v[key].length > 1500)
      throw new BadRequestException('תשובה לא תקינה');
  for (const [key, allowed] of Object.entries({
    workplace: ['', 'home', 'office', 'both', 'other'],
    vehicle: ['', 'yes', 'no', 'other'],
    vehicleUse: ['', 'business', 'private', 'mixed', 'other'],
    materials: ['', 'yes', 'no', 'other'],
    employees: ['', 'yes', 'no', 'other'],
  }))
    if (!allowed.includes(v[key]))
      throw new BadRequestException('בחירה לא תקינה');
  for (const key of otherFields) {
    const text = v[`${key}Other`];
    if (text !== undefined && (typeof text !== 'string' || text.length > 1500))
      throw new BadRequestException('פירוט אחר אינו תקין או ארוך מדי');
  }
  if (
    v.businessStory !== undefined &&
    (typeof v.businessStory !== 'string' || v.businessStory.length > 2000)
  )
    throw new BadRequestException('תיאור העסק ארוך מדי או אינו תקין');
  return {
    ...v,
    ...Object.fromEntries(
      otherFields.map((key) => [
        `${key}Other`,
        v[key] === 'other' && (key !== 'vehicleUse' || v.vehicle === 'yes')
          ? (v[`${key}Other`] || '').trim()
          : '',
      ]),
    ),
    businessStory: v.businessStory?.trim(),
    activity: v.activity.trim(),
    vehicleUse: v.vehicle === 'yes' ? v.vehicleUse : '',
    materialDetails: v.materials === 'yes' ? v.materialDetails.trim() : '',
  };
}
export function setupMissing(v: SetupAnswers) {
  const missing: { key: keyof SetupAnswers; label: string }[] = [];
  if (!v.activity.trim())
    missing.push({ key: 'activity', label: 'פעילות העסק' });
  if (!v.workplace) missing.push({ key: 'workplace', label: 'מקום העבודה' });
  if (!v.vehicle) missing.push({ key: 'vehicle', label: 'רכב' });
  else if (v.vehicle === 'yes' && !v.vehicleUse)
    missing.push({ key: 'vehicleUse', label: 'השימוש העיקרי ברכב' });
  if (!v.materials)
    missing.push({ key: 'materials', label: 'רכישת מוצרים או חומרי גלם' });
  else if (v.materials === 'yes' && !v.materialDetails.trim())
    missing.push({ key: 'materialDetails', label: 'פירוט מוצרים וחומרי גלם' });
  if (!v.employees) missing.push({ key: 'employees', label: 'עובדים נוספים' });
  for (const key of otherFields) {
    if (
      v[key] === 'other' &&
      (key !== 'vehicleUse' || v.vehicle === 'yes') &&
      !v[`${key}Other`]?.trim()
    )
      missing.push({ key: `${key}Other`, label: otherLabels[key] });
  }
  return missing;
}
export function setupValues(v: SetupAnswers): Record<string, string | null> {
  return {
    activity: v.activity.trim() || null,
    workplace:
      v.workplace === 'other'
        ? otherValue(v.workplaceOther)
        : workplaces[v.workplace] || null,
    vehicle:
      v.vehicle === 'other'
        ? otherValue(v.vehicleOther)
        : v.vehicle === 'no'
        ? 'אין רכב'
        : v.vehicle === 'yes'
        ? v.vehicleUse
          ? v.vehicleUse === 'other'
            ? otherValue(v.vehicleUseOther)
              ? `יש רכב; שימוש עיקרי: ${otherValue(v.vehicleUseOther)}`
              : 'יש רכב'
            : `יש רכב; שימוש עיקרי: ${vehicleUses[v.vehicleUse]}`
          : 'יש רכב'
        : null,
    materials:
      v.materials === 'other'
        ? otherValue(v.materialsOther)
        : v.materials === 'no'
        ? 'אין רכישת מוצרים או חומרי גלם'
        : v.materials === 'yes'
        ? `מוצרים וחומרי גלם: ${v.materialDetails.trim()}`
        : null,
    employees:
      v.employees === 'other'
        ? otherValue(v.employeesOther)
        : v.employees === 'yes'
        ? 'יש עובדים נוספים'
        : v.employees === 'no'
        ? 'אין עובדים נוספים'
        : null,
  };
}
export function setupFromFields(
  fields: readonly { key: string; value: unknown; state: string }[],
): SetupAnswers {
  const values = Object.fromEntries(
    fields.filter((f) => f.state === 'known').map((f) => [f.key, f.value]),
  );
  const v = emptySetup();
  v.activity = typeof values.activity === 'string' ? values.activity : '';
  v.workplace =
    (Object.entries(workplaces).find(
      ([, label]) => label === values.workplace,
    )?.[0] as SetupAnswers['workplace']) ||
    (
      {
        בית: 'home',
        משרד: 'office',
        'בית וגם משרד': 'both',
        'משרד וגם בית': 'both',
      } as Record<string, SetupAnswers['workplace']>
    )[String(values.workplace)] ||
    '';
  v.vehicle =
    values.vehicle === 'אין רכב'
      ? 'no'
      : typeof values.vehicle === 'string' &&
        values.vehicle.startsWith('יש רכב')
      ? 'yes'
      : '';
  v.vehicleUse =
    (Object.entries(vehicleUses).find(
      ([, label]) => `יש רכב; שימוש עיקרי: ${label}` === values.vehicle,
    )?.[0] as SetupAnswers['vehicleUse']) || '';
  v.materials =
    values.materials === 'אין רכישת מוצרים או חומרי גלם'
      ? 'no'
      : typeof values.materials === 'string' &&
        values.materials.startsWith('מוצרים וחומרי גלם: ')
      ? 'yes'
      : '';
  v.materialDetails =
    v.materials === 'yes'
      ? String(values.materials).slice('מוצרים וחומרי גלם: '.length)
      : '';
  v.employees = ['יש עובדים נוספים', 'יש עובדים'].includes(
    String(values.employees),
  )
    ? 'yes'
    : ['אין עובדים נוספים', 'אין עובדים'].includes(String(values.employees))
    ? 'no'
    : '';
  for (const key of otherFields) {
    if (key === 'vehicleUse') continue;
    const text = values[key];
    if (typeof text === 'string' && text.startsWith(OTHER_PREFIX)) {
      v[key] = 'other';
      v[`${key}Other`] = text.slice(OTHER_PREFIX.length);
    }
  }
  const vehiclePrefix = `יש רכב; שימוש עיקרי: ${OTHER_PREFIX}`;
  if (
    typeof values.vehicle === 'string' &&
    values.vehicle.startsWith(vehiclePrefix)
  ) {
    v.vehicleUse = 'other';
    v.vehicleUseOther = values.vehicle.slice(vehiclePrefix.length);
  }
  return v;
}
export function setupFacts(
  answers: SetupAnswers,
  fields: readonly { key: string; value: unknown; state: string }[],
  facts: readonly {
    id: string;
    scope_kind: string;
    field_key: string | null;
    status: string;
    statement?: string;
    value_text?: string | null;
  }[],
): FactInput[] {
  const previousValues = setupValues(setupFromFields(fields));
  const structured: FactInput[] = Object.entries(
    setupValues(answers),
  ).flatMap<FactInput>(([field, value]) => {
    const previous = fields.find((f) => f.key === field);
    // An unprojectable legacy fact must survive saving unrelated form answers.
    // Equivalent legacy labels also remain truthful history, not synthetic corrections.
    if (previousValues[field] === value) return [];
    if (previous?.value === value && (previous?.state === 'known' || !value))
      return [];
    const old = facts.find(
      (f) =>
        f.scope_kind === 'business' &&
        f.field_key === field &&
        f.status === 'active',
    );
    if (!value && !old) return [];
    const statement = value || `טרם נמסרה תשובה: ${field}`;
    return [
      {
        field: field as FactInput['field'],
        scope: 'business',
        statement,
        value,
        state: value ? 'known' : 'unknown',
        replaces: old?.id ?? null,
        change: old ? 'correction' : 'add',
        effectiveDate: null,
        precision: 'unknown',
        evidence: statement,
      },
    ];
  });
  if (answers.businessStory === undefined) return structured;
  const old = facts.find(
    (f) =>
      f.scope_kind === 'business' &&
      f.field_key === null &&
      f.status === 'active' &&
      f.statement?.startsWith(SETUP_STORY_PREFIX),
  );
  const text = answers.businessStory.trim();
  if (
    (old?.value_text === null
      ? ''
      : old?.statement?.slice(SETUP_STORY_PREFIX.length) || '') === text
  )
    return structured;
  return [
    ...structured,
    {
      field: null,
      scope: 'business',
      statement: SETUP_STORY_PREFIX + (text || 'לא נמסר תיאור נוסף'),
      value: text || null,
      state: text ? 'known' : 'unknown',
      replaces: old?.id ?? null,
      change: old ? 'correction' : 'add',
      effectiveDate: null,
      precision: 'unknown',
      evidence: SETUP_STORY_PREFIX + (text || 'לא נמסר תיאור נוסף'),
    },
  ];
}
export const SETUP_STORY_PREFIX = 'תיאור העסק (אונבורדינג): ';
export function setupStory(
  facts: readonly {
    scope_kind: string;
    field_key: string | null;
    status: string;
    statement: string;
    value_text?: string | null;
  }[],
) {
  const fact = facts.find(
    (f) =>
      f.scope_kind === 'business' &&
      f.field_key === null &&
      f.status === 'active' &&
      f.statement?.startsWith(SETUP_STORY_PREFIX),
  );
  return fact?.value_text === null
    ? ''
    : fact?.statement.slice(SETUP_STORY_PREFIX.length) || '';
}

export function setupReportingMissing(
  type: string | null | undefined,
  period: string | null | undefined,
) {
  return isExemptBusinessType(type) ||
    [
      VATReportingType.MONTHLY_REPORT,
      VATReportingType.DUAL_MONTH_REPORT,
    ].includes(period as VATReportingType)
    ? []
    : [{ key: 'vatReportingType', label: 'תקופת דיווח מע״מ' }];
}

export const APPROVED_BUSINESS_PREFIX = 'פרופיל עסקי מאושר: ';
export function approvedBusinessFact(
  facts: readonly {
    id?: string;
    scope_kind: string;
    field_key: string | null;
    status: string;
    statement: string;
    value_text?: string | null;
  }[],
) {
  return facts.find(
    (f) =>
      f.scope_kind === 'business' &&
      f.field_key === null &&
      f.status === 'active' &&
      f.value_text != null &&
      f.statement.startsWith(APPROVED_BUSINESS_PREFIX),
  );
}
