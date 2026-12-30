import { EmailIntakeStore, MailboxBusyError } from './email-intake.store';
import { EmailIntakeStorage } from './email-intake.storage';
describe('durable intake persistence boundaries (offline)', () => {
  it('rechecks the mailbox under lock before starting a planned onboarding range',async()=>{
    const query=jest.fn().mockResolvedValueOnce([{id:7,status:'ACTIVE'}])
      .mockResolvedValueOnce([{id:'concurrent',query_text:'old'}]).mockResolvedValueOnce([]);
    const store=new EmailIntakeStore({transaction:async fn=>fn({query})} as any);
    await expect(store.createRun({owner:'owner',integrationId:7,business:'biz',type:'NIGHTLY',query:'new',requireNew:true}))
      .rejects.toBeInstanceOf(MailboxBusyError);
    expect(query.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(query).toHaveBeenCalledTimes(3);
  });
  it('does not start an automatic gap after the owner stopped the previous scan',async()=>{
    const query=jest.fn().mockResolvedValueOnce([{id:7,status:'ACTIVE'}])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([{error_code:'USER_STOPPED'}]);
    const store=new EmailIntakeStore({transaction:async fn=>fn({query})} as any);
    await expect(store.createRun({owner:'owner',integrationId:7,business:'biz',type:'MANUAL',query:'gap',requireNew:true}))
      .rejects.toThrow('נעצר');
    expect(query).toHaveBeenCalledTimes(3);
  });
  it('only expands recent manual history for the requested onboarding mailbox',async()=>{
    const query=jest.fn().mockResolvedValue([]);
    const store=new EmailIntakeStore({query} as any);
    await store.runs('owner',7);
    await store.runs('owner');
    expect(query.mock.calls[0][0]).toContain('AND r.integration_id=?');
    expect(query.mock.calls[0][0]).toContain('INTERVAL 5 MINUTE');
    expect(query.mock.calls[0][1]).toEqual(['owner',7]);
    expect(query.mock.calls[1][0]).not.toContain('INTERVAL 5 MINUTE');
  });
  it('deduplicates the original source after business transfer without crossing mailbox or tenant boundaries',async()=>{
    const query=jest.fn(async(sql:string)=>{
      if(sql.includes('SELECT * FROM email_import_runs'))return [{lease_token:'token'}];
      if(sql.includes('SELECT i.imported_document_id'))return [{imported_document_id:99}];
      return {affectedRows:1};
    });
    const manager:any={query};const store=new EmailIntakeStore({transaction:async fn=>fn(manager)} as any);
    await store.recordParts({id:'new-run',firebase_id:'owner',business_number:'new-default',integration_id:17} as any,'token',{id:'message-item',message_id:'mail-1'} as any,[{path:'root.0',filename:'invoice.pdf',mimeType:'application/pdf'}]);
    const lookup=query.mock.calls.find(([sql])=>sql.includes('SELECT i.imported_document_id'));
    expect(lookup[0]).toContain('d.firebase_id=r.firebase_id');
    expect(lookup[0]).not.toContain('r.business_number=?');
    expect((lookup as any)[1]).toEqual(['owner',17,'mail-1','root.0']);
    const insert=query.mock.calls.find(([sql])=>sql.startsWith('INSERT IGNORE INTO email_import_items')) as any;
    expect(insert[1][4]).toBe('DUPLICATE');expect(insert[1][8]).toBe(99);
  });
  const old = process.env.GMAIL_DURABLE_INTAKE_ENABLED;
  beforeEach(() => {
    process.env.GMAIL_DURABLE_INTAKE_ENABLED = 'true';
  });
  afterEach(() => {
    if (old === undefined) delete process.env.GMAIL_DURABLE_INTAKE_ENABLED;
    else process.env.GMAIL_DURABLE_INTAKE_ENABLED = old;
  });
  it('rejects stale run leases before committing a page or item', async () => {
    const manager = {
      query: jest.fn().mockResolvedValue([{ lease_token: 'new-token' }]),
    };
    const db: any = { transaction: (fn: any) => fn(manager) };
    const store = new EmailIntakeStore(db);
    const run: any = {
      id: 'run',
      firebase_id: 'owner',
      business_number: '123',
    };
    await expect(
      store.savePage(run, 'stale-token', ['mail1'], 'next'),
    ).rejects.toThrow('lease');
    expect(manager.query).toHaveBeenCalledTimes(1);
    expect(manager.query.mock.calls[0][0]).toContain('FOR UPDATE');
  });
  it('keeps a deletion tombstone deduplicated without uploading anything', async () => {
    const store: any = {
      enabled: () => true,
      work: jest
        .fn()
        .mockResolvedValue({ id: 99, email_work_state: 'DELETED' }),
    };
    const business: any = {
      firebaseId: 'owner',
      businessNumber: '123',
      driveFolderId: 'root',
      driveInboxFolderId: 'inbox',
    };
    const drive: any = {
      uploadProtectedFile: jest.fn(),
      ensureIntakeStaging: jest.fn(),
    };
    const storage = new EmailIntakeStorage(
      store,
      { findOneBy: async () => business } as any,
      { findOneBy: async () => ({ id: 99 }) } as any,
      drive,
      {} as any,
      {} as any,
    );
    expect(
      await storage.accept(
        { firebase_id: 'owner', business_number: '123' } as any,
        { filename: 'copy.pdf', mime_type: 'application/pdf' } as any,
        Buffer.from('synthetic'),
      ),
    ).toEqual({ id: 99, duplicate: true });
    expect(drive.uploadProtectedFile).not.toHaveBeenCalled();
    expect(drive.ensureIntakeStaging).not.toHaveBeenCalled();
  });
  it('does not attach an unrelated file when content changed under an operation tag', async () => {
    const work: any = {
      id: 99,
      firebase_id: 'owner',
      business_number: '123',
      email_work_state: 'STAGING',
      email_upload_tag: 'tag',
    };
    const store: any = {
      enabled: () => true,
      query: jest.fn(async (sql: string) =>
        sql.startsWith('SELECT') ? [work] : { affectedRows: 1 },
      ),
      claimWork: async () => 'token',
    };
    const drive: any = {
      ensureIntakeStaging: async () => 'staging',
      findProtectedUploads: async () => ['other-file'],
      downloadFile: async () => Buffer.from('different'),
      uploadProtectedFile: jest.fn(),
    };
    const storage = new EmailIntakeStorage(
      store,
      {
        findOneBy: async () => ({
          firebaseId: 'owner',
          businessNumber: '123',
          driveFolderId: 'root',
          driveInboxFolderId: 'inbox',
        }),
      } as any,
      { findOneBy: async () => null } as any,
      drive,
      {} as any,
      { inspect: async () => ({ kind: 'readable' }) } as any,
    );
    await expect(
      storage.accept(
        { firebase_id: 'owner', business_number: '123' } as any,
        { filename: 'copy.pdf', mime_type: 'application/pdf' } as any,
        Buffer.from('original'),
      ),
    ).rejects.toThrow('identity');
    expect(drive.uploadProtectedFile).not.toHaveBeenCalled();
  });
  it('denies approval/linkage to content pending deletion within the caller transaction', async () => {
    const manager: any = {
      query: jest.fn().mockResolvedValue([
        {
          email_work_state: 'DELETE_PENDING',
          email_decision: 'NOT_ACCOUNTING',
        },
      ]),
    };
    const store = new EmailIntakeStore({query:async()=>[]} as any);
    await expect(store.assertRetained('candidate', manager)).rejects.toThrow(
      'linkage',
    );
    expect(manager.query.mock.calls[0][0]).toContain('FOR UPDATE');
  });
  it('hides a confirmed negative even after a protected/archive projection supplied it', async () => {
    const store = new EmailIntakeStore({query:async()=>[]} as any);
    jest.spyOn(store, 'dispositions').mockResolvedValue([
      {
        id: 99,
        email_work_state: 'DELETED',
        email_decision: 'NOT_ACCOUNTING',
        drive_file_id: null,
        email_claim_id: 7,
      },
    ] as any);
    const result = await store.decorateArchive(
      'owner',
      '123',
      [
        {
          id: 7,
          itemType: 'DOCUMENT',
          driveFileId: 'deleted-file',
          status: 'DELETED',
        },
      ],
      true,
    );
    expect(result).toEqual([]);
  });
  it('detects a persisted cursor cycle before committing another page', async () => {
    const manager: any = {
      query: jest
        .fn()
        .mockResolvedValue([
          { lease_token: 'token', page_history_json: '["again"]' },
        ]),
    };
    const store = new EmailIntakeStore({
      transaction: (fn: any) => fn(manager),
    } as any);
    await expect(
      store.savePage(
        { id: 'run', firebase_id: 'owner', business_number: '123' } as any,
        'token',
        ['message'],
        'again',
      ),
    ).rejects.toThrow();
    expect(manager.query).toHaveBeenCalledTimes(1);
  });
  it('does not hide an unrelated expense whose numeric ID equals a removed document ID', async () => {
    const store = new EmailIntakeStore({query:async()=>[]} as any);
    jest.spyOn(store, 'dispositions').mockResolvedValue([
      {
        id: 200,
        email_work_state: 'DELETED',
        email_decision: 'NOT_ACCOUNTING',
        drive_file_id: null,
        email_claim_id: 7,
      },
    ] as any);
    const expense = {
      id: 7,
      itemType: 'EXPENSE',
      driveFileId: null,
      status: 'APPROVED',
    };
    expect(
      await store.decorateArchive('owner', '123', [expense], true),
    ).toEqual([expense]);
  });
  it('keeps a failed staged upload linked and blocks it after the bounded retry budget', async () => {
    const manager: any = {
      query: jest.fn(async (sql: string) =>
        sql.startsWith('SELECT')
          ? [{ lease_token: 'token' }]
          : { affectedRows: 1 },
      ),
    };
    const store = new EmailIntakeStore({
      transaction: (fn: any) => fn(manager),
    } as any);
    await store.retryItem(
      { id: 'run', firebase_id: 'owner', business_number: '123' } as any,
      'token',
      { id: 'part' } as any,
      'ATTACHMENT_RETRY',
      99,
    );
    const calls = manager.query.mock.calls;
    expect(calls[1][1]).toEqual([99, 'part', 'run']);
    expect(calls[2][0]).toContain("email_work_state='WORK_BLOCKED'");
    expect(calls[2][1]).toEqual([99, 'owner', '123', 'part', 'run']);
    expect(calls[2][0]).toContain('attempts>=4');
  });
});

describe('blocked archive retry capabilities',()=>{
 function fixture(){const store=new EmailIntakeStore({query:async()=>[]} as any);jest.spyOn(store,'dispositions').mockResolvedValue([{id:400,filename:'invoice.pdf',drive_file_id:'file',email_work_state:'WORK_BLOCKED'}] as any);return store;}
 it('offers retry on an existing extraction that represents the blocked file',async()=>{const rows=await fixture().decorateArchive('owner','business',[{id:7,itemType:'DOCUMENT',driveFileId:'file',status:'ERROR'}],true);expect(rows).toHaveLength(1);expect(rows[0].canRetryProcessing).toBe(true);expect(rows[0].processingBlocked).toBe(true)});
 it('shows blocked imports as errors rather than indefinitely pending',async()=>{const rows=await fixture().decorateArchive('owner','business',[],true);expect(rows[0].status).toBe('ERROR');expect(rows[0].canRetryProcessing).toBe(true)});
 it('does not grant retry to read-only viewers',async()=>{const rows=await fixture().decorateArchive('owner','business',[],false);expect(rows[0].canRetryProcessing).toBe(false)});
});


describe('archive publication barrier',()=>{
 const rows=[{id:7,itemType:'DOCUMENT',driveFileId:'file'},{id:8,itemType:'EXPENSE',driveFileId:'other'}];
 it.each([['PAGING','RUNNING','RUNNING'],['DONE','COMPLETE','RUNNING'],['DONE','RETRY','ATTENTION']])('hides new rows while run is %s/%s/%s',async(scan_state,pull_state,processing_state)=>{
  const query=jest.fn(async(_sql: string, _parameters: unknown[])=>[{drive_file_id:'file',email_claim_id:7,scan_state,pull_state,processing_state}]);
  expect(await new EmailIntakeStore({query} as any).completedArchive('owner','business',rows)).toEqual([rows[1]]);
  expect(query.mock.calls[0][0]).toContain('d.firebase_id=? AND d.business_number=?');
 });
 it.each(['COMPLETE','ATTENTION'])('publishes terminal %s including expected manual cases',async(processing_state)=>{
  const query=async()=>[{drive_file_id:'file',scan_state:'DONE',pull_state:'COMPLETE',processing_state}];
  expect(await new EmailIntakeStore({query} as any).completedArchive('owner','business',rows)).toEqual(rows);
 });
 it('hides a replaced file after its origin run finished',async()=>{
  const query=async()=>[{drive_file_id:'file',email_work_state:'REPLACED',scan_state:'DONE',pull_state:'COMPLETE',processing_state:'ATTENTION'}];
  expect(await new EmailIntakeStore({query} as any).completedArchive('owner','business',rows)).toEqual([rows[1]]);
 });
 it('only selects terminal source failures, excluding duplicates and whole-message failures',async()=>{
  const query=jest.fn(async(_sql: string, _parameters: unknown[])=>[]);await new EmailIntakeStore({query} as any).archiveSources('owner');
  const sql=query.mock.calls[0][0];expect(sql).toContain("i.state='BLOCKED'");expect(sql).toContain('i.imported_document_id IS NULL');expect(sql).toContain("r.scan_state='DONE'");expect(sql).toContain("r.processing_state IN ('COMPLETE','ATTENTION')");expect(sql).toContain("i.part_path<>'@message'");
 });
});


describe('work diagnostic persistence',()=>{
 it('atomically bounds history and scopes it by owner, business and current lease',async()=>{
  const query=jest.fn(async()=>({affectedRows:1}));const store=new EmailIntakeStore({query} as any);
  const failure:any={stage:'queue_analysis',causes:[{code:'ER_LOCK_DEADLOCK'}]};
  await store.recordWorkFailure({id:7,firebase_id:'owner',business_number:'business'} as any,'lease',failure);
  const [sql,p]=query.mock.calls[0] as any;expect(sql).toContain('JSON_LENGTH');expect(sql).toContain('>=5');expect(sql).toContain('JSON_ARRAY_APPEND');expect(sql).toContain('d.email_lease_token=?');expect(p.slice(2)).toEqual([7,'owner','business','lease']);expect(JSON.parse(p[0])).toEqual(failure);
 });
 it('preserves the original storage exception as cause without exposing it in the HTTP message',async()=>{
  const cause=Object.assign(new Error('private SQL'),{code:'ER_LOCK_DEADLOCK'});const store=new EmailIntakeStore({query:async()=>{throw cause}} as any);
  try{await store.query('SELECT 1');throw Error('Expected failure')}catch(e){expect(e.cause).toBe(cause);expect(e.message).not.toContain('private SQL')}
 });
});

describe('published archive remains stable during retry',()=>{
 it('keeps other published documents visible while a retry is running',async()=>{
  const query=async()=>[{drive_file_id:'failed-a',scan_state:'DONE',pull_state:'COMPLETE',processing_state:'RUNNING',processing_finished_at:'2026-11-26 12:32:40'}];const store=new EmailIntakeStore({query} as any);
  const rows=[{driveFileId:'failed-a'},{driveFileId:'failed-b'}];expect(await store.completedArchive('owner','business',rows)).toEqual(rows);
 });
 it('still hides initial analysis before its first terminal completion',async()=>{
  const query=async()=>[{drive_file_id:'new-file',scan_state:'DONE',pull_state:'COMPLETE',processing_state:'RUNNING',processing_finished_at:null}];
  expect(await new EmailIntakeStore({query} as any).completedArchive('owner','business',[{driveFileId:'new-file'}])).toEqual([]);
 });
 it('does not clear first completion when restarting one file or stamp a still-running pull',async()=>{
  const query=jest.fn(async(sql:string)=>sql.startsWith('SELECT scan_state')?[{scan_state:'DONE'}]:{affectedRows:1});const store=new EmailIntakeStore({query} as any);
  jest.spyOn(store,'summary').mockResolvedValue({messages:{SCANNED:36},attachments:{BLOCKED:7},documents:{READY:1,WORK_BLOCKED:3}} as any);await store.refreshRun({id:'run'} as any);
  const [sql,p]=query.mock.calls.find(([sql])=>sql.startsWith('UPDATE')) as any;
  expect(p.slice(1,7)).toEqual(['COMPLETE','RUNNING','COMPLETE','COMPLETE','RUNNING','run']);expect(sql).toContain('COALESCE(processing_finished_at');expect(sql).toContain(',processing_finished_at) WHERE');
 });
});

it('shows terminal existing work even if an older stored run status is stale',async()=>{
 const query=async()=>[{drive_file_id:'file',scan_state:'DONE',pull_state:'PARTIAL',processing_state:'RUNNING',processing_finished_at:null,run_work_finished:'1'}];
 expect(await new EmailIntakeStore({query} as any).completedArchive('owner','business',[{driveFileId:'file'}])).toEqual([{driveFileId:'file'}]);
});
it('does not treat string zero in the derived completion flag as finished',async()=>{
 const query=async()=>[{drive_file_id:'file',scan_state:'DONE',pull_state:'COMPLETE',processing_state:'RUNNING',processing_finished_at:null,run_work_finished:'0'}];
 expect(await new EmailIntakeStore({query} as any).completedArchive('owner','business',[{driveFileId:'file'}])).toEqual([]);
});

it('does not silently accept a zero-row diagnostic write',async()=>{
 const store=new EmailIntakeStore({query:async()=>({affectedRows:0})} as any);
 await expect(store.recordWorkFailure({id:7,firebase_id:'owner',business_number:'b'} as any,'lost-lease',{} as any)).rejects.toMatchObject({code:'WORK_DIAGNOSTIC_NOT_SAVED'});
});

it('rejects a diagnostic write without an affected-row acknowledgment',async()=>{
 const store=new EmailIntakeStore({query:async()=>({})} as any);await expect(store.recordWorkFailure({id:7,firebase_id:'owner',business_number:'b'} as any,'lease',{} as any)).rejects.toMatchObject({code:'WORK_DIAGNOSTIC_NOT_SAVED'});
});

it('keeps a previously failed row in the error filter during its retry',async()=>{
 const work:any={id:7,filename:'file.pdf',drive_file_id:'file',email_work_state:'READY',email_error_code:'USER_RETRY'};
 const store=new EmailIntakeStore({query:async()=>[]} as any);jest.spyOn(store,'dispositions').mockResolvedValue([work]);
 const rows=await store.decorateArchive('owner','business',[],true);expect(rows[0]).toMatchObject({status:'ERROR',processingIssue:'ANALYSIS_FAILED',analysisActive:true,canRetryProcessing:false});
 const existing=await store.decorateArchive('owner','business',[{driveFileId:'file',status:'PENDING'}],true);expect(existing[0]).toMatchObject({status:'ERROR',analysisActive:true,canRetryProcessing:false});
});

it('fences and chunks priority IDs without marking the scan complete or changing its cursor',async()=>{
  const query=jest.fn().mockResolvedValue([{lease_token:'token',scan_state:'READY'}]);
  const store=new EmailIntakeStore({transaction:fn=>fn({query})} as any);
  const run:any={id:'run',firebase_id:'owner',business_number:'biz'};
  await store.seedMessages(run,'token',[...Array.from({length:101},(_,i)=>String(i)),'0']);
  expect(query).toHaveBeenCalledTimes(3);
  expect(query.mock.calls[1][1]).toHaveLength(300);
  expect(query.mock.calls[2][1]).toEqual([expect.any(String),'run','100']);
  expect(query.mock.calls.slice(1).every(([sql])=>sql.startsWith('INSERT IGNORE INTO email_import_items'))).toBe(true);
  await expect(store.seedMessages(run,'stale',['extra'])).rejects.toThrow();
  expect(query).toHaveBeenCalledTimes(4);
});

it('can take the other end only for eligible messages and keeps file order unchanged',async()=>{
  const query=jest.fn().mockResolvedValue([]);
  const store=new EmailIntakeStore({query} as any);
  await store.items('r','message',20,undefined,true);
  await store.items('r','part',20,'attachment',true);
  expect(query.mock.calls[0][0]).toContain('ORDER BY created_at DESC,id DESC LIMIT ?');
  expect(query.mock.calls[1][0]).toContain('ORDER BY created_at,id LIMIT ?');
  expect(query.mock.calls[0][1]).toEqual(['r',20]);
});
