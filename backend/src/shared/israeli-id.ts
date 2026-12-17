import { ValidateBy } from 'class-validator';

// Keep in sync with frontend/src/app/shared/israeli-id.ts.

export const ISRAELI_ID_ERROR =
  'יש להזין תעודת זהות תקינה בת 9 ספרות, כולל אפסים בתחילת המספר וספרת ביקורת';

export function isValidIsraeliId(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{9}$/.test(value) || value === '000000000') return false;
  let sum = 0;
  for (let i = 0; i < value.length; i++) {
    const product = Number(value[i]) * (i % 2 === 0 ? 1 : 2);
    sum += product > 9 ? product - 9 : product;
  }
  return sum % 10 === 0;
}

export function IsIsraeliId() {
  return ValidateBy({
    name: 'isIsraeliId',
    validator: { validate: isValidIsraeliId, defaultMessage: () => ISRAELI_ID_ERROR },
  });
}
