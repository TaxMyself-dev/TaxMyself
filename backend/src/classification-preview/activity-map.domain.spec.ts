import { ActivityMap, validateActivityMap } from './activity-map.domain';
const sources = [
  { id: 'profile:activity', text: 'ייעוץ בטיחות באתרי בנייה' },
  { id: 'profile:workplace', text: 'מהבית ובשטח' },
];
const map = (): ActivityMap => ({
  summary: 'ייעוץ בטיחות ובדיקות באתרי בנייה.',
  activities: [
    {
      id: 'a1',
      label: 'ייעוץ בטיחות',
      basis: 'stated',
      explanation: 'המשתמש ציין פעילות ייעוץ בטיחות.',
      evidence: [{ sourceId: 'profile:activity', quote: 'ייעוץ בטיחות' }],
    },
    {
      id: 'a2',
      label: 'תיעוד ממצאים',
      basis: 'inferred',
      explanation: 'תיעוד עשוי לתמוך בייעוץ ובבדיקות.',
      evidence: [
        { sourceId: 'profile:activity', quote: 'ייעוץ בטיחות באתרי בנייה' },
      ],
    },
  ],
  resources: [
    {
      label: 'מחשוב ותיעוד',
      explanation: 'עשוי לתמוך בתיעוד העבודה.',
      activityIds: ['a2'],
      conditions: ['בהתאם לאופן הכנת הדוחות'],
    },
  ],
  unknowns: [],
});
describe('grounded business activity maps', () => {
  it('separates stated activity, inference and possible resources without inventing purchases', () =>
    expect(
      validateActivityMap(map(), sources).resources[0].activityIds,
    ).toEqual(['a2']));
  it('rejects fabricated quotations and cross-profile source references', () => {
    const m = map();
    m.activities[0].evidence[0].quote = 'יש משרד שכור';
    expect(() => validateActivityMap(m, sources)).toThrow('UNGROUNDED');
    m.activities[0].evidence = [
      { sourceId: 'other-owner', quote: 'ייעוץ בטיחות' },
    ];
    expect(() => validateActivityMap(m, sources)).toThrow('UNGROUNDED');
  });
  it('rejects resources detached from actual returned activities and duplicate activity IDs', () => {
    const m = map();
    m.resources[0].activityIds = ['a6'];
    expect(() => validateActivityMap(m, sources)).toThrow('UNLINKED');
    m.resources = [];
    m.activities[1].id = 'a1';
    expect(() => validateActivityMap(m, sources)).toThrow('ACTIVITY');
  });
  it('allows a focused missing-activity question without fabricating an activity', () => {
    expect(
      validateActivityMap(
        {
          summary: 'חסר תחום הפעילות',
          activities: [],
          resources: [],
          unknowns: [
            {
              question: 'באיזה תחום הייעוץ?',
              reason: 'כדי להבין את העבודה ולא לבחור תחום שלא נמסר.',
              sourceIds: [],
            },
          ],
        },
        [],
      ).activities,
    ).toEqual([]);
  });
  it('rejects classifications, unknown source IDs and oversized output instead of truncating', () => {
    expect(() =>
      validateActivityMap({ ...map(), category: 'business' }, sources),
    ).toThrow('INVALID');
    const m = map();
    m.unknowns = [
      { question: 'מה חסר?', reason: 'בירור', sourceIds: ['not-in-profile'] },
    ];
    expect(() => validateActivityMap(m, sources)).toThrow('UNKNOWN');
    m.unknowns = [];
    m.summary = 'x'.repeat(1001);
    expect(() => validateActivityMap(m, sources)).toThrow('INVALID');
  });
});
