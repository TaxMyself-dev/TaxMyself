import { AutoClassificationController } from './auto-classification.controller';
import { ClassificationTelemetry } from './classification-telemetry';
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

  it('records a failed run without printing error content and skips idle background work', async () => {
    const idle = new ClassificationTelemetry('background');
    await idle.run(async () => false);
    expect(info).not.toHaveBeenCalled();
    const failed = new ClassificationTelemetry('explicit', runId);
    await expect(failed.run(async () => { throw Error('sensitive payload'); })).rejects.toThrow('sensitive payload');
    expect(records().find(x => x.event === 'finished')).toMatchObject({error: true, ok: false});
    expect(JSON.stringify(records())).not.toContain('sensitive payload');
  });

  it('accepts only bounded browser measurements from the real owner and logs only fixed fields', () => {
    const controller = new AutoClassificationController({} as any);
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
