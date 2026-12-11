import { ActivityMap, validateActivityMap } from './activity-map.domain';
const sources = [
  { id: 'profile:activity', text: 'ייעוץ בטיחות באתרי בנייה' },
  { id: 'profile:workplace', text: 'מהבית ובשטח' },
];
const map = (): ActivityMap => ({
  summary: 'ייעוץ בטיחות ובדיקות באתרי בנייה.',
  offerings: [
    {
      id: 's1',
      label: 'ייעוץ בטיחות',
      basis: 'stated',
      explanation: 'השירות שנמסר',
      evidence: [{ sourceId: 'profile:activity', quote: 'ייעוץ בטיחות' }],
    },
  ],
  activities: [
    {
      id: 'a1',
      label: 'בדיקת בטיחות באתר',
      basis: 'inferred',
      offeringIds: ['s1'],
      explanation: 'בדיקה עשויה לתמוך בייעוץ באתרי בנייה.',
      evidence: [
        { sourceId: 'profile:activity', quote: 'ייעוץ בטיחות באתרי בנייה' },
      ],
    },
  ],
  operatingContext: [
    {
      id: 'c1',
      kind: 'workplace',
      label: 'עבודה מהבית ובשטח',
      explanation: 'מקומות עבודה שנמסרו',
      evidence: [{ sourceId: 'profile:workplace', quote: 'מהבית ובשטח' }],
    },
  ],
  resources: [
    {
      label: 'ציוד מדידה',
      explanation: 'תומך בבדיקות בשטח.',
      activityIds: ['a1'],
      contextIds: ['c1'],
      conditions: ['בהתאם לסוג הבדיקות'],
    },
  ],
  unknowns: [],
});
describe('layered grounded business activity maps', () => {
  it('links an offering to work actions to resources, with context separate', () =>
    expect(
      validateActivityMap(map(), sources).activities[0].offeringIds,
    ).toEqual(['s1']));
  it('rejects resources linked only to context, even with valid context evidence', () => {
    const m = map();
    m.resources[0].activityIds = ['c1'];
    expect(() => validateActivityMap(m, sources)).toThrow(
      'UNLINKED_MAP_RESOURCE',
    );
  });
  it('rejects work actions linked to context instead of a service/product', () => {
    const m = map();
    m.activities[0].offeringIds = ['c1'];
    expect(() => validateActivityMap(m, sources)).toThrow(
      'UNLINKED_MAP_ACTIVITY',
    );
  });
  it('rejects invented quotes, cross-profile sources and duplicate node IDs', () => {
    const m = map();
    m.operatingContext[0].evidence[0].quote = 'יש משרד שכור';
    expect(() => validateActivityMap(m, sources)).toThrow('UNGROUNDED');
    m.operatingContext[0].evidence = [
      { sourceId: 'other-owner', quote: 'מהבית ובשטח' },
    ];
    expect(() => validateActivityMap(m, sources)).toThrow('UNGROUNDED');
    const good = map();
    good.activities.push({ ...good.activities[0] });
    expect(() => validateActivityMap(good, sources)).toThrow(
      'INVALID_MAP_NODE',
    );
  });
  it('distinguishes essential missing activity from optional refinement and requires its impact', () => {
    const m: ActivityMap = {
      summary: 'חסר תחום הפעילות',
      offerings: [],
      activities: [],
      operatingContext: [],
      resources: [],
      unknowns: [
        {
          question: 'באיזה תחום הייעוץ?',
          importance: 'essential',
          limits: 'תחום השירות אינו מובן ולכן לא ניתן לפרט את פעולות העבודה.',
          sourceIds: [],
        },
      ],
    };
    expect(validateActivityMap(m, []).unknowns[0].importance).toBe('essential');
    m.unknowns[0].limits = '';
    expect(() => validateActivityMap(m, [])).toThrow('INVALID_MAP_UNKNOWN');
  });
  it('rejects classifications, legacy unlayered output and excessive explanations', () => {
    expect(() =>
      validateActivityMap({ ...map(), category: 'business' }, sources),
    ).toThrow('INVALID');
    const { offerings, ...legacy } = map();
    expect(() => validateActivityMap(legacy, sources)).toThrow('INVALID');
    const m = map();
    m.activities[0].explanation = 'x'.repeat(301);
    expect(() => validateActivityMap(m, sources)).toThrow('INVALID_MAP_NODE');
  });
});
