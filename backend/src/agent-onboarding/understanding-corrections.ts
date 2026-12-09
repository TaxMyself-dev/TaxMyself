import { BadRequestException } from '@nestjs/common';
import {
  UnderstandingInput,
  UnderstandingOutput,
} from './business-understanding';
import {
  SetupAnswers,
  validateSetup,
  setupMissing,
  setupAdditionalMissing,
} from './setup.domain';

const choices: Record<string, readonly string[]> = {
  workplace: ['home', 'office', 'both', 'other'],
  vehicle: ['yes', 'no', 'other'],
  vehicleUse: ['business', 'private', 'mixed', 'other'],
  materials: ['yes', 'no', 'other'],
  employees: ['yes', 'no', 'other'],
  paidPremises: ['yes', 'no', 'other'],
  businessTravelAbroad: ['yes', 'no', 'other'],
  subcontractors: ['yes', 'no', 'other'],
  imports: ['yes', 'no', 'other'],
  deductedExpenses: ['yes', 'no', 'other'],
};
/** Only signed, evidence-backed, explicit clarification patches are applied at acceptance. */
export function correctedSetupAnswers(
  previous: SetupAnswers,
  corrections: NonNullable<UnderstandingOutput['answerCorrections']>,
  input: UnderstandingInput,
): SetupAnswers {
  if (!corrections.length) return previous;
  const fail = () => {
    throw new BadRequestException(
      'תיקון השאלון אינו תקין. יש לבדוק את ההבנה מחדש.',
    );
  };
  const next = { ...previous, businessStory: undefined };
  const seen = new Set<string>();
  for (const c of corrections) {
    if (
      seen.has(c.field) ||
      typeof c.value !== 'string' ||
      !c.value.trim() ||
      c.value.length > 1500 ||
      typeof c.detail !== 'string' ||
      c.detail.length > 1500 ||
      !c.evidence?.length ||
      c.evidence.some(
        (e) =>
          !e.quote?.trim() ||
          !input.sources.some(
            (s) =>
              s.id === e.sourceId &&
              s.kind === 'clarification' &&
              s.text.includes(e.quote),
          ),
      )
    )
      fail();
    seen.add(c.field);
    if (c.field === 'activity' || c.field === 'materialDetails') {
      if (c.detail) fail();
      next[c.field] = c.value.trim();
    } else {
      if (
        !Object.prototype.hasOwnProperty.call(choices, c.field) ||
        !choices[c.field].includes(c.value) ||
        (c.value === 'other' ? !c.detail.trim() : !!c.detail)
      )
        fail();
      (next as any)[c.field] = c.value;
      (next as any)[c.field + 'Other'] =
        c.value === 'other' ? c.detail.trim() : '';
    }
  }
  if (
    (seen.has('vehicleUse') && next.vehicle !== 'yes') ||
    (seen.has('materialDetails') && next.materials !== 'yes')
  )
    fail();
  const validated = validateSetup(next);
  if (
    setupMissing(validated).length ||
    setupAdditionalMissing(validated).length
  )
    fail();
  return validated;
}
