import {
  PurposeInput,
  validatePurpose,
  structuredPurposeSchema,
} from './preview.domain';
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
  it('rejects invented indexes, context IDs and mismatched resource action links', () => {
    for (const change of [
      { mapResourceIndex: 99 },
      { activityIds: ['c1'] },
      { mapResourceIndex: -1 },
    ]) {
      const raw = good();
      Object.assign(raw.connection.resourceLinks[0], change);
      expect(() => validatePurpose(raw, input)).toThrow();
    }
    const raw = good();
    raw.connection.resourceLinks[0].activityIds = [];
    expect(
      validatePurpose(raw, input).connection!.resourceLinks[0].activityIds,
    ).toEqual(['a1']);
  });
  it('resolves the mapped name from a validated index even if the provider paraphrases it or sends null', () => {
    for (const name of ['תוכנת אבחון מרחוק', null]) {
      const raw = good();
      Object.assign(raw.connection.resourceLinks[0], {
        resource: name,
        activityIds: [],
      });
      const before = JSON.stringify(raw);
      const result = validatePurpose(raw, input);
      expect(result.connection!.resourceLinks[0].resource).toBe('כלי מדידה');
      expect(result.purpose).toBe(raw.purpose);
      expect(result.reason).toBe(raw.reason);
      expect(result.evidence).toEqual(raw.evidence);
      expect(JSON.stringify(raw)).toBe(before);
    }
  });
  it('does not use a matching label to rescue a bad index or wrong resource-to-action reference', () => {
    const raw = good();
    raw.connection.resourceLinks[0].mapResourceIndex = 9;
    expect(() => validatePurpose(raw, input)).toThrow('MAP_RESOURCE_REFERENCE');
    const extended = JSON.parse(JSON.stringify(input));
    extended.activityMap.activities.push({
      ...extended.activityMap.activities[0],
      id: 'a2',
    });
    raw.connection.resourceLinks[0].mapResourceIndex = 0;
    raw.connection.resourceLinks[0].activityIds = ['a2'];
    expect(() => validatePurpose(raw, extended)).toThrow(
      'MAP_RESOURCE_REFERENCE',
    );
  });
  it('requires a name for additional support and rejects malformed mapped names', () => {
    const raw = good();
    Object.assign(raw.connection.resourceLinks[0], {
      resource: null,
      mapResourceIndex: null,
    });
    expect(() => validatePurpose(raw, input)).toThrow('RESOURCE_ACTIVITY_LINK');
    for (const name of ['', 123, 'x'.repeat(161)]) {
      Object.assign(raw.connection.resourceLinks[0], {
        resource: name,
        mapResourceIndex: 0,
      });
      expect(() => validatePurpose(raw, input)).toThrow(
        'RESOURCE_ACTIVITY_LINK',
      );
    }
  });
  it('constrains provider alternatives to exact map indexes and their linked actions, with named additions separate', () => {
    const branches = structuredPurposeSchema(input.activityMap!).properties
      .connection.properties.resourceLinks.items.anyOf;
    expect(branches[0].properties.mapResourceIndex).toEqual({
      type: 'integer',
      enum: [0],
    });
    expect(branches[0].properties.resource).toEqual({ type: 'null' });
    expect(branches[0].properties.activityIds.items).toEqual({
      type: 'string',
      enum: ['a1'],
    });
    expect(branches[1].properties.mapResourceIndex).toEqual({ type: 'null' });
    expect(branches[1].properties.resource).toEqual({ type: 'string' });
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
