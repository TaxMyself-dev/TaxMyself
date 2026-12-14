import { experimentReadyOwners } from './dev-onboarding-experiment';
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  beginExperiment,
  changeExperiment,
  devExperimentEnabled,
  experimentClassificationReady,
  experimentDateSql,
  experimentIncludes,
  experimentReport,
  experimentRun,
  experimentSample,
  experimentWindow,
  recentWindow,
} from './dev-onboarding-experiment';

describe('bounded DEV onboarding experiment', () => {
  let previous: NodeJS.ProcessEnv, dir: string;
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-12T10:00:00Z'));
    previous = { ...process.env };
    dir = mkdtempSync(join(tmpdir(), 'onboarding-timing-'));
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DB_DATABASE: 'keepintax-dev',
      DEV_ONBOARDING_TIMING: 'true',
      DEV_ONBOARDING_TIMING_DIR: dir,
    });
  });
  afterEach(() => {
    jest.useRealTimers();
    process.env = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  it('is DEV-only even when the flag is set, and does not depend on a UID allowlist', () => {
    expect(experimentWindow('alice')).toEqual(experimentWindow('bob'));
    process.env.NODE_ENV = 'production';
    expect(devExperimentEnabled()).toBe(false);
    expect(experimentDateSql('alice')).toBe('');
    process.env.NODE_ENV = 'test';
    process.env.DB_DATABASE = 'keepintax-prod';
    expect(beginExperiment('alice', '123')).toBeNull();
  });
  it('uses Jerusalem calendar dates, not UTC dates, and freezes the endpoint per run', () => {
    expect(recentWindow(new Date('2026-12-08T23:30:00Z'))).toEqual({
      from: '2026-10-01',
      to: '2026-12-09',
    });
    const run = beginExperiment('alice', '123');
    expect(beginExperiment('alice', '123')?.id).toBe(run?.id);
    expect(() => beginExperiment('alice', '456')).toThrow(
      'EXPERIMENT_ALREADY_RUNNING',
    );
    expect(experimentWindow('alice')?.to).toBe(run?.to);
  });
  it('bounds SQL before pagination and refuses an unsafe SQL alias', () => {
    expect(experimentDateSql('alice')).toContain(
      "c.transactionDate >= '2026-10-01'",
    );
    expect(experimentDateSql('alice')).toContain('INTERVAL 1 DAY');
    expect(experimentIncludes('alice', '2026-09-30')).toBe(false);
    expect(experimentIncludes('alice', '2026-10-01')).toBe(true);
    expect(experimentIncludes('alice', '2099-01-01')).toBe(false);
    expect(() => experimentDateSql('alice', 'c;DROP')).toThrow();
  });
  it('waits for persisted pull completion and isolates each owner and business', () => {
    beginExperiment('alice', '123');
    expect(experimentClassificationReady('alice', '123')).toBe(false);
    changeExperiment('alice', { pullStatus: 'running' });
    expect(experimentClassificationReady('alice')).toBe(false);
    changeExperiment('alice', { pullStatus: 'partial_success' });
    expect(experimentClassificationReady('alice', '123')).toBe(true);
    expect(experimentReadyOwners()).toContain('alice');
    expect(experimentReadyOwners()).not.toContain('bob');
    expect(experimentClassificationReady('alice', '456')).toBe(false);
    expect(experimentClassificationReady('bob')).toBe(false);
    expect(experimentRun('alice')?.business).toBe('123');
  });
  it('fails closed on a corrupted persisted range instead of falling back to a yearly pull', () => {
    beginExperiment('alice', '123');
    writeFileSync(join(dir, readdirSync(dir)[0]), '{}');
    expect(() => experimentWindow('alice')).toThrow('EXPERIMENT_STATE_INVALID');
  });
  it('does not count waiting/blocked outcomes as ongoing classification and measures first useful result separately', async () => {
    const run = beginExperiment('alice', '123')!;
    changeExperiment('alice', {
      pullStartedAt: run.startedAt + 10,
      pullFinishedAt: run.startedAt + 100,
      pullStatus: 'success',
      classificationStartedAt: run.startedAt + 120,
    });
    experimentSample('alice', 'quota.wait', 30);
    experimentSample('alice', 'quota.wait', 20);
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        {
          imported: 20,
          outgoing: 18,
          pending: 0,
          classified: 13,
          waiting: 4,
          unresolved: 1,
        },
      ])
      .mockResolvedValueOnce([
        {
          firstClassified: new Date(run.startedAt + 200),
          firstRecognized: new Date(run.startedAt + 350),
        },
      ]);
    const observationClock = jest
      .spyOn(Date, 'now')
      .mockReturnValue(run.startedAt + 500);
    const result = await experimentReport({ query } as any, 'alice', '123');
    observationClock.mockRestore();
    expect(result?.run?.pullMs).toBe(90);
    expect(result?.run?.firstClassifiedMs).toBe(200);
    expect(result?.run?.firstRecognizedMs).toBe(350);
    expect(result?.run?.classificationFinishedAt).toBeDefined();
    expect(result?.run?.samples['quota.wait']).toBe(50);
    expect(query.mock.calls[0][0]).toContain(
      "c.transactionDate >= '2026-10-01'",
    );
    expect(query.mock.calls[0][1][1]).toBe('alice');
  });
  it('keeps failed imports visibly failed and does not mark classification completed', async () => {
    beginExperiment('alice', '123');
    changeExperiment('alice', {
      pullStatus: 'failed',
      pullFinishedAt: Date.now(),
    });
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ pending: 0 }])
      .mockResolvedValueOnce([{}]);
    const result = await experimentReport({ query } as any, 'alice', '123');
    expect(result?.run?.classificationFinishedAt).toBeUndefined();
  });
});

it('does not overwrite worker progress while a report awaits DB, or finish from a pre-pull snapshot', async () => {
  const previous = { ...process.env };
  const dir = mkdtempSync(join(tmpdir(), 'timing-race-'));
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DB_DATABASE: 'keepintax-dev',
    DEV_ONBOARDING_TIMING: 'true',
    DEV_ONBOARDING_TIMING_DIR: dir,
  });
  let now = 100000;
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    beginExperiment('race-owner', '123');
    changeExperiment('race-owner', { pullStatus: 'running' });
    const query = jest
      .fn()
      .mockImplementationOnce(async () => {
        now += 10;
        changeExperiment('race-owner', {
          pullStatus: 'success',
          pullFinishedAt: now,
        });
        return [{ pending: 0 }];
      })
      .mockImplementationOnce(async () => {
        experimentSample('race-owner', 'quota.wait', 99);
        return [{}];
      });
    const report = await experimentReport(
      { query } as any,
      'race-owner',
      '123',
    );
    expect(report?.run?.pullStatus).toBe('success');
    expect(report?.run?.samples['quota.wait']).toBe(99);
    expect(report?.run?.classificationFinishedAt).toBeUndefined();
  } finally {
    clock.mockRestore();
    jest.useRealTimers();
    process.env = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
