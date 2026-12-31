import { createHash } from 'crypto';
import { DocumentRetryService } from './document-retry.service';
import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
function fixture() {
  const work: any = {
    id: 1,
    firebase_id: 'owner',
    business_number: 'business',
    drive_file_id: 'file',
    content_hash: 'hash',
    email_run_id: 'run',
    email_work_state: 'WORK_BLOCKED',
    email_ai_state: 'NOT_SENT',
  };
  const jobs: any[] = [],
    claims: any[] = [];
  let held = false;
  const runners: any[] = [];
  const execute = jest.fn(async (sql: string, p: any[]) => {
    if (sql.includes('GET_LOCK')) {
      const acquired = held ? 0 : 1;
      held = true;
      return [{ acquired }];
    }
    if (sql.includes('RELEASE_LOCK')) {
      held = false;
      return [];
    }
    if (sql.includes('FROM imported_documents WHERE')) return [work];
    if (sql.startsWith('SELECT * FROM email_import_runs'))
      return [{ id: 'run', firebase_id: 'owner', worker_scope: 'local' }];
    if (sql.includes('FROM document_processing_jobs')) return jobs;
    if (
      sql.startsWith('SELECT e.*') ||
      sql.startsWith('SELECT * FROM extracted_document')
    )
      return claims;
    if (sql.startsWith('UPDATE email_import_runs')) return { affectedRows: 1 };
    if (sql.startsWith('UPDATE extracted_document')) return { affectedRows: 1 };
    if (sql.startsWith('SELECT `index`')) return [{ index: 7 }];
    if (sql.startsWith('INSERT INTO extracted_document'))
      return { insertId: 8 };
    if (sql.startsWith('UPDATE imported_documents')) {
      work.email_work_state = sql.includes('email_work_state=?')
        ? p[0]
        : 'MOVE_PROCESSED';
      return { affectedRows: 1 };
    }
    if (sql.startsWith('UPDATE document_processing_jobs')) {
      jobs[0].state = p[0];
      return { affectedRows: 1 };
    }
    throw Error('Unexpected SQL ' + sql);
  });
  const db: any = {
    query: jest.fn(async (sql: string, p: any[]) => {
      if (sql.startsWith('SELECT * FROM business'))
        return p[0] === 'owner' && p[1] === 'business'
          ? [
              {
                drive_inbox_folder_id: 'inbox',
                drive_processed_folder_id: 'processed',
              },
            ]
          : [];
      if (sql.startsWith('SELECT * FROM email_import_runs'))
        return [{ id: 'run' }];
      if (sql.startsWith('SELECT id FROM user_integrations'))
        return p[0] === 17 && p[1] === 'owner' ? [{ id: 17 }] : [];
      if (sql.startsWith('SELECT DISTINCT'))
        return [{ id: 1, drive_file_id: 'file', business_number: 'business' }];
      throw Error('Unexpected SQL ' + sql);
    }),
    createQueryRunner: () => {
      const x: any = {
        isTransactionActive: false,
        connect: jest.fn(),
        query: execute,
        manager: { query: execute },
        startTransaction: jest.fn(async () => {
          x.isTransactionActive = true;
        }),
        commitTransaction: jest.fn(async () => {
          x.isTransactionActive = false;
        }),
        rollbackTransaction: jest.fn(async () => {
          x.isTransactionActive = false;
        }),
        release: jest.fn(),
      };
      runners.push(x);
      return x;
    },
  };
  const drive: any = {
    downloadFile: jest.fn(async () => Buffer.from('retained-document')),
    getIntakeFileMetadata: jest.fn(async () => ({
      parents: ['inbox'],
      md5Checksum: 'md5',
    })),
  };
  const store: any = { refreshRun: jest.fn() },
    routing: any = { assertImportedAllowed: jest.fn() };
  return {
    service: new DocumentRetryService(db, drive, store, routing),
    work,
    jobs,
    claims,
    db,
    drive,
    store,
    routing,
    execute,
    runners,
  };
}
describe('scoped and serialized retry requests', () => {
  const original = process.env;
  beforeEach(() => {
    process.env = {
      ...original,
      ANTHROPIC_API_KEY: 'synthetic',
      DOCUMENT_AI_PROVIDER: 'anthropic', DOCUMENT_AI_ANTHROPIC_MODEL: 'claude-test', DOCUMENT_AI_ANTHROPIC_HEADROOM_PERCENT: '0', DOCUMENT_AI_ANTHROPIC_LIMIT_GROUP: 'test',
                  DOCUMENT_AI_MAX_CONCURRENCY: '2',
      DOCUMENT_AI_ANTHROPIC_RPM: '2',
      DOCUMENT_AI_ANTHROPIC_ITPM: '1000',
      DOCUMENT_AI_ANTHROPIC_OTPM: '1000',
      DOCUMENT_AI_ANTHROPIC_PDF_PAGE_TOKENS: '20',
      DOCUMENT_AI_ANTHROPIC_IMAGE_TOKENS: '20',
      DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS: '20',
    };
    delete process.env.EMAIL_WORKER_SCOPE;
  });
  afterEach(() => {
    process.env = original;
  });
  function useOpenAi() {
    delete process.env.ANTHROPIC_API_KEY;
    Object.assign(process.env, {
      DOCUMENT_AI_OPENAI_ONLY:'true', DOCUMENT_AI_PROVIDER:'openai', OPENAI_API_KEY:'synthetic',
      DOCUMENT_AI_OPENAI_MODEL:'gpt-test', DOCUMENT_AI_OPENAI_LIMIT_GROUP:'test-openai',
      DOCUMENT_AI_OPENAI_PDF_PAGE_TOKENS:'20', DOCUMENT_AI_OPENAI_IMAGE_TOKENS:'20',
      DOCUMENT_AI_OPENAI_MAX_OUTPUT_TOKENS:'20',
      OPENAI_QUOTA_PROFILES:JSON.stringify([{group:'test-openai',models:['gpt-test'],rpm:10,tpm:2000,
        ipm:10,headroomPercent:0,tokenRule:'max_input_output'}]),
    });
  }
  function failedDocument(){
    useOpenAi();
    const f=fixture();
    f.work.email_work_state='LEGACY';
    f.claims.push({id:9,status:'error',drive_file_md5:'md5'});
    f.jobs.push({id:'job',state:'BLOCKED',drive_file_id:'file',purpose:'DOCUMENT',mime_type:'application/pdf',content_hash:'hash',
      claim_id:9,error_code:'INVALID_AI_RESPONSE',provider:'openai',model:'gpt-test',capacity_key:'test-openai',
      result_json:{invoices:null,technicalCode:'DOCUMENT_ANALYSIS_UNCERTAIN',decisionReason:'unreadable'}});
    return f;
  }
  it('requires explicit fresh consent and archives the previous saved outcome',async()=>{
    const f=failedDocument();
    expect((await f.service.retryFiles('owner','business',['file'])).retried).toBe(0);
    expect((await f.service.retryFiles('owner','business',['file'],true)).retried).toBe(1);
    expect(f.execute.mock.calls.find(([sql])=>sql.includes('$.previousResult'))?.[1][0]).toBe('true');
    await expect(f.service.retryFiles('owner','business',['file','two'],true)).rejects.toBeInstanceOf(BadRequestException);
  });
  it.each([{context_json:{freshAnalysis:true}},{state:'UNKNOWN'},{claim_id:11},{live_lease:1},
    {result_json:{invoices:null,technicalCode:'AI_UNKNOWN_OUTCOME'}}])('blocks unsafe fresh retry %j',async change=>{
    const f=failedDocument();
    Object.assign(f.jobs[0],change);
    expect((await f.service.retryFiles('owner','business',['file'],true)).retried).toBe(0);
    expect(f.execute.mock.calls.some(([sql])=>sql.startsWith('UPDATE'))).toBe(false);
  });
  it('retries with only OpenAI credentials and a matching frozen job',async()=>{
    useOpenAi();
    const f=fixture();
    f.jobs.push({id:'job',state:'BLOCKED',drive_file_id:'file',purpose:'GMAIL',context_json:{importId:1},
      provider:'openai',model:'gpt-test',capacity_key:'test-openai'});
    expect((await f.service.retryFiles('owner','business',['file'])).retried).toBe(1);
  });
  it('never substitutes a legacy key for missing OpenAI credentials',async()=>{
    useOpenAi();
    delete process.env.OPENAI_API_KEY;
    process.env.ANTHROPIC_API_KEY='synthetic';
    const f=fixture();
    await expect(f.service.retryFiles('owner','business',['file'])).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(f.execute.mock.calls.some(([sql])=>sql.startsWith('UPDATE'))).toBe(false);
  });
  it('does not silently migrate legacy jobs to a different provider',async()=>{
    useOpenAi();
    const f=fixture();
    f.jobs.push({id:'job',state:'BLOCKED',drive_file_id:'file',purpose:'GMAIL',context_json:{importId:1},
      provider:'anthropic',model:'claude-test',capacity_key:'test'});
    expect((await f.service.retryFiles('owner','business',['file'])).results[0].status).toBe('CONFIGURATION_MISMATCH');
  });
  it.each([
    ['NOT_SENT', [], [], true],
    ['UNKNOWN', [], [], false],
    ['NOT_SENT', [{source_id:1,drive_file_id:'file',live_lease:'1'}], [], false],
    ['NOT_SENT', [], [{source_id:1,status:'approved'}], false],
  ])('checks mailbox eligibility without starting work (%s, %j, %j)', async (state, jobs, claims, expected) => {
    const f=fixture();
    const query=jest.fn().mockResolvedValueOnce([{...f.work,email_ai_state:state}])
      .mockResolvedValueOnce(jobs).mockResolvedValueOnce(claims);
    f.db.query=query;
    expect(await f.service.canRetryMailbox('owner',17)).toBe(expected);
    expect(query.mock.calls[0][1]).toEqual(['owner',17]);
    expect(query.mock.calls[0][0]).toContain("email_work_state='WORK_BLOCKED'");
    expect(query.mock.calls.every(([sql])=>sql.startsWith('SELECT'))).toBe(true);
    expect(f.drive.getIntakeFileMetadata).not.toHaveBeenCalled();
  });
  it('preserves publication for terminal legacy runs in the successful retry transaction',async()=>{
    const f=fixture();await f.service.retryFiles('owner','business',['file']);
    const writes=f.execute.mock.calls.filter(([sql])=>sql.startsWith('UPDATE email_import_runs'));
    expect(writes).toHaveLength(1);expect(writes[0][0]).toContain('COALESCE(processing_finished_at');
    expect(writes[0][0]).toContain('d.id<>?');expect(writes[0][0]).toContain("r.scan_state='DONE'");expect(writes[0][1]).toEqual(['run','owner',1]);
    expect(f.runners[0].commitTransaction).toHaveBeenCalled();
  });
  it('rejects missing capacity before any release', async () => {
    const f = fixture();
    delete process.env.DOCUMENT_AI_ANTHROPIC_RPM;
    await expect(
      f.service.retryFiles('owner', 'business', ['file']),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(f.runners[0].rollbackTransaction).toHaveBeenCalled();
    expect(f.execute.mock.calls.some(([sql]) => sql.startsWith('UPDATE'))).toBe(
      false,
    );
  });
  it('requeues an inactive string-zero lease through the actual service guards',async()=>{
    const f=fixture();f.work.live_lease='0';
    expect((await f.service.retryFiles('owner','business',['file'])).results[0].status).toBe('REQUEUED');
    expect(f.runners[0].commitTransaction).toHaveBeenCalled();
  });
  it('allows manual review of an inactive string-zero lease',async()=>{
    const f=fixture();f.work.live_lease='0';f.work.content_hash=createHash('sha256').update('retained-document').digest('hex');
    expect(await f.service.prepareManualReview('owner','business','file')).toEqual({documentId:8});
  });
  it('checks business ownership', async () => {
    const f = fixture();
    await expect(
      f.service.retryFiles('other', 'business', ['file']),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(f.runners).toHaveLength(0);
  });
  it.each(
    [[], Array(101).fill('file'), ['invalid / id'], [7]].map((files) => ({
      files,
    })),
  )('validates bounded selections $files', async ({ files }) => {
    await expect(
      fixture().service.retryFiles('owner', 'business', files),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('deduplicates selections and repeated clicks', async () => {
    const f = fixture();
    expect(
      (await f.service.retryFiles('owner', 'business', ['file', 'file']))
        .retried,
    ).toBe(1);
    expect(
      f.execute.mock.calls.find(([sql]) =>
        sql.startsWith('UPDATE imported_documents'),
      )?.[1],
    ).toEqual(['READY', null, 1, 'owner', 'business']);
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).retried,
    ).toBe(0);
  });
  it('safe manual retry gives a new durable epoch and dispatches after commit',async()=>{
    const f=fixture();f.jobs.push({id:'job',state:'BLOCKED',drive_file_id:'file',purpose:'GMAIL',context_json:{importId:1},provider:'anthropic',model:'claude-test',capacity_key:'test'});
    const dispatch=jest.fn(async()=>{expect(f.runners[0].commitTransaction).toHaveBeenCalled();expect(f.runners[0].isTransactionActive).toBe(false);return false;});Object.assign(f.service,{analysisQueue:{dispatch}});
    expect((await f.service.retryFiles('owner','business',['file'])).results[0].status).toBe('REQUEUED');expect(dispatch).toHaveBeenCalledWith('job');
    expect(f.execute.mock.calls.find(([sql])=>sql.startsWith('UPDATE document_processing_jobs'))[0]).toContain("'$.taskEpoch',UUID()");
  });
  it('commits and refreshes run status', async () => {
    const f = fixture();
    await f.service.retryFiles('owner', 'business', ['file']);
    expect(f.runners[0].commitTransaction).toHaveBeenCalled();
    expect(f.store.refreshRun).toHaveBeenCalled();
    expect(f.runners[0].release).toHaveBeenCalled();
  });
  it.each(['UNKNOWN','COMPLETING'])('holds expired %s with no result', async (state) => {
    const f = fixture();
    f.jobs.push({
      id: 'job',
      state,
      drive_file_id: 'file',
      purpose: 'GMAIL',
      context_json: { importId: 1 },
      provider: 'anthropic',
      model: 'claude-test',
      capacity_key: 'test',
    });
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('UNKNOWN_OUTCOME');
    expect(f.drive.getIntakeFileMetadata).not.toHaveBeenCalled();
    expect(f.jobs[0].state).toBe(state);
    expect(f.runners[0].commitTransaction).not.toHaveBeenCalled();
  });
  it('does not mutate another file identity with matching content', async () => {
    const f = fixture();
    f.jobs.push({ state: 'BLOCKED', drive_file_id: 'other' });
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('NOT_RETRYABLE');
  });
  it('rejects a Drive file outside the business', async () => {
    const f = fixture();
    f.drive.getIntakeFileMetadata.mockResolvedValue({ parents: ['foreign'] });
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('FILE_UNAVAILABLE');
    expect(f.runners[0].commitTransaction).not.toHaveBeenCalled();
  });
  it('verifies checksum before adopting a saved extraction', async () => {
    const f = fixture();
    f.claims.push({
      id: 3,
      status: 'pending_review',
      raw_response: 'saved',
      drive_file_md5: 'different',
    });
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('CONTENT_CHANGED');
  });
  it('adopts review output without modifying extracted fields or creating AI jobs', async () => {
    const f = fixture();
    f.claims.push({
      id: 3,
      status: 'pending_review',
      raw_response: 'saved',
      drive_file_md5: 'md5',
    });
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('EXISTING_RESULT');
    expect(
      f.execute.mock.calls.some(
        ([sql]) =>
          sql.startsWith('INSERT') ||
          sql.startsWith('UPDATE extracted_document'),
      ),
    ).toBe(false);
  });
  it('resumes persistence with the same job and paid attempt', async () => {
    const f = fixture();
    f.jobs.push({
      id: 'job',
      purpose: 'GMAIL',
      context_json: { importId: 1 },
      provider: 'anthropic',
      model: 'claude-test',
      capacity_key: 'test',
      state: 'RESULT_SAVED',
      drive_file_id: 'file',
      attempt_id: 'paid',
      result_json: { invoices: [] },
    });
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('RESUMED');
    expect(f.jobs[0].attempt_id).toBe('paid');
  });
  it('does not adopt another worker scope', async () => {
    process.env.EMAIL_WORKER_SCOPE = 'test';
    process.env.NODE_ENV = 'test';
    process.env.COMPOSIO_ENVIRONMENT = 'dev';
    const f = fixture();
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('OTHER_WORKER');
  });
  it('applies current sender rules before release', async () => {
    const f = fixture();
    f.routing.assertImportedAllowed.mockRejectedValue(Error('blocked'));
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('FAILED');
    expect(f.drive.getIntakeFileMetadata).not.toHaveBeenCalled();
  });
  it('serializes concurrent retries', async () => {
    const f = fixture();
    let resume: any;
    f.drive.getIntakeFileMetadata.mockImplementation(
      () =>
        new Promise((resolve) => {
          resume = resolve;
        }),
    );
    const first = f.service.retryFiles('owner', 'business', ['file']);
    while (!resume) await Promise.resolve();
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('BUSY');
    resume({ parents: ['inbox'] });
    expect((await first).retried).toBe(1);
    expect(
      f.execute.mock.calls.filter(([sql]) =>
        sql.startsWith('UPDATE imported_documents'),
      ),
    ).toHaveLength(1);
  });
  it('does not migrate a frozen quota/model during retry', async () => {
    const f = fixture();
    f.jobs.push({
      id: 'j',
      drive_file_id: 'file',
      state: 'BLOCKED',
      purpose: 'GMAIL',
      provider: 'anthropic',
      model: 'other-model',
      capacity_key: 'other',
    });
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('CONFIGURATION_MISMATCH');
    expect(f.execute.mock.calls.some(([sql]) => sql.startsWith('UPDATE'))).toBe(
      false,
    );
  });
  it('does not cross from an imported file into another analysis purpose', async () => {
    const f = fixture();
    f.jobs.push({
      id: 'j',
      drive_file_id: 'file',
      state: 'BLOCKED',
      purpose: 'DOCUMENT',
      provider: 'anthropic',
      model: 'claude-test',
      capacity_key: 'test',
    });
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('NOT_RETRYABLE');
  });
  it('rolls back and releases the lock if a persistence update fails', async () => {
    const f = fixture();
    const original = f.execute.getMockImplementation()!;
    f.execute.mockImplementation(async (sql: string, p: any[]) => {
      if (sql.startsWith('UPDATE imported_documents'))
        throw Error('storage failure');
      return original(sql, p);
    });
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('FAILED');
    expect(f.runners[0].rollbackTransaction).toHaveBeenCalled();
    expect(f.runners[0].commitTransaction).not.toHaveBeenCalled();
    expect(f.runners[0].release).toHaveBeenCalled();
  });

  it('opens a retained over-limit file for manual approval without AI or deletion', async () => {
    const f = fixture();
    f.work.email_work_state = 'BLOCKED_LIMIT';
    f.work.content_hash = createHash('sha256')
      .update('retained-document')
      .digest('hex');
    expect(
      await f.service.prepareManualReview('owner', 'business', 'file'),
    ).toEqual({ documentId: 8 });
    const writes = f.execute.mock.calls.filter(
      ([sql]) => sql.startsWith('INSERT') || sql.startsWith('UPDATE'),
    );
    expect(
      writes.some(([sql]) => sql.includes("'pending_review','UNIDENTIFIED'")),
    ).toBe(true);
    expect(
      writes.some(([sql]) =>
        sql.includes("email_work_state='AWAITING_APPROVAL'"),
      ),
    ).toBe(true);
    expect(writes.some(([sql]) => /DELETE|expense|journal/i.test(sql))).toBe(
      false,
    );
    expect(f.runners[0].commitTransaction).toHaveBeenCalled();
  });
  it('does not turn active analysis into manual approval', async () => {
    const f = fixture();
    f.jobs.push({ state: 'IN_FLIGHT' });
    await expect(
      f.service.prepareManualReview('owner', 'business', 'file'),
    ).rejects.toThrow('being processed');
    expect(f.drive.downloadFile).not.toHaveBeenCalled();
    expect(f.runners[0].rollbackTransaction).toHaveBeenCalled();
  });
  it('preserves a file whose bytes changed before manual review', async () => {
    const f = fixture();
    await expect(
      f.service.prepareManualReview('owner', 'business', 'file'),
    ).rejects.toThrow('content changed');
    expect(
      f.execute.mock.calls.some(
        ([sql]) => sql.startsWith('INSERT') || sql.startsWith('UPDATE'),
      ),
    ).toBe(false);
  });
  it('reuses a saved job without provider credentials', async () => {
    const f = fixture();
    delete process.env.ANTHROPIC_API_KEY;
    f.jobs.push({
      id: 'job',
      purpose: 'GMAIL',
      context_json: { importId: 1 },
      provider: 'anthropic',
      model: 'claude-test',
      capacity_key: 'test',
      state: 'COMPLETED',
      drive_file_id: 'file',
      result_json: { invoices: [] },
    });
    expect(
      (await f.service.retryFiles('owner', 'business', ['file'])).results[0]
        .status,
    ).toBe('RESUMED');
  });
  it('scopes mailbox-wide retry to the owned account', async () => {
    const f = fixture();
    const batch = jest
      .spyOn(f.service as any, 'retryBatch')
      .mockResolvedValue({ results: [], retried: 0, skipped: 0 });
    await f.service.retryMailbox('owner', 17);
    expect(
      f.db.query.mock.calls.find(([sql]) =>
        sql.startsWith('SELECT DISTINCT'),
      )?.[1],
    ).toEqual(['owner', 17, 0]);
    expect(batch).toHaveBeenCalledWith('owner', [
      { fileId: 'file', business: 'business' },
    ]);
    await expect(f.service.retryMailbox('other', 17)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('read-only retry progress outcomes',()=>{
 const owner='owner',business='business';
 function reader(row:any){const query=jest.fn(async(sql:string)=>sql.startsWith('SELECT * FROM business')?[{}]:row?[row]:[]);return {query,service:new DocumentRetryService({query} as any,{} as any,{} as any,{} as any)};}
 it.each([
  ['READY',null,'RUNNING'],['AI_QUEUED',null,'RUNNING'],['RESULT_SAVED','NOT_ACCOUNTING','RUNNING'],
  ['DELETED','NOT_ACCOUNTING','NOT_ACCOUNTING'],['DELETED',null,'UNAVAILABLE'],
  ['AWAITING_APPROVAL',null,'AWAITING_APPROVAL'],['WORK_BLOCKED',null,'FAILED'],['DELETE_UNCONFIRMED',null,'CLEANUP_FAILED'],
  ['PASSWORD_REQUIRED',null,'PASSWORD_REQUIRED'],['BLOCKED_INVALID',null,'INVALID_FILE'],['BLOCKED_LIMIT',null,'LIMIT_EXCEEDED'],
 ])('reports %s without interpreting a missing archive row as success',async(state,decision,outcome)=>{const t=reader({email_work_state:state,email_decision:decision});expect(await t.service.retryStatuses(owner,business,[{importId:7}])).toEqual([{tracking:{importId:7},outcome}]);expect(t.query).toHaveBeenLastCalledWith(expect.stringContaining('firebase_id=? AND business_number=?'),[7,owner,business]);expect(t.query.mock.calls.every(([sql])=>sql.startsWith('SELECT'))).toBe(true);});
 it('does not disclose foreign or missing records',async()=>{const t=reader(null);expect((await t.service.retryStatuses(owner,business,[{importId:7}]))[0].outcome).toBe('UNAVAILABLE');});
 it('supports stable standalone job IDs with owner and business fences',async()=>{const t=reader({state:'COMPLETED'}),id='12345678-1234-1234-1234-123456789012';expect((await t.service.retryStatuses(owner,business,[{jobId:id}]))[0].outcome).toBe('COMPLETED');expect(t.query).toHaveBeenLastCalledWith(expect.stringContaining("purpose<>'FORM_FILL'"),[id,owner,business]);});
 it.each([[],[{importId:-1}],[{importId:1,jobId:'id'}],[{jobId:'invalid'}],Array(101).fill({importId:1})].map(batch=>[batch]))('rejects invalid identity batches',async batch=>{const t=reader(null);await expect(t.service.retryStatuses(owner,business,batch)).rejects.toBeInstanceOf(BadRequestException);expect(t.query).not.toHaveBeenCalled();});
});

describe('isolated manual drafts', () => {
  const invoice = { document_type:'invoice', supplier:'Sample', supplier_id:'001', invoice_number:'A1',
    amount:118, vat:18, currency:null, date:'2026-06-01', recipient_email:'private@example.org' };
  function pending(invoices=[invoice],code='DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED') {
    const f=fixture();
    f.work.email_work_state='LEGACY';
    f.work.content_hash=createHash('sha256').update('retained-document').digest('hex');
    f.claims.push({id:8,user_id:7,business_number:'business',status:'error'});
    f.jobs.push({claim_id:8,content_hash:f.work.content_hash,purpose:'DOCUMENT',state:'BLOCKED',
      error_code:'INVALID_AI_RESPONSE',result_json:JSON.stringify({invoices:null,technicalCode:code,
        rawResponse:JSON.stringify({decision:'accounting',invoices})})});
    return f;
  }
  it('retains editable fields without creating matching candidates or posting',async()=>{
    const f=pending();
    const result=await f.service.prepareManualReview('owner','business','file');
    expect(result.draft).toMatchObject({documentId:8,supplier:'Sample',supplierId:'001',invoiceNumber:'A1',
      currency:null,date:'2026-06-01',amount:118,documentVatAmount:18});
    expect(JSON.stringify(result)).not.toMatch(/private|technicalCode|rawResponse/);
    const writes=f.execute.mock.calls.filter(([sql])=>/^(INSERT|UPDATE)/.test(sql));
    expect(writes.some(([sql])=>/result_json|amount=|supplier=|transaction|expense|journal/i.test(sql))).toBe(false);
    expect(writes.find(([sql])=>sql.startsWith('UPDATE extracted_document'))?.[1]).toEqual([1,8,7,'business']);
  });
  it('reopens a retained draft while withholding disputed totals',async()=>{
    const f=pending([invoice],'DOCUMENT_ANALYSIS_RATE_MISMATCH');
    f.claims[0].status='pending_review';
    f.jobs[0].error_code='MANUAL_REVIEW';
    expect((await f.service.prepareManualReview('owner','business','file')).draft)
      .toMatchObject({amount:null,documentVatAmount:null,supplier:'Sample'});
  });
  it('does not mix invoices or seed another claim',async()=>{
    const f=pending([invoice,invoice]);
    expect((await f.service.prepareManualReview('owner','business','file')).draft).toBeUndefined();
    const other=pending();
    other.jobs[0].claim_id=2;
    expect((await other.service.prepareManualReview('owner','business','file')).draft).toBeUndefined();
  });
});
