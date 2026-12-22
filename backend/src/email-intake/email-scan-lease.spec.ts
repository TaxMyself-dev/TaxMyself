import { EmailIntakeRunsService } from './email-intake-runs.service';
describe('scanner lease renewal during slow source I/O',()=>{
 const previous=process.env.EMAIL_SCAN_CONCURRENCY;
 beforeEach(()=>{jest.useFakeTimers();process.env.EMAIL_SCAN_CONCURRENCY='4';});
 afterEach(()=>{jest.useRealTimers();if(previous===undefined)delete process.env.EMAIL_SCAN_CONCURRENCY;else process.env.EMAIL_SCAN_CONCURRENCY=previous;});
 function setup(count:number,renewed=1){
  const run:any={id:'r',firebase_id:'owner',business_number:'b',integration_id:1,scan_state:'DONE',sync_type:'MANUAL'};
  const rows=Array.from({length:count},(_,i)=>({id:String(i),message_id:'m',part_path:'root.'+i,state:'DISCOVERED'}));
  const finish:Array<()=>void>=[];
  const query=jest.fn(async(sql:string)=>sql.startsWith('SELECT *')?[run]:sql.startsWith('UPDATE email_import_runs SET lease_expires_at')?{affectedRows:renewed}:{affectedRows:1});
  const store:any={enabled:()=>true,canScanLinks:async()=>false,leaseRun:async()=> 't',query,items:async(_r,kind,limit,lane)=>kind==='part'&&lane!=='link'?rows.filter(r=>r.state==='DISCOVERED').slice(0,limit):[],finishItem:async(_r,_t,item,state)=>{item.state=state;},summary:async()=>({messages:{},attachments:{}}),refreshRun:jest.fn(async()=>({pull:'COMPLETE'}))};
  const reader:any={durableDownload:jest.fn(()=>new Promise(resolve=>finish.push(()=>resolve(Buffer.from('pdf')))))};
  const worker=new EmailIntakeRunsService(store,reader,{findOwnedByIdOrThrow:async()=>({status:'ACTIVE'}),finishManualSync:async()=>{},markSyncError:async()=>{}} as any,{} as any,{accept:async()=>({id:1,duplicate:false})} as any);
  return{run,rows,finish,query,store,reader,worker};
 }
 it('renews only its own unexpired token and clears renewal before release',async()=>{
  const t=setup(1),work=t.worker.step(t.run);for(let i=0;i<100&&!t.finish.length;i++)await Promise.resolve();expect(t.finish).toHaveLength(1);
  await jest.advanceTimersByTimeAsync(30001);expect(t.query).toHaveBeenCalledWith(expect.stringContaining('lease_expires_at>UTC_TIMESTAMP(3)'),['r','t']);
  expect(t.query.mock.calls.some(([sql])=>sql.includes('lease_token=NULL'))).toBe(false);t.finish[0]();await work;expect(t.store.refreshRun).toHaveBeenCalledWith(t.run,'t');expect(jest.getTimerCount()).toBe(0);
 });
 it('stops new admission after renewal loss and drains active files without advancing the run',async()=>{
  const t=setup(10,0),work=t.worker.step(t.run);for(let i=0;i<100&&t.finish.length<4;i++)await Promise.resolve();expect(t.finish).toHaveLength(4);
  await jest.advanceTimersByTimeAsync(30001);for(const finish of t.finish)finish();await work;
  expect(t.reader.durableDownload).toHaveBeenCalledTimes(4);expect(t.rows.filter(r=>r.state==='DISCOVERED')).toHaveLength(6);expect(t.store.refreshRun).not.toHaveBeenCalled();expect(jest.getTimerCount()).toBe(0);
 });
});
