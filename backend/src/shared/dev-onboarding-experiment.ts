import { BadRequestException, ConflictException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';

const knownOwners = new Set<string>();

export interface ExperimentRun {
  id: string;
  business: string;
  from: string;
  to: string;
  startedAt: number;
  pullStartedAt?: number;
  pullFinishedAt?: number;
  pullRunId?: string;
  pullStatus?: 'running' | 'success' | 'partial_success' | 'failed';
  classificationStartedAt?: number;
  classificationFinishedAt?: number;
  firstClassifiedAt?: number;
  firstRecognizedAt?: number;
  samples: Record<string, number>;
}
export function devExperimentEnabled() {
  return (
    process.env.DEV_ONBOARDING_TIMING === 'true' &&
    process.env.DB_DATABASE === 'keepintax-dev' &&
    process.env.NODE_ENV !== 'production'
  );
}
export function recentWindow(now = new Date()) {
  const to = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const from = '2026-11-01';
  if (to < from) throw new BadRequestException('EXPERIMENT_DATE_BEFORE_START');
  return { from, to };
}
function file(owner: string) {
  return resolve(
    process.env.DEV_ONBOARDING_TIMING_DIR || '.local-ai-dev/onboarding-timing',
    createHash('sha256').update(owner).digest('hex') + '.json',
  );
}
export function experimentRun(owner: string): ExperimentRun | null {
  if (!devExperimentEnabled()) return null;
  const path = file(owner);
  if (!existsSync(path)) return null;
  const run = JSON.parse(readFileSync(path, 'utf8')) as ExperimentRun;
  if (
    !run.id ||
    !/^\d{4}-\d{2}-\d{2}$/.test(run.from) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(run.to) ||
    run.from !== '2026-11-01' ||
    run.to < run.from ||
    !run.startedAt
  )
    throw new ConflictException('EXPERIMENT_STATE_INVALID');
  knownOwners.add(owner);
  return run;
}
function save(owner: string, run: ExperimentRun) {
  knownOwners.add(owner);
  const path = file(owner),
    temp = path + '.tmp';
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(temp, JSON.stringify(run), { mode: 0o600 });
  renameSync(temp, path);
  return run;
}
export function experimentWindow(owner: string) {
  if (!devExperimentEnabled()) return null;
  const run = experimentRun(owner);
  return run ? { from: run.from, to: run.to } : recentWindow();
}
/** Dates originate only from the validated server-owned experiment window. */
export function experimentDateSql(owner: string, alias = 'c') {
  const window = experimentWindow(owner);
  if (!window) return '';
  if (!/^[a-z]+$/.test(alias)) throw new Error('INVALID_SQL_ALIAS');
  return ` AND ${alias}.transactionDate >= '${window.from}' AND ${alias}.transactionDate < DATE_ADD('${window.to}', INTERVAL 1 DAY) `;
}
export function experimentIncludes(owner: string, date: Date | string) {
  const window = experimentWindow(owner);
  if (!window) return true;
  if (!date || (date instanceof Date && Number.isNaN(date.getTime())))
    return false;
  const day =
    typeof date === 'string'
      ? date.slice(0, 10)
      : date.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  return day >= window.from && day <= window.to;
}
export function beginExperiment(owner: string, business: string) {
  if (!devExperimentEnabled()) return null;
  const old = experimentRun(owner);
  if (old && !old.classificationFinishedAt && old.pullStatus !== 'failed') {
    if (old.business !== business)
      throw new ConflictException('EXPERIMENT_ALREADY_RUNNING');
    return old;
  }
  return save(owner, {
    id: randomUUID(),
    business,
    ...recentWindow(),
    startedAt: Date.now(),
    samples: {},
  });
}
export function changeExperiment(
  owner: string,
  patch: Partial<ExperimentRun>,
  expectedId?: string,
) {
  const run = experimentRun(owner);
  if (run && (!expectedId || run.id === expectedId))
    save(owner, { ...run, ...patch });
}
export function experimentClassificationReady(
  owner: string,
  business?: string,
) {
  if (!devExperimentEnabled()) return true;
  const run = experimentRun(owner);
  return (
    !!run &&
    (!business || run.business === business) &&
    (run.pullStatus === 'success' || run.pullStatus === 'partial_success')
  );
}
/** Only explicitly admitted, hydrated runs participate in this local DEV worker. */
export function experimentReadyOwners(): string[] | null {
  if (!devExperimentEnabled()) return null;
  return [...knownOwners].filter((owner) =>
    experimentClassificationReady(owner),
  );
}
export function experimentSample(owner: string, phase: string, ms: number) {
  const run = experimentRun(owner);
  if (run)
    save(owner, {
      ...run,
      samples: { ...run.samples, [phase]: (run.samples[phase] || 0) + ms },
    });
}
export async function experimentReport(
  db: Pick<DataSource, 'query'>,
  owner: string,
  business: string,
) {
  if (!devExperimentEnabled()) return null;
  let run = experimentRun(owner);
  if (!run || run.business !== business)
    return { enabled: true, window: experimentWindow(owner), run: null };
  const observedAt = Date.now();
  const reportId = run.id;
  const dateSql = experimentDateSql(owner);
  const [counts] = await db.query(
    `SELECT COUNT(*) imported, SUM(c.amount<0) outgoing,
    SUM(c.amount<0 AND c.confirmed=false AND c.isLocked=false AND c.billId IS NOT NULL AND (c.category IS NULL OR c.category='') AND s.id IS NULL AND (i.id IS NULL OR i.state IN ('pending','retry'))) pending,
    SUM(i.state='classified' AND i.updated_at>=?) classified,
    SUM(i.state='waiting') waiting, SUM(i.state IN ('blocked','failed')) unresolved
    FROM full_transactions_cache c LEFT JOIN slim_transactions s ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId
    LEFT JOIN agent_auto_items i ON i.owner_uid=c.userId AND i.external_id=c.externalTransactionId
    WHERE c.userId=? AND c.businessNumber=? ${dateSql}`,
    [new Date(run.startedAt), owner, business],
  );
  const [first] = await db.query(
    `SELECT MIN(i.updated_at) firstClassified, MAX(i.updated_at) lastClassified,
    MIN(CASE WHEN sc.isPrivate=false AND sc.approvalStatus='APPROVED' AND a.recognitionType='RECOGNIZED' AND a.reportScope='pnl' AND (a.taxPercent>0 OR a.vatPercent>0) THEN i.updated_at END) firstRecognized
    FROM agent_auto_items i JOIN full_transactions_cache c ON c.userId=i.owner_uid AND c.externalTransactionId=i.external_id
    JOIN slim_transactions s ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId
    LEFT JOIN sub_category sc ON sc.id=s.sub_category_id LEFT JOIN booking_account a ON a.id=sc.accountId
    WHERE i.owner_uid=? AND i.business_number=? AND i.state='classified' AND i.updated_at>=? ${dateSql}`,
    [owner, business, new Date(run.startedAt)],
  );
  // DB awaits may overlap worker writes; never save the pre-query journal snapshot.
  const latest = experimentRun(owner);
  if (!latest || latest.id !== reportId)
    return { enabled: true, window: experimentWindow(owner), run: null };
  run = latest;
  if (first.firstClassified)
    run.firstClassifiedAt = new Date(first.firstClassified).getTime();
  if (first.firstRecognized)
    run.firstRecognizedAt = new Date(first.firstRecognized).getTime();
  if (
    experimentClassificationReady(owner, business) &&
    !!run.pullFinishedAt &&
    run.pullFinishedAt <= observedAt &&
    Number(counts.pending || 0) === 0 &&
    !run.classificationFinishedAt
  ) {
    // Poll observation upper bound: never pretend that unobserved completion was instantaneous.
    run.classificationFinishedAt = Date.now();
  }
  save(owner, run);
  const elapsed = (end?: number, start = run.startedAt) =>
    end ? Math.max(0, end - start) : null;
  return {
    enabled: true,
    window: { from: run.from, to: run.to },
    run: {
      ...run,
      counts,
      pullMs: elapsed(run.pullFinishedAt, run.pullStartedAt),
      classificationMs: elapsed(
        run.classificationFinishedAt,
        run.pullFinishedAt || run.startedAt,
      ),
      classificationWorkMs: elapsed(
        run.classificationFinishedAt,
        run.classificationStartedAt || run.pullFinishedAt || run.startedAt,
      ),
      classificationQueueMs: elapsed(
        run.classificationStartedAt,
        run.pullFinishedAt || run.startedAt,
      ),
      firstClassifiedMs: elapsed(run.firstClassifiedAt),
      firstRecognizedMs: elapsed(run.firstRecognizedAt),
      totalMs: elapsed(run.classificationFinishedAt),
      completionObservedByPolling: true,
    },
  };
}
