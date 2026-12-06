import {EmailIntakeStore} from './email-intake.store';
import {EmailIntakeRunsService} from './email-intake-runs.service';

describe('interrupted import diagnostics and paid reservation retention',()=>{
 it('merges telemetry patches instead of dropping the prior paid reservation',async()=>{
  const query=jest.fn(async(sql:string,_p?:unknown[])=>sql.startsWith('SELECT')?[{lease_token:'lease'}]:{affectedRows:1});
  const store=new EmailIntakeStore({transaction:async(fn:any)=>fn({query})} as any);
  const run:any={id:'run'};const item:any={id:'source'};
  await store.linkTelemetry(run,'lease',item,{paidAttemptReserved:true});
  await store.linkTelemetry(run,'lease',item,{calls:1,ms:123});
  await store.linkTelemetry(run,'lease',item,{failure:{stage:'browser_download'}});
  const updates=query.mock.calls.filter(([sql])=>sql.startsWith('UPDATE'));
  expect(updates).toHaveLength(3);
  for(const [sql,args] of updates){expect(sql).toContain('JSON_MERGE_PATCH');expect(sql).toContain("JSON_EXTRACT(source_metadata_json,'$.linkDownloadMetrics')");expect(sql).toContain('WHERE id=? AND run_id=?');expect(args.slice(1)).toEqual(['source','run']);}
 });
 it('logs the original storage cause without private SQL, URLs or payloads',()=>{
  const service=new EmailIntakeRunsService({} as any,{} as any,{} as any,{} as any,{} as any);
  const warn=jest.spyOn((service as any).logger,'warn').mockImplementation(()=>{});
  const cause=Object.assign(new Error('SELECT private https://secret/?token=private'),{code:'ER_LOCK_DEADLOCK',errno:1213,sqlState:'40001',sql:'private'});
  (service as any).logFailure({id:'run',integration_id:1},'download_attachment',Object.assign(new Error('Durable Gmail storage unavailable'),{cause}));
  const data=JSON.parse(String(warn.mock.calls[0][0]));
  expect(data.causes).toEqual(expect.arrayContaining([expect.objectContaining({code:'ER_LOCK_DEADLOCK',errno:1213,sqlState:'40001'})]));
  expect(JSON.stringify(data)).not.toMatch(/SELECT|private|https|secret|token/);warn.mockRestore();
 });
 it('does not select interrupted paid/unknown link attempts for automatic replay',async()=>{
  const query=jest.fn(async(_sql:string,_p:any[])=>[]);const store=new EmailIntakeStore({query} as any);
  await store.items('run','part');
  const sql=query.mock.calls[0][0];expect(sql).toContain("state IN ('DISCOVERED','RETRY')");expect(sql).not.toContain("'BLOCKED'");
 });
});
