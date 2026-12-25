/** Explicit writable fields. Never spread untrusted input into persisted entities. */
const PERSONAL_FIELDS = [
  'fName', 'lName', 'id', 'gender', 'dateOfBirth', 'phone', 'email', 'city',
  'address', 'employmentStatus', 'familyStatus',
] as const;

const SPOUSE_FIELDS = [
  'spouseFName', 'spouseLName', 'spouseId', 'spouseGender', 'spouseDateOfBirth',
  'spousePhone', 'spouseEmail', 'spouseEmploymentStatus',
] as const;

function pick(input: unknown, fields: readonly string[]): Record<string, any> {
  const output: Record<string, any> = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return output;
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(input, field)) output[field] = input[field];
  }
  return output;
}

export function profileInput(input: unknown): Record<string, any> {
  return pick(input, [...PERSONAL_FIELDS, ...SPOUSE_FIELDS]);
}

export function signupPersonalInput(input: unknown): Record<string, any> {
  // firebaseId is stamped by the authenticated signup controller.
  return pick(input, [...PERSONAL_FIELDS, 'isCompany', 'firebaseId']);
}

export function signupSpouseInput(input: unknown): Record<string, any> {
  return pick(input, SPOUSE_FIELDS);
}

export function signupChildInput(input: unknown): Record<string, any> {
  return pick(input, ['childFName', 'childLName', 'childID', 'childDate']);
}

export function signupBusinessInput(input: unknown): Record<string, any> {
  return pick(input, [
    'businessName', 'businessNumber', 'businessType', 'businessField',
    'businessAddress', 'businessPhone', 'businessEmail', 'businessInventory',
    'businessDate', 'proprietorRole',
  ]);
}
