import {
  assertBulkEntries,
  groundedBulkSchema,
  bulkSchema,
  bulkInput,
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
  it('keeps the default per row and asks about category without inventing an expense ID', () => {
    const group = entries();
    group[0].input.businessDefault = true;
    for (const { input } of group) input.catalog = [{ categoryName: 'פנאי', subCategoryName: 'קולנוע',
      isPrivate: true, categoryId: 3, subCategoryId: 11, reportScope: null, mappingStatus: 'private' }];
    expect(bulkInput(group).transactions.map(t => t.businessDefault)).toEqual([true, undefined]);
    const results = raw().results.map(({ id, decision }) => ({ id, decision: {
      ...decision, subCategoryId: 11, status: 'selected', profileEvidence: null,
      purchaseEvidence: decision.evidence[0], evidence: undefined, missingInformation: undefined,
    } }));
    const response = JSON.parse(JSON.stringify({ results }));
    const validated = validateMany(response, group, 'grounded');
    expect(validated[0].decision).toMatchObject({ purpose: 'business',
      classification: { status: 'clarify', subCategoryId: null, question: 'מה נרכש בתשלום הזה?' } });
    expect(validated[1].decision?.purpose).toBe('private');
    group[0].input.sources.push({ id: 'answer', text: 'זו הוצאה פרטית' });
    response.results[0].decision.purchaseEvidence = { sourceId: 'answer', quote: 'זו הוצאה פרטית' };
    expect(validateMany(response, group, 'grounded')[0].decision?.purpose).toBe('private');
  });
  it.each([
    ['צדקה לכולם', false, 40, false],
    ['כולל אברכים', false, 40, false],
    ['תרומה לצדקה לכולם', false, 40, false],
    ['הפקדה לפנסיה', false, 41, false],
    ['הפקדות קופ״ג', true, 42, false],
    ['הפקדות קופ״ג', false, 42, true],
  ] as const)('checks annual routing for %s (business card: %s)', (transaction, businessCreditCard, id, rejected) => {
    const [entry] = entries();
    entry.input.sources = [{ id: 'transaction', text: transaction }];
    entry.input.annualRouting = { businessCreditCard };
    entry.input.catalog = ['תרומות מוכרות', 'הפקדה לפנסיה', 'הפקדה לגמל – סוג לבדיקה'].map((name, index) => ({
      subCategoryId: 40 + index, categoryId: 1, categoryName: 'החזרי מס ודוח שנתי',
      subCategoryName: name, reportScope: 'annual', mappingStatus: 'ready', isPrivate: false,
      unspecifiedAnnualDeposit: index === 2,
    }));
    const schema = groundedBulkSchema(entry.input, [entry.id]);
    expect(schema.properties.results.items.properties.decision.anyOf.map(v => v.properties.purpose.enum[0])).toContain('annual');
    const decision = {
      purpose: 'annual', status: 'selected', subCategoryId: id, reason: transaction,
      question: null, profileEvidence: null, purchaseEvidence: { sourceId: 'transaction', quote: transaction },
    };
    const [result] = validateMany({ results: [{ id: entry.id, decision }] }, [entry], 'grounded');
    if (!rejected) {
      expect(result.decision).toMatchObject({ purpose: 'annual', classification: { subCategoryId: id, reportScope: 'annual' } });
      return;
    }
    expect(result.error).toBe('CATEGORY_PURPOSE_MISMATCH');
    const clarify = { ...decision, purpose: 'clarify', status: 'clarify', subCategoryId: null,
      purchaseEvidence: null, question: 'לאיזו קופה בוצעה ההפקדה?' };
    expect(validateMany({ results: [{ id: entry.id, decision: clarify }] }, [entry], 'grounded')[0].decision)
      .toMatchObject({ purpose: 'clarify', classification: { status: 'clarify' } });
  });
  it('exposes a regular mapped expense to the grounded private automation response', () => {
    const [entry] = entries();
    entry.input.allowPrivateOverride = true;
    const fuel = {
      subCategoryId: 11, categoryId: 2, categoryName: 'רכב',
      subCategoryName: 'דלק', isPrivate: false, mappingStatus: 'ready' as const, reportScope: 'pnl',
    };
    entry.input.catalog = [fuel, { ...fuel, subCategoryId: 12, reportScope: 'technical' }];
    const schema = groundedBulkSchema(entry.input, [entry.id]);
    const variants = schema.properties.results.items.properties.decision.anyOf;
    const privateVariant = variants.find(v => v.properties.purpose.enum[0] === 'private');
    expect(privateVariant.properties.subCategoryId).toEqual({
      anyOf: [{ type: 'integer', enum: [11] }, { type: 'null' }],
    });
    const result = validateMany({ results: [{
      id: entry.id,
      decision: {
        purpose: 'private', status: 'selected', subCategoryId: 11, reason: 'דלק לשימוש פרטי',
        profileEvidence: null, purchaseEvidence: { sourceId: 'transaction', quote: 'ספק 1' }, question: null,
      },
    }] }, [entry], 'grounded');
    expect(result[0].decision).toMatchObject({
      purpose: 'private', classification: { subCategoryId: 11, subCategoryName: 'דלק' },
    });
  });
  it.each([
    [343825, 'משכנתא'], [343826, 'משכנתא'], [343851, 'משכנתא'],
    [343855, 'משכנתא'], [343880, 'משכנתא'], [343881, 'משכנתא'],
    [343899, 'עמלות ודמי כרטיס'], [344075, 'עמלות ודמי כרטיס'],
  ])('exposes a private override option for incident transaction %i', (id, name) => {
    const [entry] = entries();
    entry.id = id;
    entry.input.allowPrivateOverride = true;
    const fuel = {
      subCategoryId: 11, categoryId: 2, categoryName: 'רכב',
      subCategoryName: name, isPrivate: false, mappingStatus: 'ready' as const, reportScope: 'pnl',
    };
    entry.input.catalog = [fuel, { ...fuel, subCategoryId: 12, reportScope: 'technical' }];
    expect(bulkInput([entry], true).catalog).toEqual([
      expect.objectContaining({ subCategoryId: 11, usableForPrivate: true }),
      expect.not.objectContaining({ usableForPrivate: true }),
    ]);
    const schema = groundedBulkSchema(entry.input, [entry.id]);
    const variants = schema.properties.results.items.properties.decision.anyOf;
    const privateVariant = variants.find(v => v.properties.purpose.enum[0] === 'private');
    expect(privateVariant.properties.subCategoryId).toEqual({
      anyOf: [{ type: 'integer', enum: [11] }, { type: 'null' }],
    });
    const result = validateMany({ results: [{
      id: entry.id,
      decision: {
        purpose: 'private', status: 'selected', subCategoryId: 11, reason: name,
        profileEvidence: null, purchaseEvidence: { sourceId: 'transaction', quote: 'ספק 1' }, question: null,
      },
    }] }, [entry], 'grounded');
    expect(result[0].decision).toMatchObject({
      purpose: 'private', classification: { subCategoryId: 11, subCategoryName: name },
    });
  });
  it('expresses a grounded business proposal and an unresolved purpose without fabricated evidence', () => {
    const fixtures = entries();
    for (const row of fixtures) row.input.catalog = [{
      subCategoryId: 11, categoryId: 2, categoryName: 'עסק',
      subCategoryName: 'תוכנות', isPrivate: false, mappingStatus: 'ready', reportScope: 'pnl',
    }];
    const business = {
      purpose: 'business', status: 'selected', subCategoryId: 11, reason: 'ספק לעריכה',
      profileEvidence: { sourceId: 'profile:activity', quote: 'עריכה' },
      purchaseEvidence: { sourceId: 'transaction', quote: 'ספק 1' }, question: null,
    };
    const question = {
      purpose: 'clarify', status: 'clarify', subCategoryId: null, reason: 'סוג החיוב חסר',
      profileEvidence: null, purchaseEvidence: null, question: 'מה נרכש מהספק?',
    };
    const responses = [
      { id: 1, decision: business },
      { id: 2, decision: question },
    ];
    const schema = groundedBulkSchema(fixtures[0].input, [1, 2]);
    const variants = schema.properties.results.items.properties.decision.anyOf;
    expect(variants[0].properties.profileEvidence.type).toBe('object');
    expect(variants[variants.length - 1].properties.status.enum).toEqual(['clarify']);
    const outcomes = validateMany({ results: responses }, fixtures, 'grounded');
    const resolved = validateMany({ results: [
      { id: 1, decision: { ...business, profileEvidence: 'p:0:0', purchaseEvidence: '1:0:0' } },
      responses[1],
    ] }, fixtures, 'grounded', true);
    expect(resolved[0].decision?.evidence).toEqual([
      { sourceId: 'profile:activity', quote: 'עריכה' },
      { sourceId: 'transaction', quote: 'ספק 1' },
    ]);
    expect(outcomes[0].decision?.classification).toMatchObject({ status: 'selected', subCategoryId: 11 });
    expect(outcomes[1].decision).toMatchObject({ purpose: 'clarify', question: question.question });

    responses[0].decision = { ...business, purchaseEvidence: { sourceId: 'transaction', quote: 'ספק 2' } };
    expect(validateMany({ results: responses }, fixtures, 'grounded')[0].error)
      .toBe('UNGROUNDED_PREVIEW_EVIDENCE');
    responses[0].decision = { ...business, profileEvidence: { sourceId: 'account', quote: 'חשבון 1' } };
    expect(validateMany({ results: responses }, fixtures, 'grounded')[0].error)
      .toBe('INVALID_GROUNDED_DECISION');
    responses[1].decision = { ...question, status: 'unavailable' };
    expect(validateMany({ results: responses }, fixtures, 'grounded')[1].error)
      .toBe('INVALID_GROUNDED_DECISION');
  });
  it('accepts exact independent row decisions and reversed output order', () => {
    const v = raw();
    v.results.reverse();
    expect(validateMany(v, entries()).map((r) => r.id)).toEqual([2, 1]);
    expect(
      bulkSchema(entries()[0].input, [1, 2]).properties.results.maxItems,
    ).toBe(2);
  });
  it('resolves exact excerpts for the saved answer and rejects invented or foreign refs', () => {
    const fixtures = entries();
    fixtures[0].input.sources[1].text = 'פיזבק טכנולו-י\nפיזבק טכנולו-י';
    fixtures[0].input.sources.push({ id: 'answer', text: 'נוצן שירותים צד ג לחברה' });
    fixtures[0].input.answerContext = 'מה השירות שנרכש?';
    expect(bulkInput(fixtures, true).transactions[0]).toMatchObject({
      answerContext: 'מה השירות שנרכש?',
      sources: expect.arrayContaining([
        { id: 'answer', excerpts: [{ ref: '1:2:0', quote: 'נוצן שירותים צד ג לחברה' }] },
      ]),
    });
    const original = raw().results;
    const result = (refs: string[]) => validateMany({
      results: [
        { ...original[0], decision: { ...original[0].decision, evidence: refs } },
        { ...original[1], decision: { ...original[1].decision, evidence: ['2:0:0'] } },
      ],
    }, fixtures, false, true);
    expect(result(['1:0:0', '1:2:0'])[0].decision?.evidence).toEqual([
      { sourceId: 'transaction', quote: 'פיזבק טכנולו-י' },
      { sourceId: 'answer', quote: 'נוצן שירותים צד ג לחברה' },
    ]);
    expect(result(['פיזבק טכנולוגיה'])[0].error).toBe('UNGROUNDED_PREVIEW_EVIDENCE');
    expect(result(['2:0:0'])[0].error).toBe('UNGROUNDED_PREVIEW_EVIDENCE');
    expect(result(['1:1:0'])[0].error).toBe('PRIVATE_PURCHASE_EVIDENCE_REQUIRED');
    expect(result([])[0].error).toBe('PREVIEW_EVIDENCE_REQUIRED');
    expect(result(['2:0:0'])[1].decision?.purpose).toBe('private');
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
