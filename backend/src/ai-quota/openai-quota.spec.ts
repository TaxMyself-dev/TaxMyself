import {
  admitOpenAi,
  applyHeaders,
  replenish,
  readOpenAiHeaders,
  OpenAiQuotaCoordinator,
  QuotaStore,
  QuotaState,
} from './openai-quota';
import { estimateOpenAiBody, createQuotaFetch } from './openai-fetch';
const profile: any = {
  group: 'pool',
  models: ['model'],
  rpm: 60,
  tpm: 60000,
  ipm: 100,
  headroomPercent: 0,
  tokenRule: 'max_input_output',
};
const request = (
  id: string,
  lane: 'interactive' | 'background' = 'background',
) => ({ id, lane, tokens: 100, images: 1, expires: 100000 });
/** Transactional fake shared by independently constructed coordinator instances. No network/DB. */
function memory() {
  const rows = new Map<string, QuotaState>();
  let queue = Promise.resolve();
  let now = 0;
  const store: QuotaStore = {
    update: (key, work) => {
      const next = queue.then(() => {
        const { state, result } = work(
          rows.has(key) ? JSON.parse(JSON.stringify(rows.get(key))) : null,
          now,
        );
        rows.set(key, state);
        return result;
      });
      queue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };
  return {
    store,
    rows,
    setTime: (time: number) => {
      now = time;
    },
  };
}
describe('shared OpenAI admission', () => {
  it('reserves one TPM counter, not separate input/output counters', () => {
    expect(
      estimateOpenAiBody(
        { model: 'model', input: 'x', max_output_tokens: 100 },
        { inputTokens: 200, images: 2 },
      ),
    ).toEqual({
      tokens:
        200 +
        Buffer.byteLength(
          JSON.stringify({
            model: 'model',
            input: 'x',
            max_output_tokens: 100,
          }),
        ),
      images: 2,
    });
    expect(
      estimateOpenAiBody({ max_tokens: 500 }, { inputTokens: 200, images: 0 })
        .tokens,
    ).toBe(500);
    const { state } = admitOpenAi(profile, null, 0, request('one'));
    expect(state).toMatchObject({ requests: 59, tokens: 59900, images: 99 });
    expect(state).not.toHaveProperty('output');
  });
  it('coordinates independent instances using the same durable pool row', async () => {
    const db = memory(),
      a = new OpenAiQuotaCoordinator(db.store),
      b = new OpenAiQuotaCoordinator(db.store);
    await Promise.all([
      a.acquire(profile, 100, 0, 'interactive'),
      b.acquire(profile, 200, 0, 'background'),
    ]);
    expect(db.rows.get('openai-v1:pool')).toMatchObject({
      requests: 58,
      tokens: 59700,
    });
  });
  it('keeps explicitly different model pools independent', async () => {
    const db = memory(),
      a = new OpenAiQuotaCoordinator(db.store);
    await a.acquire(profile, 100, 0, 'interactive');
    await a.acquire({ ...profile, group: 'other' }, 200, 0, 'background');
    expect(db.rows.size).toBe(2);
    expect(db.rows.get('openai-v1:pool').tokens).toBe(59900);
  });
  it('prefers interactive 3:1 under contention and does not starve background', () => {
    let state = replenish(profile, null, 0);
    state.waiters = [
      request('bg'),
      request('i1', 'interactive'),
      request('i2', 'interactive'),
      request('i3', 'interactive'),
      request('i4', 'interactive'),
    ];
    expect(admitOpenAi(profile, state, 0, request('bg')).result.admitted).toBe(
      false,
    );
    for (const id of ['i1', 'i2', 'i3']) {
      const result = admitOpenAi(profile, state, 0, request(id, 'interactive'));
      expect(result.result.admitted).toBe(true);
      state = result.state;
    }
    expect(
      admitOpenAi(profile, state, 0, request('i4', 'interactive')).result
        .admitted,
    ).toBe(false);
    expect(admitOpenAi(profile, state, 0, request('bg')).result.admitted).toBe(
      true,
    );
  });
  it('allows background to consume every spare token without a fixed partition', () => {
    const result = admitOpenAi(profile, null, 0, {
      ...request('bg'),
      tokens: 60000,
      images: 100,
    });
    expect(result.result.admitted).toBe(true);
    expect(result.state.tokens).toBe(0);
  });
  it('expires crashed waiters and honors a backwards clock', () => {
    const state = replenish(profile, null, 1000);
    state.waiters = [{ ...request('dead', 'interactive'), expires: 1500 }];
    state.tokens = 0;
    expect(replenish(profile, state, 500).tokens).toBe(0);
    expect(
      admitOpenAi(profile, state, 2000, request('bg')).result.admitted,
    ).toBe(true);
  });
  it('uses provider/project limits, compound reset durations and HTTP-date Retry-After', () => {
    const hints = readOpenAiHeaders(
      new Headers({
        'x-ratelimit-limit-tokens': '60000',
        'x-ratelimit-limit-project-tokens': '1000',
        'x-ratelimit-remaining-tokens': '800',
        'x-ratelimit-remaining-project-tokens': '0',
        'x-ratelimit-reset-tokens': '1m2s',
        'x-ratelimit-reset-project-tokens': '500ms',
        'retry-after': 'Wed, 02 Dec 2026 10:00:10 GMT',
      }),
      Date.parse('2026-12-02T10:00:00Z'),
    );
    expect(hints.tokensLimit).toBe(1000);
    expect(hints.tokensRemaining).toBe(0);
    expect(hints.tokensReset).toBe(Date.parse('2026-12-02T10:01:02Z'));
    expect(hints.blockedUntil).toBe(Date.parse('2026-12-02T10:00:10Z'));
  });
  it('never replenishes a reported depleted bucket before reset', () => {
    const state = applyHeaders(
      replenish(profile, null, 0),
      { tokensRemaining: 0, tokensReset: 10000 },
      0,
    );
    expect(
      admitOpenAi(profile, state, 5000, request('wait')).result.admitted,
    ).toBe(false);
    expect(replenish(profile, state, 10000).tokens).toBe(60000);
  });
  it('retains observed lower project ceilings on future refills', () => {
    const state = applyHeaders(
      replenish(profile, null, 0),
      { tokensLimit: 1000, tokensRemaining: 500 },
      0,
    );
    expect(replenish(profile, state, 60000).tokens).toBe(1000);
  });
  it('ignores invalid/missing headers and never refunds cache hits as free TPM', async () => {
    const db = memory(),
      coordinator = new OpenAiQuotaCoordinator(db.store);
    await coordinator.acquire(profile, 100, 0, 'background');
    await coordinator.observe(
      profile,
      readOpenAiHeaders(
        new Headers({ 'x-ratelimit-remaining-tokens': 'NaN' }),
        0,
      ),
    );
    expect(db.rows.get('openai-v1:pool').tokens).toBe(59900);
  });
  it('cancels a queued request and removes its waiter before returning', async () => {
    const db = memory(),
      coordinator = new OpenAiQuotaCoordinator(db.store);
    await coordinator.acquire(profile, 60000, 0, 'background');
    const abort = new AbortController(),
      pending = coordinator.acquire(profile, 1, 0, 'interactive', abort.signal);
    setTimeout(() => abort.abort(new Error('stop')), 20);
    await expect(pending).rejects.toThrow('stop');
    expect(db.rows.get('openai-v1:pool').waiters).toEqual([]);
  });
  it('rejects oversized individual requests instead of waiting forever', () => {
    expect(() =>
      admitOpenAi(profile, null, 0, { ...request('large'), tokens: 60001 }),
    ).toThrow('EXCEEDS_POOL');
  });
});
describe('OpenAI transport boundary', () => {
  const original = { ...process.env };
  beforeEach(() => {
    process.env.OPENAI_QUOTA_PROFILES = JSON.stringify([profile]);
    process.env.AGENT_MAX_OUTPUT_TOKENS = '1234';
  });
  afterAll(() => {
    process.env = original;
  });
  it('admits every tool-loop request and preserves streaming bytes without reading them', async () => {
    const coordinator: any = { acquire: jest.fn(), observe: jest.fn() },
      reader = jest.fn();
    const response = {
      headers: new Headers(),
      body: { getReader: reader },
    } as any;
    const transport = jest.fn().mockResolvedValue(response);
    const fetch = createQuotaFetch('interactive', {
      fetch: transport,
      coordinator,
    });
    for (let step = 0; step < 2; step++)
      expect(
        await fetch('https://api.openai.com/v1/responses', {
          method: 'POST',
          body: JSON.stringify({
            model: 'model',
            input: 'tool result ' + step,
            stream: true,
          }),
        }),
      ).toBe(response);
    expect(coordinator.acquire).toHaveBeenCalledTimes(2);
    expect(reader).not.toHaveBeenCalled();
    expect(JSON.parse(transport.mock.calls[0][1].body).max_output_tokens).toBe(
      1234,
    );
  });
  it('starts the provider timeout only after quota and source checks', async () => {
    let release: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    const source = jest.fn();
    const transport = jest.fn().mockResolvedValue(new Response('ok'));
    const coordinator: any = { acquire: () => gate, observe: jest.fn() };
    try {
      const pending = createQuotaFetch('background', {
        coordinator,
        fetch: transport,
        beforeSend: source,
        requestTimeoutMs: 45000,
      })('https://api.openai.com/v1/responses', {
        body: '{"model":"model","max_output_tokens":100}',
      });
      await Promise.resolve();
      expect(timeout).not.toHaveBeenCalled();
      expect(transport).not.toHaveBeenCalled();
      release();
      await pending;
      expect(source).toHaveBeenCalledTimes(1);
      expect(timeout).toHaveBeenCalledWith(45000);
      expect(source.mock.invocationCallOrder[0]).toBeLessThan(
        timeout.mock.invocationCallOrder[0],
      );
      expect(transport.mock.calls[0][1].signal.aborted).toBe(false);
    } finally {
      timeout.mockRestore();
    }
  });
  it('keeps parent cancellation before send unpaid and sends nothing', async () => {
    const parent = new AbortController();
    parent.abort();
    const transport = jest.fn();
    await expect(
      createQuotaFetch('background', {
        coordinator: { acquire: jest.fn() } as any,
        fetch: transport,
        requestTimeoutMs: 45000,
      })('https://api.openai.com/v1/responses', {
        body: '{"model":"model","max_output_tokens":100}',
        signal: parent.signal,
      }),
    ).rejects.toMatchObject({ unpaid: true });
    expect(transport).not.toHaveBeenCalled();
  });
  it('cancels an in-flight provider once without marking it unpaid or replaying', async () => {
    const parent = new AbortController();
    const transport = jest.fn(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal.addEventListener(
            'abort',
            () => reject(init.signal.reason),
            { once: true },
          );
          parent.abort(new DOMException('cancelled', 'AbortError'));
        }),
    );
    await expect(
      createQuotaFetch('background', {
        coordinator: { acquire: jest.fn() } as any,
        fetch: transport,
        requestTimeoutMs: 45000,
      })('https://api.openai.com/v1/responses', {
        body: '{"model":"model","max_output_tokens":100}',
        signal: parent.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it('expires the paid request budget without retrying the transport', async () => {
    const transport = jest.fn(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal.addEventListener(
            'abort',
            () => reject(init.signal.reason),
            { once: true },
          );
        }),
    );
    const keepAlive = setTimeout(() => undefined, 200);
    try {
      await expect(
        createQuotaFetch('background', {
          coordinator: { acquire: jest.fn() } as any,
          fetch: transport,
          requestTimeoutMs: 20,
        })('https://api.openai.com/v1/responses', {
          body: '{"model":"model","max_output_tokens":100}',
        }),
      ).rejects.toMatchObject({ name: 'TimeoutError' });
      expect(transport).toHaveBeenCalledTimes(1);
    } finally {
      clearTimeout(keepAlive);
    }
  });
  it('never replays a paid network failure or 5xx and never falls back', async () => {
    const coordinator: any = { acquire: jest.fn(), observe: jest.fn() },
      transport = jest.fn().mockRejectedValue(new Error('ambiguous'));
    const fetch = createQuotaFetch('background', {
      fetch: transport,
      coordinator,
    });
    await expect(
      fetch('https://api.openai.com/v1/responses', {
        body: '{"model":"model","max_output_tokens":100,"input":"x"}',
      }),
    ).rejects.toThrow('ambiguous');
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it('applies 429 Retry-After to the shared pool without an automatic retry', async () => {
    const db = memory(),
      coordinator = new OpenAiQuotaCoordinator(db.store),
      transport = jest
        .fn()
        .mockResolvedValue(
          new Response('', { status: 429, headers: { 'retry-after': '10' } }),
        );
    const fetch = createQuotaFetch('background', {
      fetch: transport,
      coordinator,
    });
    await fetch('https://api.openai.com/v1/responses', {
      body: '{"model":"model","max_output_tokens":100,"input":"x"}',
    });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(db.rows.get('openai-v1:pool').blockedUntil).toBe(10000);
  });
  it('does not send on quota database failure and labels the failure unpaid', async () => {
    const transport = jest.fn(),
      coordinator: any = {
        acquire: jest.fn().mockRejectedValue(new Error('db down')),
      };
    await expect(
      createQuotaFetch('background', { fetch: transport, coordinator })(
        'https://api.openai.com/v1/responses',
        { body: '{"model":"model","max_output_tokens":100}' },
      ),
    ).rejects.toMatchObject({ unpaid: true, retryable: true });
    expect(transport).not.toHaveBeenCalled();
  });
  it('rechecks current source rules after waiting and sends nothing if blocked', async () => {
    const transport = jest.fn(),
      coordinator: any = { acquire: jest.fn() };
    await expect(
      createQuotaFetch('background', {
        fetch: transport,
        coordinator,
        beforeSend: async () => {
          throw new Error('EMAIL_SENDER_BLOCKED');
        },
      })('https://api.openai.com/v1/responses', {
        body: '{"model":"model","max_output_tokens":100}',
      }),
    ).rejects.toMatchObject({ unpaid: true, retryable: false });
    expect(transport).not.toHaveBeenCalled();
  });
  it('retains a paid response even if header persistence fails', async () => {
    const coordinator: any = {
        acquire: jest.fn(),
        observe: jest.fn().mockRejectedValue(new Error('db down')),
      },
      response = new Response('saved');
    const log = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const result = await createQuotaFetch('interactive', {
      fetch: jest.fn().mockResolvedValue(response),
      coordinator,
    })('https://api.openai.com/v1/responses', {
      body: '{"model":"model","max_output_tokens":100}',
    });
    expect(result).toBe(response);
    log.mockRestore();
  });
});

describe('waiter leases and independent quota dimensions', () => {
  it('renews a waiting lease without losing FIFO position', () => {
    const state = replenish(profile, null, 0);
    state.tokens = 0;
    state.waiters = [{ ...request('first'), expires: 5000 }, request('second')];
    const waiting = admitOpenAi(profile, state, 4000, {
      ...request('first'),
      tokens: 10000,
      expires: 9000,
    });
    expect(waiting.result.admitted).toBe(false);
    expect(waiting.state.waiters[0]).toMatchObject({
      id: 'first',
      expires: 9000,
    });
    expect(replenish(profile, waiting.state, 6000).waiters[0].id).toBe('first');
  });
  it('does not block text-only requests on depleted IPM', () => {
    const state = applyHeaders(
      replenish(profile, null, 0),
      { imagesRemaining: 0, imagesReset: 60000 },
      0,
    );
    expect(
      admitOpenAi(profile, state, 1000, {
        ...request('text', 'interactive'),
        images: 0,
      }).result.admitted,
    ).toBe(true);
    expect(
      admitOpenAi(profile, state, 1000, request('image')).result.admitted,
    ).toBe(false);
  });
});

describe('admitted waiter cleanup', () => {
  it('does not start another quota transaction after the admission already removed its waiter', async () => {
    const db = memory(),
      update = jest.spyOn(db.store, 'update');
    await new OpenAiQuotaCoordinator(db.store).acquire(
      profile,
      100,
      0,
      'interactive',
    );
    expect(update).toHaveBeenCalledTimes(1);
    expect(db.rows.get('openai-v1:pool').waiters).toEqual([]);
    expect(db.rows.get('openai-v1:pool').tokens).toBe(59900);
  });
});
