import { PurposeInput, validatePurpose } from './preview.domain';
const input: PurposeInput = {
  amount: -100,
  currency: 'ILS',
  sources: [
    { id: 'profile:activity', text: 'תיקון מכשירים' },
    { id: 'transaction', text: 'ספק כללי' },
  ],
  activityMap: {
    summary: 'תיקונים',
    offerings: [],
    operatingContext: [],
    unknowns: [],
    activities: [
      {
        id: 'a1',
        label: 'אבחון',
        basis: 'inferred',
        explanation: 'תיקון דורש אבחון',
        evidence: [{ sourceId: 'profile:activity', quote: 'תיקון מכשירים' }],
        offeringIds: ['s1'],
      },
    ],
    resources: [
      {
        label: 'כלי מדידה',
        explanation: 'אבחון',
        activityIds: ['a1'],
        contextIds: [],
        conditions: [],
      },
    ],
  },
};
const good = () => ({
  connection: {
    supplierKind: 'ציוד',
    supplierKnowledge: 'recognized',
    resourceLinks: [
      {
        resource: 'כלי מדידה',
        mapResourceIndex: 0,
        activityIds: ['a1'],
        activityFit: 'ordinary',
        explanation: 'עשוי לתמוך באבחון',
      },
    ],
    accountInfluence: 'החשבון העסקי תומך',
    decisiveInformation: 'קשר רגיל לאבחון',
  },
  purpose: 'business',
  reason: 'ציוד לאבחון',
  question: null,
  missingInformation: [],
  evidence: [
    { sourceId: 'profile:activity', quote: 'תיקון מכשירים' },
    { sourceId: 'transaction', quote: 'ספק כללי' },
  ],
});
describe('structured supplier-resource-activity contract', () => {
  it('requires structured mapped output but permits the old contract only for an explicit diagnostic baseline', () => {
    expect(
      validatePurpose(good(), input).connection?.resourceLinks[0]
        .mapResourceIndex,
    ).toBe(0);
    const { connection, ...legacy } = good();
    expect(() => validatePurpose(legacy, input)).toThrow('INVALID_PREVIEW');
    expect(validatePurpose(legacy, input, false).purpose).toBe('business');
  });
  it('rejects invented indexes, mismatched resource labels, context IDs and mismatched resource action links', () => {
    for (const change of [
      { mapResourceIndex: 99 },
      { resource: 'מוצר שלא במפה' },
      { activityIds: ['c1'] },
      { mapResourceIndex: -1 },
    ]) {
      const raw = good();
      Object.assign(raw.connection.resourceLinks[0], change);
      expect(() => validatePurpose(raw, input)).toThrow();
    }
    const raw = good();
    raw.connection.resourceLinks[0].activityIds = [];
    expect(() => validatePurpose(raw, input)).toThrow('MAP_RESOURCE_REFERENCE');
  });
  it('allows additional ordinary supports without treating the map as a whitelist', () => {
    const raw = good();
    Object.assign(raw.connection.resourceLinks[0], {
      mapResourceIndex: null,
      resource: 'תקשורת לתיאום',
      activityIds: [],
    });
    expect(
      validatePurpose(raw, input).connection?.resourceLinks[0].resource,
    ).toBe('תקשורת לתיאום');
  });
  it('rejects obsolete ambiguous fields, extra fields and oversized rationale', () => {
    expect(() =>
      validatePurpose(
        {
          ...good(),
          connection: { ...good().connection, businessRelation: 'ordinary' },
        },
        input,
      ),
    ).toThrow('INVALID_PURPOSE_CONNECTION');
    const raw = good();
    Object.assign(raw.connection.resourceLinks[0], { activityFit: 'possible' });
    expect(() => validatePurpose(raw, input)).toThrow(
      'INVALID_RESOURCE_ACTIVITY_LINK',
    );
    expect(() =>
      validatePurpose(
        { ...good(), connection: { ...good().connection, saveRule: true } },
        input,
      ),
    ).toThrow('INVALID_PURPOSE_CONNECTION');
    expect(() =>
      validatePurpose(
        {
          ...good(),
          connection: {
            ...good().connection,
            decisiveInformation: 'x'.repeat(401),
          },
        },
        input,
      ),
    ).toThrow('INVALID_PURPOSE_CONNECTION');
  });
  it('keeps original source evidence mandatory and never accepts map prose as a citation', () => {
    const raw = good();
    raw.evidence = [{ sourceId: 'map:a1', quote: 'אבחון' }];
    expect(() => validatePurpose(raw, input)).toThrow('UNGROUNDED');
  });
  it('allows explicit personal-use facts to override an ordinary support link without forcing business', () => {
    const raw = good();
    raw.purpose = 'private';
    raw.reason = 'נמסר שימוש אישי';
    const answered = {
      ...input,
      sources: [...input.sources, { id: 'answer', text: 'נקנה לבית בלבד' }],
    };
    raw.evidence.push({ sourceId: 'answer', quote: 'נקנה לבית בלבד' });
    expect(validatePurpose(raw, answered).purpose).toBe('private');
  });
});
