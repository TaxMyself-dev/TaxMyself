import { DocumentAiTasks } from './document-ai-tasks.service';
import { DocumentAiStore } from './document-ai.store';
import { DocumentAiWorker } from './document-ai.worker';
import { taskGeneration } from './document-ai-task-generation';
const id = '11111111-1111-4111-8111-111111111111';
const original = { ...process.env };
const profile: any = {
  provider: 'anthropic',
  model: 'claude-test',
  key: 'mock',
  concurrency: 2,
  rpm: 60,
  itpm: 60000,
  otpm: 6000,
  pdfPageTokens: 1000,
  imageTokens: 1000,
  maxOutputTokens: 100,
};
beforeEach(() =>
  Object.assign(process.env, {
    DOCUMENT_AI_DISPATCH_MODE: 'tasks',
    DOCUMENT_AI_TASKS_PROJECT_ID: 'test-project',
    DOCUMENT_AI_TASKS_LOCATION: 'me-west1',
    DOCUMENT_AI_TASKS_QUEUE: 'ai-analysis',
    DOCUMENT_AI_TASKS_TARGET_URL:
      'https://worker.test/internal/document-ai/task',
    DOCUMENT_AI_TASKS_AUDIENCE: 'https://worker.test',
    DOCUMENT_AI_TASKS_SERVICE_ACCOUNT:
      'ai-worker@test-project.iam.gserviceaccount.com',
    DOCUMENT_AI_TASKS_SERVICE_ACCOUNT_SUB: '123456789012345678901',
    DOCUMENT_AI_RECOVERY_AUDIENCE: 'https://worker.test',
    DOCUMENT_AI_RECOVERY_SERVICE_ACCOUNT:
      'ai-repair@test-project.iam.gserviceaccount.com',
    DOCUMENT_AI_RECOVERY_SERVICE_ACCOUNT_SUB: '123456789012345678902',
    DOCUMENT_AI_TASKS_EXPECTED_DATABASE: 'mock-db',
    DOCUMENT_AI_PROVIDER: 'anthropic', DOCUMENT_AI_ANTHROPIC_MODEL: 'claude-test', DOCUMENT_AI_ANTHROPIC_HEADROOM_PERCENT: '0', DOCUMENT_AI_ANTHROPIC_LIMIT_GROUP: 'mock',
    DOCUMENT_AI_MAX_CONCURRENCY: '2',
    DOCUMENT_AI_ANTHROPIC_RPM: '60',
    DOCUMENT_AI_ANTHROPIC_ITPM: '60000',
    DOCUMENT_AI_ANTHROPIC_OTPM: '6000',
    DOCUMENT_AI_ANTHROPIC_PDF_PAGE_TOKENS: '1000',
    DOCUMENT_AI_ANTHROPIC_IMAGE_TOKENS: '1000',
    DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS: '100',
  }),
);
afterEach(() => {
  process.env = { ...original };
  jest.useRealTimers();
});
const row = (values: any = {}) => ({
  id,
  state: 'READY',
  attempts: 0,
  completion_attempts: 0,
  owner: 'u',
  business: 'b',
  ...values,
});
function transport() {
  return {
    create: jest.fn().mockResolvedValue(undefined),
    verify: jest.fn().mockResolvedValue({
      aud: 'https://worker.test',
      email: process.env.DOCUMENT_AI_TASKS_SERVICE_ACCOUNT,
      sub: process.env.DOCUMENT_AI_TASKS_SERVICE_ACCOUNT_SUB,
      email_verified: true,
      iss: 'https://accounts.google.com',
      exp: Date.now() / 1000 + 60,
    }),
  };
}
describe('AI task wire and identity (no network)', () => {
  it('coalesces producers and repair into one data-free wake per minute', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-01T10:00:05Z'));
    const t = transport(),
      s = new DocumentAiTasks({ options: { database: 'mock-db' } } as any, t);
    expect(await s.enqueue(id, new Date(), 'READY:0:0')).toBe(true);
    expect(await s.enqueue(id, new Date(), 'READY:0:0', true, 'repair-1')).toBe(
      true,
    );
    const a: any = t.create.mock.calls[0][1],
      b: any = t.create.mock.calls[1][1];
    expect(
      JSON.parse(Buffer.from(a.httpRequest.body, 'base64').toString()),
    ).toEqual({ kind: 'dispatch' });
    expect(a.name).toEqual(b.name);
    expect(a.dispatchDeadline).toBe('240s');
  });
  it('bounds stalled enqueue and aborts it without throwing to producer', async () => {
    jest.useFakeTimers();
    const t = transport();
    t.create.mockImplementation(
      () =>
        new Promise(() => {
          /* Deliberately stalled transport. */
        }),
    );
    const s = new DocumentAiTasks(
        { options: { database: 'mock-db' } } as any,
        t,
      ),
      pending = s.enqueue(id, new Date(), 'READY:0:0');
    await jest.advanceTimersByTimeAsync(501);
    expect(await pending).toBe(false);
    expect((t.create.mock.calls[0] as any)[2].signal.aborted).toBe(true);
  });
  it('treats ALREADY_EXISTS as enqueue acceptance only', async () => {
    const t = transport();
    t.create.mockRejectedValue({
      response: { status: 409, data: { error: { status: 'ALREADY_EXISTS' } } },
    });
    expect(
      await new DocumentAiTasks(
        { options: { database: 'mock-db' } } as any,
        t,
      ).enqueue(id, new Date(), 'READY:0:0'),
    ).toBe(true);
  });
  it.each(['aud', 'email', 'sub', 'email_verified', 'iss', 'exp'])(
    'rejects wrong OIDC %s',
    async (key) => {
      const t = transport(),
        valid = await t.verify();
      t.verify.mockResolvedValue({
        ...valid,
        [key]: key === 'exp' ? 0 : 'wrong',
      });
      expect(
        await new DocumentAiTasks(
          { options: { database: 'mock-db' } } as any,
          t,
        ).verifyAuthorization('Bearer mock'),
      ).toBe(false);
    },
  );
  it('validates task identity but rejects it for repair', async () => {
    const s = new DocumentAiTasks(
      { options: { database: 'mock-db' } } as any,
      transport(),
    );
    expect(await s.verifyAuthorization('Bearer mock')).toBe(true);
    expect(await s.verifyAuthorization('Bearer mock', true)).toBe(false);
  });
  it('fails startup for shared queues, identities or wrong database', () => {
    const s = new DocumentAiTasks(
      { options: { database: 'wrong' } } as any,
      transport(),
    );
    expect(() => s.onModuleInit()).toThrow();
    process.env.DOCUMENT_EMAIL_TASKS_QUEUE = 'ai-analysis';
    expect(() =>
      new DocumentAiTasks(
        { options: { database: 'mock-db' } } as any,
        transport(),
      ).onModuleInit(),
    ).toThrow();
  });
  it('disabled/local mode never contacts Google', async () => {
    process.env.DOCUMENT_AI_DISPATCH_MODE = 'cron';
    const t = transport(),
      s = new DocumentAiTasks({ options: {} } as any, t);
    s.onModuleInit();
    expect(await s.enqueue(id, new Date(), 'READY:0:0')).toBe(false);
    expect(await s.verifyAuthorization('Bearer mock')).toBe(false);
    expect(t.create).not.toHaveBeenCalled();
  });
});
describe('committed work and repair boundaries', () => {
  const input: any = {
    owner: 'u',
    business: 'b',
    hash: 'a'.repeat(64),
    purpose: 'DOCUMENT',
    source: 'MANUAL_UPLOAD',
    filename: 'mock',
    mimeType: 'image/png',
    size: 1,
    policy: 'v1',
    fileId: 'f',
  };
  it('rollback never creates a task; commit precedes enqueue and enqueue failure preserves receipt', async () => {
    let committed = false,
      rollback = true;
    const job = row();
    const query = jest.fn(async (sql: string) =>
      sql.startsWith('SELECT') ? [job] : { affectedRows: 1 },
    );
    const tasks: any = {
      enabled: () => true,
      enqueue: jest.fn(async () => {
        expect(committed).toBe(true);
        return false;
      }),
    };
    const db: any = {
      query,
      transaction: async (fn: any) => {
        const result = await fn({ query });
        if (rollback) throw Error('rollback');
        committed = true;
        return result;
      },
    };
    const store = new DocumentAiStore(db, tasks);
    await expect(store.enqueue(input, profile)).rejects.toThrow('rollback');
    expect(tasks.enqueue).not.toHaveBeenCalled();
    rollback = false;
    expect(await store.enqueue(input, profile)).toEqual(job);
    expect(tasks.enqueue).toHaveBeenCalledTimes(1);
  });
  it('caller-owned transaction does not enqueue, even after inserting READY', async () => {
    const tasks: any = { enabled: () => true, enqueue: jest.fn() },
      query = jest.fn(async (sql: string) =>
        sql.startsWith('SELECT') ? [row()] : {},
      );
    await new DocumentAiStore({} as any, tasks).enqueue(input, profile, {
      query,
    } as any);
    expect(tasks.enqueue).not.toHaveBeenCalled();
  });
  it('repairs due abandoned jobs with one wake and no timestamp rewrites', async () => {
    const query = jest.fn(async (sql: string) =>
      sql.startsWith('SELECT') ? [row()] : { affectedRows: 1 },
    );
    const tasks: any = {
      enabled: () => true,
      enqueueWake: jest.fn().mockResolvedValue(true),
    };
    expect(
      await new DocumentAiStore({ query } as any, tasks).repairTasks(),
    ).toEqual({ enqueued: 1, failed: 0 });
    expect(tasks.enqueueWake).toHaveBeenCalledTimes(1);
    expect(query.mock.calls.every((c) => c[0].startsWith('SELECT'))).toBe(true);
    expect(query.mock.calls[0][0]).toContain('LIMIT 1');
    expect(query.mock.calls[0][0]).toContain('next_at<=UTC_TIMESTAMP(3)');
  });
});
describe('focused worker delivery', () => {
  function subject(job: any) {
    const store: any = {
      taskJob: jest.fn().mockResolvedValue(job),
      dispatch: jest.fn().mockResolvedValue(true),
      claimNext: jest.fn().mockResolvedValue(null),
      claimCompletion: jest.fn().mockResolvedValue(null),
    };
    const w = new DocumentAiWorker(store, {} as any, []);
    return { store, w };
  }
  it.each([
    'COMPLETED',
    'UNKNOWN',
    'IN_FLIGHT',
    'BLOCKED',
    'FAILED',
    'CANCELLED',
  ])('acknowledges %s without another analysis', async (state) => {
    const { w, store } = subject(row({ state }));
    expect(await w.task(id, 'READY:0:0', new AbortController().signal)).toEqual(
      { status: 'ignored' },
    );
    expect(store.claimNext).not.toHaveBeenCalled();
  });
  it('ignores old generations and live leases', async () => {
    const { w, store } = subject(row({ attempts: 1 }));
    await w.task(id, 'READY:0:0', new AbortController().signal);
    expect(store.claimNext).not.toHaveBeenCalled();
    store.taskJob.mockResolvedValue(row({ lease_token: 'live' }));
    await w.task(id, 'READY:0:0', new AbortController().signal);
    expect(store.claimNext).not.toHaveBeenCalled();
  });
  it('reschedules early delivery without incrementing attempts', async () => {
    const { w, store } = subject(
      row({ next_at: new Date(Date.now() + 60000) }),
    );
    expect(
      (await w.task(id, 'READY:0:0', new AbortController().signal)).status,
    ).toBe('deferred');
    expect(store.claimNext).not.toHaveBeenCalled();
    expect(store.dispatch).toHaveBeenCalled();
  });
  it('acknowledges legacy admission contention without HTTP 503', async () => {
    const { w, store } = subject(row());
    await expect(
      w.task(id, 'READY:0:0', new AbortController().signal),
    ).resolves.toEqual({ status: 'waiting' });
    expect(store.claimNext).toHaveBeenCalledWith(expect.anything(), {
      id,
      generation: 'READY:0:0',
    });
  });
  it('awaits processing and schedules durable continuation', async () => {
    const { w, store } = subject(row());
    store.claimNext.mockResolvedValue(row({ state: 'PREPARING' }));
    let resolve: () => void;
    const run = jest
      .spyOn(w, 'run')
      .mockImplementation(() => new Promise((r) => (resolve = r)));
    let done = false;
    const pending = w
      .task(id, 'READY:0:0', new AbortController().signal)
      .then(() => (done = true));
    await new Promise((r) => setImmediate(r));
    expect(run).toHaveBeenCalledTimes(1);
    expect(done).toBe(false);
    resolve();
    await pending;
    expect(store.dispatch).toHaveBeenCalledWith(id, true);
  });
  it('saved results use only completion claim', async () => {
    const j = row({ state: 'RESULT_SAVED', attempts: 1 }),
      { w, store } = subject(j);
    store.claimCompletion.mockResolvedValue({ ...j, state: 'COMPLETING' });
    jest.spyOn(w, 'run').mockResolvedValue(undefined);
    await w.task(id, taskGeneration(j), new AbortController().signal);
    expect(store.claimNext).not.toHaveBeenCalled();
    expect(store.claimCompletion).toHaveBeenCalled();
  });
  it('tasks mode cron and legacy round cannot analyze', async () => {
    const { w, store } = subject(row());
    store.recoverExpired = jest.fn();
    store.unreportedGmailFailures = jest.fn().mockResolvedValue([]);
    store.repairTasks = jest.fn().mockResolvedValue({ enqueued: 0, failed: 0 });
    await w.tick();
    await w.recover();
    await w.round(new AbortController().signal);
    expect(store.claimNext).not.toHaveBeenCalled();
    expect(store.repairTasks).toHaveBeenCalledTimes(1);
  });
});

describe('targeted claim concurrency and generation fences', () => {
  function database() {
    const jobs = [
      row({
        sequence: 1,
        interactive: 0,
        capacity_key: 'mock',
        provider: 'anthropic',
        content_hash: 'same',
        policy_version: 'v1',
      }),
      row({
        id: '22222222-2222-4222-8222-222222222222',
        sequence: 2,
        interactive: 0,
        capacity_key: 'mock',
        provider: 'anthropic',
        content_hash: 'different',
        policy_version: 'v1',
        business: 'c',
      }),
    ];
    let chain = Promise.resolve();
    const query = jest.fn(async (sql: string, params: any[] = []) => {
      if (sql.includes('state_json FROM')) return [{ state_json: null }];
      if (sql.includes('now_ms')) return [{ now_ms: 1000 }];
      if (sql.includes('COUNT(*)'))
        return [{ active: jobs.filter((j) => j.lease_token).length }];
      if (sql.startsWith('SELECT j.*'))
        return jobs.filter((j) => j.state === 'READY').map((j) => ({ ...j }));
      if (sql.startsWith('UPDATE document_processing_jobs')) {
        const j = jobs.find((j) => j.id === params[1]);
        if (j.state !== 'READY') return { affectedRows: 0 };
        j.state = 'PREPARING';
        j.lease_token = params[0];
        j.attempts++;
        return { affectedRows: 1 };
      }
      return { affectedRows: 1 };
    });
    const db: any = {
      query,
      transaction: (fn: any) => {
        const result = chain.then(() => fn({ query }));
        chain = result.then(
          () => undefined,
          () => undefined,
        );
        return result;
      },
    };
    return { db, jobs, query };
  }
  it('duplicate workers acquire exactly one lease for a targeted generation', async () => {
    const d = database(),
      a = new DocumentAiStore(d.db),
      b = new DocumentAiStore(d.db);
    const target = { id, generation: 'READY:0:0' };
    const result = await Promise.all([
      a.claimNext(profile, target),
      b.claimNext(profile, target),
    ]);
    expect(result.filter(Boolean)).toHaveLength(1);
    expect(d.jobs[1].state).toBe('READY');
  });
  it('checks generation inside admission transaction and never substitutes another job', async () => {
    const d = database();
    expect(
      await new DocumentAiStore(d.db).claimNext(profile, {
        id,
        generation: 'READY:9:0',
      }),
    ).toBeNull();
    expect(d.jobs.every((j) => j.state === 'READY')).toBe(true);
    const sql = d.query.mock.calls.find((c) =>
      c[0].startsWith('SELECT j.*'),
    )[0];
    expect(sql).toContain("active.state IN ('UNKNOWN','IN_FLIGHT')");
    expect(sql).toContain('q.attempt_id IS NULL');
  });
  it('distributed active ceiling prevents targeted claims', async () => {
    const d = database();
    d.jobs[0].lease_token = 'one';
    d.jobs[1].lease_token = 'two';
    expect(
      await new DocumentAiStore(d.db).claimNext(profile, {
        id,
        generation: 'READY:0:0',
      }),
    ).toBeNull();
  });
});

it('manual retry epoch invalidates tasks even when application counters are reset', () => {
  const previous = row(),
    current = row({
      context_json: { taskEpoch: '22222222-2222-4222-8222-222222222222' },
    });
  expect(taskGeneration(previous)).toBe('READY:0:0');
  expect(taskGeneration(current)).not.toBe(taskGeneration(previous));
});

describe('bounded queue wake regression', () => {
  it('thousands of producer/repair requests use one task name; next minute recovers acknowledged/exhausted wakes', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-01T10:00:05Z'));
    const names = new Set<string>();
    const t = transport();
    t.create.mockImplementation(async (_parent, task) => {
      if (names.has(task.name))
        throw {
          response: {
            status: 409,
            data: { error: { status: 'ALREADY_EXISTS' } },
          },
        };
      names.add(task.name);
    });
    const tasks = new DocumentAiTasks(
      { options: { database: 'mock-db' } } as any,
      t,
    );
    for (let n = 0; n < 2500; n++) {
      const jobId =
        n.toString(16).padStart(8, '0') + '-1111-4111-8111-111111111111';
      expect(
        await tasks.enqueue(
          jobId,
          new Date(),
          'READY:0:0',
          true,
          'repair-' + n,
        ),
      ).toBe(true);
    }
    expect(names.size).toBe(1);
    jest.setSystemTime(new Date('2026-12-01T10:01:00Z'));
    expect(await tasks.enqueueWake(new Date(), true)).toBe(true);
    expect(names.size).toBe(2);
  });
  it('repair emits one notification regardless of backlog and never updates documents', async () => {
    const tasks: any = {
      enabled: () => true,
      enqueueWake: jest.fn().mockResolvedValue(true),
    };
    const query = jest.fn(async (sql: string) =>
      sql.includes('unknownCount') ? [{ unknownCount: 0 }] : [{ id }],
    );
    const store = new DocumentAiStore({ query } as any, tasks);
    expect(await store.repairTasks()).toEqual({ enqueued: 1, failed: 0 });
    expect(tasks.enqueueWake).toHaveBeenCalledTimes(1);
    expect(query.mock.calls.every((c) => c[0].startsWith('SELECT'))).toBe(true);
    expect(query.mock.calls[0][0]).toContain('LIMIT 1');
    query.mockResolvedValue([]);
    expect(await store.repairTasks()).toEqual({ enqueued: 0, failed: 0 });
    expect(tasks.enqueueWake).toHaveBeenCalledTimes(1);
  });
  function worker(jobs: any[] = []) {
    const store: any = {
      recoverExpired: jest.fn().mockResolvedValue(undefined),
      unreportedGmailFailures: jest.fn().mockResolvedValue([]),
      claimCompletion: jest.fn().mockResolvedValue(null),
      claimNext: jest.fn(async () => jobs.shift() || null),
    };
    const w = new DocumentAiWorker(
      store,
      {} as any,
      [{ id: 'anthropic' }] as any,
    );
    return { w, store };
  }
  it('fills slots and starts waiting work as soon as a slot frees, without targeting a delivered ID', async () => {
    const jobs = [1, 2, 3].map((n) =>
      row({ id: String(n), state: 'PREPARING' }),
    );
    const { w, store } = worker([...jobs]);
    const releases: (() => void)[] = [];
    let concurrent = 0,
      maximum = 0;
    const run = jest.spyOn(w, 'run').mockImplementation(async () => {
      maximum = Math.max(maximum, ++concurrent);
      await new Promise<void>((resolve) => releases.push(resolve));
      concurrent--;
    });
    const pending = w.wake(new AbortController().signal);
    await new Promise((resolve) => setImmediate(resolve));
    expect(run).toHaveBeenCalledTimes(2);
    expect(await w.wake(new AbortController().signal)).toEqual({
      status: 'busy',
      admitted: 0,
    });
    releases[0]();
    await new Promise((resolve) => setImmediate(resolve));
    expect(run).toHaveBeenCalledTimes(3);
    expect(maximum).toBe(2);
    releases[1]();
    releases[2]();
    expect(await pending).toEqual({ status: 'completed', admitted: 3 });
    expect(store.claimNext.mock.calls.every((c) => c.length === 1)).toBe(true);
    await w.drain();
  });
  it('acknowledges no available capacity/work without 503 and retains genuine database failures', async () => {
    const { w, store } = worker();
    expect(await w.wake(new AbortController().signal)).toEqual({
      status: 'completed',
      admitted: 0,
    });
    store.claimNext.mockRejectedValue(Error('database unavailable'));
    await expect(w.wake(new AbortController().signal)).rejects.toThrow(
      'retained for recovery',
    );
  });
  it('prioritizes saved completion and drains active work on request cancellation', async () => {
    const { w, store } = worker();
    store.claimCompletion.mockResolvedValueOnce(row({ state: 'COMPLETING' }));
    let finish: () => void;
    const run = jest
      .spyOn(w, 'run')
      .mockImplementation(
        () => new Promise<void>((resolve) => (finish = resolve)),
      );
    const cancellation = new AbortController();
    let done = false;
    const pending = w.wake(cancellation.signal).then((value) => {
      done = true;
      return value;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(run).toHaveBeenCalledTimes(1);
    cancellation.abort();
    await new Promise((resolve) => setImmediate(resolve));
    expect(done).toBe(false);
    finish();
    expect(await pending).toEqual({ status: 'cancelled', admitted: 1 });
    await w.drain();
  });
});
