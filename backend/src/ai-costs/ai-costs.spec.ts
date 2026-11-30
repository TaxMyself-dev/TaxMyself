jest.mock('../guards/admin.guard', () => ({ AdminGuard: class AdminGuard {} }));
jest.mock('../guards/firebase-auth.guard', () => ({
  FirebaseAuthGuard: class FirebaseAuthGuard {},
}));
import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AiCostsService } from './ai-costs.service';
import { AiCostsController } from './ai-costs.controller';
import { SonioxCostsService } from './soniox-costs.service';
import { AdminGuard } from '../guards/admin.guard';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { openAiUnits } from './ai-costs.units';
import { day, decimal } from './ai-costs.validation';
describe('AI cost accounting', () => {
  const call = {
    id: 'event-1',
    feature: 'chat',
    service: 'language_model',
    operation: 'answer',
    provider: 'openai',
    model: 'test-model',
    status: 'pending' as const,
  };
  let db: { query: jest.Mock; transaction: jest.Mock }, service: AiCostsService;
  beforeEach(() => {
    process.env.AI_COST_TRACKING_ENABLED = 'true';
    process.env.AI_COST_ENVIRONMENT = 'test';
    db = {
      query: jest.fn().mockResolvedValue([]),
      transaction: jest.fn((_isolation, work) => work(db)),
    };
    service = new AiCostsService(db as any);
  });
  afterEach(() => {
    delete process.env.AI_COST_TRACKING_ENABLED;
    delete process.env.AI_COST_ENVIRONMENT;
    jest.restoreAllMocks();
  });
  it('separates cached input and does not charge reasoning twice', () => {
    expect(
      openAiUnits({
        input_tokens: 100,
        output_tokens: 30,
        input_tokens_details: { cached_tokens: 80 },
        output_tokens_details: { reasoning_tokens: 20 },
      }),
    ).toEqual({ input: 20, cache_read: 80, output: 30 });
    expect(
      openAiUnits(
        {
          prompt_tokens: 12,
          completion_tokens: 3,
          prompt_tokens_details: { cached_tokens: 2 },
        },
        true,
      ),
    ).toEqual({ input: 10, cache_read: 2, output: 3 });
  });
  it('does not treat missing or invalid usage as zero', () => {
    for (const usage of [
      undefined,
      {},
      {
        input_tokens: 10,
        output_tokens: 1,
        input_tokens_details: { cached_tokens: 11 },
      },
      { input_tokens: -1, output_tokens: 1 },
    ])
      expect(openAiUnits(usage)).toBeUndefined();
  });
  it('requires a durable attempt before calling a paid provider', async () => {
    db.query.mockRejectedValue(new Error('database offline'));
    const work = jest.fn();
    await expect(service.measure({}, call, work)).rejects.toThrow(
      'database offline',
    );
    expect(work).not.toHaveBeenCalled();
  });
  it('records reported usage even when downstream interpretation fails', async () => {
    await expect(
      service.measure(
        { owner: 'client', actor: 'accountant' },
        call,
        async (report) => {
          await report({ units: { input: 10, output: 2 } });
          throw new Error('parse failed');
        },
      ),
    ).rejects.toThrow('parse failed');
    const writes = db.query.mock.calls.filter(([sql]) =>
      sql.startsWith('INSERT INTO ai_cost_events'),
    );
    expect(writes).toHaveLength(2);
    expect(writes[0][1].slice(1, 3)).toEqual(['client', 'accountant']);
    expect(writes[1][1][12]).toBe('completed');
    expect(writes[1][1][13]).toBe('{"input":10,"output":2}');
  });
  it('retains unknown attempts without fabricating a bill', async () => {
    await expect(
      service.measure({}, call, async () => {
        throw new Error('timeout');
      }),
    ).rejects.toThrow('timeout');
    const writes = db.query.mock.calls.filter(([sql]) =>
      sql.startsWith('INSERT INTO ai_cost_events'),
    );
    expect(writes[1][1][12]).toBe('unknown');
    expect(writes[1][1][13]).toBeNull();
  });
  it('parameterizes filters and defaults reports to production', async () => {
    db.query.mockResolvedValue([]);
    await service.report({
      from: '2026-11-01',
      to: '2026-11-30',
      owner: 'owner-1',
    });
    expect(db.transaction).toHaveBeenCalledWith(
      'REPEATABLE READ',
      expect.any(Function),
    );
    expect(db.query.mock.calls[0][1]).toEqual([
      '2026-11-01',
      '2026-11-30',
      'production',
      'owner-1',
    ]);
    expect(db.query.mock.calls[0][0]).toContain('SUM(cost_ils IS NULL)');
    await expect(
      service.report({
        from: '2026-11-01',
        to: '2026-11-30',
        owner: "' OR 1=1",
      }),
    ).rejects.toThrow();
  });
  it('keeps disabled reports explicit and does not affect existing calls', async () => {
    delete process.env.AI_COST_TRACKING_ENABLED;
    await service.record({}, call);
    expect(db.query).not.toHaveBeenCalled();
    await expect(service.report({})).rejects.toThrow(
      'AI_COST_SCHEMA_AND_ACTIVATION_REQUIRED',
    );
  });
  it('rejects negative usage before database writes', async () => {
    await expect(
      service.record({}, { ...call, units: { input: -1 } }),
    ).rejects.toThrow();
    expect(db.query).not.toHaveBeenCalled();
  });
  it('uses immutable prices and exact decimal strings', async () => {
    await service.prices({
      provider: 'openai',
      model: 'model',
      unit: 'input',
      validFrom: '2026-11-01',
      usdPerUnit: '0.000001234567',
      source: 'contract-2026',
    });
    expect(db.query.mock.calls[0][0]).not.toContain('UPDATE');
    expect(db.query.mock.calls[0][1][4]).toBe('0.000001234567');
    expect(() => decimal('1e-6')).toThrow();
    expect(() => day('2026-02-30')).toThrow();
  });
  it('protects every admin endpoint with both guards', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, AiCostsController)).toEqual([
      FirebaseAuthGuard,
      AdminGuard,
    ]);
  });
  it('freezes prices and FX once resolved', async () => {
    await service.price('event-1');
    expect(db.query.mock.calls[0][0]).toContain('cost_usd=COALESCE(e.cost_usd');
    expect(db.query.mock.calls[0][0]).toContain('fx_rate=COALESCE(e.fx_rate');
  });
  it('reconciles only server-bound Soniox sessions and preserves cursors', async () => {
    process.env.SONIOX_API_KEY = 'test-only';
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        usage_logs: [
          {
            uuid: 'request-1',
            client_reference_id: 'ktcost:event-1',
            input_audio_duration_ms: 4200,
            cost_usd: '0.0001',
          },
          { uuid: 'other', cost_usd: '1' },
        ],
        next_page_cursor: 'next',
      }),
    } as any);
    db.query.mockResolvedValue([
      { ...call, owner_id: 'owner', actor_id: 'actor' },
    ]);
    const record = jest.spyOn(service, 'record').mockResolvedValue();
    const result = await new SonioxCostsService(db as any, service).sync({
      from: '2026-11-01',
      to: '2026-11-01',
    });
    expect(result).toEqual({ matched: 1, unmatched: 1, nextCursor: 'next' });
    expect(record.mock.calls[0][1].providerCostUsd).toBe('0.0001');
    expect(record.mock.calls[0][1].id).toBe('event-1');
    delete process.env.SONIOX_API_KEY;
  });
  it('lists all user choices using only necessary directory fields', async () => {
    db.query.mockResolvedValue([
      { id: 'one', name: 'Named user', email: 'one@example.test' },
    ]);
    expect(await service.listUsers()).toHaveLength(1);
    expect(db.query.mock.calls[0][0]).toContain('firebaseId AS id');
    expect(db.query.mock.calls[0][0]).not.toContain('ai_cost_events');
  });
  it('all environments includes production and development with cumulative feature/service filters', async () => {
    await service.report({
      from: '2026-11-01',
      to: '2026-11-30',
      environment: 'all',
      feature: 'email_intake',
      service: 'document_analysis',
    });
    expect(db.query.mock.calls[0][1]).toEqual([
      '2026-11-01',
      '2026-11-30',
      'production',
      'development',
      'email_intake',
      'document_analysis',
    ]);
    expect(db.query.mock.calls[0][0]).toContain('e.environment IN (?,?)');
  });
});
