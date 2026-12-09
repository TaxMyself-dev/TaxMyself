import { DataSource } from 'typeorm';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AiCostsService } from './ai-costs.service';
import { openAiUnits } from './ai-costs.units';
const enabled = process.env.AI_COST_MYSQL_TEST_PORT === '33419';
(enabled ? describe : describe.skip)('AI costs on disposable MySQL 8', () => {
  let db: DataSource, costs: AiCostsService;
  const scope = { from: '2026-11-29', to: '2026-11-29', environment: 'test' };
  const owner = { owner: 'owner-A', actor: 'actor-A' };
  const base = {
    feature: 'chat',
    service: 'language_model',
    operation: 'answer',
    provider: 'openai',
    model: 'gpt-6-luna',
  };
  const sql = (name: string) =>
    readFileSync(join(__dirname, '../../scripts/migrations', name), 'utf8');
  beforeAll(async () => {
    // Deliberately no dotenv or DATABASE_URL. Only this fixed disposable loopback endpoint is accepted.
    db = new DataSource({
      type: 'mysql',
      host: '127.0.0.1',
      port: 33419,
      username: 'root',
      password: '',
      database: 'ai_cost_test',
      timezone: 'Z',
      synchronize: false,
      extra: { multipleStatements: true },
    });
    await db.initialize();
    const [identity] = await db.query(
      'SELECT DATABASE() AS db,VERSION() AS version',
    );
    if (identity.db !== 'ai_cost_test' || !identity.version.startsWith('8.'))
      throw new Error('Unsafe MySQL test target');
    await db.query(sql('2026-11-29_ai_costs.sql'));
    await db.query(sql('2026-11-29_ai_cost_prices.sql'));
    await db.query(
      'CREATE TABLE IF NOT EXISTS `user`(firebaseId varchar(128) PRIMARY KEY,fName varchar(100),lName varchar(100))',
    );
    process.env.AI_COST_TRACKING_ENABLED = 'true';
    process.env.AI_COST_ENVIRONMENT = 'test';
    costs = new AiCostsService(db);
  }, 30000);
  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
    delete process.env.AI_COST_TRACKING_ENABLED;
    delete process.env.AI_COST_ENVIRONMENT;
  });
  beforeEach(async () => {
    await db.query('TRUNCATE ai_cost_events');
    await db.query('TRUNCATE ai_cost_fx');
    await db.query('TRUNCATE ai_cost_bills');
    await db.query(
      "INSERT INTO ai_cost_fx VALUES ('2026-11-29','2026-11-27',3.25,'synthetic-test-rate')",
    );
  });
  async function record(
    id: string,
    units: Record<string, number> | undefined,
    overrides: any = {},
  ) {
    const event = { ...base, ...overrides, id, status: 'pending' as const };
    await costs.record(owner, event);
    await db.query(
      "UPDATE ai_cost_events SET created_at='2026-11-29 12:00:00',cost_usd=NULL,fx_rate=NULL,fx_json=NULL,pricing_json=NULL WHERE id=?",
      [id],
    );
    await costs.record(owner, {
      ...event,
      status: units ? 'completed' : 'unknown',
      units,
    });
    return event;
  }
  it('applies schema and immutable seed twice, with all 18 prices', async () => {
    await db.query(sql('2026-11-29_ai_costs.sql'));
    await db.query(sql('2026-11-29_ai_cost_prices.sql'));
    const [row] = await db.query('SELECT COUNT(*) AS n FROM ai_cost_prices');
    expect(Number(row.n)).toBe(18);
  });
  it('calculates exact cache-write cost and ILS via the actual service SQL', async () => {
    await record(
      'cache',
      openAiUnits(
        {
          input_tokens: 100,
          output_tokens: 20,
          input_tokens_details: {
            cached_tokens: 30,
            cache_write_tokens: 40,
            cache_write_tokens_details: {
              ttl_30m_tokens: 25,
              ttl_12h_tokens: 15,
            },
          },
        },
        false,
        'gpt-6-luna',
      ),
    );
    const report = await costs.report(scope);
    expect(report.totals.costUsd).toBe('0.000020175000');
    expect(Number(report.totals.costIls)).toBeCloseTo(0.00006556875, 12);
    expect(Number(report.totals.incomplete)).toBe(0);
  });
  it('preserves idempotency, owner, and immutable resolved prices', async () => {
    const event = await record('once', { input: 1000000, output: 0 });
    await costs.record(
      { owner: 'impostor' },
      { ...event, status: 'completed', units: { input: 999999 } },
    );
    await db.query(
      "INSERT INTO ai_cost_prices VALUES ('openai','gpt-6-luna','input','2026-11-29 06:00:00',0.5,'synthetic-alternate-version')",
    );
    await costs.price('once');
    const report = await costs.report(scope);
    expect(Number(report.totals.events)).toBe(1);
    expect(report.events[0].owner_id).toBe('owner-A');
    expect(report.totals.costUsd).toBe('0.100000000000');
    await db.query(
      "DELETE FROM ai_cost_prices WHERE source='synthetic-alternate-version'",
    );
  });
  it('keeps missing usage/price visible and reports the same totals for users/features', async () => {
    await record('unknown', undefined);
    await record('unpriced', { new_unit: 10 });
    await record('known', { input: 1000, output: 100 });
    const r = await costs.report(scope);
    expect(Number(r.totals.incomplete)).toBe(2);
    expect(r.users[0].costIls).toBe(r.features[0].costIls);
    expect(r.features[0].costIls).toBe(r.totals.costIls);
  });
  it('fills missing FX without changing an earlier snapshot', async () => {
    await db.query('TRUNCATE ai_cost_fx');
    await record('fx', { input: 1000000 });
    let r = await costs.report(scope);
    expect(r.totals.costIls).toBeNull();
    await costs.fx({
      date: '2026-11-29',
      effectiveDate: '2026-11-27',
      ilsPerUsd: '3.25',
      source: 'fixture',
    });
    await costs.reprice(scope);
    r = await costs.report(scope);
    expect(Number(r.totals.costIls)).toBe(0.325);
  });
  it('prices long context and Anthropic 5m/1h cache buckets', async () => {
    await record(
      'long',
      openAiUnits(
        { input_tokens: 300000, output_tokens: 1000 },
        false,
        'gpt-6-luna',
      ),
    );
    await record(
      'claude',
      {
        input: 1000,
        output: 100,
        cache_read: 200,
        cache_write: 300,
        cache_write_1h: 400,
      },
      {
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
        feature: 'documents',
        service: 'document_analysis',
      },
    );
    const r = await costs.report(scope);
    const byId = new Map(r.events.map((e) => [e.id, e.cost_usd]));
    expect(byId.get('long')).toBe('0.060750000000');
    expect(byId.get('claude')).toBe('0.008085000000');
  });
  it('filters environments and keeps provider bills outside usage totals', async () => {
    await record('bill', { input: 1000000 });
    await db.query(
      "INSERT INTO ai_cost_events SELECT 'production-copy',owner_id,actor_id,business,feature,service,operation,provider,model,parent_id,request_id,'production',status,cost_usd,fx_rate,pricing_json,fx_json,units_json,provider_cost_usd,created_at,updated_at FROM ai_cost_events WHERE id='bill'",
    );
    await costs.bill({
      reference: 'bill-1',
      provider: 'openai',
      environment: 'test',
      from: scope.from,
      to: scope.to,
      costUsd: '0.12',
      billedIls: '0.40',
      source: 'fixture',
    });
    const r = await costs.report(scope);
    expect(Number(r.totals.events)).toBe(1);
    expect(Number(r.bills[0].difference_usd)).toBe(0.02);
    expect(Number(r.totals.costUsd)).toBe(0.1);
  });
  it('executes the optional history import idempotently without assigning legacy ownership', async () => {
    await db.query(`CREATE TABLE IF NOT EXISTS agent_users(id varchar(128),data_owner_firebase_id varchar(128),firebase_id varchar(128));
      CREATE TABLE IF NOT EXISTS agent_usage(id varchar(128),user_id varchar(128),kind varchar(20),model varchar(128),conversation_id varchar(128),input_tokens int,cached_input_tokens int,output_tokens int,created_at datetime);
      CREATE TABLE IF NOT EXISTS document_processing_jobs(id varchar(128),owner varchar(128),actor varchar(128),business varchar(64),purpose varchar(64),provider varchar(64),model varchar(128),usage_json json,created_at datetime);
      INSERT INTO agent_users VALUES ('legacy',NULL,'actor');
      INSERT INTO agent_usage VALUES ('old','legacy','answer','gpt-6-luna','conversation',100,50,10,'2026-11-28');
      INSERT INTO document_processing_jobs VALUES ('document','owner','actor','business','DOCUMENT','anthropic','claude-sonnet-4-6',JSON_OBJECT('input',100,'output',10),'2026-11-28');`);
    const runner = db.createQueryRunner();
    await runner.connect();
    try {
      await runner.query(
        "SET @cost_environment='test',@cost_cutover='2026-11-29 00:00:00'",
      );
      await runner.query(sql('2026-11-29_ai_costs_history.sql'));
      await runner.query(sql('2026-11-29_ai_costs_history.sql'));
      const [row] = await runner.query('SELECT COUNT(*) n FROM ai_cost_events');
      expect(Number(row.n)).toBe(2);
      const [legacy] = await runner.query(
        "SELECT owner_id FROM ai_cost_events WHERE id='history-chat:old'",
      );
      expect(legacy.owner_id).toBeNull();
    } finally {
      await runner.release();
    }
  });
  it('estimates from an earlier observation, preserves snapshots and finalizes through repricing', async () => {
    await record('estimate', {input:1000000});
    await db.query("UPDATE ai_cost_events SET created_at='2026-11-30 12:00:00',fx_rate=NULL,fx_json=NULL WHERE id='estimate'");
    const range={...scope,from:'2026-11-30',to:'2026-11-30'};
    const estimated=await costs.report(range);
    expect(Number(estimated.totals.costIls)).toBe(0.325);
    expect(Number(estimated.totals.estimatedFx)).toBe(1);
    expect(Number(estimated.totals.missingFx)).toBe(0);
    expect(Number(estimated.features[0].estimatedFx)).toBe(1);
    expect(Number(estimated.users[0].estimatedFx)).toBe(1);
    expect(Number(estimated.daily[0].estimatedFx)).toBe(1);
    expect(estimated.events[0].fx_rate).toBeNull();
    const [unchanged]=await db.query("SELECT fx_rate,fx_json FROM ai_cost_events WHERE id='estimate'");
    expect(unchanged).toEqual({fx_rate:null,fx_json:null});
    await db.query("INSERT INTO ai_cost_fx VALUES ('2026-11-30','2026-11-30',3.5,'final-fixture')");
    await costs.reprice(range);
    const final=await costs.report(range);
    expect(Number(final.totals.costIls)).toBe(0.35);
    expect(Number(final.totals.estimatedFx)).toBe(0);
    await db.query("INSERT INTO ai_cost_fx VALUES ('2026-12-01','2026-12-01',4,'future-fixture')");
    expect(Number((await costs.report(range)).totals.costIls)).toBe(0.35);
  });
  it('leaves unavailable, stale, future-only and missing-price costs explicitly incomplete', async () => {
    await record('unavailable', {input:1000000});
    await db.query("UPDATE ai_cost_events SET created_at='2026-12-08 12:00:00',fx_rate=NULL,fx_json=NULL WHERE id='unavailable'");
    await db.query("INSERT INTO ai_cost_fx VALUES ('2026-12-09','2026-12-09',3.5,'future-fixture')");
    const range={...scope,from:'2026-12-08',to:'2026-12-08'};
    let result=await costs.report(range);
    expect(result.totals.costIls).toBeNull();
    expect(Number(result.totals.missingFx)).toBe(1);
    expect(Number(result.totals.estimatedFx)).toBe(0);
    await db.query("INSERT INTO ai_cost_fx VALUES ('2026-12-07','2026-12-07',3.5,'recent-fixture')");
    await db.query("UPDATE ai_cost_events SET cost_usd=NULL,units_json=NULL WHERE id='unavailable'");
    result=await costs.report(range);
    expect(result.totals.costIls).toBeNull();
    expect(Number(result.totals.incomplete)).toBe(1);
    expect(Number(result.totals.estimatedFx)).toBe(0);
  });
});
