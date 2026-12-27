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
      runs: jest.fn(async () => [{ id: 'run' }]),
    };
    return {
      runner,
      store,
      service: new EmailIntakeRunsService(
        store,
        {} as any,
        { requireEmailDocumentSearchAuthorization: jest.fn() } as any,
        { resolveEmailBusiness: jest.fn().mockResolvedValue('business') } as any,
        {} as any,
      ),
    };
  }
  it('acquires and releases capacity around each selected run', async () => {
    const t = setup();
    jest.spyOn(t.service, 'step').mockResolvedValue(false);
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
    expect(t.runner.query.mock.calls.some(([sql]) => sql.includes('GET_LOCK'))).toBe(false);
    expect(t.runner.release).toHaveBeenCalledTimes(1);
  });
  it('refuses production settings without connecting', async () => {
    const t = setup();
    process.env.NODE_ENV = 'production';
    await expect(t.service.tick()).rejects.toThrow('safe DEV');
    expect(t.runner.connect).not.toHaveBeenCalled();
  });
  it('does not scan when both capacity slots are occupied', async () => {
    const t = setup();
    const step = jest.spyOn(t.service, 'step');
    t.runner.query.mockImplementation(async (sql: string) =>
      sql.includes('DATABASE()')
        ? [{ db: 'keepintax-dev' }]
        : [{ acquired: 0 }],
    );
    await t.service.tick();
    expect(step).not.toHaveBeenCalled();
    expect(t.runner.query.mock.calls.filter(([sql]) => sql.includes('GET_LOCK'))).toHaveLength(2);
    expect(t.runner.release).toHaveBeenCalledTimes(1);
  });
  it('wakes only after the run is committed and still returns its id', async () => {
    const t = setup();
    let commit!: (id: string) => void;
    let reachedCreateRun!: () => void;
    const creating = new Promise<void>(resolve => { reachedCreateRun = resolve; });
    t.store.createRun = jest.fn(() => new Promise<string>(resolve => {
      commit = resolve;
      reachedCreateRun();
    }));
    const tick = jest.spyOn(t.service, 'tick').mockResolvedValue();
    const starting = t.service.start({ status: IntegrationStatus.ACTIVE, connectionBackend: 'COMPOSIO' } as any, {});
    await creating;
    expect(tick).not.toHaveBeenCalled();
    commit('new-run');
    await expect(starting).resolves.toBe('new-run');
    expect(tick).toHaveBeenCalledTimes(1);
  });
});
