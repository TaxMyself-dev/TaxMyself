import { randomUUID } from 'node:crypto';
import { onboardingWindow } from './onboarding-window';

type Db = { query(sql: string, parameters?: any[]): Promise<any> };
export interface OnboardingSession {
  key: string;
  business: string;
  startDate: string;
  endDate: string;
  runIds: string[];
  expectedMailboxes?: number[];
  launchedAt?: string | null;
  workerScope?: string | null;
  saving: boolean;
  savingRun?: string | null;
  savingFailed?: boolean;
  state: 'setup' | 'running' | 'completed' | 'failed';
  acknowledged: boolean;
}

// Only an abandoned save can time out. Leaving setup or closing a browser never
// unlocks an unfinished setup or document run. Evaluate against the DB clock.
const liveSave = '(saving=1 AND saving_touched_at>DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 30 MINUTE))';
const active = "(state IN ('setup','running') OR " + liveSave + ')';
export const onboardingBlockSql = (ownerExpression: string) =>
  'EXISTS (SELECT 1 FROM onboarding_sessions os WHERE os.owner_uid=' + ownerExpression + ' AND ' + active + ')';

export async function onboardingIsolated(db: Db, owner: string): Promise<boolean> {
  const [row] = await db.query('SELECT 1 AS isolated FROM onboarding_sessions WHERE owner_uid=? AND ' + active, [owner]);
  return Number(row?.isolated) === 1;
}

function array(value: unknown): any[] {
  const decoded = typeof value === 'string' ? JSON.parse(value) : value;
  return Array.isArray(decoded) ? decoded : [];
}

export async function readOnboarding(db: Db, owner: string, lock = false): Promise<OnboardingSession | null> {
  const [row] = await db.query(
    "SELECT *, DATE_FORMAT(start_date,'%Y-%m-%d') AS first_day, DATE_FORMAT(end_date,'%Y-%m-%d') AS last_day, " +
      liveSave + ' AS live_save FROM onboarding_sessions WHERE owner_uid=?' + (lock ? ' FOR UPDATE' : ''), [owner]);
  if (!row) return null;
  return {
    key: row.session_key, business: row.business_number,
    startDate: row.first_day, endDate: row.last_day,
    runIds: array(row.run_ids), expectedMailboxes: array(row.expected_mailboxes),
    launchedAt: row.launched_at, workerScope: row.worker_scope,
    saving: !!Number(row.live_save), savingRun: row.saving_run,
    savingFailed: !!Number(row.saving_failed) || (!!Number(row.saving) && !Number(row.live_save)),
    state: row.state, acknowledged: !!Number(row.acknowledged),
  };
}

export async function beginOnboarding(db: Db, owner: string, business: string): Promise<OnboardingSession> {
  const { from, to } = onboardingWindow();
  // First writer wins. Re-entry from another device preserves the active key,
  // range, mailbox set and pending receipt even if both clients arrive together.
  await db.query(
    "INSERT INTO onboarding_sessions (owner_uid,session_key,business_number,start_date,end_date,run_ids,expected_mailboxes) VALUES(?,?,?,?,?,JSON_ARRAY(),JSON_ARRAY()) ON DUPLICATE KEY UPDATE owner_uid=owner_uid",
    [owner, randomUUID(), business, from, to]);
  let session = await readOnboarding(db, owner);
  if (session?.acknowledged && !session.saving && ['completed','failed'].includes(session.state)) {
    await db.query(
      "UPDATE onboarding_sessions SET session_key=?,business_number=?,start_date=?,end_date=?,run_ids=JSON_ARRAY(),expected_mailboxes=JSON_ARRAY(),launched_at=NULL,worker_scope=NULL,saving=0,saving_run=NULL,saving_failed=0,saving_touched_at=NULL,state='setup',acknowledged=0,created_at=UTC_TIMESTAMP(3) WHERE owner_uid=? AND session_key=? AND acknowledged=1 AND NOT " + active,
      [randomUUID(), business, from, to, owner, session.key]);
    session = await readOnboarding(db, owner);
  }
  if (session?.state === 'setup' && session.business !== business && !session.runIds.length && !session.saving) {
    await db.query(
      "UPDATE onboarding_sessions SET business_number=? WHERE owner_uid=? AND session_key=? AND state='setup' AND JSON_LENGTH(run_ids)=0 AND saving=0",
      [business,owner,session.key]);
    session = await readOnboarding(db, owner);
  }
  if (!session) throw new Error('ONBOARDING_SESSION_UNAVAILABLE');
  return session;
}

const columns = {
  business: 'business_number', startDate: 'start_date', endDate: 'end_date', runIds: 'run_ids',
  expectedMailboxes: 'expected_mailboxes', launchedAt: 'launched_at', workerScope: 'worker_scope',
  saving: 'saving', savingRun: 'saving_run', savingFailed: 'saving_failed', state: 'state', acknowledged: 'acknowledged',
} as const;
export async function patchOnboarding(
  db: Db, owner: string, key: string, patch: Partial<Omit<OnboardingSession,'key'>>,
  expectedSavingRun?: string, expectedState?: OnboardingSession['state'],
): Promise<boolean> {
  const keys = (Object.keys(columns) as (keyof typeof columns)[]).filter(k => patch[k] !== undefined);
  if (!keys.length) return false;
  const set = keys.map(k => columns[k] + '=?');
  if (patch.saving !== undefined) set.push('saving_touched_at=UTC_TIMESTAMP(3)');
  const args: unknown[] = keys.map(k => Array.isArray(patch[k]) ? JSON.stringify(patch[k]) : patch[k]);
  args.push(owner, key);
  let where = 'owner_uid=? AND session_key=?';
  if (expectedSavingRun !== undefined) { where += ' AND saving_run=? AND ' + liveSave; args.push(expectedSavingRun); }
  if (expectedState !== undefined) { where += ' AND state=?'; args.push(expectedState); }
  const result = await db.query('UPDATE onboarding_sessions SET ' + set.join(',') + ' WHERE ' + where, args);
  return Number(result.affectedRows) > 0;
}

export async function appendRunId(db: Db, owner: string, key: string, runId: string): Promise<boolean> {
  const result = await db.query(
    "UPDATE onboarding_sessions SET run_ids=IF(JSON_CONTAINS(run_ids,JSON_QUOTE(?)),run_ids,JSON_ARRAY_APPEND(run_ids,'$',?)) WHERE owner_uid=? AND session_key=? AND state IN ('setup','running')",
    [runId,runId,owner,key]);
  return Number(result.affectedRows) > 0;
}
