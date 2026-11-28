import {DocumentEmailTasks, DOCUMENT_EMAIL_ENQUEUE_TIMEOUT_MS} from './document-email-tasks.service';
import {DocumentEmailTaskController, DocumentEmailTaskGuard} from './document-email-task.controller';
import {DocumentEmailSchedulerGuard} from './document-email-scheduler.guard';
import {DocumentEmailSchedulerController} from './document-email-scheduler.controller';
import {BadRequestException, ServiceUnavailableException, UnauthorizedException} from '@nestjs/common';

describe('document email task transport and exact identities',()=>{
 let previous:NodeJS.ProcessEnv,transport:any,tasks:DocumentEmailTasks,claims:any;
 const context=(authorization?:unknown):any=>({switchToHttp:()=>({getRequest:()=>({headers:{authorization,'x-cloudtasks-taskname':'spoofed'}})})});
 beforeEach(()=>{
  previous={...process.env};Object.assign(process.env,{
   DOCUMENT_EMAIL_QUEUE_ENABLED:'true',DOCUMENT_EMAIL_QUEUE_RUNNER:'tasks',
   DOCUMENT_EMAIL_TASKS_PROJECT_ID:'keepintax-dev',DOCUMENT_EMAIL_TASKS_LOCATION:'europe-west1',
   DOCUMENT_EMAIL_TASKS_QUEUE:'document-email-dev',DOCUMENT_EMAIL_TASKS_EXPECTED_DATABASE:'keepintax-dev',
   DOCUMENT_EMAIL_TASKS_TARGET_URL:'https://dev.example.com/internal/document-email/task',DOCUMENT_EMAIL_TASKS_AUDIENCE:'https://dev.example.com',
   DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT:'document-worker@keepintax-dev.iam.gserviceaccount.com',DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT_SUB:'123456789012345678901',
   DOCUMENT_EMAIL_RECOVERY_AUDIENCE:'https://dev.example.com',DOCUMENT_EMAIL_RECOVERY_SERVICE_ACCOUNT:'document-repair@keepintax-dev.iam.gserviceaccount.com',DOCUMENT_EMAIL_RECOVERY_SERVICE_ACCOUNT_SUB:'123456789012345678902'});
  claims={aud:'https://dev.example.com',email:process.env.DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT,sub:process.env.DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT_SUB,
   email_verified:true,iss:'https://accounts.google.com',exp:Date.now()/1000+3600};
  transport={create:jest.fn().mockResolvedValue(undefined),verify:jest.fn(async()=>claims)};
  tasks=new DocumentEmailTasks({options:{database:'keepintax-dev'}} as any,transport);
  jest.spyOn(console,'warn').mockImplementation(()=>{});
 });
 afterEach(()=>{process.env=previous;jest.useRealTimers();jest.restoreAllMocks();});
 it('creates a dedicated task containing only the outbox id, with deterministic names and distinct recovery generations',async()=>{
  tasks.onModuleInit();await tasks.enqueue(12);await tasks.enqueue(12);
  const [parent,task,options]=transport.create.mock.calls[0];
  expect(parent).toBe('projects/keepintax-dev/locations/europe-west1/queues/document-email-dev');
  expect(JSON.parse(Buffer.from(task.httpRequest.body,'base64').toString())).toEqual({id:12});
  expect(task.httpRequest.oidcToken).toEqual({serviceAccountEmail:process.env.DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT,audience:'https://dev.example.com'});
  expect(task.dispatchDeadline).toBe('120s');expect(options.timeoutMs).toBe(3000);
  expect(transport.create.mock.calls[1][1].name).toBe(task.name);
  await tasks.enqueue(12,new Date(),'repair:1');await tasks.enqueue(12,new Date(),'repair:2');
  expect(transport.create.mock.calls[2][1].name).not.toBe(task.name);
  expect(transport.create.mock.calls[3][1].name).not.toBe(transport.create.mock.calls[2][1].name);
 });
 it('returns recoverable failure on enqueue error and acknowledges exact ALREADY_EXISTS only',async()=>{
  transport.create.mockRejectedValueOnce({response:{status:409,data:{error:{status:'ALREADY_EXISTS'}}}});
  expect(await tasks.enqueue(1)).toBe(true);transport.create.mockRejectedValueOnce(Error('unavailable'));
  expect(await tasks.enqueue(1)).toBe(false);
  transport.create.mockRejectedValueOnce({response:{status:409,data:{error:{status:'OTHER'}}}});
  expect(await tasks.enqueue(1)).toBe(false);
 });
 it('bounds the entire create operation including credential acquisition and aborts late creation',async()=>{
  jest.useFakeTimers();transport.create.mockImplementation(()=>new Promise(()=>{}));
  const operation=tasks.enqueue(1);await jest.advanceTimersByTimeAsync(DOCUMENT_EMAIL_ENQUEUE_TIMEOUT_MS);
  expect(await operation).toBe(false);expect(transport.create.mock.calls[0][2].signal.aborted).toBe(true);
 });
 it.each(['DOCUMENT_EMAIL_TASKS_PROJECT_ID','DOCUMENT_EMAIL_TASKS_LOCATION','DOCUMENT_EMAIL_TASKS_QUEUE','DOCUMENT_EMAIL_TASKS_EXPECTED_DATABASE',
  'DOCUMENT_EMAIL_TASKS_TARGET_URL','DOCUMENT_EMAIL_TASKS_AUDIENCE','DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT','DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT_SUB',
  'DOCUMENT_EMAIL_RECOVERY_AUDIENCE','DOCUMENT_EMAIL_RECOVERY_SERVICE_ACCOUNT','DOCUMENT_EMAIL_RECOVERY_SERVICE_ACCOUNT_SUB'])('fails startup when %s is missing',field=>{
   delete process.env[field];expect(()=>tasks.onModuleInit()).toThrow();
  });
 it('rejects wrong DB, billing queue reuse, insecure/redirected or cross-origin targets',()=>{
  process.env.DOCUMENT_EMAIL_TASKS_EXPECTED_DATABASE='other';expect(()=>tasks.onModuleInit()).toThrow();process.env.DOCUMENT_EMAIL_TASKS_EXPECTED_DATABASE='keepintax-dev';
  process.env.BILLING_TASKS_QUEUE='document-email-dev';expect(()=>tasks.onModuleInit()).toThrow();delete process.env.BILLING_TASKS_QUEUE;
  for(const url of ['http://dev.example.com/internal/document-email/task','https://dev.example.com/other','https://other.example.com/internal/document-email/task','https://dev.example.com/internal/document-email/task?x=1']){
   process.env.DOCUMENT_EMAIL_TASKS_TARGET_URL=url;expect(()=>tasks.onModuleInit()).toThrow();
  }
 });
 it('rejects invalid queue IDs before task creation',()=>{process.env.DOCUMENT_EMAIL_TASKS_QUEUE='invalid_queue';expect(()=>tasks.onModuleInit()).toThrow();expect(transport.create).not.toHaveBeenCalled();});
 it('never contacts Google while disabled or in local/legacy scheduler mode',async()=>{
  for(const runner of ['cron','scheduler']){process.env.DOCUMENT_EMAIL_QUEUE_RUNNER=runner;tasks.onModuleInit();expect(await tasks.enqueue(1)).toBe(false);expect(await tasks.verifyAuthorization('Bearer token')).toBe(false);}
  process.env.DOCUMENT_EMAIL_QUEUE_RUNNER='tasks';process.env.DOCUMENT_EMAIL_QUEUE_ENABLED='false';delete process.env.DOCUMENT_EMAIL_TASKS_TARGET_URL;
  tasks.onModuleInit();expect(await tasks.enqueue(1)).toBe(false);expect(transport.create).not.toHaveBeenCalled();expect(transport.verify).not.toHaveBeenCalled();
 });
 it('accepts only exact worker claims and keeps recovery identity separate from worker/billing/AI',async()=>{
  const worker=new DocumentEmailTaskGuard(tasks),repair=new DocumentEmailSchedulerGuard(undefined,tasks);
  expect(await worker.canActivate(context('Bearer token'))).toBe(true);
  await expect(repair.canActivate(context('Bearer token'))).rejects.toBeInstanceOf(UnauthorizedException);
  claims={...claims,email:process.env.DOCUMENT_EMAIL_RECOVERY_SERVICE_ACCOUNT,sub:process.env.DOCUMENT_EMAIL_RECOVERY_SERVICE_ACCOUNT_SUB};
  expect(await repair.canActivate(context('Bearer token'))).toBe(true);
  await expect(worker.canActivate(context('Bearer token'))).rejects.toBeInstanceOf(UnauthorizedException);
 });
 it.each(['aud','email','sub','email_verified','iss','exp'])('rejects wrong worker %s',async field=>{
  claims[field]=field==='email_verified'?false:field==='exp'?0:'wrong';
  expect(await tasks.verifyAuthorization('Bearer token')).toBe(false);
 });
 it.each([undefined,'Basic token','Bearer two tokens',['Bearer token']])('ignores Cloud Tasks header spoofing and malformed authorization %j',async header=>{
  await expect(new DocumentEmailTaskGuard(tasks).canActivate(context(header))).rejects.toBeInstanceOf(UnauthorizedException);
  expect(transport.verify).not.toHaveBeenCalled();
 });
 it('does not authorize using a stalled verifier',async()=>{
  jest.useFakeTimers();transport.verify.mockImplementation(()=>new Promise(()=>{}));const result=tasks.verifyAuthorization('Bearer token');
  await jest.advanceTimersByTimeAsync(5000);expect(await result).toBe(false);
 });
 it('validates id-only payload before touching jobs and returns 503 for recoverable work errors',async()=>{
  const queue={processTask:jest.fn().mockResolvedValue({processed:true})},controller=new DocumentEmailTaskController(queue as any);
  for(const body of [null,[],{}, {id:'1'},{id:0},{id:1.5},{id:1,to:'private'}, {id:Infinity}])await expect(controller.run(body)).rejects.toBeInstanceOf(BadRequestException);
  expect(queue.processTask).not.toHaveBeenCalled();expect(await controller.run({id:1})).toEqual({processed:true});
  queue.processTask.mockRejectedValue(Error('private details'));await expect(controller.run({id:1})).rejects.toBeInstanceOf(ServiceUnavailableException);
 });
 it('recovery route never falls back to legacy delivery and reports partial failure/cap',async()=>{
  const queue={round:jest.fn(),recoverTasks:jest.fn().mockResolvedValue({processed:0,enqueued:1,failed:0,capped:false})};
  const controller=new DocumentEmailSchedulerController(queue as any);expect(await controller.repair()).toEqual({processed:0,enqueued:1,failed:0,capped:false});
  expect(queue.round).not.toHaveBeenCalled();queue.recoverTasks.mockResolvedValue({failed:1});await expect(controller.repair()).rejects.toBeInstanceOf(ServiceUnavailableException);
  queue.recoverTasks.mockResolvedValue({capped:true});await expect(controller.repair()).rejects.toBeInstanceOf(ServiceUnavailableException);
 });
});
