import { IntegrationStatus } from '../integrations/enums/integrations.enums';
import { EmailIntakeRunsService } from './email-intake-runs.service';
describe('explicit DEV scanner ownership across ticks', () => {
  const keys = [
    'EMAIL_DEV_EXCLUSIVE_SCANNER',
    'NODE_ENV',
    'COMPOSIO_ENVIRONMENT',
    'DISABLE_SYNCHRONIZE',
    'DISABLE_SCHEDULED_TASKS',
    'BILLING_DEV_COMPLETION_ONLY',
  ];
  let saved: Array<string | undefined>;
  beforeEach(() => {
    saved = keys.map((key) => process.env[key]);
    Object.assign(process.env, {
      EMAIL_DEV_EXCLUSIVE_SCANNER: 'true',
      NODE_ENV: 'development',
      COMPOSIO_ENVIRONMENT: 'dev',
      DISABLE_SYNCHRONIZE: 'true',
      DISABLE_SCHEDULED_TASKS: 'false',
      BILLING_DEV_COMPLETION_ONLY: 'false',
    });
  });
  afterEach(() =>
    keys.forEach((key, i) =>
      saved[i] === undefined
        ? delete process.env[key]
        : (process.env[key] = saved[i]),
    ),
  );
  function setup(db = 'keepintax-dev') {
    const runner = {
      connect: jest.fn(),
      release: jest.fn(),
      query: jest.fn(
        async (sql: string): Promise<any[]> =>
          sql.includes('DATABASE()')
            ? [{ db }]
            : sql.includes('GET_LOCK')
            ? [{ acquired: 1 }]
            : sql.includes('IS_USED_LOCK')
            ? [{ owned: 1 }]
            : [{ released: 1 }],
      ),
    };
    const store: any = {
      enabled: () => true,
      db: { createQueryRunner: jest.fn(() => runner) },
      runs: jest.fn(async () => []),
    };
    return {
      runner,
      store,
      service: new EmailIntakeRunsService(
        store,
        {} as any,
        {} as any,
        { resolveEmailBusiness: jest.fn().mockResolvedValue('business') } as any,
        {} as any,
      ),
    };
  }
  it('acquires and releases the scanner lock independently in every idle tick', async () => {
    const t = setup();
    await t.service.tick();
    await t.service.tick();
    expect(t.store.db.createQueryRunner).toHaveBeenCalledTimes(2);
    for (const statement of ['GET_LOCK', 'RELEASE_LOCK']) {
      expect(t.runner.query.mock.calls.filter(([sql]) => sql.includes(statement))).toHaveLength(2);
    }
    expect(t.runner.release).toHaveBeenCalledTimes(2);
  });
  it('refuses an actual database other than exact DEV before acquiring ownership', async () => {
    const t = setup('wrong-db');
    await expect(t.service.tick()).rejects.toThrow('keepintax-dev');
    expect(t.store.runs).not.toHaveBeenCalled();
    expect(t.runner.release).toHaveBeenCalledTimes(1);
  });
  it('refuses production settings without connecting', async () => {
    const t = setup();
    process.env.NODE_ENV = 'production';
    await expect(t.service.tick()).rejects.toThrow('safe DEV');
    expect(t.runner.connect).not.toHaveBeenCalled();
  });
  it('does not scan when another worker owns the slot', async () => {
    const t = setup();
    t.runner.query.mockImplementation(async (sql: string) =>
      sql.includes('DATABASE()')
        ? [{ db: 'keepintax-dev' }]
        : [{ acquired: 0 }],
    );
    await t.service.tick();
    expect(t.store.runs).not.toHaveBeenCalled();
    expect(t.runner.release).toHaveBeenCalledTimes(1);
  });
  it('wakes only after the run is committed and still returns its id', async () => {
    const t = setup();
    let commit!: (id: string) => void;
    t.store.createRun = jest.fn(() => new Promise<string>(resolve => { commit = resolve; }));
    const tick = jest.spyOn(t.service, 'tick').mockResolvedValue();
    const starting = t.service.start({ status: IntegrationStatus.ACTIVE, connectionBackend: 'COMPOSIO' } as any, {});
    await Promise.resolve();
    expect(tick).not.toHaveBeenCalled();
    commit('new-run');
    await expect(starting).resolves.toBe('new-run');
    expect(tick).toHaveBeenCalledTimes(1);
  });
});
