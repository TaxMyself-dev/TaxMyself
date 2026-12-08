import {
  assertBulkEntries,
  bulkSchema,
  validateMany,
  BulkEntry,
} from './bulk-preview.domain';
const entries = (): BulkEntry[] =>
  [1, 2].map((id) => ({
    id,
    input: {
      amount: -10,
      currency: 'ILS',
      sources: [
        { id: 'profile:activity', text: 'עריכה' },
        { id: 'transaction', text: 'ספק ' + id },
        { id: 'account', text: 'חשבון ' + id },
      ],
    },
  }));
const raw = () => ({
  results: [1, 2].map((id) => ({
    id,
    decision: {
      purpose: 'private',
      reason: 'הצעה פרטית',
      question: null,
      missingInformation: [],
      evidence: [{ sourceId: 'transaction', quote: 'ספק ' + id }],
    },
  })),
});
describe('bulk per-row contract', () => {
  it('accepts exact independent row decisions and reversed output order', () => {
    const v = raw();
    v.results.reverse();
    expect(validateMany(v, entries()).map((r) => r.id)).toEqual([2, 1]);
    expect(
      bulkSchema(entries()[0].input, [1, 2]).properties.results.maxItems,
    ).toBe(2);
  });
  it('rejects an evidence quote borrowed from a neighboring transaction', () => {
    const v = raw();
    v.results[0].decision.evidence[0].quote = 'ספק 2';
    const results = validateMany(v, entries());
    expect(results[0].error).toBe('UNGROUNDED_PREVIEW_EVIDENCE');
    expect(results[0].decision).toBeUndefined();
    expect(results[1].decision?.purpose).toBe('private');
  });
  it.each(['duplicate', 'missing', 'foreign', 'extra'])(
    'rejects invalid row set: %s',
    (kind) => {
      const v: any = raw();
      if (kind === 'duplicate') v.results[1].id = 1;
      if (kind === 'missing') v.results.pop();
      if (kind === 'foreign') v.results[1].id = 9;
      if (kind === 'extra') v.secret = 'extra';
      expect(() => validateMany(v, entries())).toThrow();
    },
  );
  it('requires one shared profile/map/catalog and unique bounded inputs', () => {
    const v = entries();
    v[1].input.sources[0].text = 'עסק אחר';
    expect(() => assertBulkEntries(v)).toThrow('CONTEXT');
    expect(() => assertBulkEntries([])).toThrow();
    expect(() =>
      assertBulkEntries(
        Array.from({ length: 19 }, (_, id) => ({ ...entries()[0], id })),
      ),
    ).toThrow();
    expect(() => assertBulkEntries([entries()[0], entries()[0]])).toThrow();
  });
  it('rejects a foreign category ID in any row without fabricating a fallback', () => {
    const v: any = raw(),
      e = entries();
    for (const row of e)
      row.input.catalog = [
        {
          subCategoryId: 40,
          categoryId: 8,
          categoryName: 'בית',
          subCategoryName: 'קניות',
          isPrivate: true,
          mappingStatus: 'private',
          reportScope: null,
        },
      ];
    for (const row of v.results)
      row.decision.classification = {
        status: 'selected',
        subCategoryId: 999,
        reason: 'קניות',
        question: null,
        missingInformation: [],
      };
    expect(
      validateMany(v, e).every(
        (r) => r.error === 'CATEGORY_PURPOSE_MISMATCH' && !r.decision,
      ),
    ).toBe(true);
  });
  it('encodes known purpose versus clarification invariants in schema without weakening category uncertainty', () => {
    const schema = bulkSchema(entries()[0].input, [1, 2]),
      variants = schema.properties.results.items.properties.decision.anyOf;
    const business = variants.find(
        (v) => v.properties.purpose.enum[0] === 'business',
      )!,
      clarify = variants.find(
        (v) => v.properties.purpose.enum[0] === 'clarify',
      )!;
    expect(business.properties.question).toEqual({ type: 'null' });
    expect(business.properties.missingInformation.maxItems).toBe(0);
    expect(clarify.properties.missingInformation).toMatchObject({
      minItems: 1,
    });
  });
});
