import { mailOutcome, OnboardingMailService } from './onboarding-mail.service';
import { EmailIntakeStore } from '../../email-intake/email-intake.store';
import { emailAnalysisAdmission } from '../../email-intake/email-worker-scope';
import { ConnectedEmailProvider } from '../providers/connected-email.provider';
import { emailAccessScope } from './email-access-audit';

const row = (id: number, patch: any = {}) =>
  ({
    id: 'run-' + id,
    integration_id: id,
    firebase_id: 'owner',
    scan_state: 'DONE',
    pull_state: 'COMPLETE',
    processing_state: 'COMPLETE',
    ...patch,
  } as any);

function fixture() {
  const session: any = {
    state: 'setup',
    business_number: 'biz',
    session_key: 'session',
    worker_scope: null,
    run_ids: [],
    expected_mailboxes: [],
    first_day: '2026-10-01',
    last_day: '2026-12-27',
  };
  const work: any[] = [];
  const query = jest.fn(async (sql: string, p: any[] = []) => {
    if (sql.startsWith('SELECT *, DATE_FORMAT')) return [session];
    if (sql.startsWith('SELECT owner_uid')) return [{ owner_uid: 'owner' }];
    if (sql.startsWith('SELECT id FROM user_integrations'))
      return [{ id: 7 }, { id: 9 }];
    if (sql.startsWith('SELECT * FROM email_import_runs'))
      return work.filter((x) => p[1].includes(x.id));
    if (sql.startsWith('UPDATE onboarding_sessions SET expected_mailboxes')) {
      session.expected_mailboxes = JSON.parse(p[0]);
      session.launched_at = p[1];
      session.worker_scope = p[2];
      session.state = p[3];
    }
    if (sql.startsWith('UPDATE onboarding_sessions SET state='))
      session.state = p[0];
    return { affectedRows: 1 };
  });
  const db: any = { query, transaction: async (f) => f({ query }) };
  const account = (id: number) => ({
    id,
    connectionVerifiedAt: new Date(),
    firebaseId: 'owner',
    status: 'ACTIVE',
  });
  const accounts: any = {
    authorizeEmailDocumentSearch: jest.fn(),
    findOwnedByIdOrThrow: jest.fn(async (id) => account(id)),
  };
  const runs: any = {
    store: { workerScope: null, refreshRun: jest.fn() },
    requestWake: jest.fn(),
    start: jest.fn(async (a) => {
      const r = row(a.id, { processing_state: 'RUNNING' });
      work.push(r);
      session.run_ids = [...session.run_ids, r.id];
      return r.id;
    }),
    lifecycle: { inspect: jest.fn() },
  };
  const build = () =>
    new OnboardingMailService(db, accounts, runs, {
      importWindow: async () => ({ mailFrom: '2026-01-01' }),
    } as any);
  return {
    service: build(),
    build,
    db,
    query,
    session,
    runs,
    accounts,
    work,
    account,
  };
}

it('prefetches only the fixed onboarding window without granting general search', async () => {
  const x = fixture();
  await x.service.prefetch('owner', 7);
  expect(x.runs.start).toHaveBeenCalledWith(
    expect.objectContaining({ id: 7 }),
    expect.objectContaining({
      type: 'INITIAL',
      from: '2026-10-01',
      to: '2026-12-27',
      onboardingKey: 'session',
    }),
  );
  expect(x.session.state).toBe('setup');
  expect(x.accounts.authorizeEmailDocumentSearch).not.toHaveBeenCalled();
});
it('persists all mailboxes on click, reuses the prefetched one and recovers after a restart', async () => {
  const x = fixture();
  await x.service.prefetch('owner', 7);
  x.runs.start.mockRejectedValueOnce(new Error('interrupted just after click'));
  await x.service.launch('owner', 'biz');
  expect(x.session.expected_mailboxes).toEqual([7, 9]);
  expect(x.session.state).toBe('running');
  x.work[0].processing_state = 'COMPLETE';
  await x.build().recover();
  expect(x.work.map((r) => r.id)).toEqual(['run-7', 'run-9']);
  expect(x.session.state).toBe('running');
  await x.service.launchMailbox(x.account(7) as any, false);
  expect(x.runs.start).toHaveBeenCalledTimes(3);
  x.work[1].processing_state = 'ATTENTION';
  await x.build().recover();
  expect(x.session.state).toBe('completed');
  await x.service.launch('owner', 'biz');
  expect(x.accounts.authorizeEmailDocumentSearch).toHaveBeenCalledTimes(1);
});
it('rejects a different business or DEV worker before authorizing', async () => {
  const x = fixture();
  await expect(x.service.launch('owner', 'other')).rejects.toThrow();
  x.session.worker_scope = 'test';
  await expect(x.service.launch('owner', 'biz')).rejects.toThrow();
  expect(x.accounts.authorizeEmailDocumentSearch).not.toHaveBeenCalled();
});
it('does not allow permanent start failures to hold the application', async () => {
  const x = fixture();
  Object.assign(x.session, {
    state: 'running',
    expected_mailboxes: [7],
    launched_at: new Date(Date.now() - 301000).toISOString(),
  });
  x.runs.start.mockRejectedValue(new Error('cannot start'));
  await x.service.recover();
  expect(x.session.state).toBe('failed');
});
it('only allows pre-click staging, never OCR admission or another ordinary pull', async () => {
  const query = jest.fn(async (sql: string) =>
    sql.includes('FROM user_integrations')
      ? [{ status: 'ACTIVE', isolated: 1 }]
      : { affectedRows: 1 },
  );
  const store = new EmailIntakeStore({
    query,
    transaction: (f) => f({ query }),
  } as any);
  await store.claimWork({ email_work_state: 'STAGING' } as any);
  await store.claimWork({ email_work_state: 'MOVE_PENDING' } as any);
  expect(query.mock.calls[0][0]).toContain(
    "s.state IN ('setup','running')\n      AND COALESCE",
  );
  expect(query.mock.calls[1][0]).toContain(
    "s.state IN ('running')\n      AND COALESCE",
  );
  expect(emailAnalysisAdmission(null).sql).toContain("s.state IN ('running')");
  await expect(
    store.createRun({
      owner: 'owner',
      business: 'biz',
      integrationId: 7,
      query: 'manual',
      type: 'MANUAL',
    }),
  ).rejects.toThrow('הצטרפות');
});
it('checks the exact scoped account and run when a prefetch reads provider data', async () => {
  const gmail: any = { listMessages: jest.fn() };
  const integrations: any = {
    isEmailDocumentSearchAuthorized: async () => false,
    canReadSetupRun: jest
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false),
  };
  const reader = new ConnectedEmailProvider(gmail, gmail, integrations);
  const read = () =>
    reader.listMessages(
      { firebaseId: 'owner', connectedAccountId: 'ca', environment: 'dev' },
      'q',
      1,
    );
  await emailAccessScope.run({ integrationId: 7, runId: 'run' }, read);
  expect(integrations.canReadSetupRun).toHaveBeenCalledWith(
    'owner',
    7,
    'run',
    'ca',
  );
  await expect(
    emailAccessScope.run({ integrationId: 7, runId: 'other' }, read),
  ).rejects.toThrow();
  expect(gmail.listMessages).toHaveBeenCalledTimes(1);
});
it('separates file attention, pending work, zero documents and systemic failure', () => {
  expect(mailOutcome([7], [row(7)])).toBe('completed');
  expect(mailOutcome([7, 9], [row(7)])).toBe('running');
  expect(mailOutcome([7], [row(7, { processing_state: 'ATTENTION' })])).toBe(
    'completed',
  );
  expect(
    mailOutcome(
      [7],
      [
        row(7, {
          pull_state: 'PARTIAL',
          processing_state: 'RUNNING',
          error_code: 'WAIT_TIMEOUT',
        }),
      ],
    ),
  ).toBe('failed');
});

it('closes admission on the hard deadline even if upstream progress never settles', async () => {
  const x = fixture();
  Object.assign(x.session, {
    state: 'running',
    run_ids: ['run-7'],
    expected_mailboxes: [7],
    launched_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
  });
  x.work.push(row(7, { processing_state: 'RUNNING' }));
  await x.service.recover();
  expect(x.runs.lifecycle.inspect).toHaveBeenCalledWith(
    'owner',
    'run-7',
    'cancel',
  );
  expect(x.session.state).toBe('failed');
});

it('registers the exact run during creation and reuses that ID on double click', async () => {
  const { session } = fixture();
  const query = jest.fn(async (sql: string, args: any[]) => {
    if (sql.includes('FROM user_integrations'))
      return [{ status: 'ACTIVE', isolated: 1 }];
    if (sql.startsWith('SELECT *, DATE_FORMAT')) return [session];
    if (sql.startsWith('SELECT id FROM email_import_runs WHERE firebase_id='))
      return [{ id: session.run_ids[0] }];
    if (sql.startsWith('UPDATE onboarding_sessions SET run_ids=')) {
      session.run_ids = [args[0]];
      return { affectedRows: 1 };
    }
    return [];
  });
  const store = new EmailIntakeStore({
    transaction: (f) => f({ query }),
  } as any);
  const input = {
    owner: 'owner',
    business: 'biz',
    integrationId: 7,
    query: 'after:1 before:9',
    type: 'INITIAL',
    onboardingKey: 'session',
    requireNew: true,
  };
  const id = await store.createRun(input);
  expect(session.run_ids).toEqual([id]);
  expect(await store.createRun(input)).toBe(id);
  expect(
    query.mock.calls.filter(([sql]) =>
      sql.startsWith('INSERT INTO email_import_runs'),
    ),
  ).toHaveLength(1);
});

it('keeps a completed pull isolated across a long pause and restarts its inactivity clock only on click', async () => {
  jest.useFakeTimers();
  try {
    jest.setSystemTime(new Date('2026-12-31T20:27:10Z'));
    const x = fixture();
    await x.service.prefetch('owner', 7);
    expect(x.work[0].pull_state).toBe('COMPLETE');
    jest.setSystemTime(new Date('2026-12-31T21:27:10Z'));
    const resumed = x.build();
    await resumed.recover();
    expect(x.session.state).toBe('setup');
    expect(x.session.launched_at).toBeUndefined();
    expect(x.accounts.authorizeEmailDocumentSearch).not.toHaveBeenCalled();
    expect(x.runs.start).toHaveBeenCalledTimes(1);
    expect(x.query.mock.calls.some(([sql]) => sql.includes("'resume'"))).toBe(false);

    await resumed.launch('owner', 'biz');
    const click = '2026-12-31T21:27:10.000Z';
    expect(x.session.launched_at).toBe(click);
    expect(x.session.state).toBe('running');
    expect(x.accounts.authorizeEmailDocumentSearch).toHaveBeenCalledTimes(1);
    expect(x.query).toHaveBeenCalledWith(
      expect.stringContaining("'signature','resume','lastProgressAt'"),
      [click, 'owner', ['run-7']],
    );
    expect(x.work.map((r) => r.id)).toEqual(['run-7', 'run-9']);
  } finally {
    jest.useRealTimers();
  }
});
