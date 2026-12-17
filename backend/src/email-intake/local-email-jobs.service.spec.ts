import { ModuleRef } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { DocumentAiWorker } from '../document-ai/document-ai.worker';
import { EmailIntakeRunsService } from './email-intake-runs.service';
import { EmailPipelineService } from './email-pipeline.service';
import { EmailProcessingWorker } from './email-processing.worker';
import { emailWorkerLock } from './email-worker-scope';
import { LocalEmailJobs } from './local-email-jobs.service';

describe('LocalEmailJobs', () => {
  const env = process.env;

  beforeEach(() => {
    jest.useFakeTimers();
    process.env = {
      ...env,
      LOCAL_EMAIL_JOBS: 'true',
      NODE_ENV: 'development',
      COMPOSIO_ENVIRONMENT: 'dev',
      DISABLE_SCHEDULED_TASKS: 'true',
      DISABLE_SYNCHRONIZE: 'true',
      BILLING_TASKS_ENABLED: 'false',
      BILLING_CHARGE_TASKS_ENABLED: 'false',
      DOCUMENT_EMAIL_QUEUE_ENABLED: 'false',
      DOCUMENT_AI_DISPATCH_MODE: 'cron',
      EMAIL_DEV_EXCLUSIVE_SCANNER: 'false',
    };
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    process.env = env;
  });

  function fixture(database = 'keepintax-dev-ob-mail') {
    const scanner = { tick: jest.fn().mockResolvedValue(undefined) };
    const processor = { tick: jest.fn().mockResolvedValue(undefined) };
    const pipeline = { tick: jest.fn().mockResolvedValue(undefined) };
    const analysis = {
      tick: jest.fn(),
      tickEmail: jest.fn().mockResolvedValue(undefined),
    };
    const providers = new Map<unknown, unknown>([
      [EmailIntakeRunsService, scanner],
      [EmailProcessingWorker, processor],
      [EmailPipelineService, pipeline],
      [DocumentAiWorker, analysis],
    ]);
    const get = jest.fn((token) => providers.get(token));
    const query = jest.fn().mockResolvedValue([{ db: database }]);
    const jobs = new LocalEmailJobs(
      { get } as unknown as ModuleRef,
      { options: { database: 'keepintax-dev-ob-mail' }, query } as unknown as DataSource,
    );
    return { jobs, scanner, processor, pipeline, analysis, query, get };
  }

  it('runs only the four email tasks at their local cadences and clears timers on shutdown', async () => {
    const { jobs, scanner, processor, pipeline, analysis, get } = fixture();
    await jobs.onApplicationBootstrap();
    expect(get).toHaveBeenCalledTimes(4);
    jest.advanceTimersByTime(10_000);
    expect(scanner.tick).toHaveBeenCalledTimes(1);
    expect(processor.tick).toHaveBeenCalledTimes(2);
    expect(pipeline.tick).toHaveBeenCalledTimes(5);
    expect(analysis.tickEmail).toHaveBeenCalledTimes(5);
    expect(analysis.tick).not.toHaveBeenCalled();
    jobs.onModuleDestroy();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('refuses a connection that actually selected a different database', async () => {
    const { jobs, get } = fixture('keepintax-dev');
    await expect(jobs.onApplicationBootstrap()).rejects.toThrow(
      'keepintax-dev-ob-mail connection',
    );
    expect(get).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([
    ['DISABLE_SCHEDULED_TASKS', 'false'],
    ['BILLING_TASKS_ENABLED', 'true'],
    ['DOCUMENT_AI_DISPATCH_MODE', 'tasks'],
  ])('rejects conflicting configuration %s', async (key, value) => {
    process.env[key] = value;
    const { jobs, query } = fixture();
    await expect(jobs.onApplicationBootstrap()).rejects.toThrow('isolated OB mail');
    expect(query).not.toHaveBeenCalled();
  });

  it('separates scheduler locks from the shared development worker', () => {
    expect(emailWorkerLock('gmail-durable-scan')).toBe('keepintax-dev-ob-mail:gmail-durable-scan');
    delete process.env.LOCAL_EMAIL_JOBS;
    expect(emailWorkerLock('gmail-durable-scan')).toBe('gmail-durable-scan');
  });

  it('does nothing unless opted in', async () => {
    delete process.env.LOCAL_EMAIL_JOBS;
    const { jobs, query } = fixture();
    await jobs.onApplicationBootstrap();
    expect(query).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });
});
