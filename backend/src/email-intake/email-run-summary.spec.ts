import { EmailIntakeStore } from './email-intake.store';
it('groups reasons without losing state totals or counting them twice; returns no source URLs',async()=>{
 const query=jest.fn(async(sql:string)=>{
  if(sql.includes("part_path<>'@message'"))return [
   {state:'BLOCKED',error_code:'LINK_ACCESS_REQUIRED',scope:'link',count:'2'},
   {state:'BLOCKED',error_code:'LINK_EXPIRED',scope:'link',count:'5'},
   {state:'RETRY',error_code:'ATTACHMENT_RETRY',scope:'attachment',count:'1'},
   {state:'IMPORTED',error_code:null,scope:'attachment',count:'9'}];
  if(sql.includes("part_path='@message'"))return [{state:'SCANNED',count:'35'},{state:'BLOCKED',error_code:'MESSAGE_RETRY',count:'1'}];
  return [{state:'PASSWORD_REQUIRED',count:'1'}];
 });
 const store=new EmailIntakeStore({query} as any);
 const result=await store.summary({id:'run'} as any);
 expect(result.attachments).toEqual({BLOCKED:7,RETRY:1,IMPORTED:9});
 expect(result.sourceCounts).toEqual({links:7,attachments:10});
 expect(result.issues).toEqual([
  {scope:'link',state:'BLOCKED',code:'LINK_ACCESS_REQUIRED',count:2},
  {scope:'link',state:'BLOCKED',code:'LINK_EXPIRED',count:5},
  {scope:'attachment',state:'RETRY',code:'ATTACHMENT_RETRY',count:1},
  {scope:'message',state:'BLOCKED',code:'MESSAGE_RETRY',count:1}]);
 expect(result.documents).toEqual({PASSWORD_REQUIRED:1});
 expect(query.mock.calls.every(([,args]:any)=>args[0]==='run')).toBe(true);
 expect(JSON.stringify(result)).not.toContain('source_metadata');
});

it('finishes a scan with expected manual download cases and records its terminal analysis timestamp',async()=>{
 const query=jest.fn(async(sql:string)=>sql.startsWith('SELECT scan_state')?[{scan_state:'DONE'}]:{affectedRows:1});const store=new EmailIntakeStore({query} as any);
 jest.spyOn(store,'summary').mockResolvedValue({messages:{SCANNED:35},attachments:{BLOCKED:7,IMPORTED:9},documents:{AWAITING_APPROVAL:1,PASSWORD_REQUIRED:1}} as any);
 expect((await store.refreshRun({id:'r'} as any)).pull).toBe('COMPLETE');
 const update=query.mock.calls.find(([sql])=>sql.startsWith('UPDATE')) as any;expect(update[1][2]).toBe('ATTENTION');expect(update[0]).toContain("processing_finished_at=IF(? IN ('COMPLETE','PARTIAL') AND ? IN ('COMPLETE','ATTENTION')");
});


it.each(['ACCESS','AUTH','CONFIG','USER_CANCELLED','TRANSIENT'])('does not revive a stopped scan on status refresh (%s)',async(error_code)=>{
 const query=jest.fn(async(sql:string)=>sql.startsWith('SELECT scan_state')?[{scan_state:'PAGING',pull_state:'PARTIAL',error_code}]:{affectedRows:1});
 const store=new EmailIntakeStore({query} as any);
 jest.spyOn(store,'summary').mockResolvedValue({messages:{DISCOVERED:2},attachments:{},documents:{}} as any);
 expect((await store.refreshRun({id:'stopped'} as any)).pull).toBe('PARTIAL');
 const update=query.mock.calls.find(([sql])=>sql.startsWith('UPDATE')) as any;
 expect(update[1][1]).toBe('PARTIAL');
 expect(update[0]).toContain("pull_state=IF(pull_state='PARTIAL' AND error_code IS NOT NULL,pull_state,?)");
});
it('does not report completion when a status poll is fenced by a live scanner lease',async()=>{
 const query=jest.fn(async(sql:string)=>sql.startsWith('SELECT scan_state')?[{scan_state:'DONE'}]:sql.startsWith('SELECT pull_state')?[{pull_state:'RUNNING'}]:{affectedRows:0});
 const store=new EmailIntakeStore({query} as any);jest.spyOn(store,'summary').mockResolvedValue({messages:{SCANNED:1},attachments:{BLOCKED:1},documents:{}} as any);
 expect((await store.refreshRun({id:'r'} as any)).pull).toBe('RUNNING');const update=query.mock.calls.find(([sql])=>sql.startsWith('UPDATE')) as any;
 expect(update[0]).toContain('lease_expires_at<=UTC_TIMESTAMP(3) OR lease_token=?');expect(update[0]).toContain("pending.state IN ('DISCOVERED','RETRY')");expect(update[1].slice(-2)).toEqual([null,'r']);
});
it('lets the drained scanner finalize using its own lease without removing the pending-source fence',async()=>{
 const query=jest.fn(async(sql:string)=>sql.startsWith('SELECT scan_state')?[{scan_state:'DONE'}]:sql.startsWith('SELECT pull_state')?[{pull_state:'COMPLETE'}]:{affectedRows:1});
 const store=new EmailIntakeStore({query} as any);jest.spyOn(store,'summary').mockResolvedValue({messages:{SCANNED:1},attachments:{IMPORTED:1},documents:{}} as any);
 expect((await store.refreshRun({id:'r'} as any,'owned-token')).pull).toBe('COMPLETE');const update=query.mock.calls.find(([sql])=>sql.startsWith('UPDATE')) as any;
 expect(update[1].slice(-2)).toEqual(['owned-token','r']);expect(update[0]).toContain('NOT EXISTS (SELECT 1 FROM email_import_items pending');
});

it('preserves lifecycle metadata while replacing old state totals rather than merging counters',async()=>{
 const query=jest.fn(async(sql:string)=>sql.startsWith('SELECT scan_state')?[{scan_state:'DONE'}]:{affectedRows:1});
 const store=new EmailIntakeStore({query} as any);jest.spyOn(store,'summary').mockResolvedValue({messages:{SCANNED:1},attachments:{},documents:{}} as any);
 await store.refreshRun({id:'r'} as any);
 const update=query.mock.calls.find(([sql])=>sql.startsWith('UPDATE')) as any;
 expect(update[0]).toContain("summary_json=JSON_MERGE_PATCH(CAST(? AS JSON),JSON_OBJECT('lifecycle',JSON_EXTRACT(summary_json,'$.lifecycle')))");
 expect(update[0]).not.toContain('JSON_MERGE_PATCH(COALESCE(summary_json');
});
it.each([
  { attachmentPending: 0, expected: 'COMPLETE' },
  { attachmentPending: 1, expected: 'RUNNING' },
])('ignores existing pending links with $attachmentPending attachment(s) pending', async ({attachmentPending, expected}) => {
  const query = jest.fn(async (sql: string) => sql.startsWith('SELECT scan_state') ? [{scan_state:'DONE'}] : {affectedRows:1});
  const store = new EmailIntakeStore({query} as any);
  jest.spyOn(store,'summary').mockResolvedValue({
    messages: {SCANNED: 2}, attachments: {DISCOVERED: 2 + attachmentPending},
    linkScans: {RETRY: 3}, pendingSources: {links: 2, attachments: attachmentPending}, documents: {},
  } as any);
  expect((await store.refreshRun({id:'r'} as any,'owned-token')).pull).toBe(expected);
  const [sql] = query.mock.calls.find(([statement]) => statement.startsWith('UPDATE'))!;
  expect(sql).toContain("pending.part_path<>'@link-scan' AND pending.part_path NOT LIKE 'link:%'");
});
