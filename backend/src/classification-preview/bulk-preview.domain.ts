import {
  PurposeInput,
  PreviewDecision,
  PURPOSE_SCHEMA,
  PREVIEW_INSTRUCTIONS,
  MAP_PURPOSE_INSTRUCTIONS,
  CONNECTION_INSTRUCTIONS,
  structuredPurposeSchema,
  validatePurpose,
  previewHash,
} from './preview.domain';
import {
  categorySchema,
  CATEGORY_INSTRUCTIONS,
} from './category-preview.domain';
export interface BulkEntry {
  id: number;
  input: PurposeInput;
}
export const profileOf = (input: PurposeInput) =>
  input.sources.filter((s) => s.id.startsWith('profile:'));
export function assertBulkEntries(entries: BulkEntry[]) {
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    entries.length > 18 ||
    entries.some(
      (e) => !e || !Number.isSafeInteger(e.id) || e.id < 0 || !e.input,
    ) ||
    new Set(entries.map((e) => e.id)).size !== entries.length
  )
    throw Error('INVALID_BULK_INPUT');
  const common = (input: PurposeInput) =>
    previewHash({
      profile: profileOf(input),
      map: input.activityMap,
      catalog: input.catalog,
    });
  if (entries.some((e) => common(e.input) !== common(entries[0].input)))
    throw Error('BULK_CONTEXT_MISMATCH');
}
export function bulkSchema(input: PurposeInput, ids: number[]) {
  const base = input.activityMap
    ? structuredPurposeSchema(input.activityMap)
    : PURPOSE_SCHEMA;
  const decision = input.catalog
    ? {
        ...base,
        required: [...base.required, 'classification'],
        properties: {
          ...base.properties,
          classification: categorySchema(input.catalog),
        },
      }
    : base;
  // Encode existing purpose/question invariants in the transport contract,
  // rather than accepting a question on a decided purpose and discarding it later.
  const variants = ['business', 'private', 'mixed', 'clarify'].map(
    (purpose) => ({
      ...decision,
      properties: {
        ...decision.properties,
        purpose: { type: 'string', enum: [purpose] },
        question:
          purpose === 'clarify'
            ? { type: 'string', minLength: 1 }
            : { type: 'null' },
        missingInformation: {
          type: 'array',
          items: { type: 'string' },
          ...(purpose === 'clarify'
            ? { minItems: 1, maxItems: 5 }
            : { maxItems: 0 }),
        },
      },
    }),
  );
  return {
    type: 'object',
    additionalProperties: false,
    required: ['results'],
    properties: {
      results: {
        type: 'array',
        minItems: ids.length,
        maxItems: ids.length,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'decision'],
          properties: {
            id: { type: 'integer', enum: ids },
            decision: { anyOf: variants },
          },
        },
      },
    },
  };
}
export function validateMany(
  raw: unknown,
  entries: BulkEntry[],
): { id: number; decision?: PreviewDecision; error?: string }[] {
  const value = raw as { results: { id: number; decision: unknown }[] };
  if (
    !value ||
    Object.keys(value).join(',') !== 'results' ||
    !Array.isArray(value.results) ||
    value.results.length !== entries.length ||
    value.results.some(
      (r) => !r || Object.keys(r).sort().join(',') !== 'decision,id',
    ) ||
    new Set(value.results.map((r) => r.id)).size !== entries.length
  )
    throw Error('BULK_ROW_SET_INVALID');
  return value.results.map((row) => {
    const entry = entries.find((e) => e.id === row.id);
    if (!entry) throw Error('BULK_FOREIGN_ROW');
    try {
      return {
        id: row.id,
        decision: validatePurpose(row.decision, entry.input),
      };
    } catch (error) {
      return {
        id: row.id,
        error: error instanceof Error ? error.message : 'INVALID_BULK_ROW',
      };
    }
  });
}
export function bulkInstructions(input: PurposeInput) {
  return (
    (input.catalog
      ? PREVIEW_INSTRUCTIONS.replace(
          'not a determination of accounting category, legal deductibility or VAT',
          'a purpose and catalog-category proposal, not a determination of legal deductibility or VAT',
        )
      : PREVIEW_INSTRUCTIONS) +
    (input.activityMap
      ? '\n' + MAP_PURPOSE_INSTRUCTIONS + '\n' + CONNECTION_INSTRUCTIONS
      : '') +
    (input.catalog ? '\n' + CATEGORY_INSTRUCTIONS : '') +
    '\nClassify each transaction independently using the shared profile, catalog and map. Sources belong ONLY to their own transaction; never borrow quotations, accounts, answers or details from a neighboring row. Return exactly one result per supplied id. Keep every reason/explanation concise. Preserve necessary clarification questions and exact evidence; do not remove a required question to save space. Different rows may have different purposes/categories. No automatic retries or writes.'
  );
}
