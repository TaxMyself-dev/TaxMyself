import { EmailPipelineResetService, assertResetGraph } from './email-pipeline-reset.service';
import { EmailPipelineStore } from './email-pipeline.store';
import { EmailMessageCache } from '../integrations/providers/email-message-cache';
import { pipelineTrace } from './email-pipeline.telemetry';

const emptyGraph=()=>({imports:[],jobs:[],extracted:[],protected:[],references:0});
function fixture(withFile=false, database='keepintax-dev') {
  let model:any={run:{id:'run',owner:'owner',integration_id:1,business:'b',query_text:'q',options_json:{stopAfter:'STORE',sources:'attachments',concurrency:2},state:'PAUSED',stage_index:7,started_at:new Date('2026-12-10T08:00:00Z'),updated_at:new Date('2026-12-10T08:01:00Z'),lease_token:null,lease_live:0},artifacts:2,events:[],imports:withFile?[{id:42,email_run_id:'run',firebase_id:'owner',business_number:'b',drive_file_id:'file',email_upload_tag:'tag',email_work_state:'PIPELINE_HELD',preexisting:0,lease_live:0}]:[],jobs:[],extracted:[],protected:[],foreign:{id:99,unchanged:true}};
  const calls:any[]=[];let sequence=0;let failDelete=false;let references=0;
  const query=jest.fn(async(sql:string,p:any[]=[])=>{
    calls.push([sql,p]);
    if(sql==='SELECT DATABASE() db')return[{db:database}];
    if(sql.startsWith('SELECT details_json')&&sql.includes("outcome='REPORT_SNAPSHOT'"))return model.events.filter(e=>e.outcome==='REPORT_SNAPSHOT').slice(0,1);
    if(sql.startsWith('SELECT id FROM email_pipeline_events')&&sql.includes("outcome='REPORT_SNAPSHOT'"))return model.events.filter(e=>e.outcome==='REPORT_SNAPSHOT').slice(0,1);
    if(sql.includes("outcome='RESET_DRIVE_INTENT'")&&sql.startsWith('SELECT'))return model.events.filter(e=>e.outcome==='RESET_DRIVE_INTENT');
    if(sql.includes('FROM email_pipeline_runs WHERE')&&(sql.startsWith('SELECT * FROM email_pipeline_runs')||sql.startsWith('SELECT *,lease_token')))return p[1]===model.run.owner?[{...model.run}]:[];
    if(sql.startsWith('SELECT id FROM email_pipeline_runs'))return model.run.state==='RESETTING'&&model.run.lease_token===p[2]?[{id:'run'}]:[];
    if(sql.startsWith('SELECT TIMESTAMPDIFF'))return[{elapsedMs:model.clock||12345,leaseActive:model.run.lease_live,fromDate:'2026-10-01',toDate:'2026-12-10'}];
    if(sql.startsWith('SELECT id,stage,item_id'))return [...model.events].filter(e=>p.length===1||e.id>p[1]).slice(-100).map(e=>({...e,details:e.details_json,at:'2026-12-10T08:01:00Z'}));
    if(sql.startsWith('SELECT stage,MIN'))return[{stage:'LIST',wallMs:12000,operationMs:11200,waitMs:800,dispatchWaitMs:300,succeeded:2,failed:0,skipped:0}];
    if(sql.includes("stage='RUNTIME' GROUP BY"))return [];
    if(sql.startsWith('SELECT kind,state'))return model.artifacts?[{kind:'message',state:'READ',count:model.artifacts}]:[];
    if(sql.startsWith('SELECT MAX(at)'))return[{lastProgressAt:'2026-12-10T08:01:00Z'}];
    if(sql.startsWith('SELECT d.*'))return structuredClone(model.imports);
    if(sql.startsWith('SELECT *,lease_token'))return structuredClone(model.jobs);
    if(sql.startsWith('SELECT e.*'))return structuredClone(model.extracted);
    if(sql.startsWith('SELECT p.*'))return structuredClone(model.protected);
    if(sql.startsWith('SELECT COUNT'))return[{n:references}];
    if(sql.startsWith('INSERT INTO email_pipeline_events')){model.events.push({id:++sequence,stage:'RESET',outcome:p[1],details_json:JSON.parse(p[2]),elapsedMs:0,waitMs:0});return{affectedRows:1};}
    if(sql.includes("SET state='RESETTING'")){Object.assign(model.run,{state:'RESETTING',lease_token:p[0],lease_live:1});return{affectedRows:1};}
    if(sql.includes("SET state='RESET'")){Object.assign(model.run,{state:'RESET',lease_token:null,lease_live:0});return{affectedRows:1};}
    if(sql.includes("SET state='RESET_FAILED'")){Object.assign(model.run,{state:'RESET_FAILED',lease_token:null,lease_live:0});return{affectedRows:1};}
    if(sql.startsWith('UPDATE imported_documents')){model.imports.filter(r=>!p[2]?.includes(r.id)).forEach(r=>r.email_work_state='PIPELINE_RESETTING');return{affectedRows:model.imports.length};}
    if(sql.startsWith('UPDATE email_import_runs'))return{affectedRows:1};
    if(sql.startsWith('DELETE FROM email_pipeline_artifacts')){if(failDelete)throw Object.assign(Error('simulated failure'),{code:'ER_LOCK_DEADLOCK'});const n=model.artifacts;model.artifacts=0;return{affectedRows:n};}
    if(sql.startsWith('DELETE FROM imported_documents')){const n=model.imports.length;model.imports=model.imports.filter(r=>p[2]?.includes(r.id));return{affectedRows:n-model.imports.length};}
    if(sql.startsWith('DELETE FROM email_import_items'))return{affectedRows:2};
    if(sql.startsWith('DELETE FROM document_processing_jobs')){const n=model.jobs.length;model.jobs=[];return{affectedRows:n};}
    if(sql.startsWith('DELETE FROM extracted_document')){const n=model.extracted.length;model.extracted=[];return{affectedRows:n};}
    if(sql.startsWith('DELETE FROM protected_documents')){const n=model.protected.length;model.protected=model.protected.filter(r=>!p[0].includes(r.id));return{affectedRows:n-model.protected.length};}
    throw Error('Unexpected SQL: '+sql);
  });
  const db:any={query,transaction:async(fn:any)=>{const previous=structuredClone(model);try{return await fn({query});}catch(e){model=previous;throw e;}}};
  const store=new EmailPipelineStore(db);
  const metadata:any={file:{id:'file',mimeType:'application/pdf',parents:['dev-root'],appProperties:{keepintaxProtectedOperation:'tag'},createdTime:'2026-12-10T08:01:00Z',trashed:false},'dev-root':{id:'dev-root',name:'KeepInTax-Clients-Dev',mimeType:'application/vnd.google-apps.folder',parents:[]}};
  const drive:any={getIntakeFileMetadata:jest.fn(async(id:string)=>structuredClone(metadata[id])),setIntakeFileTrashed:jest.fn(async(id:string,trashed:boolean)=>{metadata[id].trashed=trashed;})};
  return {store,service:new EmailPipelineResetService(store,drive),drive,metadata,calls,query,get model(){return model;},failDelete:()=>{failDelete=true;},setReferences:(n:number)=>{references=n;}};
}
describe('manual cumulative reset (offline transactional fixture)',()=>{
  const original={...process.env};
  beforeEach(()=>{process.env.NODE_ENV='test';process.env.COMPOSIO_ENVIRONMENT='dev';process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID='dev-root';});
  afterEach(()=>{process.env= {...original};});
  it('removes test artifacts only after explicit confirmation and freezes timing/count reports',async()=>{
    const t=fixture();const before=await t.store.report('run','owner');
    await expect(t.service.reset('owner','run',{})).rejects.toThrow('RESET_EXPLICIT_CONFIRMATION_REQUIRED');expect(t.calls.some(([s])=>s.startsWith('DELETE'))).toBe(false);
    await t.service.reset('owner','run',{confirm:true});t.model.clock=999999;const after=await t.store.report('run','owner');
    expect(t.model.artifacts).toBe(0);expect(t.model.run.state).toBe('RESET');expect(t.model.foreign).toEqual({id:99,unchanged:true});
    expect(after.stages).toEqual(before.stages);expect(after.counts).toEqual(before.counts);expect(after.run.elapsedMs).toBe(before.run.elapsedMs);
    expect(t.model.events.filter(e=>e.outcome==='REPORT_SNAPSHOT')).toHaveLength(1);expect(t.calls.some(([s])=>s.startsWith('DELETE FROM email_pipeline_events'))).toBe(false);
    expect(t.drive.setIntakeFileTrashed).not.toHaveBeenCalled();
  });
  it('recalculates dispatch idle time from original events without changing archived timings', async () => {
    const t = fixture();
    await t.service.reset('owner', 'run', {confirm:true});
    const snapshot = t.model.events.find(event => event.outcome === 'REPORT_SNAPSHOT').details_json.report;
    snapshot.stages[0].dispatchWaitMs = 9000;
    snapshot.stages[0].wallMs = 14000;
    const report = await t.store.report('run', 'owner');
    expect(report.stages[0]).toMatchObject({wallMs:14000,dispatchWaitMs:300});
    expect(t.calls.some(([sql]) => sql.includes('WORKER_DISPATCH_OR_LEASE_WAIT') && sql.includes('LEAST(wait_ms'))).toBe(true);
  });
  it('is idempotent and never overwrites the original report',async()=>{const t=fixture();await t.service.reset('owner','run',{confirm:true});const n=t.calls.filter(([s])=>s.startsWith('DELETE')).length;await t.service.reset('owner','run',{confirm:true});expect(t.calls.filter(([s])=>s.startsWith('DELETE'))).toHaveLength(n);expect(t.model.events.filter(e=>e.outcome==='REPORT_SNAPSHOT')).toHaveLength(1);});
  it('removes only the retained test job/claim, leaving original data intact',async()=>{const t=fixture(true);t.model.jobs=[{id:'job',state:'COMPLETED',claim_id:7,lease_live:0}];t.model.extracted=[{id:7,status:'pending_review',preexisting:0}];await t.service.reset('owner','run',{confirm:true});expect(t.model.jobs).toEqual([]);expect(t.model.extracted).toEqual([]);expect(t.model.foreign.unchanged).toBe(true);expect(t.calls.find(([s])=>s.startsWith('DELETE FROM document_processing_jobs'))[1]).toEqual([['job'],'owner','run']);});
  it.each(['production','development'])('requires exact DEV identity; NODE_ENV=%s',async env=>{const t=fixture();process.env.NODE_ENV=env;if(env==='development')process.env.COMPOSIO_ENVIRONMENT='prod';await expect(t.service.reset('owner','run',{confirm:true})).rejects.toThrow('RESET_DEV_ONLY');expect(t.query).not.toHaveBeenCalled();});
  it('resets an isolated mail run locally and preserves Drive and the report', async () => {
    process.env.DB_DATABASE = 'keepintax-dev-ob-mail';
    process.env.LOCAL_EMAIL_JOBS = 'true';
    const t = fixture(true, 'keepintax-dev-ob-mail');
    const result = await t.service.reset('owner', 'run', { confirm: true });
    expect(result).toMatchObject({ reportPreserved: true, driveTrashed: 0, driveLeftForManualCleanup: 1 });
    expect(t.model.run.state).toBe('RESET');
    expect(t.drive.getIntakeFileMetadata).not.toHaveBeenCalled();
  });

  it('refuses Drive trash in the isolated mail schema before updating records', async () => {
    process.env.DB_DATABASE = 'keepintax-dev-ob-mail';
    process.env.LOCAL_EMAIL_JOBS = 'true';
    const t = fixture(true, 'keepintax-dev-ob-mail');
    await expect(t.service.reset('owner', 'run', { confirm: true, trashDrive: true }))
      .rejects.toThrow('RESET_DRIVE_DISABLED_FOR_ISOLATED_DB');
    expect(t.query).toHaveBeenCalledTimes(1);
    expect(t.drive.getIntakeFileMetadata).not.toHaveBeenCalled();
    expect(t.drive.setIntakeFileTrashed).not.toHaveBeenCalled();
  });

  it('allows Drive trash only for the opted-in isolated run and proven automatic deletions', async () => {
    process.env.DB_DATABASE = 'keepintax-dev-ob-mail';
    process.env.LOCAL_EMAIL_JOBS = 'true';
    process.env.EMAIL_PIPELINE_LOCAL_DRIVE_RESET_RUN_ID = 'run';
    const t = fixture(true, 'keepintax-dev-ob-mail');
    t.model.imports.push({id:43,email_work_state:'DELETED',email_decision:'NOT_ACCOUNTING',email_deleted_at:'2026-12-10T08:02:00Z',email_claim_id:7});
    t.model.jobs = [{id:'job',state:'COMPLETED',claim_id:7}];
    t.model.extracted = [{id:7,status:'rejected',deleted_at:'2026-12-10T08:02:00Z',rejection_reason:null}];
    const result = await t.service.reset('owner','run',{confirm:true,trashDrive:true});
    expect(result.driveTrashed).toBe(1);
    expect(t.drive.setIntakeFileTrashed.mock.calls).toEqual([['file',true]]);
  });

  it('leaves a proven older protected PDF and both registry rows unchanged', async () => {
    process.env.DB_DATABASE = 'keepintax-dev-ob-mail';
    process.env.LOCAL_EMAIL_JOBS = 'true';
    process.env.EMAIL_PIPELINE_LOCAL_DRIVE_RESET_RUN_ID = 'run';
    const t = fixture(true, 'keepintax-dev-ob-mail');
    const preservedImport = {id:43,drive_file_id:'old-file',email_work_state:'PASSWORD_REQUIRED',content_hash:'old-hash'};
    const preservedRoot = {id:8,original_import_id:43,original_drive_id:'old-file',status:'PASSWORD_REQUIRED',content_hash:'old-hash'};
    t.model.imports.push(preservedImport);
    t.model.protected.push(preservedRoot);
    t.metadata['old-file']={...t.metadata.file,id:'old-file',createdTime:'2026-12-09T08:00:00Z',appProperties:{keepintaxProtectedOperation:'root-8'}};
    const result = await t.service.reset('owner','run',{confirm:true,trashDrive:true});
    expect(result).toMatchObject({driveTrashed:1,drivePreserved:1});
    expect(t.drive.setIntakeFileTrashed.mock.calls).toEqual([['file',true]]);
    expect(t.model.imports).toEqual([preservedImport]);
    expect(t.model.protected).toEqual([preservedRoot]);
  });

  it('keeps manually rejected claims protected even for an opted-in isolated run', async () => {
    process.env.DB_DATABASE = 'keepintax-dev-ob-mail';
    process.env.LOCAL_EMAIL_JOBS = 'true';
    process.env.EMAIL_PIPELINE_LOCAL_DRIVE_RESET_RUN_ID = 'run';
    const t = fixture(true, 'keepintax-dev-ob-mail');
    t.model.extracted = [{id:7,status:'rejected',deleted_at:'2026-12-10T08:02:00Z',rejection_reason:'user review'}];
    await expect(t.service.reset('owner','run',{confirm:true,trashDrive:true})).rejects.toThrow('RESET_DOCUMENT_ALREADY_REVIEWED');
    expect(t.drive.setIntakeFileTrashed).not.toHaveBeenCalled();
  });

  it.each([['keepintax-dev-ob-mail', 'false'], ['another-db', 'true']])(
    'rejects unexpected reset target %s when local jobs are %s', async (db, localJobs) => {
      process.env.DB_DATABASE = 'keepintax-dev-ob-mail';
      process.env.LOCAL_EMAIL_JOBS = localJobs;
      const t = fixture(false, db);
      await expect(t.service.reset('owner', 'run', { confirm: true })).rejects.toThrow('RESET_DEV_ONLY');
      expect(t.query).toHaveBeenCalledTimes(1);
    },
  );
  it('rejects foreign owners without touching data or Drive',async()=>{const t=fixture();await expect(t.service.reset('other','run',{confirm:true})).rejects.toThrow('Run unavailable');expect(t.calls.some(([s])=>s.startsWith('UPDATE')||s.startsWith('DELETE'))).toBe(false);expect(t.drive.getIntakeFileMetadata).not.toHaveBeenCalled();});
  it.each(['RUNNING','lease'])('refuses to reset active or not-yet-drained work: %s',async state=>{const t=fixture();if(state==='lease')t.model.run.lease_live=1;else t.model.run.state=state;await expect(t.service.reset('owner','run',{confirm:true})).rejects.toThrow('RESET_WORK_STILL_ACTIVE');expect(t.model.artifacts).toBe(2);expect(t.model.events).toEqual([]);});
  it('defaults to leaving Drive files for manual cleanup',async()=>{const t=fixture(true);const result=await t.service.reset('owner','run',{confirm:true});expect(result.driveLeftForManualCleanup).toBe(1);expect(t.drive.getIntakeFileMetadata).not.toHaveBeenCalled();expect(t.model.imports).toEqual([]);});
  it('trashes only positively identified DEV test files when explicitly selected',async()=>{const t=fixture(true);const result=await t.service.reset('owner','run',{confirm:true,trashDrive:true});expect(result.driveTrashed).toBe(1);expect(t.drive.setIntakeFileTrashed).toHaveBeenCalledWith('file',true);expect(t.metadata.file.trashed).toBe(true);expect(t.model.imports).toEqual([]);expect((await t.store.report('run','owner')).counts).toEqual([{kind:'message',state:'READ',count:2}]);});
  it.each(['tag','root'])('refuses unverified Drive %s before trashing or deleting records',async kind=>{const t=fixture(true);if(kind==='tag')t.metadata.file.appProperties.keepintaxProtectedOperation='someone-else';else t.metadata['dev-root'].name='Production';await expect(t.service.reset('owner','run',{confirm:true,trashDrive:true})).rejects.toThrow();expect(t.drive.setIntakeFileTrashed).not.toHaveBeenCalled();expect(t.model.imports).toHaveLength(1);expect(t.model.run.state).toBe('RESET_FAILED');});
  it('rolls back SQL deletion and restores files if final validation/delete fails',async()=>{const t=fixture(true);t.failDelete();await expect(t.service.reset('owner','run',{confirm:true,trashDrive:true})).rejects.toThrow();expect(t.model.imports).toHaveLength(1);expect(t.model.artifacts).toBe(2);expect(t.metadata.file.trashed).toBe(false);expect(t.drive.setIntakeFileTrashed.mock.calls).toEqual([['file',true],['file',false]]);expect(t.model.run.state).toBe('RESET_FAILED');const report=await t.store.report('run','owner');expect(report.run.elapsedMs).toBe(12345);expect(report.counts[0].count).toBe(2);});
  it('refuses shared/financial references before changing the reset state',async()=>{const t=fixture(true);t.setReferences(1);await expect(t.service.reset('owner','run',{confirm:true,trashDrive:true})).rejects.toThrow('RESET_SHARED_OR_FINANCIAL_REFERENCE');expect(t.model.run.state).toBe('PAUSED');expect(t.drive.setIntakeFileTrashed).not.toHaveBeenCalled();});
});
describe('reset graph safety',()=>{
  it.each(['UNKNOWN','READY','PREPARING','IN_FLIGHT','RESULT_SAVED','COMPLETING'])('does not erase ambiguous or active job %s',state=>expect(()=>assertResetGraph({...emptyGraph(),jobs:[{state}]})).toThrow());
  it('protects preexisting and already reviewed records',()=>{expect(()=>assertResetGraph({...emptyGraph(),imports:[{preexisting:1}]})).toThrow();expect(()=>assertResetGraph({...emptyGraph(),extracted:[{status:'confirmed'}]})).toThrow();});
  it('preserves document links to a different run',()=>expect(()=>assertResetGraph({...emptyGraph(),extracted:[{id:1,status:'pending_review',paired_with_document_id:99}]})).toThrow());
});
describe('fresh MIME cache namespaces for independent trials',()=>{
  it('starts each run cold and reset clears only that run',async()=>{const cache=new EmailMessageCache();const load=jest.fn(async()=>({id:'m',payload:{}}));const record=jest.fn().mockResolvedValue(undefined);const inRun=(id:string)=>pipelineTrace.run({runId:id,stage:'READ',record},()=>cache.get('same-message',load));await cache.get('same-message',load);await inRun('one');await inRun('one');await inRun('two');expect(load).toHaveBeenCalledTimes(3);EmailMessageCache.clearRun('one');await inRun('one');expect(load).toHaveBeenCalledTimes(4);await inRun('two');await cache.get('same-message',load);expect(load).toHaveBeenCalledTimes(4);});
});
