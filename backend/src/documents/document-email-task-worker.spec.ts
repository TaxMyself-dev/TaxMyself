import {DocumentsService} from './documents.service';
import {DocumentEmailTasks} from './document-email-tasks.service';
import {DocumentEmailSchedulerController} from './document-email-scheduler.controller';
import {DocumentType} from '../enum';
import {DocumentEmailQueue} from './document-email-queue.service';

/** Models atomic conditional updates, with real queue code and a shared DB across workers. No external I/O. */
class Outbox {
 now=Date.now();rows=new Map<number,any>();documentAvailable=true;query=jest.fn(async(sql:string,args:any[]=[])=>{
  if(sql.includes("SET state = 'UNKNOWN'")){let affectedRows=0;for(const row of this.rows.values())if(row.state==='SENDING'&&row.leaseUntil<=this.now&&(!args.length||row.id===args[0])){row.state='UNKNOWN';row.token=null;row.updated=this.now;affectedRows++;}return {affectedRows};}
  if(sql.includes("SET state = 'SENDING'")){
   expect(sql).toContain('WHERE id = ?');expect(sql).toContain("state IN ('PENDING', 'RETRY')");expect(sql).toContain('next_attempt_at <= UTC_TIMESTAMP(3)');expect(sql).toContain('attempts < 5');
   const row=this.rows.get(args[1]);if(!row||!['PENDING','RETRY'].includes(row.state)||row.due>this.now||row.attempts>=5)return {affectedRows:0};
   Object.assign(row,{state:'SENDING',token:args[0],leaseUntil:this.now+120000,attempts:row.attempts+1,updated:this.now});return {affectedRows:1};
  }
  if(sql.includes('SELECT id, document_id, payload, attempts')){const row=this.rows.get(args[0]);return row&&row.token===args[1]&&row.state==='SENDING'?[{...row}]:[];}
  if(sql.startsWith('SELECT id FROM documents'))return this.documentAvailable?[{id:77}]:[];
  if(sql.includes('SET lease_until')){const row=this.rows.get(args[0]);if(!row||row.token!==args[1]||row.state!=='SENDING'||row.leaseUntil<=this.now)return {affectedRows:0};row.leaseUntil=this.now+120000;return {affectedRows:1};}
  if(sql.includes('SET state = ?')){const row=this.rows.get(args[4]);if(!row||row.token!==args[5]||row.state!=='SENDING')return {affectedRows:0};Object.assign(row,{state:args[0],code:args[1],due:this.now+args[2]*1000,token:null,updated:this.now});return {affectedRows:1};}
  if(sql.includes('SELECT id, state, attempts')){const row=this.rows.get(args[0]);return row?[{...row,due_at:new Date(row.due).toISOString()}]:[];}
  if(sql.startsWith('SELECT DATE_FORMAT(UTC_TIMESTAMP'))return [{cutoff:this.key(this.now)}];
  if(sql.includes('AS updated_key')){
   expect(sql).toContain("state IN ('PENDING','RETRY')");expect(sql).toContain('attempts < 5');expect(sql).toContain('next_attempt_at <= UTC_TIMESTAMP(3)');
   const eligible=[...this.rows.values()].filter(row=>['PENDING','RETRY'].includes(row.state)&&row.attempts<5&&row.due<=this.now&&row.updated<=this.now-60000&&(this.key(row.updated)>args[1]||(this.key(row.updated)===args[1]&&row.id>args[3]))).sort((a,b)=>a.updated-b.updated||a.id-b.id);
   return eligible.slice(0,50).map(row=>({...row,due_at:new Date(row.due).toISOString(),updated_key:this.key(row.updated)}));
  }
  if(sql.includes('SET updated_at')){const row=this.rows.get(args[0]);if(row&&['PENDING','RETRY'].includes(row.state))row.updated=this.now;return {affectedRows:1};}
  throw Error('Unexpected SQL in outbox model');
 });
 key(time:number){return new Date(time).toISOString().replace('T',' ').replace('Z','000');}
 add(id=1,patch:any={}){const row={id,document_id:77,payload:{to:'synthetic@example.invalid',subject:'test',text:'test',attachmentName:'test.pdf',filePath:'synthetic/original.pdf'},state:'PENDING',attempts:0,due:this.now-1000,updated:this.now-120000,...patch};this.rows.set(id,row);return row;}
}

describe('DB-authoritative document task worker and recovery',()=>{
 let env:NodeJS.ProcessEnv,db:Outbox,mail:any,tasks:any,queue:DocumentEmailQueue;
 const worker=()=>{const q=new DocumentEmailQueue(db as any,mail,tasks);jest.spyOn(q as any,'downloadAttachment').mockResolvedValue(Buffer.from('%PDF-test'));return q;};
 beforeEach(()=>{env={...process.env};Object.assign(process.env,{DOCUMENT_EMAIL_QUEUE_ENABLED:'true',DOCUMENT_EMAIL_QUEUE_RUNNER:'tasks'});db=new Outbox();mail={sendMailWithAttachment:jest.fn().mockResolvedValue(undefined)};tasks={enqueue:jest.fn().mockResolvedValue(true)};queue=worker();});
 afterEach(()=>{process.env=env;jest.restoreAllMocks();});
 it('issuance succeeds at 500ms and Scheduler repairs a slow/ambiguous enqueue without duplicate mail',async()=>{
  jest.useFakeTimers().setSystemTime(new Date('2026-11-28T19:00:00Z'));
  try {
   db.now=Date.now();let committed=false,staged:any;const published:{id:number}[]=[];
   Object.assign(process.env,{
    DOCUMENT_EMAIL_TASKS_PROJECT_ID:'keepintax-dev',DOCUMENT_EMAIL_TASKS_LOCATION:'europe-west1',
    DOCUMENT_EMAIL_TASKS_QUEUE:'document-email-dev',DOCUMENT_EMAIL_TASKS_EXPECTED_DATABASE:'keepintax-dev',
    DOCUMENT_EMAIL_TASKS_TARGET_URL:'https://dev.example.com/internal/document-email/task',DOCUMENT_EMAIL_TASKS_AUDIENCE:'https://dev.example.com',
    DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT:'document-worker@keepintax-dev.iam.gserviceaccount.com',DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT_SUB:'123456789012345678901',
    DOCUMENT_EMAIL_RECOVERY_AUDIENCE:'https://dev.example.com',DOCUMENT_EMAIL_RECOVERY_SERVICE_ACCOUNT:'document-repair@keepintax-dev.iam.gserviceaccount.com',DOCUMENT_EMAIL_RECOVERY_SERVICE_ACCOUNT_SUB:'123456789012345678902'});
   const transport={verify:jest.fn(),create:jest.fn()
    .mockImplementationOnce((_parent:string,task:any)=>{
     expect(committed).toBe(true);published.push(JSON.parse(Buffer.from(task.httpRequest.body,'base64').toString()));
     // Google accepted the task, but the producer never receives the response.
     return new Promise<void>(()=>{});
    })
    .mockImplementationOnce((_parent:string,task:any)=>new Promise<void>(resolve=>setTimeout(()=>{
     published.push(JSON.parse(Buffer.from(task.httpRequest.body,'base64').toString()));resolve();
    },1000)))};
   tasks=new DocumentEmailTasks({options:{database:'keepintax-dev'}} as any,transport);tasks.onModuleInit();queue=worker();
   const repo={save:jest.fn(async row=>row),update:jest.fn()};
   const runner={manager:{getRepository:()=>repo,query:jest.fn(async(_sql:string,args:any[])=>{
    expect(committed).toBe(false);staged={document_id:args[0],payload:JSON.parse(args[1])};return {insertId:1};
   })},connect:jest.fn(),startTransaction:jest.fn(),commitTransaction:jest.fn(async()=>{
    committed=true;db.add(1,{...staged,due:db.now,updated:db.now});
   }),rollbackTransaction:jest.fn(),release:jest.fn()};
   const service:any=Object.create(DocumentsService.prototype);
   Object.assign(service,{dataSource:{createQueryRunner:()=>runner},documentEmailQueue:queue,
    incrementGeneralIndex:jest.fn().mockResolvedValue({currentIndex:100}),incrementCurrentIndex:jest.fn().mockResolvedValue({currentIndex:20}),
    deleteDraft:jest.fn(),saveDocInfo:jest.fn().mockResolvedValue({id:99}),saveLinesInfo:jest.fn(),savePaymentsInfo:jest.fn(),
    generatePdfPair:jest.fn().mockResolvedValue({original:Buffer.from('signed-original'),copy:Buffer.from('signed-copy'),originalFilePath:'original-path',copyFilePath:'copy-path'}),
    deleteFromFirebase:jest.fn(),businessService:{getBusinessByNumber:jest.fn().mockResolvedValue({businessName:'synthetic'})},mailService:mail});
   const payload={docData:{issuerBusinessNumber:'synthetic',docType:DocumentType.PRICE_QUOTE,recipientName:'Synthetic',recipientEmail:'synthetic@example.invalid',sendEmailToRecipient:true},linesData:[],paymentData:[]};
   let completed=false;const start=Date.now(),creation=service.createDoc(payload,'owner').then(result=>{completed=true;return result;});
   await jest.advanceTimersByTimeAsync(0);expect(transport.create).toHaveBeenCalledTimes(1);
   await jest.advanceTimersByTimeAsync(499);expect(completed).toBe(false);
   await jest.advanceTimersByTimeAsync(1);const result=await creation;
   expect(result.success).toBe(true);expect(result.emailStatus).toBe('QUEUED');expect(Date.now()-start).toBe(500);
   expect(runner.rollbackTransaction).not.toHaveBeenCalled();expect(db.rows.get(1).state).toBe('PENDING');expect(mail.sendMailWithAttachment).not.toHaveBeenCalled();
   await jest.advanceTimersByTimeAsync(61000);db.now=Date.now();
   const repair=new DocumentEmailSchedulerController(queue).repair();
   await jest.advanceTimersByTimeAsync(500);expect(published).toHaveLength(1);
   await jest.advanceTimersByTimeAsync(500);expect((await repair).enqueued).toBe(1);expect(published).toEqual([{id:1},{id:1}]);
   // Both accepted initial task and repaired task can arrive: the lease prevents concurrent send.
   let finish:()=>void;mail.sendMailWithAttachment.mockReturnValue(new Promise<void>(r=>finish=r));
   const first=queue.processTask(published[0].id);await jest.advanceTimersByTimeAsync(0);
   expect(mail.sendMailWithAttachment).toHaveBeenCalledTimes(1);
   expect(await worker().processTask(published[1].id)).toEqual({processed:false});finish();await first;
   await worker().processTask(1);expect(mail.sendMailWithAttachment).toHaveBeenCalledTimes(1);expect(db.rows.get(1).state).toBe('SENT');
  } finally {jest.useRealTimers();}
 });
 it('two workers and duplicate/redelivered tasks send once; terminal state survives another delivery',async()=>{
  const row=db.add();let finish:()=>void;mail.sendMailWithAttachment.mockReturnValue(new Promise<void>(r=>finish=r));
  const first=queue.processTask(1);while(!mail.sendMailWithAttachment.mock.calls.length)await Promise.resolve();
  expect(await worker().processTask(1)).toEqual({processed:false});expect(row.attempts).toBe(1);
  finish();await first;await worker().processTask(1);expect(mail.sendMailWithAttachment).toHaveBeenCalledTimes(1);expect(row.state).toBe('SENT');expect(tasks.enqueue).not.toHaveBeenCalled();
 });
 it.each(['SENT','FAILED','CANCELLED','UNKNOWN'])('acknowledges %s without another claim, attempt or send',async state=>{
  const row=db.add(1,{state,attempts:2});expect(await queue.processTask(1)).toEqual({processed:false});expect(row.attempts).toBe(2);expect(mail.sendMailWithAttachment).not.toHaveBeenCalled();expect(tasks.enqueue).not.toHaveBeenCalled();
 });
 it('acknowledges a deleted/missing outbox job without sending',async()=>{expect(await queue.processTask(999)).toEqual({processed:false});expect(mail.sendMailWithAttachment).not.toHaveBeenCalled();});
 it('does not claim RETRY before its DB date; schedules that exact date without incrementing attempts',async()=>{
  const row=db.add(1,{state:'RETRY',attempts:2,due:db.now+30000});await queue.processTask(1);
  expect(mail.sendMailWithAttachment).not.toHaveBeenCalled();expect(row.attempts).toBe(2);expect(tasks.enqueue).toHaveBeenCalledWith(1,new Date(row.due),expect.stringContaining('due:2:'),true);
  db.now+=30000;await queue.processTask(1);expect(mail.sendMailWithAttachment).toHaveBeenCalledTimes(1);expect(row.attempts).toBe(3);
 });
 it('an explicit 429 retains app retry timing; transport retry never bypasses that DB date',async()=>{
  const row=db.add();mail.sendMailWithAttachment.mockRejectedValue({status:429});await queue.processTask(1);
  expect(row.state).toBe('RETRY');expect(row.due-db.now).toBe(30000);await queue.processTask(1);expect(mail.sendMailWithAttachment).toHaveBeenCalledTimes(1);expect(row.attempts).toBe(1);
 });
 it('stops at the existing fifth safe send attempt',async()=>{
  const row=db.add(1,{state:'RETRY',attempts:4});mail.sendMailWithAttachment.mockRejectedValue({status:429});await queue.processTask(1);
  expect(row.state).toBe('FAILED');expect(row.attempts).toBe(5);expect(tasks.enqueue).not.toHaveBeenCalled();
 });
 it.each([{status:500},{code:'ETIMEDOUT'}])('never republishes ambiguous mail %j',async error=>{
  const row=db.add();mail.sendMailWithAttachment.mockRejectedValue(error);await queue.processTask(1);await queue.processTask(1);
  expect(row.state).toBe('UNKNOWN');expect(mail.sendMailWithAttachment).toHaveBeenCalledTimes(1);expect(tasks.enqueue).not.toHaveBeenCalled();
 });
 it('fences a worker that loses its lease before calling the provider',async()=>{
  const row=db.add();jest.spyOn(queue as any,'downloadAttachment').mockImplementation(async()=>{row.token='new-lease';return Buffer.from('pdf');});
  await queue.processTask(1);expect(mail.sendMailWithAttachment).not.toHaveBeenCalled();
 });
 it('quarantines expired SENDING rather than resending, while not touching another job in the ID worker',async()=>{
  const row=db.add(1,{state:'SENDING',leaseUntil:db.now-1}),other=db.add(2,{state:'SENDING',leaseUntil:db.now-1});
  await queue.processTask(1);expect(row.state).toBe('UNKNOWN');expect(other.state).toBe('SENDING');expect(mail.sendMailWithAttachment).not.toHaveBeenCalled();
 });
 it('retains safe retry state if retry task creation fails; later task delivery or recovery can publish it',async()=>{
  const row=db.add();jest.spyOn(queue as any,'downloadAttachment').mockRejectedValue(Error('storage down'));tasks.enqueue.mockResolvedValue(false);
  await expect(queue.processTask(1)).rejects.toThrow('RETRY_TASK_ENQUEUE_FAILED');expect(row.state).toBe('RETRY');
  tasks.enqueue.mockResolvedValue(true);await queue.processTask(1);expect(row.attempts).toBe(1);expect(mail.sendMailWithAttachment).not.toHaveBeenCalled();
 });
 it('recovers commit/enqueue gaps and exhausted/lost task names with fresh generations, never sending inline',async()=>{
  const row=db.add();await queue.recoverTasks();const initialGeneration=tasks.enqueue.mock.calls[0][2];
  expect(row.state).toBe('PENDING');expect(row.attempts).toBe(0);expect(mail.sendMailWithAttachment).not.toHaveBeenCalled();
  jest.spyOn(Date,'now').mockReturnValue(Date.now()+61000);db.now+=61000;await worker().recoverTasks();
  expect(tasks.enqueue).toHaveBeenCalledTimes(2);expect(tasks.enqueue.mock.calls[1][2]).not.toBe(initialGeneration);
 });
 it('recovery respects DB due dates and terminal/UNKNOWN work, quarantining expired in-flight work',async()=>{
  db.add(1,{state:'RETRY',due:db.now+10000});db.add(2,{state:'UNKNOWN'});db.add(3,{state:'SENT'});db.add(4,{state:'SENDING',leaseUntil:db.now-1});
  await queue.recoverTasks();expect(tasks.enqueue).not.toHaveBeenCalled();expect(db.rows.get(4).state).toBe('UNKNOWN');expect(mail.sendMailWithAttachment).not.toHaveBeenCalled();
 });
 it('partial enqueue failures remain pending and do not stop another job being recovered',async()=>{
  const first=db.add(),second=db.add(2);tasks.enqueue.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect(await queue.recoverTasks()).toEqual({processed:0,enqueued:1,failed:1,capped:false});expect(first.updated).toBe(db.now);expect(second.updated).toBe(db.now);
 });
 it('slow failed admissions reaching the time budget do not starve another job on the next scan',async()=>{
  const base=Date.now();let now=base;jest.spyOn(Date,'now').mockImplementation(()=>now);
  db.now=base;const first=db.add(),second=db.add(2);
  tasks.enqueue.mockImplementationOnce(async()=>{now+=45001;return false;}).mockResolvedValue(true);
  const result=await queue.recoverTasks();expect(result.capped).toBe(true);expect(result.failed).toBe(1);
  expect(first.state).toBe('PENDING');expect(first.attempts).toBe(0);
  now+=61000;db.now=now;await worker().recoverTasks();expect(tasks.enqueue.mock.calls[1][0]).toBe(second.id);
 });
 it('bounds recovery scans and uses age fairness to avoid starving later IDs',async()=>{
  for(let id=1;id<=201;id++)db.add(id);expect((await queue.recoverTasks()).capped).toBe(true);expect(tasks.enqueue).toHaveBeenCalledTimes(200);
  db.now+=61000;await worker().recoverTasks();expect(tasks.enqueue.mock.calls[200][0]).toBe(201);expect(mail.sendMailWithAttachment).not.toHaveBeenCalled();
 });
 it('does not start recovery in cron, disabled mode, or via the local tick in tasks mode',async()=>{
  db.add();await queue.tick();expect(tasks.enqueue).not.toHaveBeenCalled();expect(db.query).not.toHaveBeenCalled();
  process.env.DOCUMENT_EMAIL_QUEUE_ENABLED='false';await queue.recoverTasks();await queue.processTask(1);expect(db.query).not.toHaveBeenCalled();
 });
 it('tasks mode post-commit kick neither retains PDF bytes nor invokes the sender',async()=>{
  await queue.kick(1,Buffer.from('pdf'));expect(tasks.enqueue).toHaveBeenCalledWith(1);expect(mail.sendMailWithAttachment).not.toHaveBeenCalled();expect(db.query).not.toHaveBeenCalled();expect((queue as any).attachmentBytes).toBe(0);
 });
});
