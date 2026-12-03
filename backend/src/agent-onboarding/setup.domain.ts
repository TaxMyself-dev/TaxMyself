import { isExemptBusinessType, VATReportingType } from '../enum';
import { BadRequestException } from '@nestjs/common';
import { FactInput } from './onboarding.domain';

export interface SetupAnswers {
  businessStory?: string;
  activity: string;
  workplace: '' | 'home' | 'office' | 'both';
  vehicle: '' | 'yes' | 'no';
  vehicleUse: '' | 'business' | 'private' | 'mixed';
  materials: '' | 'yes' | 'no';
  materialDetails: string;
  employees: '' | 'yes' | 'no';
}
export const emptySetup = (): SetupAnswers => ({
  businessStory: '',
  activity: '',
  workplace: '',
  vehicle: '',
  vehicleUse: '',
  materials: '',
  materialDetails: '',
  employees: '',
});
const workplaces = { home: 'מהבית', office: 'ממשרד', both: 'מהבית וגם ממשרד' };
const vehicleUses = {
  business: 'בעיקר לעסק',
  private: 'בעיקר פרטי',
  mixed: 'עסקי ופרטי',
};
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
    workplace: ['', 'home', 'office', 'both'],
    vehicle: ['', 'yes', 'no'],
    vehicleUse: ['', 'business', 'private', 'mixed'],
    materials: ['', 'yes', 'no'],
    employees: ['', 'yes', 'no'],
  }))
    if (!allowed.includes(v[key]))
      throw new BadRequestException('בחירה לא תקינה');
  if (v.businessStory !== undefined && (typeof v.businessStory !== 'string' || v.businessStory.length > 2000)) throw new BadRequestException('תיאור העסק ארוך מדי או אינו תקין');
  return {
    ...v,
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
  return missing;
}
export function setupValues(v: SetupAnswers): Record<string, string | null> {
  return {
    activity: v.activity.trim() || null,
    workplace: workplaces[v.workplace] || null,
    vehicle:
      v.vehicle === 'no'
        ? 'אין רכב'
        : v.vehicle === 'yes'
        ? v.vehicleUse
          ? `יש רכב; שימוש עיקרי: ${vehicleUses[v.vehicleUse]}`
          : 'יש רכב'
        : null,
    materials:
      v.materials === 'no'
        ? 'אין רכישת מוצרים או חומרי גלם'
        : v.materials === 'yes'
        ? `מוצרים וחומרי גלם: ${v.materialDetails.trim()}`
        : null,
    employees:
      v.employees === 'yes'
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
  const structured: FactInput[] = Object.entries(setupValues(answers)).flatMap<FactInput>(([field, value]) => {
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
  const old = facts.find(f=>f.scope_kind==='business' && f.field_key===null && f.status==='active' && f.statement?.startsWith(SETUP_STORY_PREFIX));
  const text=answers.businessStory.trim();
  if ((old?.value_text===null?'':old?.statement?.slice(SETUP_STORY_PREFIX.length)||'')===text) return structured;
  return [...structured,{field:null,scope:'business',statement:SETUP_STORY_PREFIX+(text||'לא נמסר תיאור נוסף'),value:text||null,state:text?'known':'unknown',replaces:old?.id??null,change:old?'correction':'add',effectiveDate:null,precision:'unknown',evidence:SETUP_STORY_PREFIX+(text||'לא נמסר תיאור נוסף')}];
}
export const SETUP_STORY_PREFIX='תיאור העסק (אונבורדינג): ';
export function setupStory(facts:readonly {scope_kind:string;field_key:string|null;status:string;statement:string;value_text?:string|null}[]){
 const fact=facts.find(f=>f.scope_kind==='business'&&f.field_key===null&&f.status==='active'&&f.statement?.startsWith(SETUP_STORY_PREFIX));
 return fact?.value_text===null?'':fact?.statement.slice(SETUP_STORY_PREFIX.length)||'';
}

export function setupReportingMissing(type: string | null | undefined, period: string | null | undefined) {
  return isExemptBusinessType(type) || [VATReportingType.MONTHLY_REPORT,VATReportingType.DUAL_MONTH_REPORT].includes(period as VATReportingType)
    ? [] : [{key:'vatReportingType',label:'תקופת דיווח מע״מ'}];
}
