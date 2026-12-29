import { BadRequestException } from '@nestjs/common';
import { FactInput } from './onboarding.domain';

// A single, versioned business fact preserves display order and updates the
// active memory and the approved understanding in the same profile commit.
const NOTES_PREFIX = 'מידע נוסף מהגדרות העסק: ';
type StoredFact = {
  id: string;
  scope_kind: string;
  field_key: string | null;
  status: string;
  statement: string;
  value_text: string | null;
};

function activeNotes(facts: readonly StoredFact[]) {
  return facts.find(
    (f) =>
      f.scope_kind === 'business' &&
      f.field_key === null &&
      f.status === 'active' &&
      f.statement.startsWith(NOTES_PREFIX),
  );
}

export function validateBusinessNotes(input: unknown): string[] {
  if (
    !Array.isArray(input) ||
    input.length > 10 ||
    input.some(
      (note) => typeof note !== 'string' || !note.trim() || note.length > 1500,
    )
  )
    throw new BadRequestException(
      'אפשר להוסיף עד 10 פרטים בני 1,500 תווים כל אחד.',
    );
  const notes = input.map((note) => note.trim());
  if (JSON.stringify(notes).length > 2000)
    throw new BadRequestException('יש לקצר את המידע הנוסף על העסק.');
  return notes;
}

export function businessNotes(facts: readonly StoredFact[]): string[] {
  const current = activeNotes(facts);
  if (!current?.value_text) return [];
  try {
    return validateBusinessNotes(JSON.parse(current.value_text));
  } catch {
    // Older unstructured business facts aren't editable settings records.
    return [];
  }
}

export function noteChanges(
  notes: string[],
  facts: readonly StoredFact[],
): FactInput[] {
  const previous = activeNotes(facts);
  const value = notes.length ? JSON.stringify(notes) : null;
  if (value === (previous?.value_text ?? null)) return [];
  const statement = NOTES_PREFIX + (notes.join('\n') || 'אין פרטים נוספים');
  return [
    {
      field: null,
      scope: 'business',
      statement,
      value,
      state: value ? 'known' : 'unknown',
      replaces: previous?.id ?? null,
      change: previous ? 'correction' : 'add',
      effectiveDate: null,
      precision: 'unknown',
      evidence: statement,
    },
  ];
}
