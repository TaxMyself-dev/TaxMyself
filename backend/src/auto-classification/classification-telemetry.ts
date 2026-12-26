import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID, createHash } from 'node:crypto';
import { appendFile, mkdir, open } from 'node:fs/promises';
import { localResearchEnabled, logRoot, project } from './classification-privacy';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { diagnosticCode, withPerformanceProbe } from '../shared/performance-probe';

export const CLASSIFICATION_RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const CLASSIFICATION_MILESTONES = [
  'clicked', 'saved_counter_rendered', 'first_expense_row_rendered', 'first_model_label_rendered', 'completed_rendered',
] as const;

const limit = 600;
const rounded = (ms: number) => Math.round(ms * 10) / 10;
const groupScope = new AsyncLocalStorage<number>();
const scopes = new AsyncLocalStorage<ClassificationTelemetry>();
let localWrites = Promise.resolve();
let pendingLocalWrites = 0;
let localLogWarning = false;
let lost = 0;
let sequence = 0;
const workerId = randomUUID();
const standalone = new AsyncLocalStorage<{ runId: string; rowIds?: number[] }>();
export function withDiagnosticRun<T>(work: () => T, rowIds?: number[]): T {
  if (!localResearchEnabled()) return work();
  return standalone.run({runId: diagnosticRunId() ?? randomUUID(), rowIds}, work);
}
export function diagnosticRunId() {
  return classificationTelemetry()?.runId ?? standalone.getStore()?.runId;
}
export const flushClassificationLogs = () => localWrites;
let readyDirectory: string | undefined;
let readyPrivateDirectory: string | undefined;

function warnLocalLog() {
  lost++;
  if (localLogWarning) return;
  localLogWarning = true;
  try { console.warn('ONBOARDING_CLASSIFICATION_LOCAL_LOG_UNAVAILABLE'); } catch { /* best effort */ }
}

function appendLocalLog(line: string, utcDate: string, privateLog = false) {
  if (process.env.DB_DATABASE !== 'keepintax-dev' || process.env.K_SERVICE ||
      process.env.NODE_ENV === 'test') return;
  if (pendingLocalWrites >= 2048) {
    warnLocalLog();
    return;
  }
  const directory = join(logRoot(),
    privateLog ? 'classification-private-dev' : 'classification-dev');
  pendingLocalWrites++;
  localWrites = localWrites.then(async () => {
    if ((privateLog ? readyPrivateDirectory : readyDirectory) !== directory) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      if (privateLog) readyPrivateDirectory = directory;
      else readyDirectory = directory;
    }
    const path = join(directory, utcDate + '.jsonl');
    if (privateLog) {
      const file = await open(path, constants.O_APPEND | constants.O_WRONLY | constants.O_CREAT |
        (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 0o600);
      try {
        const info = await file.stat();
        if (!info.isFile() || (process.platform !== 'win32' && (info.mode & 0o077))) throw Error('INSECURE_LOG');
        await file.appendFile(line + '\n');
      } finally { await file.close(); }
    } else await appendFile(path, line + '\n', { mode: 0o600 });
  }).catch(() => {
    if (privateLog) readyPrivateDirectory = undefined;
    else readyDirectory = undefined;
    warnLocalLog();
  }).finally(() => { pendingLocalWrites--; });
}

export function classificationDiagnostic(owner: string | undefined, business: string | undefined) {
  if (!owner || !business || !localResearchEnabled()) return undefined;
  const trace = classificationTelemetry();
  const runId = diagnosticRunId() ?? randomUUID();
  const rowIds = standalone.getStore()?.rowIds;
  return (phase: string, data: () => Record<string, unknown>) => {
    if (!localResearchEnabled()) return;
    try {
      const at = new Date().toISOString();
      const seq = ++sequence;
      if (pendingLocalWrites >= 2048) return warnLocalLog();
      const line = JSON.stringify({
        version: 2, at, phase, runId, rowIds, origin: trace?.origin ?? 'standalone',
        group: groupScope.getStore(), workerId, seq, eventId: workerId + ':' + seq, lost,
        ...project(owner, business, data()),
      });
      appendLocalLog(line, at.slice(0, 10), true);
    } catch { warnLocalLog(); }
  };
}

export function modelAttempt(owner?: string, business?: string) {
  const write = classificationDiagnostic(owner, business);
  if (!write) return;
  const attemptId = randomUUID(), start = performance.now();
  return (phase: string, payload: () => Record<string, unknown>) => write(phase, () => ({
    ...payload(), attemptId, elapsedMs: rounded(performance.now() - start),
  }));
}

export const promptVersion = (instructions: string) =>
  createHash('sha256').update(instructions).digest('hex');

export function classificationDiagnosticError(error: unknown) {
  if (!(error instanceof Error)) return { code: diagnosticCode(error) };
  const details = error as Error & {
    code?: string; errno?: number; sqlState?: string;
    providerHttpStatus?: number; providerOutcome?: string;
  };
  return {
    code: ['CLASSIFICATION_STALE','SOURCE_CHANGED','CATALOG_CHANGED','RULE_CHANGED','ITEM_CHANGED',
      'CATEGORY_CHANGED','ANNUAL_DEPOSIT_SOURCE_CHANGED','ANNUAL_REPORT_ALREADY_REPORTED',
      'INVALID_DECISION','MODEL_INCOMPLETE','MODEL_UNAVAILABLE','WEBINAR_RESET'].includes(error.message)
        ? error.message : diagnosticCode(error),
    errno: details.errno, sqlState: details.sqlState,
    providerHttpStatus: details.providerHttpStatus, providerOutcome: details.providerOutcome,
  };
}

export function emitClassification(fields: Record<string, unknown>) {
  try {
    const loggedAt = new Date().toISOString();
    const line = JSON.stringify({ severity: 'INFO', component: 'onboarding_classification', ...fields, loggedAt });
    appendLocalLog(line, loggedAt.slice(0, 10));
    console.info(line);
  } catch {
    // Logging is best-effort and cannot affect classification.
  }
}

type Detail = { event: string; atMs: number; [name: string]: unknown };
type Timing = { count: number; totalMs: number; maxMs: number };

export class ClassificationTelemetry {
  readonly runId: string;
  private readonly created = performance.now();
  private queuedAt?: number;
  private claimedAt?: number;
  private readonly details: Detail[] = [];
  private readonly phases: Record<string, Timing> = Object.create(null);
  private readonly counts: Record<string, number> = Object.create(null);
  private dropped = 0;
  private sequence = 0;
  private peakQueued = 0;
  private activeModel = 0;
  private peakModel = 0;
  private firstSavedMs?: number;
  private lastClassificationProviderResponseMs?: number;

  constructor(readonly origin: 'explicit' | 'background', id?: string) {
    this.runId = id && CLASSIFICATION_RUN_ID.test(id) ? id : randomUUID();
  }

  stage(phase: string, fields: Record<string, number | string | boolean> = {}) {
    emitClassification({
      event: 'classification_stage', runId: this.runId, origin: this.origin,
      pid: process.pid, group: groupScope.getStore(), atMs: rounded(this.clock() - this.created),
      phase, ...fields,
    });
  }
  failed(phase: string, error: unknown) {
    this.stage(phase, { ok: false, failure: diagnosticCode(error) });
  }
  clock() { return performance.now(); }
  hasWork() { return !!(this.counts.eligible || this.counts.classified || this.counts.failed); }
  count(kind: string, count = 1) {
    if (Number.isFinite(count) && count >= 0) this.counts[kind] = (this.counts[kind] ?? 0) + count;
  }
  sample(phase: string, ms: number) {
    if (!Number.isFinite(ms) || ms < 0) return;
    const stats = this.phases[phase] ??= { count: 0, totalMs: 0, maxMs: 0 };
    stats.count++;
    stats.totalMs += ms;
    stats.maxMs = Math.max(stats.maxMs, ms);
  }
  queued(depth: number) { this.peakQueued = Math.max(this.peakQueued, depth); }
  firstSave() { this.firstSavedMs ??= rounded(this.clock() - this.created); }
  providerResponse(operation: string) {
    const atMs = rounded(this.clock() - this.created);
    if (operation !== 'activity_map') this.lastClassificationProviderResponseMs = atMs;
    emitClassification({ event: 'provider_response', runId: this.runId, origin: this.origin, operation, atMs });
  }
  private detail(event: string, fields: Record<string, unknown>) {
    if (this.details.length >= limit) {
      this.dropped++;
      return;
    }
    this.details.push({ event, atMs: rounded(this.clock() - this.created), ...fields });
  }
  async write<T>(kind: string, enqueuedAt: number, work: () => Promise<T>) {
    const ordinal = ++this.sequence, started = this.clock();
    const queueMs = started - enqueuedAt;
    const phases: Record<string, number> = Object.create(null);
    let ok = false;
    try {
      return await withPerformanceProbe(({ phase, ms }) => {
        phases[phase] = (phases[phase] ?? 0) + ms;
      }, async () => {
        const result = await work();
        ok = true;
        return result;
      });
    } finally {
      const writeMs = this.clock() - started;
      this.sample('write.queue.' + kind, queueMs);
      this.sample('write.execute.' + kind, writeMs);
      if (!ok) this.count('write_errors');
      this.detail('write', { ordinal, kind, queueMs: rounded(queueMs), writeMs: rounded(writeMs), ok, phases });
    }
  }
  async group<T>(rows: number, plannedAt: number, work: () => Promise<T>) {
    const ordinal = ++this.sequence, started = this.clock();
    const phases: Record<string, number> = Object.create(null);
    this.count('model_groups');
    this.count('model_rows', rows);
    this.peakModel = Math.max(this.peakModel, ++this.activeModel);
    let ok = false;
    try {
      this.stage('group.start', { group: ordinal, rows });
      const result = await groupScope.run(ordinal, () => withPerformanceProbe(({ phase, ms }) => {
        phases[phase] = (phases[phase] ?? 0) + ms;
      }, work));
      ok = true;
      return result;
    } catch (error) {
      this.stage('group.failed', { group: ordinal, failure: diagnosticCode(error), ok: false });
      throw error;
    } finally {
      this.stage('group.end', { group: ordinal, rows, ok, elapsedMs: rounded(this.clock() - started) });
      this.activeModel--;
      if (!ok) this.count('model_group_errors');
      this.sample('model.slot_wait', started - plannedAt);
      this.detail('model_group', { ordinal, rows, slotWaitMs: rounded(started - plannedAt), elapsedMs: rounded(this.clock() - started), ok, phases });
    }
  }
  announce() {
    this.queuedAt = this.clock();
    emitClassification({ event: 'queued', runId: this.runId, origin: this.origin });
  }
  claim() {
    this.claimedAt = this.clock();
  }
  async run<T>(work: () => Promise<T>, pendingDispatches = 0) {
    const started = this.clock();
    const cpu = process.cpuUsage();
    const elu = performance.eventLoopUtilization();
    const loop = monitorEventLoopDelay({ resolution: 20 });
    loop.enable();
    const dispatchWaitMs = rounded((this.claimedAt ?? started) - (this.queuedAt ?? this.created));
    const requestToQueueMs = this.queuedAt === undefined ? undefined : rounded(this.queuedAt - this.created);
    const workerPreparationMs = this.claimedAt === undefined ? undefined : rounded(started - this.claimedAt);
    if (this.origin === 'explicit')
      emitClassification({ event: 'started', runId: this.runId, origin: this.origin, dispatchWaitMs, requestToQueueMs, workerPreparationMs, pendingDispatches });
    let ok = false;
    try {
      const result = await scopes.run(this, () =>
        withPerformanceProbe(({ phase, ms, failure }) => {
          this.sample(phase, ms);
          if (failure || phase === 'provider.headers' || phase === 'provider.body' ||
              phase === 'activity_map.prepare' || phase === 'model.fresh_after_response' ||
              phase === 'quota.observe' || (phase === 'quota.connection' && ms >= 500))
            this.stage(phase, { elapsedMs: rounded(ms), ok: !failure, failure });
        }, work));
      ok = true;
      return result;
    } catch (error) {
      this.failed('worker.aborted', error);
      throw error;
    } finally {
      loop.disable();
      const elapsedMs = rounded(this.clock() - this.created);
      const cpuDelta = process.cpuUsage(cpu);
      const error = !ok || !!(this.counts.model_group_errors || this.counts.model_row_errors ||
        this.counts.activity_map_errors || this.counts.write_errors || this.counts.classification_write_rejected || this.counts.failed);
      const detailed = process.env.DB_DATABASE === 'keepintax-dev' || elapsedMs >= 120_000 || error ||
        Number.parseInt(this.runId.slice(0, 2), 16) < 26;
      if (this.origin === 'explicit' || this.counts.eligible || error) emitClassification({
        event: 'finished', runId: this.runId, origin: this.origin, ok, error, elapsedMs,
        ...(localResearchEnabled() ? { workerId, privateSequence: sequence, logLossCount: lost } : {}),
        dispatchWaitMs, requestToQueueMs, workerPreparationMs, firstSavedMs: this.firstSavedMs, counts: this.counts, phases: this.phases,
        peakQueuedWriteTasks: this.peakQueued, peakModelGroups: this.peakModel, pendingDispatches,
        lastClassificationProviderResponseMs: this.lastClassificationProviderResponseMs,
        processCpuMs: rounded((cpuDelta.user + cpuDelta.system) / 1000),
        eventLoopUtilization: performance.eventLoopUtilization(elu).utilization,
        eventLoopDelayP99Ms: Number.isFinite(loop.mean) ? rounded(loop.percentile(99) / 1e6) : null,
        detailEvents: this.details.length, droppedDetailEvents: this.dropped, detailed,
      });
      if (detailed)
        for (const detail of this.details) emitClassification({ runId: this.runId, origin: this.origin, ...detail });
    }
  }
}

export function classificationTelemetry() {
  return scopes.getStore();
}
