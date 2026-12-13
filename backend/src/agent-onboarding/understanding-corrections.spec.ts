import { correctedSetupAnswers } from './understanding-corrections';
import { emptySetup, setupFacts, setupValues } from './setup.domain';
import { UnderstandingInput } from './business-understanding';
const previous = () => ({
  ...emptySetup(),
  activity: 'פיתוח תוכנה',
  workplace: 'office' as const,
  vehicle: 'no' as const,
  materials: 'no' as const,
  employees: 'no' as const,
  paidPremises: 'no' as const,
  businessTravelAbroad: 'no' as const,
  subcontractors: 'yes' as const,
  imports: 'no' as const,
  deductedExpenses: 'no' as const,
});
const input = (): UnderstandingInput => ({
  sources: [
    {
      id: 'clarification-1',
      kind: 'clarification',
      text: 'אני עובד מהבית. אין לי משרד. לפעמים גם אצל הלקוח.',
    },
  ],
  askedQuestions: [],
  clarificationBudgetRemaining: 1,
  userDeferred: false,
});
const patch = (field = 'workplace', value = 'home', detail = '') => ({
  field,
  value,
  detail,
  evidence: [{ sourceId: 'clarification-1', quote: 'אני עובד מהבית.' }],
});
describe('explicit clarification questionnaire patches', () => {
  it('updates only workplace and leaves paid premises and other answers unchanged', () => {
    expect(correctedSetupAnswers(previous(), [patch()], input())).toEqual({
      ...previous(),
      businessStory: undefined,
      workplace: 'home',
    });
  });
  it('preserves custom answers without coercing them to office', () => {
    const next = correctedSetupAnswers(
      previous(),
      [patch('workplace', 'other', 'מהבית ולפעמים אצל הלקוח')],
      input(),
    );
    expect(next.workplace).toBe('other');
    expect(next.workplaceOther).toBe('מהבית ולפעמים אצל הלקוח');
  });
  it('does not change anything without an explicit patch', () =>
    expect(correctedSetupAnswers(previous(), [], input())).toBeDefined());
  it.each(
    [
      [
        {
          ...patch(),
          evidence: [{ sourceId: 'narrative', quote: 'אני עובד מהבית.' }],
        },
      ],
      [
        {
          ...patch(),
          evidence: [{ sourceId: 'clarification-1', quote: 'מומצא' }],
        },
      ],
      [patch(), patch()],
      [patch('vatReportingType', 'monthly')],
      [patch('workplace', 'yes')],
      [patch('workplace', 'other', '')],
      [patch('vehicle', 'yes')],
      [patch('materials', 'yes')],
      [patch('vehicleUse', 'business')],
    ].map((patches) => [patches]),
  )('rejects invalid, unsupported or incomplete corrections %#', (patches) =>
    expect(() =>
      correctedSetupAnswers(previous(), patches as any, input()),
    ).toThrow(),
  );
  it('uses canonical correction history and does not erase the original narrative', () => {
    const before = previous();
    const fields = Object.entries(setupValues(before)).map(([key, value]) => ({
      key,
      value,
      state: 'known',
    }));
    const old = {
      id: 'old-workplace',
      scope_kind: 'business',
      field_key: 'workplace',
      status: 'active',
      statement: 'ממשרד',
      value_text: 'ממשרד',
    };
    const next = correctedSetupAnswers(before, [patch()], input());
    const facts = setupFacts(next, fields, [old]);
    expect(facts).toHaveLength(6); // workplace plus previously absent supplemental facts
    expect(facts.find((f) => f.field === 'workplace')).toMatchObject({
      value: 'מהבית',
      replaces: 'old-workplace',
      change: 'correction',
    });
    expect(facts.some((f) => f.statement.startsWith('תיאור העסק'))).toBe(false);
  });
});
