import {
  EmailRunLifecycleService,
  mailProgressClock,
} from './email-run-lifecycle.service';
import { EmailIntakeStore } from './email-intake.store';
import {
  emailAnalysisAdmission,
  emailWorkAdmission,
} from './email-worker-scope';
const now = new Date('2026-12-24T10:00:00Z');
function simulation(age = 0) {
  const run: any = {
    id: 'run',
    firebase_id: 'owner',
    integration_id: 22,
    scan_state: 'DONE',
    pull_state: 'COMPLETE',
    processing_state: 'RUNNING',
    started_at: new Date(now.getTime() - age),
    server_now: now,
    summary_json: {},
    error_code: null,
  };
  const docs: any[] = [
    {
      id: 1,
      state: 'MOVE_PENDING',
      email_ai_state: 'NOT_SENT',
      updated_at: new Date(now.getTime() - age),
    },
  ];
  const items: any[] = [
      {
        id: 'source',
        state: 'IMPORTED',
        updated_at: new Date(now.getTime() - age),
      },
    ],
    jobs: any[] = [];
  const claims: any[] = [];
  const query = jest.fn(async (sql: string, a: any[]) => {
    if (sql.startsWith('SELECT *,UTC'))
      return a[1] === run.firebase_id ? [run] : [];
    if (sql.startsWith('SELECT id,email_work_state')) return docs;
    if (sql.startsWith('SELECT state,error_code')) return items;
    if (sql.startsWith('SELECT d.id AS source_id,e.status')) return claims;
    if (sql.startsWith('SELECT d.id AS source_id')) return jobs;
    if (sql.startsWith('UPDATE email_import_items SET state=SUBSTRING_INDEX'))
      return {
        affectedRows: items.filter(
          (i) =>
            i.state === 'BLOCKED' &&
            /^(WAIT_TIMEOUT|USER_STOPPED):/.test(i.error_code || ''),
        ).length,
      };
    if (sql.startsWith('UPDATE email_import_runs SET summary_json=JSON_SET'))
      run.summary_json.lifecycle = JSON.parse(a[0]);
    if (sql.startsWith("UPDATE email_import_runs SET pull_state='PARTIAL'")) {
      run.pull_state = 'PARTIAL';
      run.error_code = a[0];
    }
    if (sql.startsWith('UPDATE imported_documents SET email_error_code'))
      for (const d of docs)
        if (
          !d.expires &&
          !['PASSWORD_REQUIRED', 'WORK_BLOCKED'].includes(d.state)
        ) {
          d.error_code = a[0] + ':' + d.state;
          d.state = 'WORK_BLOCKED';
        }
    if (sql.startsWith('UPDATE imported_documents SET email_work_state=?')) {
      docs[0].state = a[0];
      docs[0].error_code = null;
    }
    if (sql.startsWith('UPDATE email_import_runs SET pull_state=IF')) {
      run.error_code = null;
      run.pull_state = 'COMPLETE';
    }
    return { affectedRows: 1 };
  });
  const db: any = { query, transaction: async (fn) => fn({ query }) };
  return {
    service: new EmailRunLifecycleService(new EmailIntakeStore(db)),
    run,
    docs,
    jobs,
    claims,
    query,
  };
}
it('matches document claims by exact business identifier across database collations', async () => {
  const t = simulation();
  await t.service.inspect('owner', 'run');
  const claimQuery = t.query.mock.calls.find(([sql]) =>
    sql.startsWith('SELECT d.id AS source_id,e.status'),
  );
  expect(claimQuery).toEqual([
    expect.stringContaining('CAST(e.business_number AS BINARY)=CAST(d.business_number AS BINARY)'),
    ['run', 'owner'],
  ]);
});
it('retains its clock over polls and restarts; only progress renews the budget', () => {
  const initial = mailProgressClock(
    undefined,
    'a',
    now.getTime() - 61000,
    now.getTime(),
  );
  expect(
    mailProgressClock(
      JSON.parse(JSON.stringify(initial)),
      'a',
      now.getTime(),
      now.getTime() + 5000,
    ),
  ).toEqual(initial);
  expect(
    mailProgressClock(initial, 'b', 0, now.getTime() + 5000).lastProgressAt,
  ).toBe('2026-12-24T10:00:05.000Z');
});
it.each([
  [59000, 'WAITING'],
  [60000, 'DELAYED'],
  [299999, 'DELAYED'],
  [300000, 'STOPPED'],
])('uses minute/five-minute boundaries (%s)', async (age, phase) => {
  const t = simulation(age as number);
  expect((await t.service.inspect('owner', 'run')).phase).toBe(phase);
});
it('stops legacy queued documents immediately and retains their files and stage', async () => {
  const t = simulation(3600000);
  expect(await t.service.inspect('owner', 'run')).toMatchObject({
    phase: 'STOPPED',
    canRetry: true,
  });
  expect(t.docs[0]).toMatchObject({
    state: 'WORK_BLOCKED',
    error_code: 'WAIT_TIMEOUT:MOVE_PENDING',
  });
  expect(
    t.query.mock.calls.some(([sql]) => /DELETE FROM|TRUNCATE/.test(sql)),
  ).toBe(false);
});
it('does not count lease renewal and preparation retries as progress', async () => {
  const t = simulation(61000);
  t.jobs.push({ id: 'job', state: 'READY', updated_at: now });
  await t.service.inspect('owner', 'run');
  const last = t.run.summary_json.lifecycle.lastProgressAt;
  t.jobs[0].state = 'PREPARING';
  t.jobs[0].expires = new Date(now.getTime() + 120000);
  t.jobs[0].updated_at = now;
  await t.service.inspect('owner', 'run');
  expect(t.run.summary_json.lifecycle.lastProgressAt).toBe(last);
});
it('keeps a live operation fenced while stopping and denies immediate retry', async () => {
  const t = simulation(301000);
  t.docs[0].expires = new Date(now.getTime() + 60000);
  expect(await t.service.inspect('owner', 'run')).toMatchObject({
    phase: 'STOPPING',
    canRetry: false,
  });
  expect(t.docs[0].state).toBe('MOVE_PENDING');
  await expect(t.service.inspect('owner', 'run', 'retry')).rejects.toThrow(
    'עצירה',
  );
});
it('resumes exactly the paused stage without creating another import or AI job', async () => {
  const t = simulation(301000);
  await t.service.inspect('owner', 'run');
  expect((await t.service.inspect('owner', 'run', 'retry')).phase).toBe(
    'WAITING',
  );
  expect(t.docs[0].state).toBe('MOVE_PENDING');
  expect(t.query.mock.calls.some(([sql]) => sql.startsWith('INSERT'))).toBe(
    false,
  );
});
it('persists cancellation without touching completed or password-protected files', async () => {
  const t = simulation(1000);
  t.docs.push({ id: 2, state: 'PASSWORD_REQUIRED', updated_at: now });
  expect((await t.service.inspect('owner', 'run', 'cancel')).phase).toBe(
    'CANCELLED',
  );
  expect(t.docs[1].state).toBe('PASSWORD_REQUIRED');
  expect((await t.service.inspect('owner', 'run')).phase).toBe('CANCELLED');
});
it('does not replay an unknown paid AI attempt', async () => {
  const t = simulation(301000);
  t.docs[0].email_ai_state = 'UNKNOWN';
  await t.service.inspect('owner', 'run');
  await expect(t.service.inspect('owner', 'run', 'retry')).rejects.toThrow(
    'בבטחה',
  );
  expect(t.docs[0].state).toBe('WORK_BLOCKED');
});
it('denies another owner before mutation', async () => {
  const t = simulation(301000);
  await expect(t.service.inspect('other', 'run', 'cancel')).rejects.toThrow(
    'not found',
  );
  expect(t.query.mock.calls.some(([sql]) => sql.startsWith('UPDATE'))).toBe(
    false,
  );
});
it('fences admission with and without scoped development workers', () => {
  expect(emailAnalysisAdmission(null, 'q').sql).toContain(
    "lifecycle_run.error_code IN ('WAIT_TIMEOUT','USER_STOPPED')",
  );
  expect(emailWorkAdmission()).toContain(
    'lifecycle_run.firebase_id=imported_documents.firebase_id',
  );
});

it('does not renew the retry budget on its first status observation', () => {
  const budget = {
    signature: 'resume',
    lastProgressAt: '2026-12-24T09:55:00.000Z',
  };
  expect(
    mailProgressClock(budget, 'restored', 0, now.getTime()).lastProgressAt,
  ).toBe(budget.lastProgressAt);
});
it('never reprocesses an already approved or linked document', async () => {
  const t = simulation(301000);
  t.claims.push({ source_id: 1, status: 'approved' });
  expect((await t.service.inspect('owner', 'run')).canRetry).toBe(false);
  await expect(t.service.inspect('owner', 'run', 'retry')).rejects.toThrow(
    'בבטחה',
  );
  expect(t.docs[0].state).toBe('WORK_BLOCKED');
});

it('allows recovery of expired paid outcomes even when new admission is stopped',async()=>{
 const {DocumentAiStore}=await import('../document-ai/document-ai.store');
 const query=jest.fn().mockResolvedValue({affectedRows:1});
 await new DocumentAiStore({query} as any).recoverExpired();
 expect(query.mock.calls.every(([sql])=>!sql.includes('lifecycle_run'))).toBe(true);
});
it('rejects scanner commits after a run was stopped',async()=>{
 const manager:any={query:jest.fn().mockResolvedValue([{lease_token:'token',error_code:'WAIT_TIMEOUT'}])};
 await expect(new EmailIntakeStore({} as any).fencedRun({id:'run',firebase_id:'owner',business_number:'business'} as any,'token',manager)).rejects.toThrow('lease');
});
it.each(['INITIAL','NIGHTLY'])('does not automatically recreate stopped %s work',async type=>{
 const query=jest.fn(async(sql:string)=>sql.includes('FROM user_integrations')?[{id:22,status:'ACTIVE'}]:sql.startsWith('SELECT error_code')?[{error_code:'WAIT_TIMEOUT'}]:[]);
 const store=new EmailIntakeStore({transaction:async fn=>fn({query})} as any);
 await expect(store.createRun({owner:'owner',business:'business',integrationId:22,query:'frozen',type})).rejects.toThrow('ידנית');
 expect(query.mock.calls.some(([sql])=>sql.startsWith('INSERT'))).toBe(false);
});

it('does not time out an intentionally held prefetch across a day and a restart', async () => {
  const t=simulation(86400000);
  Object.assign(t.run,{onboarding_hold:1});
  expect((await t.service.inspect('owner','run')).idleSeconds).toBe(0);
  Object.assign(t.run,{onboarding_hold:0,server_now:new Date(now.getTime()+86400000)});
  expect((await t.service.inspect('owner','run')).phase).toBe('WAITING');
  Object.assign(t.run,{server_now:new Date(now.getTime()+86400000+300000)});
  expect((await t.service.inspect('owner','run')).phase).toBe('STOPPED');
});
