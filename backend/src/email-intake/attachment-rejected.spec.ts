import sharp = require('sharp');
import { AttachmentRejectedError } from './attachment-rejected.error';
import { EmailIntakeStorage } from './email-intake.storage';
import { EmailIntakeRunsService } from './email-intake-runs.service';

function fixture() {
  const run:any={id:'run',firebase_id:'owner',business_number:'business',integration_id:1,sync_type:'MANUAL',scan_state:'DONE'};
  const item:any={id:'source',message_id:'private-message',part_path:'root.0',mime_type:'application/pdf',attempts:0,state:'DISCOVERED'};
  const store:any={enabled:()=>true,canScanLinks:async()=>false,leaseRun:async()=> 'lease',
    items:async(_id:string,kind:string)=>kind==='part'&&['DISCOVERED','RETRY'].includes(item.state)?[item]:[],
    finishItem:jest.fn(async(_r:any,_t:any,_i:any,state:string,_id:any,code:string)=>{item.state=state;item.error_code=code;}),
    retryItem:jest.fn(async()=>{item.state='RETRY';}),
    summary:async()=>({messages:{},attachments:{[item.state]:1}}),
    query:jest.fn(async(sql:string)=>sql.startsWith('SELECT')?[run]:{affectedRows:1}),
    refreshRun:async()=>({pull:item.state==='RETRY'?'RUNNING':'COMPLETE'}),
  };
  const reader:any={durableDownload:jest.fn(async()=>Buffer.from('%PDF-synthetic'))};
  const storage:any={accept:jest.fn(async()=>({id:9,duplicate:false}))};
  const integrations:any={findOwnedByIdOrThrow:async()=>({status:'ACTIVE'}),finishManualSync:jest.fn()};
  const service=new EmailIntakeRunsService(store,reader,integrations,{} as any,storage);
  const warn=jest.spyOn((service as any).logger,'warn').mockImplementation(()=>{});
  const failureLog = () => {
    const entry = warn.mock.calls.find(([message]) =>
      typeof message === 'string' && message.startsWith('{') &&
      JSON.parse(message).event === 'email.intake.failure',
    );
    expect(entry).toBeDefined();
    return JSON.parse(String(entry![0]));
  };
  return {run,item,store,reader,storage,service,failureLog};
}
describe('permanent attachment rejection and precise diagnostics',()=>{
 afterEach(()=>jest.restoreAllMocks());
 it.each([
   ['DISCOVERED', false, 'FILTERED'],
   ['DISCOVERED', true, 'IMPORTED'],
   ['RETRY', false, 'IMPORTED'],
 ] as const)('inspects %s with accounting signal %s before storage',async(state,accountingContext,expected)=>{
   const t=fixture();
   Object.assign(t.item,{state,filename:'image001.png',mime_type:'image/png',
     source_metadata_json: JSON.stringify({accountingContext})});
   t.reader.durableDownload.mockResolvedValue(await sharp({
     create:{width:124,height:124,channels:3,background:'#334455'},
   }).png().toBuffer());
   await t.service.step(t.run);
   expect(t.item.state).toBe(expected);
   expect(t.storage.accept).toHaveBeenCalledTimes(expected==='FILTERED'?0:1);
   if(expected==='FILTERED') expect(t.item.error_code).toBe('IMAGE_ICON');
   expect(t.store.retryItem).not.toHaveBeenCalled();
 });
 it.each(['ATTACHMENT_EMPTY','ATTACHMENT_TOO_LARGE','ATTACHMENT_UNSUPPORTED_TYPE'] as const)('blocks %s after one attempt and never schedules an automatic retry',async code=>{
  const t=fixture();t.storage.accept.mockRejectedValue(new AttachmentRejectedError(code));
  await t.service.step(t.run);await t.service.step(t.run);
  expect(t.reader.durableDownload).toHaveBeenCalledTimes(1);expect(t.storage.accept).toHaveBeenCalledTimes(1);
  expect(t.store.retryItem).not.toHaveBeenCalled();expect(t.store.finishItem).toHaveBeenCalledWith(t.run,'lease',t.item,'BLOCKED',undefined,code);
  const data=t.failureLog();expect(data).toMatchObject({itemId:'source',attempt:1,stage:'store_attachment',category:'PERMANENT'});
  expect(data.causes[0].code).toBe(code);expect(JSON.stringify(data)).not.toContain('private-message');
 });
 it.each(['download_attachment','store_attachment','finish_attachment'])('keeps retries for transient failures and identifies stage %s',async stage=>{
  const t=fixture();const error=Object.assign(new Error('private SQL https://secret/?token=hidden'),{code:'ECONNRESET'});
  if(stage==='download_attachment')t.reader.durableDownload.mockRejectedValueOnce(error);
  if(stage==='store_attachment')t.storage.accept.mockRejectedValueOnce(error);
  if(stage==='finish_attachment')t.store.finishItem.mockRejectedValueOnce(error);
  await t.service.step(t.run);expect(t.store.retryItem).toHaveBeenCalledWith(t.run,'lease',t.item,'ATTACHMENT_RETRY',undefined);
  const data=t.failureLog();expect(data).toMatchObject({stage,itemId:'source',category:'TRANSIENT'});expect(JSON.stringify(data)).not.toMatch(/private|secret|hidden|https|SQL/);
  await t.service.step(t.run);expect(t.item.state).toBe('IMPORTED');
 });
 it.each([
  ['application/pdf',0,'ATTACHMENT_EMPTY'],
  ['application/pdf',10*1024*1024+1,'ATTACHMENT_TOO_LARGE'],
  ['text/plain',8,'ATTACHMENT_UNSUPPORTED_TYPE'],
 ])('rejects actual storage validation (%s, %i bytes) before import creation',async(mime,size,code)=>{
  const imports:any={findOneBy:jest.fn()};const drive:any={uploadProtectedFile:jest.fn()};
  const storage=new EmailIntakeStorage({enabled:()=>true} as any,{findOneBy:async()=>({firebaseId:'owner',businessNumber:'business',driveFolderId:'root',driveInboxFolderId:'inbox'})} as any,imports,drive,{} as any,{} as any);
  await expect(storage.accept({firebase_id:'owner',business_number:'business'} as any,{mime_type:mime} as any,Buffer.alloc(Number(size)))).rejects.toMatchObject({name:'AttachmentRejectedError',code});
  expect(imports.findOneBy).not.toHaveBeenCalled();expect(drive.uploadProtectedFile).not.toHaveBeenCalled();
 });
 it('accepts the exact 10MiB boundary without changing content dedup',async()=>{
  const work:any={id:9,email_work_state:'AWAITING_APPROVAL'};
  const store:any={enabled:()=>true,work:async()=>work};const imports:any={findOneBy:jest.fn(async()=>({id:9}))};
  const storage=new EmailIntakeStorage(store,{findOneBy:async()=>({firebaseId:'owner',businessNumber:'business',driveFolderId:'root',driveInboxFolderId:'inbox'})} as any,imports,{} as any,{} as any,{} as any);
  await expect(storage.accept({firebase_id:'owner',business_number:'business'} as any,{mime_type:'application/pdf'} as any,Buffer.alloc(10*1024*1024))).resolves.toEqual({id:9,duplicate:true});
 });
});
