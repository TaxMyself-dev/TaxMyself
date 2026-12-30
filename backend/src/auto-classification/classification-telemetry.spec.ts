import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { AutoClassificationController } from './auto-classification.controller';
import { classificationDiagnostic, ClassificationTelemetry, flushClassificationLogs } from './classification-telemetry';
import { timed } from '../shared/performance-probe';

const runId = '00000000-0000-4000-8000-000000000001';
describe('onboarding classification telemetry', () => {
  let info: jest.SpyInstance;
  const records = () => info.mock.calls.map(([json]) => JSON.parse(json));
  beforeEach(() => { info = jest.spyOn(console, 'info').mockImplementation(() => {}); });
  afterEach(() => { info.mockRestore(); });

  it('correlates queue, model, and write spans while retaining aggregate samples from nested probes', async () => {
    const telemetry = new ClassificationTelemetry('explicit', runId);
    telemetry.announce();
    await telemetry.run(async () => {
      telemetry.count('eligible', 2);
      await telemetry.group(2, telemetry.clock(), () => timed('provider.headers', async () => null));
      await telemetry.write('classified', telemetry.clock(), async () => {
        await timed('write.db_transaction_open', async () => null);
        telemetry.firstSave();
        telemetry.count('classified');
      });
      await telemetry.write('waiting', telemetry.clock(), async () => { telemetry.count('waiting'); });
    });
    const events = records();
    expect(events.every(x => x.runId === runId)).toBe(true);
    const summary = events.find(x => x.event === 'finished');
    expect(summary.counts).toMatchObject({ eligible: 2, model_groups: 1, model_rows: 2, classified: 1, waiting: 1 });
    expect(summary.phases['provider.headers'].count).toBe(1);
    expect(summary.phases['write.db_transaction_open'].count).toBe(1);
    expect(summary.phases['write.queue.waiting'].count).toBe(1);
    expect(events.filter(x => x.event === 'write').map(x => x.kind)).toEqual(['classified', 'waiting']);
    expect(summary.firstSavedMs).toBeGreaterThanOrEqual(0);
  });

  it('keeps numeric DEV write windows after the detail cap, including the final partial window', async () => {
    const env = jest.replaceProperty(process, 'env', { ...process.env, DB_DATABASE: 'keepintax-dev', K_SERVICE: '' });
    try {
      const trace = new ClassificationTelemetry('explicit', runId);
      const probe = jest.fn().mockRejectedValueOnce(Error('unavailable')).mockResolvedValue(1);
      await trace.run(async () => {
        for (let i = 0; i < 603; i++)
          await trace.write('classified', trace.clock(), () => timed('write.lock_owner', async () => null), probe);
      });
      const windows = records().filter(r => r.phase === 'write.window');
      expect(windows).toHaveLength(25);
      expect(probe).toHaveBeenCalledTimes(24);
      expect(windows[0].probeFailures).toBe(1);
      expect(windows[1].roundTripMs).toEqual(expect.any(Number));
      expect(windows[24]).toMatchObject({ through: 603, rows: 3, lock_owner: expect.any(Number) });
      expect(records().find(r => r.event === 'finished').droppedDetailEvents).toBe(3);
    } finally { env.restore(); }
  });

  it('correlates the original quota timeout with its group and never logs thrown data', async () => {
    const trace = new ClassificationTelemetry('background', runId);
    const error = Object.assign(Error('secret merchant'), { code: 'ETIMEDOUT', sql: 'private SQL' });
    await expect(trace.run(() => trace.group(9, trace.clock(), () =>
      timed('quota.store', () => timed('quota.connection', async () => { throw error; })),
    ))).rejects.toBe(error);
    expect(records()).toEqual(expect.arrayContaining([
      expect.objectContaining({ runId, group: 1, phase: 'quota.connection', failure: 'ETIMEDOUT', ok: false }),
      expect.objectContaining({ runId, group: 1, phase: 'group.end', rows: 9, ok: false }),
    ]));
    expect(JSON.stringify(records())).not.toMatch(/secret merchant|private SQL/);
  });

  it('records a failed run without printing error content and skips idle background work', async () => {
    const idle = new ClassificationTelemetry('background');
    await idle.run(async () => false);
    expect(info).not.toHaveBeenCalled();
    const failed = new ClassificationTelemetry('explicit', runId);
    await expect(failed.run(async () => { throw Error('sensitive payload'); })).rejects.toThrow('sensitive payload');
    expect(records().find(x => x.event === 'finished')).toMatchObject({error: true, ok: false});
    expect(JSON.stringify(records())).not.toContain('sensitive payload');
  });

  it('requires local development, the DEV database and both scope identifiers', () => {
    const local = { NODE_ENV: 'development', DB_DATABASE: 'keepintax-dev', K_SERVICE: '' };
    const environment = jest.replaceProperty(process, 'env', local);
    try {
      expect(classificationDiagnostic(undefined, 'business')).toBeUndefined();
      expect(classificationDiagnostic('owner', '')).toBeUndefined();
      for (const override of [
        { K_SERVICE: 'cloud' }, { DB_DATABASE: 'other' },
        { NODE_ENV: 'production' }, { NODE_ENV: 'test' }, { NODE_ENV: undefined },
      ]) {
        environment.replaceValue({ ...local, ...override });
        expect(classificationDiagnostic('owner', 'business')).toBeUndefined();
      }
    } finally {
      environment.restore();
    }
  });

  it('persists local DEV events and records the classification response before later work', async () => {
    const localAppData = await mkdtemp(join(tmpdir(), 'classification-dev-log-'));
    const environment = jest.replaceProperty(process, 'env', {
      ...process.env, DB_DATABASE: 'keepintax-dev', K_SERVICE: '', LOCALAPPDATA: localAppData,
      NODE_ENV: 'development',
    });
    delete process.env.CLASSIFICATION_DIAGNOSTIC_OWNER;
    delete process.env.CLASSIFICATION_DIAGNOSTIC_BUSINESS;
    const directory = join(localAppData, 'Keepintax', 'logs', 'classification-dev');
    try {
      const telemetry = new ClassificationTelemetry('explicit', runId);
      telemetry.announce();
      await telemetry.run(async () => {
        const diagnostic = classificationDiagnostic('owner', 'business');
        expect(diagnostic).toBeDefined();
        await telemetry.group(1, telemetry.clock(), async () => {
          diagnostic?.('model.example', () => ({ answer: 'private model output' }));
          // Legacy filters must not silently narrow later runs.
          process.env.CLASSIFICATION_DIAGNOSTIC_OWNER = 'owner';
          process.env.CLASSIFICATION_DIAGNOSTIC_BUSINESS = 'business';
          classificationDiagnostic('owner', 'second')?.('write.waiting', () => ({ reason: 'missing' }));
          classificationDiagnostic('other', 'second')?.('write.classified', () => ({}));
        });
        telemetry.providerResponse('activity_map');
        telemetry.providerResponse('transaction_bulk');
        expect(records().at(-1)).toMatchObject({ event: 'provider_response', operation: 'transaction_bulk' });
      });

      let stored: string[] = [];
      for (let attempt = 0; attempt < 100; attempt++) {
        const files = await readdir(directory).catch(() => []);
        const contents = await Promise.all(files.sort().map(file => readFile(join(directory, file), 'utf8')));
        stored = contents.flatMap(file => file.split('\n').slice(0, -1));
        if (stored.some(line => line.includes('"event":"model_group"'))) break;
        await delay(10);
      }
      const events = stored.map(line => JSON.parse(line));
      const response = events.find(event => event.operation === 'transaction_bulk');
      const finished = events.find(event => event.event === 'finished');
      expect(events.map(event => event.event)).toEqual([
        'queued', 'started', 'classification_stage', 'classification_stage',
        'provider_response', 'provider_response', 'finished', 'model_group',
      ]);
      await flushClassificationLogs();
      const privateDirectory = join(localAppData, 'Keepintax', 'logs', 'classification-private-dev');
      const files = (await readdir(privateDirectory)).filter(name => name.endsWith('.jsonl'));
      const contents = await Promise.all(files.sort().map(file => readFile(join(privateDirectory, file), 'utf8')));
      const privateEvents = contents.flatMap(file => file.trim().split('\n').map(line => JSON.parse(line)));
      expect(privateEvents).toMatchObject([
        { phase: 'model.example', runId, group: 1, data: { answer: { masked: expect.any(String) } } },
        { phase: 'write.waiting', runId, group: 1, data: { reason: { masked: expect.any(String) } } },
        { phase: 'write.classified', runId, group: 1 },
      ]);
      expect(privateEvents[0].ownerKey).toBe(privateEvents[1].ownerKey);
      expect(privateEvents[0].businessKey).not.toBe(privateEvents[1].businessKey);
      expect(privateEvents[1].ownerKey).not.toBe(privateEvents[2].ownerKey);
      expect(privateEvents[1].businessKey).not.toBe(privateEvents[2].businessKey);
      expect(contents.join('')).not.toContain('private model output');
      expect(JSON.stringify(records())).not.toContain('private model output');
      expect(stored.join('')).not.toContain('private model output');
      expect(finished.lastClassificationProviderResponseMs).toBe(response.atMs);
      expect(events.every(event => event.runId === runId && typeof event.loggedAt === 'string')).toBe(true);
    } finally {
      environment.restore();
      await rm(localAppData, { recursive: true, force: true });
    }
  });

  it('accepts only bounded browser measurements from the real owner and logs only fixed fields', () => {
    const controller = new AutoClassificationController({} as any, {} as any);
    const req = { user: { firebaseId: 'owner' } } as any;
    const event = { runId, milestone: 'completed_rendered', elapsedMs: 250000, baselineKnown: true };
    expect(controller.onboardingTiming(req, { ...event, rawTransaction: 'sensitive payload' } as any))
      .toEqual({ recorded: true });
    expect(records()[0]).toMatchObject({ event: 'browser', ...event });
    expect(JSON.stringify(records())).not.toContain('sensitive payload');
    expect(() => controller.onboardingTiming(req, { ...event, elapsedMs: -1 })).toThrow('Invalid classification timing');
    expect(() => controller.onboardingTiming(req, { ...event, milestone: 'arbitrary' })).toThrow('Invalid classification timing');
    expect(() => controller.onboardingTiming({ ...req, isDelegatedAccess: true }, event)).toThrow();
    expect(info).toHaveBeenCalledTimes(1);
  });
});
