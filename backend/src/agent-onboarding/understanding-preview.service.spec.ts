import { businessNotes } from './business-notes';
import { validateExtraction } from './onboarding.domain';
import * as access from '../demo-data/onboarding/access';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { UnderstandingPreviewService } from './understanding-preview.service';
import { emptySetup } from './setup.domain';
const owner = () => ({ firebaseId: 'owner', actorFirebaseId: 'owner' } as any);
const body = () => ({
  businessNumber: 'biz',
  version: { person: 1, business: 2 },
  answers: {
    ...emptySetup(),
    paidPremises: 'no',
    businessTravelAbroad: 'no',
    subcontractors: 'no',
    imports: 'no',
    deductedExpenses: 'no',
    activity: 'יועץ',
    workplace: 'home',
    vehicle: 'no',
    materials: 'no',
    employees: 'no',
    businessStory: 'תיאור קצר',
  },
});
function fixture(costs?: any) {
  const snapshot = { version: { person: 1, business: 2 } };
  const profiles: any = {
    scope: jest.fn(async (user, business) => ({
      owner: user.firebaseId,
      business,
    })),
    readMemory: jest.fn(async () => snapshot),
    commit: jest.fn(),
    prepareChanges: jest.fn(),
  };
  const domain: any = { assertAiAccess: jest.fn(async () => {}) };
  const db = { query: jest.fn() };
  const service = new UnderstandingPreviewService(profiles, domain, costs, db as any);
  const analyze = jest.fn(async (input, _binding, current) => {
    await current();
    const more = input.clarificationBudgetRemaining > 0;
    return {
      output: {
        status: more ? 'clarification_needed' : 'unresolved',
        summary: 'נדרשת הבהרה',
        facts: [
          {
            id: 'activity',
            dimension: 'activity',
            value: input.sources[0].text,
            state: 'supported',
            origin: 'explicit',
            evidence: [
              { sourceId: input.sources[0].id, quote: input.sources[0].text },
            ],
          },
        ],
        unknowns: [],
        issues: [
          {
            id: 'i',
            kind: 'ambiguity',
            factIds: [],
            description: 'תחום חסר',
            whyItMatters: 'יש פעילויות שונות',
            evidence: [
              { sourceId: input.sources[0].id, quote: input.sources[0].text },
            ],
          },
        ],
        question: more
          ? {
              text: 'מה השירות? ' + input.askedQuestions.length,
              issueIds: ['i'],
            }
          : null,
      },
    };
  });
  jest.spyOn(service as any, 'analyzer').mockReturnValue({ analyze });
  return { service, profiles, domain, analyze, snapshot, db };
}
describe('owner-bound understanding preview', () => {
  it.each(['licensed','exempt'] as const)('describes the submitted webinar business without a story for %s', async key => {
    const f = fixture();
    const uid = 'onboarding-demo-' + key + '-v1';
    const gate = jest.spyOn(access,'verifiedDemoOwner').mockResolvedValue({key,generation:2});
    try {
      const answers = {...body().answers, activity:key === 'licensed' ? 'אדריכלות' : 'עריכת וידאו',
        businessStory:'', vehicle:'yes', vehicleUse:'mixed', materials:'yes', materialDetails:'ציוד משרדי',
        subcontractors:'yes', paidPremises:key === 'licensed' ? 'yes' : 'no'};
      const result = await f.service.preview({...owner(),firebaseId:uid,actorFirebaseId:uid},
        {...body(),businessNumber:access.ONBOARDING_IDENTITIES[key].id,answers});
      expect(result.output.summary).toContain(answers.activity);
      expect(result.output.summary).toContain('ספקים חיצוניים');
      expect(result.supportedFacts).toEqual(expect.arrayContaining([
        expect.objectContaining({id:'vehicle',value:expect.stringContaining('עסקי ופרטי')}),
        expect.objectContaining({id:'materials',value:expect.stringContaining('ציוד משרדי')}),
        expect.objectContaining({id:'subcontractors',evidence:[expect.objectContaining({sourceId:'subcontractors'})]}),
      ]));
      expect(f.analyze).not.toHaveBeenCalled();
    } finally { gate.mockRestore(); }
  });

  it('uses only the submitted form for webinar understanding and rejects a reset continuation', async () => {
    const costs = { measure: jest.fn() };
    const f = fixture(costs);
    const uid = 'onboarding-demo-exempt-v1', businessNumber = '999410012';
    const demo = { ...owner(), firebaseId: uid, actorFirebaseId: uid };
    const gate = jest.spyOn(access, 'verifiedDemoOwner').mockResolvedValue({ key: 'exempt', generation: 2 });
    try {
      const result = await f.service.preview(demo, { ...body(), businessNumber });
      expect(result.output).toMatchObject({ status: 'ready', summary: 'תיאור קצר' });
      expect(result.supportedFacts[0].value).toBe('יועץ');
      expect(f.analyze).not.toHaveBeenCalled();
      expect(costs.measure).not.toHaveBeenCalled();
      expect(f.profiles.prepareChanges).not.toHaveBeenCalled();
      gate.mockResolvedValue({ key: 'exempt', generation: 3 });
      await expect(f.service.accept(demo, { businessNumber, continuation: result.continuation })).rejects.toThrow();
      expect(f.profiles.prepareChanges).not.toHaveBeenCalled();
    } finally {
      gate.mockRestore();
    }
  });

  it('passes custom answers verbatim to the analyzer without inventing a workplace', async () => {
    const f = fixture();
    await f.service.preview(owner(), {
      ...body(),
      answers: {
        ...body().answers,
        workplace: 'other',
        workplaceOther: 'מהבית ובשטח, אין משרד שכור',
      },
    });
    expect(f.analyze.mock.calls[0][0].sources).toContainEqual({
      id: 'workplace',
      kind: 'fixed_answer',
      text: 'אחר: מהבית ובשטח, אין משרד שכור',
    });
    expect(f.profiles.commit).not.toHaveBeenCalled();
  });
  it('does not write canonical facts and maps structured answers plus narrative', async () => {
    const f = fixture();
    const result = await f.service.preview(owner(), body());
    const input = f.analyze.mock.calls[0][0];
    expect(input.sources.find((s) => s.id === 'narrative').text).toBe(
      'תיאור קצר',
    );
    expect(input.sources.find((s) => s.id === 'vehicle').text).toContain(
      'אין רכב',
    );
    expect(input.clarificationBudgetRemaining).toBe(2);
    expect(result.continuation).toBeTruthy();
    expect(f.profiles.commit).not.toHaveBeenCalled();
    expect(f.profiles.prepareChanges).not.toHaveBeenCalled();
  });
  it.each([
    { firebaseId: 'owner', actorFirebaseId: 'delegate' },
    { firebaseId: 'owner', actorFirebaseId: 'owner', isDelegatedAccess: true },
    {
      firebaseId: 'owner',
      actorFirebaseId: 'owner',
      isAdminImpersonation: true,
    },
  ])('rejects non-owner context before model work', async (user) => {
    const f = fixture();
    await expect(f.service.preview(user as any, body())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(f.analyze).not.toHaveBeenCalled();
  });
  it('rejects stale versions before any provider work', async () => {
    const f = fixture();
    f.snapshot.version.business = 3;
    await expect(f.service.preview(owner(), body())).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(f.analyze).not.toHaveBeenCalled();
  });
  it('does not release an answer after entitlement is revoked', async () => {
    const f = fixture();
    f.analyze.mockImplementationOnce(async () => {
      f.domain.assertAiAccess.mockRejectedValue(new ForbiddenException());
      return { output: {} as any };
    });
    await expect(f.service.preview(owner(), body())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
  it('signs continuation, bounds each clarification cycle and allows explicit further correction', async () => {
    const f = fixture();
    const first = await f.service.preview(owner(), body());
    const next = {
      businessNumber: 'biz',
      version: body().version,
      continuation: first.continuation!,
      reply: 'תשובה אחת',
    };
    const second = await f.service.preview(owner(), next);
    expect(f.analyze.mock.calls[1][0].clarificationBudgetRemaining).toBe(1);
    expect(f.analyze.mock.calls[1][0].askedQuestions).toHaveLength(1);
    const third = await f.service.preview(owner(), {
      ...next,
      continuation: second.continuation!,
      reply: 'תשובה שנייה',
    });
    expect(third.output.status).toBe('unresolved');
    expect(third.continuation).toEqual(expect.any(String));
    expect(f.analyze.mock.calls[2][0].clarificationBudgetRemaining).toBe(0);
  });
  it('rejects tampered continuation, foreign owner, foreign business and extra control fields', async () => {
    const f = fixture();
    const first = await f.service.preview(owner(), body());
    const next = {
      businessNumber: 'biz',
      version: body().version,
      continuation: first.continuation!,
      reply: 'תשובה',
    };
    const tampered = next.continuation.replace(
      /^./,
      next.continuation[0] === 'A' ? 'B' : 'A',
    );
    await expect(
      f.service.preview(owner(), { ...next, continuation: tampered }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      f.service.preview(
        { firebaseId: 'other', actorFirebaseId: 'other' } as any,
        next,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      f.service.preview(owner(), { ...next, businessNumber: 'other-biz' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      f.service.preview(owner(), { ...body(), askedQuestions: [] } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(f.analyze).toHaveBeenCalledTimes(1);
  });
  it('expires continuation without a model call', async () => {
    const f = fixture();
    const first = await f.service.preview(owner(), body());
    const clock = jest
      .spyOn(Date, 'now')
      .mockReturnValue(Date.now() + 16 * 60 * 1000);
    try {
      await expect(
        f.service.preview(owner(), {
          businessNumber: 'biz',
          version: body().version,
          continuation: first.continuation!,
          reply: 'תשובה',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    } finally {
      clock.mockRestore();
    }
    expect(f.analyze).toHaveBeenCalledTimes(1);
  });
  it('requires complete fixed answers before analysis', async () => {
    const f = fixture();
    await expect(
      f.service.preview(owner(), { ...body(), answers: emptySetup() }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(f.analyze).not.toHaveBeenCalled();
  });
  it('records trusted owner, actor and business in the existing cost pipeline', async () => {
    const previous = process.env.AGENT_MODEL;
    process.env.AGENT_MODEL = 'test-model';
    try {
      const costs = {
        measure: jest.fn(async (_owner, _metadata, work) => work(jest.fn())),
      };
      const f = fixture(costs);
      await f.service.preview(owner(), body());
      expect(costs.measure).toHaveBeenCalledWith(
        { owner: 'owner', actor: 'owner', business: 'biz' },
        expect.objectContaining({
          feature: 'business_understanding',
          provider: 'openai',
          model: 'test-model',
        }),
        expect.any(Function),
      );
    } finally {
      if (previous === undefined) delete process.env.AGENT_MODEL;
      else process.env.AGENT_MODEL = previous;
    }
  });
  it('blocks a second concurrent request for the same owner', async () => {
    const f = fixture();
    let release!: (value: any) => void;
    let began!: () => void;
    const started = new Promise<void>((resolve) => (began = resolve)),
      pending = new Promise<any>((resolve) => (release = resolve));
    f.analyze.mockImplementationOnce(async () => {
      began();
      return pending;
    });
    const first = f.service.preview(owner(), body());
    await started;
    await expect(f.service.preview(owner(), body())).rejects.toBeInstanceOf(
      ConflictException,
    );
    release({
      output: {
        status: 'ready',
        summary: 'תיאור',
        facts: [],
        issues: [],
        unknowns: [],
        question: null,
      },
    });
    await first;
  });
  it('rejects a version change while analysis is running', async () => {
    const f = fixture();
    f.analyze.mockImplementationOnce(async () => {
      f.snapshot.version.business++;
      return { output: {} as any };
    });
    await expect(f.service.preview(owner(), body())).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
  it('persists only a signed ready understanding after explicit owner confirmation; supports correction without automatic writes', async () => {
    const f = fixture();
    Object.assign(f.snapshot, { facts: [] });
    f.analyze.mockImplementation(async (input, _binding, current) => {
      await current();
      return {
        output: {
          status: 'ready',
          summary: 'עריכה והגהה מהבית',
          facts: [
            {
              id: 'activity',
              dimension: 'activity',
              value: 'עריכה לשונית',
              state: 'supported',
              origin: 'explicit',
              evidence: [
                { sourceId: 'activity', quote: input.sources[0].text },
              ],
            },
          ],
          issues: [],
          unknowns: [],
          question: null,
        },
      };
    });
    const first = await f.service.preview(owner(), body());
    expect(f.profiles.commit).not.toHaveBeenCalled();
    const corrected = await f.service.preview(owner(), {
      businessNumber: 'biz',
      version: body().version,
      continuation: first.continuation,
      reply: 'אני גם מגיהה ספרים',
    });
    expect(
      f.analyze.mock.calls[1][0].sources.some(
        (s) => s.text === 'אני גם מגיהה ספרים',
      ),
    ).toBe(true);
    await f.service.accept(owner(), {
      businessNumber: 'biz',
      continuation: corrected.continuation,
    });
    expect(f.profiles.prepareChanges).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        message: expect.stringContaining('פרופיל עסקי מאושר:'),
      }),
      expect.anything(),
    );
    expect(f.profiles.commit).toHaveBeenCalledTimes(1);
    expect(f.db.query).toHaveBeenCalledWith(
      expect.stringContaining("COALESCE(JSON_UNQUOTE(JSON_EXTRACT(i.display_json,'$.clarificationKind')),'') <> 'manual'"),
      [expect.anything(), 'owner', 'biz'],
    );
  });
  it('does not accept an unresolved, foreign, stale or forged understanding', async () => {
    const f = fixture();
    Object.assign(f.snapshot, { facts: [] });
    const first = await f.service.preview(owner(), body());
    await expect(
      f.service.accept(owner(), {
        businessNumber: 'biz',
        continuation: first.continuation,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      f.service.accept(owner(), {
        businessNumber: 'biz',
        continuation: first.continuation + 'tamper',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(f.profiles.commit).not.toHaveBeenCalled();
  });
});

describe('supplemental mandatory understanding inputs', () => {
  it('does not call the model when a new required question is unanswered', async () => {
    const f = fixture(),
      request = body();
    request.answers.imports = '';
    await expect(f.service.preview(owner(), request)).rejects.toThrow(
      'יש להשלים',
    );
    expect(f.analyze).not.toHaveBeenCalled();
  });
  it('sends explicit yes/no answers with the full question context', async () => {
    const f = fixture(),
      request = body();
    request.answers.subcontractors = 'yes';
    await f.service.preview(owner(), request);
    const input = f.analyze.mock.calls[0][0];
    expect(input.sources.find((s) => s.id === 'subcontractors').text).toContain(
      'פרילנסרים',
    );
    expect(input.sources.find((s) => s.id === 'subcontractors').text).toContain(
      'כן',
    );
    expect(input.sources.find((s) => s.id === 'imports').text).toContain('לא');
  });
});

describe('accepting questionnaire corrections', () => {
  it('commits the corrected answer and approved understanding together only after confirmation', async () => {
    const f = fixture();
    const request = body();
    request.answers.workplace = 'office';
    Object.assign(f.snapshot, {
      fields: Object.entries({
        activity: 'יועץ',
        workplace: 'ממשרד',
        vehicle: 'אין רכב',
        materials: 'אין רכישת מוצרים או חומרי גלם',
        employees: 'אין עובדים נוספים',
      }).map(([key, value]) => ({ key, value, state: 'known' })),
      facts: [
        {
          id: 'old-workplace',
          scope_kind: 'business',
          field_key: 'workplace',
          status: 'active',
          statement: 'ממשרד',
          value_text: 'ממשרד',
        },
        ...[
          'paidPremises',
          'businessTravelAbroad',
          'subcontractors',
          'imports',
          'deductedExpenses',
        ].map((key) => ({
          id: key,
          scope_kind: 'business',
          field_key: null,
          status: 'active',
          statement: 'שאלת היכרות נוספת: ' + key + ': לא',
          value_text: JSON.stringify({ choice: 'no', detail: '' }),
        })),
      ],
    });
    const first = await f.service.preview(owner(), request);
    f.analyze.mockImplementationOnce(async () => ({
      output: {
        status: 'ready',
        summary: 'אתה מייעץ מהבית.',
        facts: [
          {
            id: 'home',
            dimension: 'workplace',
            value: 'עובד מהבית',
            state: 'supported',
            origin: 'explicit',
            evidence: [
              { sourceId: 'clarification-1', quote: 'אני עובד מהבית' },
            ],
          },
        ],
        answerCorrections: [
          {
            field: 'workplace',
            value: 'home',
            detail: '',
            evidence: [
              { sourceId: 'clarification-1', quote: 'אני עובד מהבית' },
            ],
          },
        ],
        issues: [],
        unknowns: [],
        question: null,
      },
    }));
    const next = await f.service.preview(owner(), {
      businessNumber: 'biz',
      version: body().version,
      continuation: first.continuation,
      reply: 'אני עובד מהבית',
    });
    expect(f.profiles.prepareChanges).not.toHaveBeenCalled();
    expect(f.profiles.commit).not.toHaveBeenCalled();
    await f.service.accept(owner(), {
      businessNumber: 'biz',
      continuation: next.continuation,
    });
    const proposal = f.profiles.prepareChanges.mock.calls[0][1];
    expect(proposal.extraction.facts).toHaveLength(3);
    expect(proposal.extraction.facts[0]).toMatchObject({
      field: 'workplace',
      value: 'מהבית',
      replaces: 'old-workplace',
      change: 'correction',
    });
    expect(proposal.extraction.facts[1].value).toBe(JSON.stringify(['אני עובד מהבית']));
    expect(proposal.extraction.facts[2].statement).toContain(
      'פרופיל עסקי מאושר:',
    );
    expect(proposal.message).toContain('אני עובד מהבית');
    expect(f.profiles.commit).toHaveBeenCalledTimes(1);
  });
});

describe('business settings preview and confirmation', () => {
  const ready = {
    output: {
      status: 'ready', summary: 'ייעוץ לעסקים\nמהבית',
      facts: [], issues: [], unknowns: [], question: null,
    },
  };
  it.each([true, false])('keeps unmodeled text across approvals and reload (settings=%s)', async settings => {
    const f = fixture();
    const previous = 'לקוח ותיק';
    const original = 'אני גר בירושלים ויש לי שני ילדים';
    const correction = 'תיקון נוסף\nעם שורה שנייה';
    const old = { id: 'old', scope_kind: 'business', field_key: null, status: 'active',
      statement: 'מידע נוסף מהגדרות העסק: ' + previous, value_text: JSON.stringify([previous]) };
    Object.assign(f.snapshot, { fields: [], facts: [old] });
    f.analyze.mockResolvedValue(ready as any);
    let draft = await f.service.preview(owner(), {
      ...body(), ...(settings ? { businessNotes: [original, previous] } : {}),
    });
    expect(draft.pendingNotes).toEqual(settings ? [original] : []);
    for (const reply of settings ? [correction] : [original, correction]) {
      draft = await f.service.preview(owner(), { businessNumber: 'biz', version: body().version,
        continuation: draft.continuation, reply });
    }
    expect(draft.output.summary).toBe(ready.output.summary);
    expect(draft.pendingNotes).toEqual([correction, original]);
    expect(f.profiles.prepareChanges).not.toHaveBeenCalled();
    draft.pendingNotes.push('לא מאושר');
    await f.service.accept(owner(), { businessNumber: 'biz', continuation: draft.continuation });
    const { extraction, message } = f.profiles.prepareChanges.mock.calls[0][1];
    const { facts } = validateExtraction(extraction, message, new Set(['old']));
    const saved = facts.find(fact => fact.replaces === 'old')!;
    expect(businessNotes([{ ...old, statement: saved.statement, value_text: saved.value }]))
      .toEqual([correction, original, previous]);
    expect(f.profiles.commit).toHaveBeenCalledTimes(1);
  });

  it('preserves long corrections and rejects overflow before another model call', async () => {
    const f = fixture();
    Object.assign(f.snapshot, { fields: [], facts: [] });
    f.analyze.mockResolvedValue(ready as any);
    const first = await f.service.preview(owner(), body());
    const reply = 'א'.repeat(1500);
    const next = await f.service.preview(owner(), { businessNumber: 'biz', version: body().version,
      continuation: first.continuation, reply });
    expect(next.pendingNotes).toEqual([reply]);
    await expect(f.service.preview(owner(), { businessNumber: 'biz', version: body().version,
      continuation: next.continuation, reply: 'ב'.repeat(500) })).rejects.toBeInstanceOf(BadRequestException);
    expect(f.analyze).toHaveBeenCalledTimes(2);
    expect(f.profiles.commit).not.toHaveBeenCalled();
  });

  it('commits the signed changes only with the matching ready summary, across clarification rounds', async () => {
    const f = fixture();
    const notes = ['שירות לעסקים קטנים', 'מנוי שנתי'];
    Object.assign(f.snapshot, { fields: [], facts: [] });
    const first = await f.service.preview(owner(), { ...body(), businessNotes: notes });
    expect(f.analyze.mock.calls[0][0].sources).toContainEqual({
      id: 'business-note-0', kind: 'narrative', text: notes[0],
    });
    const reply = {
      businessNumber: 'biz', version: body().version,
      continuation: first.continuation, reply: 'ייעוץ לעסקים',
    };
    await expect(f.service.preview(owner(), { ...reply, businessNotes: [] }))
      .rejects.toBeInstanceOf(BadRequestException);
    f.analyze.mockResolvedValueOnce(ready as any);
    const { continuation } = await f.service.preview(owner(), reply);
    expect(f.profiles.prepareChanges).not.toHaveBeenCalled();
    const confirmation = { businessNumber: 'biz', continuation };
    await expect(f.service.accept(owner(), { ...confirmation, businessNumber: 'other' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(f.service.accept(owner(), { ...confirmation, answers: {} } as any))
      .rejects.toBeInstanceOf(BadRequestException);
    f.snapshot.version.business++;
    await expect(f.service.accept(owner(), confirmation)).rejects.toBeInstanceOf(ConflictException);
    expect(f.profiles.commit).not.toHaveBeenCalled();
    f.snapshot.version.business--;
    await f.service.accept(owner(), confirmation);
    const proposal = f.profiles.prepareChanges.mock.calls[0][1];
    expect(proposal.extraction.facts).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'activity', value: body().answers.activity }),
      expect.objectContaining({ field: null, value: body().answers.businessStory }),
      expect.objectContaining({ field: null, value: JSON.stringify([reply.reply, ...notes]) }),
      expect.objectContaining({ field: null, value: 'ייעוץ לעסקים מהבית' }),
    ]));
    expect(proposal.extraction.facts.every(fact => fact.scope === 'business')).toBe(true);
    expect(validateExtraction(proposal.extraction, proposal.message, new Set())).toEqual(proposal.extraction);
    expect(f.profiles.commit).toHaveBeenCalledTimes(1);
    expect(f.profiles.commit).toHaveBeenCalledWith(owner(), 'biz', proposal.operationId, true);
  });

  it('does not reintroduce removed notes during settings preview or write to the personal profile', async () => {
    const f = fixture();
    const note = { scope_kind: 'business', status: 'active', field_key: null,
      statement: 'מידע נוסף מהגדרות העסק: מידע ישן', value_text: '["מידע ישן"]', id: 'old' };
    Object.assign(f.snapshot, { fields: [], facts: [{ ...note, id: 'other', scope_kind: 'person' }, note] });
    await f.service.preview(owner(), body());
    expect(f.analyze.mock.calls[0][0].sources).toContainEqual(expect.objectContaining({ text: 'מידע ישן' }));
    f.analyze.mockResolvedValueOnce(ready as any);
    const { continuation } = await f.service.preview(owner(), { ...body(), businessNotes: [] });
    expect(f.analyze.mock.calls[1][0].sources).not.toContainEqual(expect.objectContaining({ text: 'מידע ישן' }));
    await f.service.accept(owner(), { businessNumber: 'biz', continuation });
    const { message, extraction } = f.profiles.prepareChanges.mock.calls[0][1];
    const { facts } = validateExtraction(extraction, message, new Set(['old', 'other']));
    expect(facts).toContainEqual(expect.objectContaining({ replaces: 'old', value: null, scope: 'business' }));
    expect(facts).not.toContainEqual(expect.objectContaining({ replaces: 'other' }));
  });

  it('rejects invalid or oversize notes before model work', async () => {
    const f = fixture();
    for (const businessNotes of [null, 'x', [' '], [5], Array(11).fill('x'), ['x'.repeat(1501)], Array(4).fill('x'.repeat(500))])
      await expect(f.service.preview(owner(), { ...body(), businessNotes })).rejects.toBeInstanceOf(BadRequestException);
    expect(f.analyze).not.toHaveBeenCalled();
  });
});
