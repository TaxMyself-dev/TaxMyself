import { writeEmailWorkAudit } from './email-work-audit';
jest.mock('./email-work-audit', () => ({
  EmailWorkAuditFile: jest.fn().mockImplementation(() => ({ write: jest.fn().mockResolvedValue(undefined) })),
  writeEmailWorkAudit: jest.fn().mockResolvedValue(undefined),
}));
import { createHash } from 'crypto';
import { EmailProcessingWorker } from './email-processing.worker';
import { EmailIntakeStore } from './email-intake.store';
import { GMAIL_POLICY_VERSION } from '../documents/gmail-document-policy';
const original = { ...process.env };
beforeEach(() => {
  process.env.GMAIL_DURABLE_PROCESS_ENABLED = 'true';
  process.env.GMAIL_DURABLE_DELETE_ENABLED = 'true';
});
afterEach(() => {
  for (const key of [
    'GMAIL_DURABLE_PROCESS_ENABLED',
    'GMAIL_DURABLE_DELETE_ENABLED',
  ]) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
});
function subject(state = 'READY') {
  const work: any = {
    id: 200,
    content_hash: createHash('sha256').update('synthetic-bytes').digest('hex'),
    source: 'GMAIL',
    firebase_id: 'owner',
    business_number: '123',
    drive_file_id: 'candidate',
    drive_folder_id: 'inbox',
    filename: 'file.pdf',
    email_work_state: state,
    email_ai_state: 'NOT_SENT',
    email_claim_id: 9,
    email_upload_tag: 'upload-tag',
    email_policy_version: GMAIL_POLICY_VERSION,
    email_attempts: 0,
  };
  let parent = 'inbox';
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('GET_LOCK')) return [{ acquired: 1 }];
    if (sql.startsWith('SELECT')) return [];
    return { affectedRows: 1 };
  });
  const store: any = {
    enabled: () => true,
    db: {
      createQueryRunner: () => ({
        connect: async () => {},
        query,
        release: async () => {},
      }),
    },
    recordWorkFailure:jest.fn().mockResolvedValue(undefined),
    claimWork: jest.fn(async () => 'token'),
    updateWork: jest.fn(async (_w: any, _t: string, patch: any) =>
      Object.assign(work, patch),
    ),
    query,
    transaction: async (fn: any) => fn({}),
    work: async () => ({ ...work, email_lease_token: 'token' }),
  };
  const documents: any = {
    queueEmailWork:jest.fn(async()=>{work.email_work_state='AI_QUEUED';}),
    prepareEmailWork: jest.fn().mockResolvedValue({}),
    matchAnalyzedEmail: jest.fn().mockResolvedValue(undefined),
    extractEmailWork: jest.fn().mockResolvedValue({
      intakeDecision: 'accounting',
      invoices: [{ document_type: 'receipt' }],
    }),
    persistEmailWork: jest.fn(async (_w: any, _t: string, result: any) => {
      work.email_decision =
        result.intakeDecision === 'not_accounting'
          ? 'NOT_ACCOUNTING'
          : result.intakeDecision === 'accounting'
            ? 'ACCOUNTING'
            : 'UNCERTAIN';
      work.email_work_state =
        result.intakeDecision === 'not_accounting'
          ? 'DELETE_PENDING'
          : 'MOVE_PROCESSED';
    }),
  };
  const drive: any = {
    downloadFile: jest.fn().mockResolvedValue(Buffer.from('synthetic-bytes')),
    getIntakeFileMetadata: jest.fn(async () => ({
      parents: [parent],
      appProperties: { keepintaxProtectedOperation: 'upload-tag' },
    })),
    moveFile: jest.fn(async (_id: string, _from: string, to: string) => {
      parent = to;
    }),
    deleteIntakeFile: jest.fn().mockResolvedValue('DELETED'),
  };
  const business: any = {
    firebaseId: 'owner',
    businessNumber: '123',
    driveInboxFolderId: 'inbox',
    driveProcessedFolderId: 'processed',
  };
  const billing = { hasModulesAccess: jest.fn().mockResolvedValue(true) };
  return {
    work,
    store,
    documents,
    drive,
    business,
    billing,
    worker: new EmailProcessingWorker(store, documents, drive, {
      findOneBy: async () => business,
    } as any, undefined, billing as any),
  };
}
describe('durable single-pass work and safe deletion (mocks only)', () => {
  it('hands this file to shared admission without executing AI or moving it prematurely',async()=>{const t=subject();await t.worker.runOne(t.work);expect(t.documents.queueEmailWork).toHaveBeenCalledWith(t.work,'token');expect(t.work.email_work_state).toBe('AI_QUEUED');expect(t.documents.extractEmailWork).not.toHaveBeenCalled();expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();expect(t.drive.moveFile).not.toHaveBeenCalled();});
  it('resumes a saved response without another AI call', async () => {
    const t = subject('RESULT_SAVED');
    t.work.email_result_json = {
      intakeDecision: 'accounting',
      invoices: [{ document_type: 'insurance_policy' }],
    };
    await t.worker.runOne(t.work);
    expect(t.documents.extractEmailWork).not.toHaveBeenCalled();
    expect(t.store.updateWork.mock.invocationCallOrder.at(-1))
      .toBeLessThan(t.documents.matchAnalyzedEmail.mock.invocationCallOrder[0]);
    expect(t.documents.matchAnalyzedEmail).toHaveBeenCalledWith(t.work);
    expect(t.documents.persistEmailWork.mock.invocationCallOrder[0])
      .toBeLessThan(t.documents.matchAnalyzedEmail.mock.invocationCallOrder[0]);
    expect(t.work.email_work_state).toBe('AWAITING_APPROVAL');
  });

  it('finalizes the document without a match if the owner lacks a required module', async () => {
    const t = subject('RESULT_SAVED');
    t.work.email_result_json = { intakeDecision: 'accounting', invoices: [{ document_type: 'receipt' }] };
    t.billing.hasModulesAccess.mockResolvedValue(false);
    await t.worker.runOne(t.work);
    expect(t.documents.matchAnalyzedEmail).not.toHaveBeenCalled();
    expect(t.work.email_work_state).toBe('AWAITING_APPROVAL');
  });

  it('retains saved analysis when matching needs a retry', async () => {
    const t = subject('RESULT_SAVED');
    t.work.email_result_json = { intakeDecision: 'accounting', invoices: [{ document_type: 'receipt' }] };
    t.documents.matchAnalyzedEmail.mockRejectedValueOnce(new Error('matching temporarily unavailable'));
    await t.worker.runOne(t.work);
    expect(t.work.email_work_state).toBe('MOVE_PROCESSED');
    await t.worker.runOne(t.work);
    expect(t.documents.matchAnalyzedEmail).toHaveBeenCalledTimes(2);
    expect(t.documents.persistEmailWork).toHaveBeenCalledTimes(1);
    expect(t.documents.extractEmailWork).not.toHaveBeenCalled();
    expect(t.work.email_work_state).toBe('AWAITING_APPROVAL');
  });
  it('retains an unknown in-flight result for ordinary approval without replay or deletion', async () => {
    const t = subject('AI_IN_FLIGHT');
    await t.worker.runOne(t.work);
    expect(t.documents.extractEmailWork).not.toHaveBeenCalled();
    expect(t.documents.persistEmailWork).toHaveBeenCalledWith(
      t.work,
      'token',
      expect.objectContaining({
        intakeDecision: 'uncertain',
        technicalCode: 'AI_UNKNOWN_OUTCOME',
      }),
    );
    expect(t.work.email_work_state).toBe('AWAITING_APPROVAL');
    expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();
  });
  it('retains a failed queue handoff without making a provider request',async()=>{const t=subject();t.documents.queueEmailWork.mockRejectedValue(new Error('storage unavailable'));await t.worker.runOne(t.work);expect(t.documents.extractEmailWork).not.toHaveBeenCalled();expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();expect(t.work.email_work_state).not.toBe('DELETED');});
  it.each([
    { intakeDecision: 'uncertain', invoices: [] },
    { invoices: [] },
    { intakeDecision: 'not_accounting', invoices: [{}] },
  ])(
    'does not delete an empty, unresolved or contradictory response',
    async (result) => {
      const t = subject('DELETE_PENDING');
      t.work.email_decision = 'NOT_ACCOUNTING';
      t.work.email_ai_state = 'RESULT_SAVED';
      t.work.email_result_json = result;
      await expect(
        t.worker.deleteOne(t.work, 'token', t.business),
      ).rejects.toThrow();
      expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();
    },
  );
  it('blocks referenced files', async () => {
    const t = subject('DELETE_PENDING');
    Object.assign(t.work, {
      email_decision: 'NOT_ACCOUNTING',
      email_ai_state: 'RESULT_SAVED',
      email_result_json: {
        intakeDecision: 'not_accounting',
        invoices: [],
        rawResponse: '{"decision":"not_accounting","invoices":[]}',
      },
    });
    t.store.query.mockResolvedValueOnce([{ reason: 'expense' }]);
    await t.worker.deleteOne(t.work, 'token', t.business);
    expect(t.work.email_work_state).toBe('DELETE_BLOCKED');
    expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();
  });
  it('does not claim an ambiguous 404 as successful deletion', async () => {
    const t = subject('DELETE_PENDING');
    Object.assign(t.work, {
      email_decision: 'NOT_ACCOUNTING',
      email_ai_state: 'RESULT_SAVED',
      email_result_json: {
        intakeDecision: 'not_accounting',
        invoices: [],
        rawResponse: '{"decision":"not_accounting","invoices":[]}',
      },
    });
    t.drive.deleteIntakeFile.mockResolvedValue('UNCONFIRMED');
    await t.worker.deleteOne(t.work, 'token', t.business);
    expect(t.work.email_work_state).toBe('DELETE_UNCONFIRMED');
    expect(t.work.email_deleted_at).toBeUndefined();
  });
  it('makes the durable store and processing worker available without activation variables', () => {
    const store=new EmailIntakeStore({} as any);
    expect(store.enabled()).toBe(true);
    expect(new EmailProcessingWorker(store,{} as any,{} as any,{} as any).enabled()).toBe(true);
  });
  it('records confirmed deletion only after Drive acknowledgement and DB finalization', async () => {
    const t = subject('DELETE_PENDING');
    Object.assign(t.work, {
      email_decision: 'NOT_ACCOUNTING',
      email_ai_state: 'RESULT_SAVED',
      email_result_json: {
        intakeDecision: 'not_accounting',
        invoices: [],
        rawResponse: '{"decision":"not_accounting","invoices":[]}',
      },
    });
    await t.worker.deleteOne(t.work, 'token', t.business);
    expect(t.drive.deleteIntakeFile).toHaveBeenCalledTimes(1);
    expect(t.work.email_work_state).toBe('DELETED');
    expect(
      t.store.query.mock.calls.some((call) =>
        call[0].includes("email_work_state='DELETED'"),
      ),
    ).toBe(true);
  });
  it('does not report deletion when the post-delete database finalization failed', async () => {
    const t = subject('DELETE_PENDING');
    Object.assign(t.work, {
      email_decision: 'NOT_ACCOUNTING',
      email_ai_state: 'RESULT_SAVED',
      email_result_json: {
        intakeDecision: 'not_accounting',
        invoices: [],
        rawResponse: '{"decision":"not_accounting","invoices":[]}',
      },
    });
    t.store.transaction = async () => {
      throw new Error('DB unavailable');
    };
    await t.worker.deleteOne(t.work, 'token', t.business);
    expect(t.work.email_work_state).toBe('DELETE_RETRY');
    expect(t.drive.deleteIntakeFile).toHaveBeenCalledTimes(1);
  });
  it('queues an owned file already in processed for shared-result adoption',async()=>{const t=subject();t.drive.getIntakeFileMetadata.mockResolvedValue({parents:['processed']});await t.worker.runOne(t.work);expect(t.documents.queueEmailWork).toHaveBeenCalledWith(t.work,'token');expect(t.documents.extractEmailWork).not.toHaveBeenCalled();expect(t.work.email_work_state).toBe('AI_QUEUED');});
  it('blocks deletion if the file content changed after the negative AI decision', async () => {
    const t = subject('DELETE_PENDING');
    Object.assign(t.work, {
      email_decision: 'NOT_ACCOUNTING',
      email_ai_state: 'RESULT_SAVED',
      email_result_json: {
        intakeDecision: 'not_accounting',
        invoices: [],
        rawResponse: '{"decision":"not_accounting","invoices":[]}',
      },
    });
    t.drive.downloadFile.mockResolvedValue(
      Buffer.from('different synthetic content'),
    );
    await t.worker.deleteOne(t.work, 'token', t.business);
    expect(t.work.email_work_state).toBe('DELETE_BLOCKED');
    expect(t.work.email_error_code).toBe('CONTENT_CHANGED');
    expect(t.drive.deleteIntakeFile).not.toHaveBeenCalled();
  });
});


describe('preserved processing failure diagnostics',()=>{
 it('records the original queue error and stage before the fifth attempt is blocked',async()=>{
  const t=subject();t.work.email_attempts=4;
  const cause=Object.assign(new Error('secret SQL and document content'),{code:'ER_LOCK_DEADLOCK',errno:1213,sqlState:'40001'});
  t.documents.queueEmailWork.mockRejectedValue(Object.assign(new Error('wrapper'),{cause}));
  await t.worker.runOne(t.work);
  expect(t.store.recordWorkFailure).toHaveBeenCalledWith(t.work,'token',expect.objectContaining({stage:'queue_analysis',attempt:5,causes:expect.arrayContaining([expect.objectContaining({code:'ER_LOCK_DEADLOCK',sqlState:'40001'})])}));
  expect(t.work.email_work_state).toBe('WORK_BLOCKED');expect(t.documents.extractEmailWork).not.toHaveBeenCalled();
 });
 it('distinguishes metadata failure from queue handoff failure',async()=>{
  const t=subject();t.drive.getIntakeFileMetadata.mockRejectedValue(Object.assign(new Error('private URL'),{code:'ETIMEDOUT'}));
  await t.worker.runOne(t.work);
  expect(t.store.recordWorkFailure).toHaveBeenCalledWith(t.work,'token',expect.objectContaining({stage:'read_analysis_file'}));
  expect(t.documents.queueEmailWork).not.toHaveBeenCalled();
 });
 it('preserves the real deletion HTTP failure and retry policy',async()=>{
  const t=subject('DELETE_PENDING');Object.assign(t.work,{email_decision:'NOT_ACCOUNTING',email_ai_state:'RESULT_SAVED',email_result_json:{intakeDecision:'not_accounting',invoices:[],rawResponse:'{"decision":"not_accounting","invoices":[]}'}});
  t.drive.deleteIntakeFile.mockRejectedValue({name:'GaxiosError',response:{status:403,data:{error:{errors:[{reason:'insufficientFilePermissions'}]}}},message:'secret bearer token'});
  await t.worker.runOne(t.work);
  expect(t.store.recordWorkFailure).toHaveBeenCalledWith(t.work,'token',expect.objectContaining({stage:'delete_drive_file',causes:expect.arrayContaining([expect.objectContaining({httpStatus:403,providerReason:'insufficientFilePermissions'})])}));
  expect(t.work.email_work_state).toBe('DELETE_RETRY');expect(t.work.email_error_code).toBe('DELETION_RETRY');
 });
 it('records failure even if diagnostic storage itself is unavailable',async()=>{
  const t=subject();const warn=jest.spyOn((t.worker as any).logger,'warn').mockImplementation(()=>{});
  t.documents.queueEmailWork.mockRejectedValue(new Error('Email lease changed'));t.store.recordWorkFailure.mockRejectedValue(Object.assign(new Error('private SQL'),{code:'ER_LOCK_WAIT_TIMEOUT'}));
  await t.worker.runOne(t.work);
  expect(warn.mock.calls.join()).toContain('email.work.failure_persistence_failed');expect(warn.mock.calls.join()).toContain('ER_LOCK_WAIT_TIMEOUT');expect(t.work.email_attempts).toBe(1);warn.mockRestore();
 });
 it('keeps diagnostics when successful deletion scrubs source metadata',async()=>{
  const t=subject('DELETE_PENDING');Object.assign(t.work,{email_decision:'NOT_ACCOUNTING',email_ai_state:'RESULT_SAVED',email_result_json:{intakeDecision:'not_accounting',invoices:[],rawResponse:'{"decision":"not_accounting","invoices":[]}'}});
  await t.worker.deleteOne(t.work,'token',t.business);
  const update=t.store.query.mock.calls.find(([sql])=>sql.startsWith('UPDATE email_import_items'));
  expect(update[0]).toContain('processingFailureHistory');expect(update[0]).not.toContain('SET source_metadata_json=NULL');expect(t.work.email_work_state).toBe('DELETED');
 });
});

describe('independent diagnostic fallback',()=>{
 it('writes the original failure and failed persistence to the audit independently',async()=>{
  const t=subject();(writeEmailWorkAudit as jest.Mock).mockClear();t.documents.queueEmailWork.mockRejectedValue(Object.assign(new Error('private payload'),{code:'ETIMEDOUT'}));t.store.recordWorkFailure.mockRejectedValue(Object.assign(new Error('Diagnostic source or lease missing'),{code:'WORK_DIAGNOSTIC_NOT_SAVED'}));
  await t.worker.runOne(t.work);const events=(writeEmailWorkAudit as jest.Mock).mock.calls.map(([r])=>r);
  expect(events).toEqual(expect.arrayContaining([expect.objectContaining({event:'email.work.failure',stage:'queue_analysis',pid:process.pid}),expect.objectContaining({event:'email.work.failure_persistence_failed'})]));expect(JSON.stringify(events)).toContain('ETIMEDOUT');expect(JSON.stringify(events)).not.toContain('private payload');
 });
 it('emits a startup fingerprint so the loaded worker version is observable',async()=>{
  const t=subject();(writeEmailWorkAudit as jest.Mock).mockClear();await t.worker.onModuleInit();expect(writeEmailWorkAudit).toHaveBeenCalledWith(expect.objectContaining({event:'email.work.runtime',pid:process.pid,workerHash:expect.stringMatching(/^[a-f0-9]{16}$/)}));
 });
});

it('captures cleanup exceptions escaping runOne instead of logging a generic warning',async()=>{
 const t=subject();t.store.dueWork=async()=>[t.work];(writeEmailWorkAudit as jest.Mock).mockClear();
 jest.spyOn(t.worker,'runOne').mockRejectedValue(new (require('./email-work-failure').EmailWorkStageError)('refresh_run_summary',Object.assign(new Error('private SQL'),{code:'ER_LOCK_WAIT_TIMEOUT'})));
 await t.worker.tick();expect(writeEmailWorkAudit).toHaveBeenCalledWith(expect.objectContaining({event:'email.work.failure',stage:'refresh_run_summary',causes:expect.arrayContaining([expect.objectContaining({code:'ER_LOCK_WAIT_TIMEOUT'})])}));
});
it('still attempts DB persistence if the local audit disk fails',async()=>{
 const t=subject();(writeEmailWorkAudit as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('private path'),{code:'EACCES'}));t.documents.queueEmailWork.mockRejectedValue(new Error('Email lease changed'));
 await t.worker.runOne(t.work);expect(t.store.recordWorkFailure).toHaveBeenCalled();expect(t.work.email_attempts).toBe(1);
});

it('persists the precise lease-cleanup error to the independent audit',async()=>{
 const t=subject();t.store.dueWork=async()=>[t.work];(writeEmailWorkAudit as jest.Mock).mockClear();
 const original=t.store.query.getMockImplementation();t.store.query.mockImplementation(async(sql:string,...args:any[])=>{if(sql.startsWith('UPDATE imported_documents SET email_lease_token=NULL'))throw Object.assign(new Error('private SQL'),{code:'ECONNRESET'});return original(sql,...args)});
 await t.worker.tick();expect(writeEmailWorkAudit).toHaveBeenCalledWith(expect.objectContaining({event:'email.work.failure',stage:'release_work_lease',causes:expect.arrayContaining([expect.objectContaining({code:'ECONNRESET'})])}));
});

describe('temporary exclusive DEV processing ownership',()=>{
 const keys=['EMAIL_DEV_EXCLUSIVE_SCANNER','COMPOSIO_ENVIRONMENT','DISABLE_SYNCHRONIZE','NODE_ENV'];
 let saved:any;
 beforeEach(()=>{saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));Object.assign(process.env,{EMAIL_DEV_EXCLUSIVE_SCANNER:'true',COMPOSIO_ENVIRONMENT:'dev',DISABLE_SYNCHRONIZE:'true',NODE_ENV:'test'});});
 afterEach(()=>{for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}});
 it('retains both shared slots between ticks and releases them at shutdown',async()=>{
  const t=subject(),runners:any[]=[];t.store.dueWork=jest.fn(async()=>[]);
  t.store.db.createQueryRunner=()=>{const r={connect:jest.fn(),release:jest.fn(),query:jest.fn(async(sql:string)=>sql.includes('DATABASE()')?[{db:'keepintax-dev'}]:sql.includes('IS_USED_LOCK')?[{owned:'1'}]:[{acquired:'1'}])};runners.push(r);return r;};
  await t.worker.tick();await t.worker.tick();expect(runners).toHaveLength(2);
  for(const r of runners){expect(r.connect).toHaveBeenCalledTimes(1);expect(r.release).not.toHaveBeenCalled();expect(r.query.mock.calls.filter(([sql]:any)=>sql.includes('GET_LOCK'))).toHaveLength(1);}
  await t.worker.onModuleDestroy();for(const r of runners){expect(r.release).toHaveBeenCalledTimes(1);expect(r.query).toHaveBeenCalledWith('SELECT RELEASE_LOCK(?)',expect.any(Array));}
 });
 it('refuses exclusivity outside safe DEV settings before querying work',async()=>{const t=subject();t.store.dueWork=jest.fn(async()=>[]);process.env.NODE_ENV='production';await expect(t.worker.tick()).rejects.toThrow('safe DEV');expect(t.store.dueWork).not.toHaveBeenCalled();});
 it('rejects a different database and releases unretained connections',async()=>{const t=subject();t.store.dueWork=jest.fn(async()=>[]);const release=jest.fn().mockResolvedValue(undefined);t.store.db.createQueryRunner=()=>({connect:async()=>{},query:async()=>[{db:'other'}],release});await expect(t.worker.tick()).rejects.toThrow('keepintax-dev');expect(release).toHaveBeenCalledTimes(2);});
});

describe('immediate and parallel handoff (offline)', () => {
  it('prepares two files from one business concurrently without duplicate handoff during a cron race', async () => {
    const t = subject();
    const rows = Array.from({ length: 12 }, (_, i) => ({
      ...t.work,
      id: 300 + i,
    }));
    const live = new Map(rows.map((row) => [row.id, { ...row }]));
    t.store.dueWork = jest.fn(async (id?: number, owner?: string) =>
      [...live.values()]
        .filter(
          (row) =>
            (id === undefined ||
              (row.id === id && row.firebase_id === owner)) &&
            row.email_work_state === 'READY',
        )
        .map((row) => ({ ...row })),
    );
    t.store.claimWork.mockImplementation(async (work) => {
      const row = live.get(work.id);
      if (
        row.email_work_state !== work.email_work_state ||
        row.email_lease_token
      )
        return null;
      row.email_lease_token = 'lease-' + work.id;
      return row.email_lease_token;
    });
    let active = 0,
      peak = 0;
    t.documents.queueEmailWork.mockImplementation(async (work) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setImmediate(resolve));
      live.get(work.id).email_work_state = 'AI_QUEUED';
      work.email_work_state = 'AI_QUEUED';
      active--;
    });
    await Promise.all([
      t.worker.tick(),
      ...rows.flatMap((row) => [
        t.worker.handoff(row.id, 'owner'),
        t.worker.handoff(row.id, 'owner'),
      ]),
    ]);
    expect(peak).toBe(2);
    expect(t.documents.queueEmailWork).toHaveBeenCalledTimes(12);
    expect(
      new Set(t.documents.queueEmailWork.mock.calls.map(([row]) => row.id))
        .size,
    ).toBe(12);
    expect(t.documents.extractEmailWork).not.toHaveBeenCalled();
    expect(
      [...live.values()].every((row) => row.email_work_state === 'AI_QUEUED'),
    ).toBe(true);
    const acquired = t.store.query.mock.calls.filter(([sql]) =>
      sql.includes('GET_LOCK'),
    );
    expect(
      acquired.some(([, args]) =>
        String(args?.[0]).startsWith('email-prepare:'),
      ),
    ).toBe(true);
  });
  it('immediately queues only the exact owned ready document and leaves terminal rows untouched', async () => {
    const t = subject();
    t.store.dueWork = jest
      .fn()
      .mockResolvedValue([{ ...t.work, firebase_id: 'other' }]);
    await t.worker.handoff(t.work.id, 'owner');
    expect(t.documents.queueEmailWork).not.toHaveBeenCalled();
    t.store.dueWork.mockResolvedValue([
      { ...t.work, email_work_state: 'PASSWORD_REQUIRED' },
    ]);
    await t.worker.handoff(t.work.id, 'owner');
    expect(t.documents.queueEmailWork).not.toHaveBeenCalled();
    t.store.dueWork.mockResolvedValue([t.work]);
    await t.worker.handoff(t.work.id, 'owner');
    expect(t.documents.queueEmailWork).toHaveBeenCalledTimes(1);
    expect(t.store.dueWork).toHaveBeenLastCalledWith(t.work.id, 'owner');
  });
  it('leaves work durable when another instance owns the processing slots', async () => {
    const t = subject();
    t.store.query.mockImplementation(async (sql: string) =>
      sql.includes('GET_LOCK') ? [{ acquired: 0 }] : [],
    );
    t.store.dueWork = jest.fn();
    await t.worker.handoff(t.work.id, 'owner');
    expect(t.store.dueWork).not.toHaveBeenCalled();
    expect(t.documents.queueEmailWork).not.toHaveBeenCalled();
    expect((t.worker as any).busySlots.size).toBe(0);
  });
  it('retains business serialization for result routing', async () => {
    const t = subject('RESULT_SAVED');
    t.work.email_result_json = { invoices: [], intakeDecision: 'uncertain' };
    await t.worker.runOne(t.work);
    const lock = t.store.query.mock.calls.find(([sql]) =>
      sql.includes('GET_LOCK'),
    );
    expect(String((lock as any)[1][0])).toMatch(/^inbox-ocr:/);
  });
});

it('drains same-business saved results serially instead of skipping them during parallel preparation', async () => {
  const t = subject('RESULT_SAVED');
  const rows = Array.from({ length: 8 }, (_, i) => ({
    ...t.work,
    id: 800 + i,
  }));
  t.store.dueWork = jest.fn().mockResolvedValue(rows);
  let active = 0,
    peak = 0;
  const seen: number[] = [];
  jest.spyOn(t.worker, 'runOne').mockImplementation(async (work) => {
    active++;
    peak = Math.max(peak, active);
    seen.push(work.id);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
  });
  await t.worker.tick();
  expect(seen).toHaveLength(8);
  expect(peak).toBe(1);
});
