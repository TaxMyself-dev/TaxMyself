import { DocumentAiStore } from './document-ai.store';
import { CapacityProfile } from './document-ai.capacity';
const profile: CapacityProfile = {
  provider: 'anthropic',
  model: 'test-model',
  key: 'test-group',
  concurrency: 8,
  rpm: 60,
  itpm: 60000,
  otpm: 6000,
  pdfPageTokens: 1000,
  imageTokens: 1000,
  maxOutputTokens: 100,
};
describe('document queue DB boundaries (mock only)', () => {
  it('uses a supplied transaction for both reservation and lookup', async () => {
    const db = { query: jest.fn() };
    const manager = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ affectedRows: 1 })
        .mockResolvedValueOnce([{ id: 'job' }]),
    };
    await new DocumentAiStore(db as any).enqueue(
      {
        owner: 'u',
        business: 'b',
        purpose: 'GMAIL',
        source: 'GMAIL',
        hash: 'a'.repeat(64),
        filename: 'test.pdf',
        mimeType: 'application/pdf',
        size: 12,
        policy: 'v1',
      },
      profile,
      manager as any,
    );
    expect(manager.query).toHaveBeenCalledTimes(2);
    expect(db.query).not.toHaveBeenCalled();
  });
  it('does not retain an in-memory saved state when the result transaction rolls back', async () => {
    const job: any = {
      id: 'id',
      owner: 'u',
      business: 'b',
      provider: 'anthropic',
      capacity_key: profile.key,
      state: 'IN_FLIGHT',
      lease_token: 'lease',
      reserved_input: 100,
      reserved_output: 10,
    };
    const query = jest.fn(async (sql: string) => {
      if (sql.startsWith('UPDATE document_ai_capacity'))
        throw new Error('commit storage failure');
      if (sql.includes('state_json FROM')) return [{ state_json: null }];
      if (sql.includes('now_ms')) return [{ now_ms: 1000 }];
      if (sql.startsWith('SELECT *')) return [{ ...job }];
      return { affectedRows: 1 };
    });
    const db = { transaction: (fn: any) => fn({ query }) };
    await expect(
      new DocumentAiStore(db as any).saveResult(
        job,
        profile,
        { invoices: [], rawResponse: 'synthetic' },
        {},
      ),
    ).rejects.toThrow('storage unavailable');
    expect(job.state).toBe('IN_FLIGHT');
    expect(job.result_json).toBeUndefined();
  });
  it('scopes status by owner and business and masks missing/foreign records', async () => {
    const db = { query: jest.fn().mockResolvedValue([]) };
    await expect(
      new DocumentAiStore(db as any).get('id', 'owner', 'biz'),
    ).rejects.toThrow('not found');
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('owner=? AND business=?'),
      ['id', 'owner', 'biz'],
    );
  });
  it('whitelists updates before touching storage', async () => {
    const db = { query: jest.fn() };
    await expect(
      new DocumentAiStore(db as any).patch({} as any, { owner: 'other' }),
    ).rejects.toThrow('Invalid');
    expect(db.query).not.toHaveBeenCalled();
  });
  it('rejects stale lease completion', async () => {
    const db = { query: jest.fn().mockResolvedValue({ affectedRows: 0 }) };
    await expect(
      new DocumentAiStore(db as any).patch(
        { id: 'id', owner: 'u', business: 'b', lease_token: 'old' } as any,
        { state: 'COMPLETED' },
      ),
    ).rejects.toThrow('lease changed');
  });
  it('rejects a different provider budget before reservation', async () => {
    const db = { transaction: jest.fn() };
    await expect(
      new DocumentAiStore(db as any).admit(
        { provider: 'openai', capacity_key: profile.key } as any,
        profile,
        10,
        10,
      ),
    ).rejects.toThrow('Wrong provider');
    expect(db.transaction).not.toHaveBeenCalled();
  });
  it('claims capacity atomically and returns no job when all distributed slots are active', async () => {
    const query = jest.fn(async (sql: string) =>
      sql.includes('state_json FROM')
        ? [{ state_json: null }]
        : sql.includes('now_ms')
        ? [{ now_ms: 1000 }]
        : sql.includes('COUNT(*)')
        ? [{ active: 8 }]
        : { affectedRows: 1 },
    );
    const manager = { query };
    const db = { transaction: (fn: any) => fn(manager) };
    expect(await new DocumentAiStore(db as any).claimNext(profile)).toBeNull();
    expect(query.mock.calls[1][0]).toContain('FOR UPDATE');
    expect(query.mock.calls.some(([sql]) => sql.includes('SELECT j.*'))).toBe(
      false,
    );
  });
  it('recovers expired preparation/completion but never replays an in-flight paid attempt', async () => {
    const db = { query: jest.fn().mockResolvedValue({ affectedRows: 1 }) };
    await new DocumentAiStore(db as any).recoverExpired();
    const sqls = db.query.mock.calls.map((x) => x[0]);
    expect(sqls[0]).toContain("state='UNKNOWN'");
    expect(sqls[0]).toContain("state='IN_FLIGHT'");
    expect(sqls[1]).toContain('attempt_id IS NULL');
    expect(sqls[2]).toContain("state='RESULT_SAVED'");
  });
});

describe('provider-specific quota reconciliation and legacy safety', () => {
  it('excludes Anthropic cache reads but includes cache writes in ITPM', async () => {
    const job: any = {
      id: 'j',
      owner: 'o',
      business: 'b',
      provider: 'anthropic',
      capacity_key: profile.key,
      state: 'IN_FLIGHT',
      lease_token: 'lease',
      reserved_input: 1000,
      reserved_output: 100,
    };
    let capacity: any;
    const query = jest.fn(async (sql: string, params: any[] = []) => {
      if (sql.includes('state_json FROM'))
        return [
          {
            state_json: JSON.stringify({
              at: 1000,
              requests: 59,
              input: 59000,
              output: 5900,
            }),
          },
        ];
      if (sql.includes('now_ms')) return [{ now_ms: 1000 }];
      if (sql.startsWith('SELECT *')) return [{ ...job }];
      if (sql.startsWith('UPDATE document_ai_capacity'))
        capacity = JSON.parse(params[0]);
      return { affectedRows: 1 };
    });
    const store = new DocumentAiStore({
      transaction: (fn: any) => fn({ query }),
    } as any);
    await store.saveResult(
      job,
      profile,
      {
        invoices: [],
        rawResponse: 'saved',
        usage: { input: 100, cacheWrite: 200, cacheRead: 9000, output: 50 },
      },
      {},
    );
    expect(capacity.input).toBe(59700);
    expect(capacity.output).toBe(5950);
    expect(job.state).toBe('RESULT_SAVED');
  });
  it('does not refund OpenAI reservations using billed or cached token totals', async () => {
    const job: any = {
      id: 'j',
      owner: 'o',
      business: 'b',
      provider: 'openai',
      capacity_key: profile.key,
      state: 'IN_FLIGHT',
      lease_token: 'lease',
      reserved_input: 1000,
      reserved_output: 100,
    };
    let capacity: any;
    const query = jest.fn(async (sql: string, params: any[] = []) => {
      if (sql.includes('state_json FROM')) return [{ state_json: null }];
      if (sql.includes('now_ms')) return [{ now_ms: 1000 }];
      if (sql.startsWith('SELECT *')) return [{ ...job }];
      if (sql.startsWith('UPDATE document_ai_capacity'))
        capacity = JSON.parse(params[0]);
      return { affectedRows: 1 };
    });
    await new DocumentAiStore({
      transaction: (fn: any) => fn({ query }),
    } as any).saveResult(
      job,
      { ...profile, provider: 'openai', itpm: 0, otpm: 0 },
      {
        invoices: [],
        rawResponse: 'saved',
        usage: { input: 100, cacheRead: 80, output: 10 },
      },
      {},
    );
    expect(capacity.input).toBe(0);
    expect(capacity.output).toBe(0);
    expect(job.state).toBe('RESULT_SAVED');
  });
  it('refuses legacy active agent jobs without rewriting or deleting them', async () => {
    const query = jest.fn(async (sql: string) =>
      sql.includes('legacy_count')
        ? [{ legacy_count: 1 }]
        : sql.includes('state_json FROM')
        ? [{ state_json: null }]
        : sql.includes('now_ms')
        ? [{ now_ms: 1000 }]
        : [],
    );
    await expect(
      new DocumentAiStore({
        transaction: (fn: any) => fn({ query }),
      } as any).claimNext(profile),
    ).rejects.toThrow('LEGACY_AGENT_DOCUMENT_JOBS_REQUIRE_REVIEW');
    expect(
      query.mock.calls.some((c) =>
        /UPDATE document_processing_jobs|DELETE/.test(c[0]),
      ),
    ).toBe(false);
  });
});

describe('ambiguous result-save commit acknowledgement', () => {
  function fixture(overrides: any = {}) {
    const outcome = {
      invoices: [],
      rawResponse: 'same answer',
      usage: { input: 1, output: 2 },
    };
    const job: any = {
      id: 'job',
      owner: 'owner',
      business: 'business',
      state: 'IN_FLIGHT',
      lease_token: 'lease',
      attempt_id: 'attempt',
    };
    const current: any = {
      ...job,
      state: 'RESULT_SAVED',
      result_json: JSON.stringify({
        usage: { output: 2, input: 1 },
        rawResponse: 'same answer',
        invoices: [],
      }),
      ...overrides,
    };
    const query = jest.fn(async (sql: string, args: any[]) => {
      if (sql.startsWith('SELECT *')) {
        expect(args).toEqual(['job', 'owner', 'business']);
        return [current];
      }
      if (sql.includes('state_json FROM')) return [{ state_json: null }];
      if (sql.includes('now_ms')) return [{ now_ms: 1000 }];
      return { affectedRows: 1 };
    });
    return {
      job,
      current,
      outcome,
      query,
      store: new DocumentAiStore({
        transaction: (fn: any) => fn({ query }),
      } as any),
    };
  }
  it('recognizes the exact already-saved attempt without saving or adjusting quota twice', async () => {
    const t = fixture();
    await t.store.saveResult(t.job, profile, t.outcome, {});
    expect(t.job.state).toBe('RESULT_SAVED');
    expect(t.query.mock.calls.some(([sql]) => sql.startsWith('UPDATE'))).toBe(
      false,
    );
  });
  it.each([
    { lease_token: 'new-lease' },
    { attempt_id: 'new-attempt' },
    { result_json: { rawResponse: 'different' } },
    { state: 'COMPLETED' },
  ])(
    'does not accept a changed lease/attempt/result/state: %o',
    async (overrides) => {
      const t = fixture(overrides);
      await expect(
        t.store.saveResult(t.job, profile, t.outcome, {}),
      ).rejects.toThrow('fence changed');
      expect(t.job.state).toBe('IN_FLIGHT');
      expect(t.query.mock.calls.some(([sql]) => sql.startsWith('UPDATE'))).toBe(
        false,
      );
    },
  );
});

it('does not quarantine a result already durably saved after repeated lost acknowledgements', async () => {
  const job: any = {
    id: 'job',
    owner: 'owner',
    business: 'business',
    state: 'IN_FLIGHT',
    lease_token: 'lease',
  };
  const query = jest.fn(async (sql: string) => {
    expect(sql).toContain("AND state='IN_FLIGHT'");
    return { affectedRows: 0 }; // Durable row is RESULT_SAVED, despite the stale in-memory state.
  });
  await expect(
    new DocumentAiStore({ query } as any).patch(job, { state: 'UNKNOWN' }),
  ).rejects.toThrow('lease changed');
  expect(job.state).toBe('IN_FLIGHT');
});
it('recovers an actual committed save whose acknowledgement was lost without reconciling quota twice', async () => {
  const outcome = {
    invoices: [],
    rawResponse: 'saved',
    usage: { input: 1, output: 1 },
  };
  const job: any = {
    id: 'j',
    owner: 'u',
    business: 'b',
    state: 'IN_FLIGHT',
    lease_token: 'l',
    attempt_id: 'a',
  };
  let durable = { ...job };
  let lostAck = true;
  const query = jest.fn(async (sql: string, args: any[]) => {
    if (sql.includes('state_json FROM')) return [{ state_json: null }];
    if (sql.includes('now_ms')) return [{ now_ms: 1000 }];
    if (sql.startsWith('SELECT *')) return [{ ...durable }];
    if (sql.startsWith('UPDATE document_processing_jobs'))
      durable = { ...durable, state: 'RESULT_SAVED', result_json: args[1] };
    return { affectedRows: 1 };
  });
  const store = new DocumentAiStore({
    transaction: async (fn: any) => {
      await fn({ query });
      if (lostAck) {
        lostAck = false;
        throw Error('commit acknowledgement lost');
      }
    },
  } as any);
  await expect(store.saveResult(job, profile, outcome, {})).rejects.toThrow(
    'acknowledgement lost',
  );
  expect(job.state).toBe('IN_FLIGHT');
  expect(durable.state).toBe('RESULT_SAVED');
  await store.saveResult(job, profile, outcome, {});
  expect(job.state).toBe('RESULT_SAVED');
  expect(
    query.mock.calls.filter(([sql]) =>
      sql.startsWith('UPDATE document_processing_jobs'),
    ),
  ).toHaveLength(1);
  expect(
    query.mock.calls.filter(([sql]) =>
      sql.startsWith('UPDATE document_ai_capacity'),
    ),
  ).toHaveLength(1);
});

it('limits local mail admission and completion to GMAIL jobs in SQL', async () => {
  const query = jest.fn(async (sql: string, _params: unknown[]) => {
    if (sql.includes('state_json FROM')) return [{ state_json: null }];
    if (sql.includes('now_ms')) return [{ now_ms: 1000 }];
    if (sql.includes('legacy_count')) return [{ legacy_count: 0 }];
    if (sql.includes('COUNT(*) AS active')) return [{ active: 0 }];
    return [];
  });
  const store = new DocumentAiStore({ transaction: (fn: any) => fn({ query }) } as any);
  await expect(store.claimNext(profile, undefined, 'GMAIL')).resolves.toBeNull();
  await expect(store.claimCompletion(profile, undefined, 'GMAIL')).resolves.toBeNull();
  expect(query).toHaveBeenCalledWith(expect.stringContaining('AND q.purpose=?'),
    [profile.key, profile.provider, 'GMAIL']);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('AND purpose=?'),
    [profile.key, 'GMAIL']);
});

it('fences one PDF retry to the saved attempt and keeps the previous result', async()=>{
  const db={query:jest.fn().mockResolvedValueOnce({affectedRows:1}).mockResolvedValueOnce({affectedRows:0})};
  const store=new DocumentAiStore(db as any);
  const job:any={id:'j',owner:'owner',business:'biz',claim_id:9,lease_token:'lease',attempt_id:'attempt',state:'COMPLETING'};
  const stale={...job};
  expect(await store.schedulePdfRecovery(job)).toBe(true);
  expect(job).toMatchObject({state:'READY',attempt_id:null,lease_token:null});
  const [sql,args]=db.query.mock.calls[0];
  expect(sql).toContain("'$.originalPdfResult',result_json");
  expect(sql).toContain("JSON_EXTRACT(context_json,'$.automaticPdfRetry') IS NULL");
  expect(sql).toContain('lease_expires_at>UTC_TIMESTAMP');
  expect(args).toEqual(['j','owner','biz',9,'lease','attempt']);
  expect(await store.schedulePdfRecovery(stale)).toBe(false);
  expect(stale.state).toBe('COMPLETING');
});
