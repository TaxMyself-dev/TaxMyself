import { EmailIntakeRunsService } from './email-intake-runs.service';
import { EmailIntakeStore } from './email-intake.store';
import { EmailProviderError } from '../integrations/providers/email-provider.error';
import { emailScanConcurrency, EmailPullMetrics, settleEmailPool } from './email-pull-metrics';
describe('ordinary-first bounded email pull',()=>{
  const saved=process.env.EMAIL_SCAN_CONCURRENCY;
  afterEach(()=>{jest.restoreAllMocks();if(saved===undefined)delete process.env.EMAIL_SCAN_CONCURRENCY;else process.env.EMAIL_SCAN_CONCURRENCY=saved;});
  function setup(){
    const run:any={id:'r',firebase_id:'owner',business_number:'b',integration_id:1,scan_state:'DONE',sync_type:'MANUAL'};
    const rows:any[]=[];const events:string[]=[];
    const store:any={enabled:()=>true,leaseRun:async()=> 't',canScanLinks:async()=>run.scan_state==='DONE'&&!rows.some(r=>['DISCOVERED','RETRY'].includes(r.state)&&r.part_path!=='@link-scan'&&!r.part_path.startsWith('link:')),items:jest.fn(async(_id,kind,limit,lane)=>rows.filter(r=>r.state==='DISCOVERED'&&(kind==='message'?r.part_path==='@message':kind==='link-scan'?r.part_path==='@link-scan':!r.part_path.startsWith('@')&&(lane==='link'?r.part_path.startsWith('link:'):!r.part_path.startsWith('link:')))).slice(0,limit)),
      recordParts:async(_r,_t,item)=>{item.state='SCANNED';},
      finishItem:jest.fn(async(_r,_t,item,state)=>{item.state=state;}),retryItem:async(_r,_t,item)=>{item.state='RETRY';},
      summary:async()=>({messages:{DISCOVERED:rows.filter(r=>r.part_path==='@message'&&r.state==='DISCOVERED').length},attachments:{DISCOVERED:rows.filter(r=>r.part_path!=='@message'&&r.state==='DISCOVERED').length}}),
      refreshRun:async()=>({pull:rows.some(r=>['DISCOVERED','RETRY'].includes(r.state))?'RUNNING':'COMPLETE'}),
      savePage:jest.fn(async()=>{run.scan_state='DONE';}),
      withLinkLock:async(_id,fn)=>fn(),beginLink:async()=>true,linkTelemetry:async()=>{},
      query:jest.fn(async(sql)=>{if(sql.startsWith('SELECT *'))return [run];if(sql.includes('lease_token=NULL'))events.push('release');return {affectedRows:1};})};
    let active=0,peak=0;
    const reader:any={durableParts:jest.fn(async()=>[]),durablePage:jest.fn(async()=>({ids:[]})),assertLinkedSource:async()=> 'https://example.org/doc',
      durableDownload:jest.fn(async(_i,_m,path)=>{active++;peak=Math.max(peak,active);events.push(path);await new Promise(r=>setImmediate(r));active--;return Buffer.from('pdf');})};
    const links:any={download:jest.fn(async()=>({bytes:Buffer.from('pdf'),metrics:{},ms:0}))};
    const storage:any={accept:jest.fn(async()=>({id:1,duplicate:false}))};
    const worker=new EmailIntakeRunsService(store,reader,{findOwnedByIdOrThrow:async()=>({status:'ACTIVE'}),finishManualSync:async()=>{},markSyncError:async()=>{}} as any,{} as any,storage,undefined,links);
    return {run,rows,events,store,reader,links,worker,peak:()=>peak};
  }
  function part(id:string,path:string){return {id,message_id:'m',part_path:path,state:'DISCOVERED'};}
  it('waits for outstanding attachment retries before starting link scanning or downloading', async () => {
    const t = setup();
    t.rows.push(part('m','@link-scan'), part('l','link:abc'), {...part('a','root.0'), state:'RETRY'});
    await t.worker.step(t.run);
    expect(t.reader.durableParts).not.toHaveBeenCalled();
    expect(t.links.download).not.toHaveBeenCalled();
    t.rows[2].state = 'IMPORTED';
    await t.worker.step(t.run);
    expect(t.reader.durableParts).toHaveBeenCalledWith(expect.anything(),'m',undefined,'links');
    expect(t.links.download).toHaveBeenCalledTimes(1);
  });
  it('finishes attachment discovery before starting pending links on a new step', async () => {
    const t = setup();
    t.run.scan_state = 'PAGING';
    t.rows.push(part('l','link:abc'),part('a','root.0'));
    await t.worker.step(t.run);
    expect(t.reader.durablePage).toHaveBeenCalledTimes(1);
    expect(t.reader.durableDownload).toHaveBeenCalledTimes(1);
    expect(t.links.download).not.toHaveBeenCalled();
    await t.worker.step(t.run);
    expect(t.links.download).toHaveBeenCalledTimes(1);
  });
  it.each([[2,20],[4,100],[8,100]])('bounds concurrent downloads to %i and preserves admission overflow',async(limit,budget)=>{
    process.env.EMAIL_SCAN_CONCURRENCY=String(limit);const t=setup();for(let i=0;i<136;i++)t.rows.push(part(String(i),'root.'+i));
    await t.worker.step(t.run);expect(t.peak()).toBe(limit);expect(t.rows.filter(r=>r.state==='DISCOVERED')).toHaveLength(136-budget);
  });
  it('waits for an active file before releasing the lease after a metadata auth failure',async()=>{
    const t=setup();t.rows.push(part('m','@message'),part('a','root.0'));let fail:any,finish:any;
    t.reader.durableParts.mockImplementation(()=>new Promise((_r,reject)=>fail=reject));
    t.reader.durableDownload.mockImplementation(()=>new Promise(resolve=>finish=()=>{t.events.push('sibling-finished');resolve(Buffer.from('pdf'));}));
    const work=t.worker.step(t.run);for(let i=0;i<100&&(!fail||!finish);i++)await Promise.resolve();expect(fail).toBeDefined();expect(finish).toBeDefined();
    fail(new EmailProviderError('AUTH'));await Promise.resolve();expect(t.events).not.toContain('release');finish();await work;expect(t.events.indexOf('release')).toBeGreaterThan(t.events.indexOf('sibling-finished'));
  });
  it('temporarily reduces admission after rate limiting and recovers without resetting items',async()=>{
    const t=setup();let now=0;jest.spyOn(Date,'now').mockImplementation(()=>now);
    for(let i=0;i<4;i++)t.rows.push(part('limited'+i,'root.'+i));
    t.reader.durableDownload.mockRejectedValue(new EmailProviderError('RATE_LIMIT'));
    await t.worker.step(t.run);const retries=t.rows.filter(r=>r.state==='RETRY').length;expect(retries).toBeGreaterThan(0);expect(t.rows.every(r=>['RETRY','DISCOVERED'].includes(r.state))).toBe(true);
    let active=0,peak=0;t.reader.durableDownload.mockImplementation(async()=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setImmediate(resolve));active--;return Buffer.from('pdf');});
    for(let i=0;i<4;i++)t.rows.push(part('next'+i,'root.'+(i+4)));
    await t.worker.step(t.run);expect(t.reader.durableDownload).toHaveBeenCalledTimes(8);expect(peak).toBe(1);peak=0;
    now=61000;for(let i=0;i<4;i++)t.rows.push(part('recovered'+i,'root.'+(i+8)));await t.worker.step(t.run);expect(t.reader.durableDownload).toHaveBeenCalledTimes(12);expect(peak).toBe(4);
    expect(t.rows.filter(r=>r.state==='RETRY')).toHaveLength(retries);
  });
  it('fills a free slot while another item is slow, then drains before returning',async()=>{
    let slow:any;const starts:number[]=[];const ends:number[]=[];
    const work=settleEmailPool([0,1,2,3],2,async item=>{starts.push(item);if(item===0)await new Promise(resolve=>slow=resolve);ends.push(item);});
    for(let i=0;i<20&&!ends.includes(3);i++)await Promise.resolve();expect(starts).toEqual([0,1,2,3]);expect(ends).toEqual([1,2,3]);slow();await work;expect(ends).toEqual([1,2,3,0]);
  });
  it('stops admission after failure or deadline and preserves unstarted durable work',async()=>{
    const starts:number[]=[];const results=await settleEmailPool([0,1,2,3],2,async i=>{starts.push(i);if(i===0)throw Error('fatal');});expect(starts).toEqual([0,1]);expect(results.some(x=>x.status==='rejected')).toBe(true);
    let allowed=true;const admitted:number[]=[];await settleEmailPool([0,1,2],1,async i=>{admitted.push(i);allowed=false;},()=>allowed);expect(admitted).toEqual([0]);
  });
  it('keeps SQL lane filters, due times and exact run scope together',async()=>{
    const query=jest.fn(async(_sql:string,_params?:any[])=>[]);const store=new EmailIntakeStore({query} as any);
    await store.items('r','part',8,'attachment');await store.items('r','part',2,'link');
    expect(query.mock.calls[0][0]).toContain("part_path NOT LIKE 'link:%'");expect(query.mock.calls[1][0]).toContain("part_path LIKE 'link:%'");
    for(const [sql] of query.mock.calls){expect(sql).toContain('run_id=?');expect(sql).toContain('next_attempt_at<=UTC_TIMESTAMP(3)');}
  });
  it('bounds configuration and records overlapping phase durations independently of wall time',async()=>{
    process.env.EMAIL_SCAN_CONCURRENCY='100';expect(emailScanConcurrency()).toBe(4);
    let now=0;jest.spyOn(Date,'now').mockImplementation(()=>now);const metrics=new EmailPullMetrics();let finish:any;
    const a=metrics.measure('network',()=>new Promise(resolve=>finish=resolve));now=10;await metrics.measure('network',async()=>{now=20;});finish();await a;
    expect(metrics.snapshot()).toMatchObject({wallMs:20,phaseSumsOverlap:true,phases:{network:{calls:2,sumMs:30}}});
  });
});
