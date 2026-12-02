import { DocumentAiStore } from './document-ai.store';
import { DocumentAiWorker } from './document-ai.worker';
import { capacityProfile, CapacityProfile } from './document-ai.capacity';

const env = {
      DOCUMENT_AI_PROVIDER: 'anthropic', DOCUMENT_AI_ANTHROPIC_MODEL: 'claude-test', DOCUMENT_AI_ANTHROPIC_HEADROOM_PERCENT: '0', DOCUMENT_AI_ANTHROPIC_LIMIT_GROUP: 'test',
  DOCUMENT_AI_MAX_CONCURRENCY: '4',
  DOCUMENT_AI_ANTHROPIC_RPM: '60',
  DOCUMENT_AI_ANTHROPIC_ITPM: '200000',
  DOCUMENT_AI_ANTHROPIC_OTPM: '100000',
  DOCUMENT_AI_ANTHROPIC_PDF_PAGE_TOKENS: '5000',
  DOCUMENT_AI_ANTHROPIC_IMAGE_TOKENS: '5000',
  DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS: '8192',
};
const original = { ...process.env };
beforeEach(() => {
  Object.assign(process.env, env);
  delete process.env.EMAIL_WORKER_SCOPE;
});
afterEach(() => {
  process.env = { ...original };
});

/** Serialized mock transactions exercise the real store/worker, not a MySQL lock proof. */
function database(states = Array(12).fill('READY')) {
  const now = Date.now();
  const rows: any[] = states.map((state, i) => ({
    id: String(i),
    sequence: i,
    state,
    owner: 'owner',
    business: 'business-' + i,
    provider: 'anthropic',
    model: 'claude-test',
    capacity_key: 'test',
    content_hash: 'hash-' + i,
    policy_version: 'policy',
    interactive: 0,
    attempts: 0,
    completion_attempts: 0,
    attempt_id: null,
    lease_token: null,
    lease_expires_at: null,
    next_at: null,
    purpose: 'DOCUMENT',
    created_at: new Date(now),
    result_json:
      state === 'RESULT_SAVED' ? { invoices: [], rawResponse: 'saved' } : null,
  }));
  let capacity: string | null = null;
  let chain = Promise.resolve();
  const active = () =>
    rows.filter(
      (r) =>
        r.lease_token &&
        ['PREPARING', 'IN_FLIGHT', 'RESULT_SAVED', 'COMPLETING'].includes(
          r.state,
        ) &&
        r.lease_expires_at > now,
    );
  const query = jest.fn(async (sql: string, params: any[] = []) => {
    if (sql.includes('state_json FROM')) return [{ state_json: capacity }];
    if (sql.includes('now_ms')) return [{ now_ms: now }];
    if (sql.includes('COUNT(*)')) {
      expect(sql).not.toContain('capacity_key=?');
      return [{ active: active().length }];
    }
    if (sql.startsWith('SELECT j.*'))
      return rows
        .filter(
          (r) =>
            r.state === 'READY' &&
            !r.attempt_id &&
            (!r.next_at || r.next_at <= now),
        )
        .map((r) => ({ ...r }));
    if (
      sql.startsWith(
        'SELECT * FROM document_processing_jobs WHERE capacity_key',
      )
    )
      return rows
        .filter((r) => r.state === 'RESULT_SAVED' && !r.lease_token)
        .slice(0, 1)
        .map((r) => ({ ...r }));
    if (sql.startsWith('SELECT * FROM document_processing_jobs WHERE id'))
      return rows.filter((r) => r.id === params[0]).map((r) => ({ ...r }));
    if (sql.startsWith('UPDATE document_ai_capacity')) {
      capacity = params[0];
      return { affectedRows: 1 };
    }
    if (sql.startsWith('UPDATE document_processing_jobs')) {
      if (
        sql.includes("SET state='PREPARING'") ||
        sql.includes("SET state='COMPLETING'")
      ) {
        const r = rows.find((r) => r.id === params[1]);
        const completion = sql.includes("SET state='COMPLETING'");
        if (r.state !== (completion ? 'RESULT_SAVED' : 'READY'))
          return { affectedRows: 0 };
        r.state = completion ? 'COMPLETING' : 'PREPARING';
        r[completion ? 'completion_attempts' : 'attempts']++;
        r.lease_token = params[0];
        r.lease_expires_at = now + 180000;
        return { affectedRows: 1 };
      }
      const keys = sql
        .split(' SET ')[1]
        .split(' WHERE ')[0]
        .split(',')
        .map((k) => k.split('=')[0]);
      const r = rows.find((r) => r.id === params[keys.length]);
      if (
        !r ||
        r.owner !== params[keys.length + 1] ||
        r.business !== params[keys.length + 2] ||
        r.lease_token !== params[keys.length + 3]
      )
        return { affectedRows: 0 };
      keys.forEach((key, i) => (r[key] = params[i]));
      return { affectedRows: 1 };
    }
    if (sql.includes('document_ai_capacity')) return [];
    throw Error('Unexpected mock SQL: ' + sql);
  });
  const db: any = {
    query,
    transaction: (fn: any) => {
      const work = chain.then(() => fn({ query }));
      chain = work.then(
        () => undefined,
        () => undefined,
      );
      return work;
    },
  };
  return {
    db,
    rows,
    query,
    active,
    capacity: () => JSON.parse(capacity || '{}'),
  };
}

describe('four global AI slots with unchanged paid-call protections', () => {
  it.each([1, 4, 7])(
    'shares %i configured slots between preparation and saved completion across stores',
    async (concurrency) => {
      const d = database(
        Array.from({ length: 12 }, (_, i) =>
          i % 2 ? 'READY' : 'RESULT_SAVED',
        ),
      );
      const a = new DocumentAiStore(d.db),
        b = new DocumentAiStore(d.db);
      const p = { ...capacityProfile(), concurrency };
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          i % 2 ? a.claimNext(p) : b.claimCompletion(p),
        ),
      );
      const claimed = results.filter(Boolean);
      expect(claimed).toHaveLength(concurrency);
      expect(new Set(claimed.map((j) => j.id)).size).toBe(concurrency);
      expect(d.active()).toHaveLength(concurrency);
      d.rows.find((r) => r.lease_token).state = 'COMPLETED';
      expect(await a.claimNext(p)).not.toBeNull();
      expect(d.active()).toHaveLength(concurrency);
    },
  );

  it('duplicate targeted deliveries at concurrency four acquire one lease, never substitute another ID', async () => {
    const d = database(),
      a = new DocumentAiStore(d.db),
      b = new DocumentAiStore(d.db);
    const target = { id: '0', generation: 'READY:0:0' };
    const result = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        (i % 2 ? a : b).claimNext(capacityProfile(), target),
      ),
    );
    expect(result.filter(Boolean)).toHaveLength(1);
    expect(d.rows.filter((r) => r.state === 'READY')).toHaveLength(11);
  });

  it('four active leases include saved results and other provider quota groups', async () => {
    const d = database([
      'PREPARING',
      'IN_FLIGHT',
      'RESULT_SAVED',
      'COMPLETING',
      'READY',
    ]);
    for (const row of d.rows.slice(0, 4)) {
      row.lease_token = 'live-' + row.id;
      row.lease_expires_at = Date.now() + 180000;
      row.capacity_key = 'other-provider-group';
    }
    expect(
      await new DocumentAiStore(d.db).claimNext(capacityProfile()),
    ).toBeNull();
  });

  it.each([
    { rpm: 2, itpm: 200000, otpm: 100000, input: 100, output: 10 },
    { rpm: 60, itpm: 200, otpm: 100000, input: 100, output: 10 },
    { rpm: 60, itpm: 200000, otpm: 20, input: 100, output: 10 },
  ])(
    'never exceeds the limiting shared request/input/output budget %j',
    async (limits) => {
      const d = database(),
        store = new DocumentAiStore(d.db);
      const p: CapacityProfile = { ...capacityProfile(), ...limits };
      const jobs = await Promise.all(
        Array.from({ length: 4 }, () => store.claimNext(p)),
      );
      const decisions = await Promise.all(
        jobs.map((j) => store.admit(j, p, limits.input, limits.output)),
      );
      expect(decisions.filter(Boolean)).toHaveLength(2);
      expect(d.rows.filter((r) => r.state === 'IN_FLIGHT')).toHaveLength(2);
      const deferred = d.rows.filter((r) => r.state === 'READY' && r.next_at);
      expect(deferred).toHaveLength(2);
      expect(deferred.every((r) => r.next_at.getTime() > Date.now())).toBe(
        true,
      );
      const state = d.capacity();
      expect(state.requests).toBeGreaterThanOrEqual(0);
      expect(state.input).toBeGreaterThanOrEqual(0);
      expect(state.output).toBeGreaterThanOrEqual(0);
    },
  );

  it('runs four mock provider requests, holds the fifth, and drains completion without another paid call', async () => {
    const d = database(),
      store = new DocumentAiStore(d.db),
      p = capacityProfile();
    let release: () => void, started: () => void;
    const gate = new Promise<void>((r) => (release = r)),
      entered = new Promise<void>((r) => (started = r));
    let active = 0,
      peak = 0;
    const provider: any = {
      id: 'anthropic',
      analyze: jest.fn(async () => {
        active++;
        peak = Math.max(peak, active);
        if (active === 4) started();
        await gate;
        active--;
        return {
          invoices: [],
          rawResponse: 'synthetic',
          usage: { input: 10, output: 1 },
        };
      }),
    };
    const executor: any = {
      prepareQueuedAnalysis: jest
        .fn()
        .mockResolvedValue({ estimatedInput: 100, maxOutputTokens: 10 }),
      completeQueuedAnalysis: jest.fn().mockResolvedValue({ saved: true }),
    };
    const workers = [
      new DocumentAiWorker(store, executor, [provider]),
      new DocumentAiWorker(new DocumentAiStore(d.db), executor, [provider]),
    ];
    const jobs = await Promise.all(
      Array.from({ length: 4 }, (_, i) => workers[i % 2].store.claimNext(p)),
    );
    const work = Promise.all(jobs.map((j, i) => workers[i % 2].run(j, p)));
    try {
      await entered;
      expect(peak).toBe(4);
      expect(provider.analyze).toHaveBeenCalledTimes(4);
      expect(await store.claimNext(p)).toBeNull();
    } finally {
      release();
      await work;
    }
    expect(d.rows.filter((r) => r.state === 'COMPLETED')).toHaveLength(4);
    await workers[0].run(jobs[0], p);
    expect(provider.analyze).toHaveBeenCalledTimes(4);
    expect(executor.completeQueuedAnalysis).toHaveBeenCalledTimes(4);
  });
});

describe('coalesced wakes preserve distributed fair admission', () => {
  it('rotates clients through real store/worker claims and never analyzes twice under duplicate concurrent wakes', async () => {
    process.env.DOCUMENT_AI_DISPATCH_MODE = 'tasks';
    process.env.DOCUMENT_AI_MAX_CONCURRENCY = '2';
    const d = database();
    d.rows.forEach((r, i) => {
      r.owner =
        i < 10
          ? 'a-large-import'
          : i === 10
          ? 'b-one-document'
          : 'c-one-document';
      r.business = 'business';
    });
    const prepared: string[] = [];
    const provider: any = {
      id: 'anthropic',
      analyze: jest.fn(async () => ({
        invoices: [],
        rawResponse: 'synthetic',
        usage: { input: 10, output: 1 },
      })),
    };
    const executor: any = {
      prepareQueuedAnalysis: jest.fn(async (job) => {
        prepared.push(job.owner);
        return { estimatedInput: 100, maxOutputTokens: 10 };
      }),
      completeQueuedAnalysis: jest.fn().mockResolvedValue({ saved: true }),
    };
    const workers = [0, 1].map(() => {
      const store = new DocumentAiStore(d.db);
      jest.spyOn(store, 'recoverExpired').mockResolvedValue(undefined);
      jest.spyOn(store, 'unreportedGmailFailures').mockResolvedValue([]);
      return new DocumentAiWorker(store, executor, [provider]);
    });
    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        workers[i % 2].wake(new AbortController().signal),
      ),
    );
    expect(
      responses.every((r) => ['completed', 'busy'].includes(r.status)),
    ).toBe(true);
    expect(prepared.slice(0, 3)).toEqual([
      'a-large-import',
      'b-one-document',
      'c-one-document',
    ]);
    expect(prepared).toHaveLength(12);
    expect(provider.analyze).toHaveBeenCalledTimes(12);
    expect(executor.completeQueuedAnalysis).toHaveBeenCalledTimes(12);
    expect(
      d.rows.every((r) => r.state === 'COMPLETED' && r.attempts === 1),
    ).toBe(true);
    const replay = await Promise.all(
      workers.map((w) => w.wake(new AbortController().signal)),
    );
    expect(
      replay.every((r) => r.status === 'completed' && r.admitted === 0),
    ).toBe(true);
    expect(provider.analyze).toHaveBeenCalledTimes(12);
    await Promise.all(workers.map((w) => w.drain()));
  });
  it('persists interactive/background 3:1 fairness across different store instances', async () => {
    const d = database();
    d.rows.forEach((r, i) => {
      r.owner = i < 9 ? 'interactive-client' : 'background-client';
      r.business = 'business';
      r.interactive = i < 9 ? 1 : 0;
    });
    const stores = [new DocumentAiStore(d.db), new DocumentAiStore(d.db)];
    const lanes: number[] = [];
    for (let n = 0; n < 8; n++) {
      const store = stores[n % 2];
      const job = await store.claimNext(capacityProfile());
      expect(job).not.toBeNull();
      lanes.push(job.interactive);
      await store.patch(job, {
        state: 'COMPLETED',
        lease_token: null,
        lease_expires_at: null,
      });
    }
    expect(lanes).toEqual([1, 1, 1, 0, 1, 1, 1, 0]);
  });
  it('lets one client fill spare slots and gives a newly arriving client the next free admission', async () => {
    const d = database();
    d.rows.forEach((r) => {
      r.owner = 'a-large-import';
      r.business = 'business';
    });
    const first = new DocumentAiStore(d.db),
      second = new DocumentAiStore(d.db);
    const jobs = await Promise.all(
      Array.from({ length: 4 }, () => first.claimNext(capacityProfile())),
    );
    expect(jobs.every(Boolean)).toBe(true);
    d.rows.push({
      ...d.rows[8],
      id: 'new-client',
      sequence: 99,
      owner: 'b-new-client',
    });
    expect(await second.claimNext(capacityProfile())).toBeNull();
    await first.patch(jobs[0], {
      state: 'COMPLETED',
      lease_token: null,
      lease_expires_at: null,
    });
    expect((await second.claimNext(capacityProfile())).owner).toBe(
      'b-new-client',
    );
    expect(d.active()).toHaveLength(4);
  });
});
