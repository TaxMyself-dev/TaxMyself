// Isolate the store unit: no live Nest billing/PDF module graph is used here.
jest.mock('../agent-harness/agent-domain.service', () => ({
  AgentDomainService: class {},
}));
import { randomUUID } from 'crypto';
import { OnboardingService } from './onboarding.service';
const user = {
  actorFirebaseId: 'owner',
  firebaseId: 'owner',
  businessNumber: null,
  delegationScopes: [],
  isDelegatedAccess: false,
  isAdminImpersonation: false,
};
describe('shared profile store', () => {
  let db: any, domain: any, service: OnboardingService;
  const fact = (overrides = {}) => ({
    field: 'employment',
    scope: 'person',
    statement: 'שכיר',
    value: 'כן',
    state: 'known',
    replaces: null,
    change: 'add',
    effectiveDate: null,
    precision: 'unknown',
    evidence: 'שכיר',
    ...overrides,
  });
  const body = (facts: any[] = [fact()]) => ({
    businessNumber: '111',
    version: { person: 1, business: 1 },
    message: 'אני שכיר',
    operationId: randomUUID(),
    extraction: { facts, clarification: null },
  });
  beforeEach(() => {
    db = {
      query: jest.fn().mockResolvedValue([]),
      manager: {},
      transaction: jest.fn(),
    };
    domain = {
      ownerBusinesses: jest.fn().mockResolvedValue([{ businessNumber: '111' }]),
    };
    service = new OnboardingService(db, domain);
    jest
      .spyOn(service, 'readMemory')
      .mockImplementation((...args) => service.read(...args));
    jest.spyOn(service, 'read').mockResolvedValue({
      businessNumber: '111',
      version: { person: 1, business: 1 },
      facts: [],
      fields: [],
      turns: [],
    } as any);
  });
  it('reads deferral from the person row, independent of the selected business and reset state', async () => {
    const store = new OnboardingService(db,domain);
    const cursor = {businessNumber:'222',step:0,section:2};
    const personal = {id:'p',invitation:'setup_deferred',field_states:{_setupResume:cursor}};
    jest.spyOn(store as any,'profileState').mockResolvedValue({scope:{business:'111',directory:[{businessNumber:'222'}]},person:personal,
      business:{id:'biz',field_states:{},invitation:'completed'}});
    expect((await store.readMemory(user,'111')).setupDeferred).toBe(true);
    for (const [step, section] of [[0,-1], [0,0], [0,1], [0,2], [1,0], [3,0], [2,0]]) {
      Object.assign(cursor, {step, section});
      expect((await store.readMemory(user,'111')).setupResume).toEqual({businessNumber:'222', step, section});
    }
    cursor.businessNumber='unowned';
    expect((await store.readMemory(user,'111')).setupResume).toBeUndefined();
    personal.invitation='deferred';
    expect((await store.readMemory(user,'111')).setupDeferred).toBeFalsy();
  });
  it('does not expose canonical context to delegates or impersonation', async () => {
    expect(
      await service.context({ ...user, isDelegatedAccess: true }, null),
    ).toBe('');
    expect(
      await service.context({ ...user, isAdminImpersonation: true }, null),
    ).toBe('');
    expect(db.query).not.toHaveBeenCalled();
    expect(domain.ownerBusinesses).not.toHaveBeenCalled();
  });
  it('rejects delegates before reading any business', async () => {
    await expect(
      service.prepareChanges(
        { ...user, actorFirebaseId: 'other', isDelegatedAccess: true },
        body(),
      ),
    ).rejects.toThrow();
    expect(domain.ownerBusinesses).not.toHaveBeenCalled();
  });
  it('rejects foreign businesses', async () => {
    await expect(
      service.prepareChanges(user, { ...body(), businessNumber: '999' }),
    ).rejects.toThrow();
  });
  it('exposes owned context without a flag and still rejects delegated context', async () => {
    const previous = process.env.AGENT_ONBOARDING_ENABLED;
    process.env.AGENT_ONBOARDING_ENABLED = 'false';
    try {
      db.query
        .mockResolvedValueOnce([
          { id: 'personal', scope_key: '', story: 'העסק שלי' },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      expect(await service.context(user, '111')).toContain('העסק שלי');
      db.query.mockClear();
      expect(
        await service.context({ ...user, actorFirebaseId: 'other' }, '111'),
      ).toBe('');
      expect(db.query).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.AGENT_ONBOARDING_ENABLED;
      else process.env.AGENT_ONBOARDING_ENABLED = previous;
    }
  });
  it('rejects stale versions before preparing a write', async () => {
    await expect(
      service.prepareChanges(user, {
        ...body(),
        version: { person: 0, business: 1 },
      }),
    ).rejects.toThrow('עודכן');
    expect(db.query).toHaveBeenCalledTimes(1);
  });
  it('requires evidence in the current message rather than replaying old facts', async () => {
    await expect(
      service.prepareChanges(user, { ...body(), message: 'לא' }),
    ).rejects.toThrow();
    expect(db.query).toHaveBeenCalledTimes(1);
  });
  it('prepares a focused mutation without creating a chatbot response or question', async () => {
    const input = body();
    expect(await service.prepareChanges(user, input)).toEqual({
      id: input.operationId,
    });
    const payload = JSON.parse(db.query.mock.calls[1][1][5]);
    expect(payload.facts).toHaveLength(1);
    expect(payload.reply).toBeNull();
    expect(payload.askedField).toBeNull();
    expect(db.query.mock.calls[1][1][6]).toBe('אני שכיר');
  });
  it('reads legacy needs as flexible history without blocking onboarding', async () => {
    jest.mocked(service.read).mockRestore();
    const person = {
      id: 'person',
      scope_key: '',
      version: 1,
      story: 'רוצה לגדול',
      field_states: { preferred_name: 'known', employment: 'known' },
    };
    const business = {
      id: 'business',
      scope_key: '111',
      version: 1,
      story: '',
      field_states: {},
    };
    jest
      .spyOn(service as any, 'profiles')
      .mockResolvedValue({ person, business });
    db.query
      .mockResolvedValueOnce([
        {
          id: 'legacy',
          field_key: 'current_need',
          statement: 'רוצה לגדול',
          status: 'active',
        },
      ])
      .mockResolvedValueOnce([]);
    const snapshot = await service.read(user, '111');
    expect(snapshot.facts[0]).toMatchObject({
      id: 'legacy',
      field_key: null,
      statement: 'רוצה לגדול',
    });
    expect(snapshot.fields.map((field) => field.key)).not.toContain(
      'current_need',
    );
    expect(snapshot.missing).not.toContain('current_need');
    expect(snapshot.story.person).toBe('רוצה לגדול');
  });
  it('erases the retired need column when forgetting all personal memory', async () => {
    const manager = { query: jest.fn().mockResolvedValue([]) };
    await OnboardingService.eraseAll(manager as any, 'owner', 'keep');
    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining("invitation='deferred' WHERE owner_uid=?"), ['owner'],
    );
    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('`current_need`=NULL'),
      ['owner'],
    );
  });
  it.each(['legacy', 'replacement'])(
    'forgets %s need and clears its retired projection',
    async (factId) => {
      const target = {
        id: 'legacy',
        profile_id: 'person',
        field_key: 'current_need',
        change_id: 'change',
      };
      const manager = {
        query: jest
          .fn()
          .mockResolvedValue([])
          .mockResolvedValueOnce([
            target,
            {
              id: 'replacement',
              profile_id: 'person',
              field_key: null,
              replaces_id: 'legacy',
              change_id: 'next',
            },
          ]),
      };
      await (service as any).eraseFact(
        manager,
        { owner: 'owner', business: '111' },
        { id: 'person', field_states: {} },
        { id: 'business', field_states: {} },
        factId,
      );
      expect(manager.query).toHaveBeenCalledWith(
        expect.stringContaining('SET `current_need`=NULL,'),
        expect.any(Array),
      );
    },
  );
  it('returns an existing operation before a stale-version retry', async () => {
    const input = body();
    db.query.mockResolvedValueOnce([{ id: input.operationId }]);
    expect(
      await service.prepareChanges(user, {
        ...input,
        version: { person: 0, business: 0 },
      }),
    ).toEqual({ id: input.operationId });
    expect(service.read).not.toHaveBeenCalled();
  });
  it('refuses a workplace transition without its effective date', async () => {
    jest.mocked(service.read).mockResolvedValue({
      businessNumber: '111',
      version: { person: 1, business: 1 },
      facts: [
        {
          id: 'old',
          status: 'active',
          scope_kind: 'business',
          field_key: 'workplace',
        },
      ],
      fields: [],
      turns: [],
    } as any);
    const input = body([
      fact({
        field: 'workplace',
        scope: 'business',
        statement: 'משרד',
        value: 'משרד',
        evidence: 'משרד',
        replaces: 'old',
        change: 'transition',
      }),
    ]);
    await expect(
      service.prepareChanges(user, { ...input, message: 'עברתי למשרד' }),
    ).rejects.toThrow('ממתי');
    expect(db.query).toHaveBeenCalledTimes(1);
  });
  it('rejects cross-field replacements even with a visible fact id', async () => {
    jest.mocked(service.read).mockResolvedValue({
      version: { person: 1, business: 1 },
      facts: [
        {
          id: 'old',
          status: 'active',
          scope_kind: 'business',
          field_key: 'employees',
        },
      ],
    } as any);
    await expect(
      service.prepareChanges(
        user,
        body([fact({ replaces: 'old', change: 'correction' })]),
      ),
    ).rejects.toThrow('תואם');
  });
  it('reuses only its own request snapshot for prepare and retains commit', async () => {
    const request = service.forRequest(user);
    const initial = await request.read('111');
    const prepare = jest
      .spyOn(service, 'prepareChanges')
      .mockResolvedValue({ id: 'proposal' });
    const commit = jest.spyOn(service, 'commit').mockResolvedValue({
      ...initial,
      version: { person: 2, business: 1 },
    } as any);
    const input = body();
    await request.update(input);
    expect(prepare).toHaveBeenCalledWith(user, input, initial);
    expect(commit).toHaveBeenCalledWith(user, '111', 'proposal', true);
    expect(service.read).toHaveBeenCalledTimes(1);
  });
  it('does not share request snapshots between users or requests', async () => {
    await service.forRequest(user).read('111');
    const prepare = jest
      .spyOn(service, 'prepareChanges')
      .mockResolvedValue({ id: 'proposal' });
    jest
      .spyOn(service, 'commit')
      .mockResolvedValue({ businessNumber: '111' } as any);
    const input = body();
    await service
      .forRequest({ ...user, firebaseId: 'other', actorFirebaseId: 'other' })
      .update(input);
    expect(prepare.mock.calls[0][2]).toBeUndefined();
  });
  it('invalidates a request snapshot on conflict and performs a fresh explicit reread', async () => {
    const request = service.forRequest(user);
    await request.read('111');
    const prepare = jest
      .spyOn(service, 'prepareChanges')
      .mockRejectedValueOnce(new Error('conflict'));
    await expect(request.update(body())).rejects.toThrow('conflict');
    prepare.mockResolvedValue({ id: 'proposal' });
    jest
      .spyOn(service, 'commit')
      .mockResolvedValue({ businessNumber: '111' } as any);
    await request.update(body());
    expect(prepare.mock.calls[1][2]).toBeUndefined();
    await request.read('111');
    expect(service.read).toHaveBeenCalledTimes(2);
  });
  it('rejects a trusted snapshot for another business before proposal writes', async () => {
    const snapshot = await service.read(user, '111');
    await expect(
      service.prepareChanges(user, body(), {
        ...snapshot,
        businessNumber: '222',
      }),
    ).rejects.toThrow('Snapshot business mismatch');
    expect(db.query).not.toHaveBeenCalled();
  });
  it('rejects a replay that changes the saved button choice', async () => {
    db.query.mockResolvedValueOnce([
      {
        id: 'existing',
        source_text: 'מצב העסק: פעיל',
        payload: JSON.stringify({
          quickAnswer: { field: 'business_stage', choice: 'פעיל' },
        }),
      },
    ]);
    const commit = jest.spyOn(service, 'commit');
    await expect(
      service.forRequest(user).answerChoice({
        businessNumber: '111',
        field: 'business_stage',
        choice: 'בהקמה',
        version: { person: 1, business: 1 },
        message: 'מצב העסק: פעיל',
        operationId: randomUUID(),
      }),
    ).rejects.toThrow('replay mismatch');
    expect(commit).not.toHaveBeenCalled();
  });
  it('authorizes choice writes before reading receipts or cached profiles', async () => {
    await expect(
      service
        .forRequest({
          ...user,
          actorFirebaseId: 'other',
          isDelegatedAccess: true,
        })
        .answerChoice({
          businessNumber: '111',
          field: 'business_stage',
          choice: 'פעיל',
          version: { person: 1, business: 1 },
          message: 'מצב העסק: פעיל',
          operationId: randomUUID(),
        }),
    ).rejects.toThrow();
    expect(db.query).not.toHaveBeenCalled();
  });
});
