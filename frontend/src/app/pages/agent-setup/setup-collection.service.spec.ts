import { signal } from '@angular/core';
import { TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { HttpClient, HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { of, throwError, Subject } from 'rxjs';
import { SetupCollectionService } from './setup-collection.service';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { IntegrationsService } from '../../services/integrations.service';
import { SyncStatusService } from '../../services/sync-status.service';

describe('onboarding collection boundary',()=>{
  let updates:Subject<any>;
  let service:SetupCollectionService,owner:ReturnType<typeof signal<string|null>>,sync:any,mail:any;
  const stage=(runId:string,resultStatus='success')=>({fullSync:{runId,processStatus:'completed',resultStatus},sourceResults:[]});
  beforeEach(()=>{localStorage.removeItem('keepintax.home.mail-runs:owner');sessionStorage.removeItem('keepintax.setup.collection:owner');owner=signal<string|null>('owner');
    sync={triggerFreshFullSync:jasmine.createSpy().and.returnValue(of({previousRunId:'old'})),getSyncResponse:jasmine.createSpy().and.returnValue(of(stage('old')))};
    updates=new Subject();
    mail={runActivityChanges:updates.asObservable(),getGmailSyncStatus:jasmine.createSpy().and.returnValue(of({accounts:[],minFromDate:'2026-11-01',maxToDate:'2026-11-30'})),startRecentMailboxImport:jasmine.createSpy().and.returnValue(of({started:true}))};
    TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting(),{provide:MyAgentService,useValue:{context:()=>owner(),start:jasmine.createSpy().and.resolveTo({queued:true})}},{provide:SyncStatusService,useValue:sync},{provide:IntegrationsService,useValue:mail}]});
    service=TestBed.inject(SetupCollectionService);TestBed.flushEffects();
  });
  afterEach(()=>{localStorage.removeItem('keepintax.home.mail-runs:owner');owner.set(null);TestBed.flushEffects();sessionStorage.removeItem('keepintax.setup.collection:owner');});
  const verifiedBank = {id:'verified', authorization:'verified', provider:'bank', imported:'not_started'};
  const gmail = {id:'m1', authorization:'verified', provider:'gmail', mailboxKey:'primary', imported:'not_started'};
  const status = {synthetic:true, attempts:[verifiedBank, gmail], mailboxes:[gmail]};
  function response(path:string) {
    return TestBed.inject(HttpTestingController).expectOne(r=>r.url.endsWith('demo-data/onboarding/' + path));
  }
  it('renders only persisted batches, drains queued mail and never contacts production adapters', fakeAsync(() => {
    void service.startBankForClassification('owner', true);
    response('connections').flush(status); flushMicrotasks();
    const bank = response('connections/verified/collect');
    expect(bank.request.body).toEqual({});
    bank.flush({imported:'running', progress:{completed:12,total:120}}); flushMicrotasks();
    expect(service.jobs()[0].progress?.completed).toBe(12);
    void service.start('owner',true,false,true);
    tick(699);
    expect(service.jobs()[0].state).toBe('running');tick(1);
    response('connections/verified/collect').flush({imported:'completed',progress:{completed:120,total:120}});
    flushMicrotasks();response('connections').flush(status);flushMicrotasks();
    const mailRequest = response('mailboxes/m1/collect');
    expect(mailRequest.request.body).toEqual({});
    mailRequest.flush({imported:'running',progress:{completed:3,total:30,matched:2,review:1}});
    flushMicrotasks();expect(service.jobs()[1].progress?.matched).toBe(2);
    tick(700);
    response('mailboxes/m1/collect').flush({imported:'completed',progress:{completed:30,total:30,matched:27,review:3}});
    flushMicrotasks();
    expect(service.jobs().map(j=>j.state)).toEqual(['success','success']);
    expect(service.mailActive()).toBeFalse();
    expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();expect(mail.getGmailSyncStatus).not.toHaveBeenCalled();
    TestBed.inject(HttpTestingController).verify();
  }));
  it('collects each verified incomplete bank once, skipping completed and canceled attempts', fakeAsync(() => {
    void service.start('owner',true,true);
    response('connections').flush({...status,attempts:[
      {...verifiedBank,id:'prior',imported:'completed'}, {...verifiedBank,id:'card'},
      {...verifiedBank,id:'cancel',authorization:'canceled'}, verifiedBank,
    ]});flushMicrotasks();
    response('connections/card/collect').flush({imported:'completed'});flushMicrotasks();
    response('connections/verified/collect').flush({imported:'completed'});flushMicrotasks();
    expect(service.jobs().map(j=>j.state)).toEqual(['success','success','success']);
    TestBed.inject(HttpTestingController).verify();
  }));
  it('restores a completed mail counter only after confirming the attempt on the server', fakeAsync(() => {
    void service.start('owner',true,false,true);response('connections').flush(status);flushMicrotasks();
    response('mailboxes/m1/collect').flush({imported:'completed'});flushMicrotasks();
    owner.set(null);TestBed.flushEffects();owner.set('owner');TestBed.flushEffects();
    expect(service.jobs()).toEqual([]);
    response('connections').flush({...status,attempts:[{...gmail,imported:'completed',progress:{completed:45,total:45}}]});
    flushMicrotasks();expect(service.jobs()[0].progress?.completed).toBe(45);
    response('documents').flush({documents:Array.from({length:45},(_,i)=>({matched:i<44?'linked':null}))});flushMicrotasks();
    expect(service.jobs()[0].progress?.matched).toBe(44);
    expect(service.jobs()[0].progress?.review).toBe(1);
    TestBed.inject(HttpTestingController).verify();
  }));
  it('reconciles mail-first counts after bank collection and preserves manual links', fakeAsync(() => {
    void service.start('owner',true,false,true);response('connections').flush(status);flushMicrotasks();
    response('mailboxes/m1/collect').flush({imported:'completed',progress:{total:3,completed:3,matched:0,review:3}});
    flushMicrotasks();void service.start('owner',true,true);
    response('connections').flush(status);flushMicrotasks();
    response('connections/verified/collect').flush({imported:'completed'});flushMicrotasks();
    response('documents').flush({documents:[{matched:'id'}, {matched:null}, {matched:null}]});flushMicrotasks();
    const totals = () => service.jobs().find(j=>j.kind==='mail')?.progress;
    expect(totals()?.matched).toBe(1);
    service.updateDemoMatches('owner',2,3);
    expect(totals()?.review).toBe(1);
    TestBed.inject(HttpTestingController).verify();
  }));
  it('invalidates in-flight batches on reset even for the same signed-in owner', fakeAsync(() => {
    void service.start('owner',true,true); response('connections').flush(status);flushMicrotasks();
    const post=response('connections/verified/collect');
    service.resetForOwner('owner');post.flush({imported:'running'});tick(1000);
    expect(service.jobs()).toEqual([]);TestBed.inject(HttpTestingController).verify();
  }));
  it('resumes a running verified demo inbox in a new tab and retries without a real provider',fakeAsync(()=>{
    const uid='onboarding-demo-licensed-v1';
    sessionStorage.removeItem('keepintax.setup.collection:'+uid);
    owner.set(uid); TestBed.flushEffects();
    const data={...status,attempts:[verifiedBank,{...gmail,origin:'onboarding',imported:'running'}]};
    response('connections').flush(data); flushMicrotasks();
    response('connections').flush(data); flushMicrotasks();
    response('mailboxes/m1/collect').flush({imported:'running',progress:{completed:4,total:40}});
    flushMicrotasks();
    tick(1899);
    expect(service.jobs()[0].state).toBe('running');
    tick(1);
    response('mailboxes/m1/collect').flush({imported:'failed'});flushMicrotasks();
    void service.retryHomeMail(uid);
    response('connections').flush(data);flushMicrotasks();
    response('mailboxes/m1/collect').flush({imported:'completed'});flushMicrotasks();
    expect(service.jobs()[0].state).toBe('success');
    expect(mail.getGmailSyncStatus).not.toHaveBeenCalled();
    expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();
    TestBed.inject(HttpTestingController).verify();
    sessionStorage.removeItem('keepintax.setup.collection:'+uid);
  }));
  it('resumes only the saved verified attempt after refresh and exposes failures for retry', fakeAsync(() => {
    void service.start('owner',true,false,true);response('connections').flush(status);flushMicrotasks();
    response('mailboxes/m1/collect').flush({imported:'running',progress:{completed:1,total:30}});flushMicrotasks();
    owner.set(null);TestBed.flushEffects();owner.set('owner');TestBed.flushEffects();
    response('connections').flush(status);flushMicrotasks();
    response('mailboxes/m1/collect').flush({imported:'failed'});tick(700);
    expect(service.jobs()[0].state).toBe('failed');expect(service.mailRetryable()).toBeTrue();
    TestBed.inject(HttpTestingController).verify();
  }));
  it('does not resume an old generation against a different verified bank', fakeAsync(() => {
    void service.start('owner',true,true);response('connections').flush(status);flushMicrotasks();
    response('connections/verified/collect').flush({imported:'running'});flushMicrotasks();
    owner.set(null);TestBed.flushEffects();owner.set('owner');TestBed.flushEffects();
    response('connections').flush({...status,attempts:[{...verifiedBank,id:'other'}]});tick(700);
    expect(service.jobs()[0].state).toBe('failed');TestBed.inject(HttpTestingController).verify();
  }));
  it('does not pull merely by creating or loading the setup service',()=>{expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();expect(mail.startRecentMailboxImport).not.toHaveBeenCalled();});
  it('ignores an old terminal bank result and reports a fresh partial result',async()=>{
    await service.start('owner',false);await service.check();expect(service.jobs()[0].state).toBe('running');
    sync.getSyncResponse.and.returnValue(of(stage('new','partial_success')));await service.check();expect(service.jobs()[0].state).toBe('partial');
  });
  it('continues mailbox collection when starting the bank fails',async()=>{
    sync.triggerFreshFullSync.and.returnValue(throwError(()=>Error('bank failed')));
    mail.getGmailSyncStatus.and.returnValue(of({accounts:[{id:7,accountEmail:'test@example.invalid',connected:true,initialImportCompleted:false,lastSyncStatus:'RUNNING'}],minFromDate:'2026-11-01',maxToDate:'2026-11-30'}));
    await service.start('owner',false);expect(service.jobs()[0].state).toBe('failed');expect(mail.startRecentMailboxImport).toHaveBeenCalledWith(7,true);
  });
  it('keeps a rejected import request retryable and clears its error on the next attempt',async()=>{
    mail.getGmailSyncStatus.and.returnValue(of({accounts:[{id:7,connected:true,initialImportCompleted:false,lastSyncStatus:'RUNNING'}],minFromDate:'2026-11-01',maxToDate:'2026-11-30'}));
    mail.startRecentMailboxImport.and.returnValue(throwError(()=>new HttpErrorResponse({status:503})));
    await service.start('owner',false,false,true);
    expect(service.mailRetryable()).toBeTrue();
    expect(service.mailStartFailureMessage()).toContain('השרת');
    mail.startRecentMailboxImport.and.returnValue(of({started:true}));
    await service.start('owner',false,false,true);
    expect(mail.startRecentMailboxImport).toHaveBeenCalledTimes(2);
    expect(service.mailActive()).toBeTrue();
    expect(service.mailRetryable()).toBeFalse();
    expect(service.mailStartFailureMessage()).toBeNull();
  });
  it('opts into automatic reuse only for the onboarding request', () => {
    const api=new IntegrationsService(TestBed.inject(HttpClient));
    const http=TestBed.inject(HttpTestingController);
    api.startRecentMailboxImport(7,true).subscribe();
    http.expectOne(r=>r.method==='POST' && r.urlWithParams.endsWith('/email/7/sync-recent?source=onboarding')).flush({started:true});
    api.startRecentMailboxImport(7).subscribe();
    http.expectOne(r=>r.method==='POST' && r.urlWithParams.endsWith('/email/7/sync-recent')).flush({started:true});
    http.verify();
  });
  it('waits for unrelated history, follows both gaps and reports success only after the final pull', async () => {
    const accounts = [{id:7, connected:true, initialImportCompleted:true}];
    const status = (id:string, pull_state:string) => mail.getGmailSyncStatus.and.returnValue(of({
      accounts, runs:[{id, integrationId:7, scan_state:'DONE', pull_state, processing_state:'COMPLETE'}],
    }));
    status('history','RUNNING');
    mail.startRecentMailboxImport.and.returnValues(
      of({started:false, retryOnboarding:true}),
      of({started:true, runId:'left', retryOnboarding:true}),
      of({started:true, runId:'right'}));
    await service.start('owner',false,false,true);
    await service.check();
    expect(service.jobs()[0].runId).toBeUndefined();
    expect(mail.startRecentMailboxImport).toHaveBeenCalledTimes(1);
    status('history','COMPLETE');
    await service.check();
    expect(service.jobs()[0]).toEqual(jasmine.objectContaining({runId:'left', state:'running'}));
    status('left','COMPLETE');
    await service.check();
    expect(service.jobs()[0]).toEqual(jasmine.objectContaining({runId:'right', state:'running'}));
    status('right','COMPLETE');
    await service.check();
    expect(service.jobs()[0].state).toBe('success');
    expect(mail.startRecentMailboxImport.calls.allArgs()).toEqual([[7,true],[7,true],[7,true]]);
  });

  it('rechecks the range after reloading while the first request is outstanding', fakeAsync(() => {
    const reply = new Subject<any>();
    const accounts = [{id:7,connected:true}];
    const history = {id:'history',integrationId:7,pull_state:'RUNNING',processing_state:'WAITING'};
    mail.getGmailSyncStatus.and.returnValue(of({accounts,runs:[history]}));
    mail.startRecentMailboxImport.and.returnValues(reply,of({started:true,runId:'correct'}));
    void service.start('owner',false,false,true);
    flushMicrotasks();
    owner.set(null); TestBed.flushEffects();
    mail.getGmailSyncStatus.and.returnValue(of({accounts,runs:[{...history,pull_state:'COMPLETE',processing_state:'COMPLETE'}]}));
    owner.set('owner'); TestBed.flushEffects(); flushMicrotasks();
    reply.next({started:false,runId:'history'}); flushMicrotasks();
    expect(service.jobs()[0]).toEqual(jasmine.objectContaining({runId:'correct',state:'running'}));
    expect(mail.startRecentMailboxImport).toHaveBeenCalledTimes(2);
    service.resetForOwner('owner');
  }));

  it('does not request the next gap after a failed pull', async () => {
    const accounts = [{id:7,connected:true}];
    mail.getGmailSyncStatus.and.returnValue(of({accounts,runs:[{id:'left',integrationId:7,pull_state:'FAILED'}]}));
    mail.startRecentMailboxImport.and.returnValue(of({started:true,runId:'left',retryOnboarding:true}));
    await service.start('owner',false,false,true);
    await service.check();
    expect(service.jobs()[0].state).toBe('failed');
    expect(mail.startRecentMailboxImport).toHaveBeenCalledTimes(1);
  });

  it('retains a reused completed run and tracks a running mailbox independently', async () => {
    const accounts = [7,8].map(id=>({id,connected:true,initialImportCompleted:true}));
    const runs = [
      {id:'done',integrationId:7,scan_state:'DONE',pull_state:'COMPLETE',processing_state:'COMPLETE'},
      {id:'active',integrationId:8,scan_state:'PAGING',pull_state:'RUNNING',processing_state:'WAITING'},
    ];
    mail.getGmailSyncStatus.and.returnValue(of({accounts,runs}));
    mail.startRecentMailboxImport.and.returnValues(
      of({started:false,reused:true,completed:true,runId:'done'}),
      of({started:false,alreadyRunning:true,runId:'active'}));
    await service.start('owner',false,false,true);
    await service.check();
    expect(mail.startRecentMailboxImport.calls.allArgs()).toEqual([[7,true],[8,true]]);
    expect(service.jobs().map(j=>[j.runId,j.state])).toEqual([['done','success'],['active','running']]);
    expect(service.mailActive()).toBeTrue();
    expect(service.retainedMailRunIds()).toEqual(['done','active']);
    mail.getGmailSyncStatus.and.returnValue(of({accounts,runs:[runs[0],{...runs[0],integrationId:8,id:'active'}]}));
    await service.check();
    expect(service.mailActive()).toBeFalse();
    expect(service.jobs().every(j=>j.state==='success')).toBeTrue();
    expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();
  });

  it('keeps polling after a status outage and waits for the whole mail run before reporting a partial result', async () => {
    const account = { id: 7, connected: true, initialImportCompleted: false };
    const status = { accounts: [account], minFromDate: '2026-11-01', maxToDate: '2026-11-30' };
    const old = { id: 'old', integrationId: 7, scan_state: 'FAILED', pull_state: 'FAILED' };
    const run = { id: 'new', integrationId: 7, scan_state: 'READY', pull_state: 'RUNNING', processing_state: 'ATTENTION' };
    mail.getGmailSyncStatus.and.returnValue(of({ ...status, runs: [old] }));
    mail.startRecentMailboxImport.and.returnValue(of({ started: true, runId: 'new' }));
    await service.start('owner', false, false, true);
    const job = () => service.jobs().find(row => row.kind === 'mail');

    mail.getGmailSyncStatus.and.returnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
    await service.check();
    expect(job()?.state).toBe('pending');
    expect(service.mailActive()).toBeTrue();
    expect(service.mailRetryable()).toBeFalse();

    mail.getGmailSyncStatus.and.returnValue(of({ ...status, runs: [old, run] }));
    await service.check();
    expect(job()).toEqual(jasmine.objectContaining({ state: 'running', mailPhase: 'queued' }));
    mail.getGmailSyncStatus.and.returnValue(of({ ...status, runs: [old, { ...run, scan_state: 'PAGING' }] }));
    await service.check();
    expect(job()).toEqual(jasmine.objectContaining({ state: 'running', mailPhase: 'searching' }));

    mail.getGmailSyncStatus.and.returnValue(of({ ...status, runs: [old, { ...run, scan_state: 'DONE', pull_state: 'COMPLETE' }] }));
    await service.check();
    expect(job()?.state).toBe('partial');
    expect(job()?.reviewOnly).toBeTrue();
  });

  it('clears progress on owner change and never accepts another owner start',async()=>{await service.start('other',false);expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();owner.set(null);TestBed.flushEffects();expect(service.jobs()).toEqual([]);});

  it('never starts a classification pull for a different owner',async()=>{
    await service.startBankForClassification('other',false);
    expect(sync.getSyncResponse).not.toHaveBeenCalled();
    expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();
  });

  it('wakes classification exactly once after a new bank pull completes',async()=>{
    await service.startBankForClassification('owner',false);await service.check();
    const agent=TestBed.inject(MyAgentService);expect(agent.start).not.toHaveBeenCalled();
    sync.getSyncResponse.and.returnValue(of(stage('new')));await service.check();await service.check();
    expect(agent.start).toHaveBeenCalledTimes(1);
  });
  it('never wakes classification on a failed bank pull',async()=>{
    await service.startBankForClassification('owner',false);await service.check();
    sync.getSyncResponse.and.returnValue(of({fullSync:{runId:'new',processStatus:'failed',resultStatus:'failed'},sourceResults:[]}));
    await service.check();expect(TestBed.inject(MyAgentService).start).not.toHaveBeenCalled();
  });
  it('joins the connection scan that was running before onboarding collection started',async()=>{
    const run={id:'existing',integrationId:7,scan_state:'RUNNING',pull_state:'RUNNING',processing_state:'RUNNING'};
    mail.getGmailSyncStatus.and.returnValue(of({accounts:[{id:7,connected:true,lastSyncStatus:'RUNNING'}],runs:[run]}));
    await service.start('owner',false);await service.check();
    mail.getGmailSyncStatus.and.returnValue(of({accounts:[{id:7,connected:true,lastSyncStatus:'SUCCESS'}],
      runs:[{...run,scan_state:'COMPLETE',pull_state:'COMPLETE',processing_state:'COMPLETE'}]}));
    await service.check();
    expect(service.jobs().find(job=>job.integrationId===7)?.state).toBe('success');
  });

  it('retains the exact run returned by recent import for the new Home',async()=>{
    mail.getGmailSyncStatus.and.returnValue(of({accounts:[{id:7,connected:true}],runs:[]}));
    mail.startRecentMailboxImport.and.returnValue(of({started:true,runId:'recent-run'}));
    await service.start('owner',false,false,true);
    expect(service.jobs().find(job=>job.integrationId===7)?.runId).toBe('recent-run');
    expect(service.retainedMailRunIds()).toContain('recent-run');
  });

  for(const phase of ['WAITING','DELAYED','STOPPING','STOPPED','CANCELLED']) {
    it('projects the server '+phase+' lifecycle instead of stale processing flags',async()=>{
      const activity:any={phase,lastProgressAt:'2026-12-24T00:00:00Z',idleSeconds:phase==='STOPPED'?300:60,canRetry:phase==='STOPPED',canCancel:true};
      service.jobs.set([{key:'mail:7',label:'mail',kind:'mail',state:'running',integrationId:7,runId:'run',startedAt:'2026-12-24T00:00:00Z'}]);
      mail.getGmailSyncStatus.and.returnValue(of({accounts:[{id:7,connected:true}],runs:[{id:'run',integrationId:7,scan_state:'DONE',pull_state:'PARTIAL',processing_state:'RUNNING',activity}]}));
      await service.check();
      expect(service.jobs()[0].mailActivity?.phase).toBe(phase as any);
      expect(service.mailActive()).toBe(!['STOPPED','CANCELLED'].includes(phase));
    });
  }
  it('resumes tracking after settings retries a stopped run and ignores another owner run',()=>{
    service.jobs.set([{key:'mail:7',label:'mail',kind:'mail',state:'failed',integrationId:7,runId:'run',startedAt:'2026-12-24T00:00:00Z'}]);
    updates.next({runId:'other-run',activity:{phase:'WAITING'}});expect(service.mailActive()).toBeFalse();
    updates.next({runId:'run',activity:{phase:'WAITING'}});expect(service.mailActive()).toBeTrue();
  });

  it('restores a stopped retained run on a new entry without starting another pull',async()=>{
    owner.set(null);TestBed.flushEffects();localStorage.setItem('keepintax.home.mail-runs:owner',JSON.stringify(['retained']));
    const activity:any={phase:'STOPPED',canRetry:true,canCancel:true};
    mail.getGmailSyncStatus.and.returnValue(of({accounts:[{id:7,accountEmail:'test@example.invalid'}],runs:[{id:'retained',integrationId:7,pull_state:'PARTIAL',processing_state:'ATTENTION',activity}]}));
    owner.set('owner');TestBed.flushEffects();await Promise.resolve();await Promise.resolve();
    expect(service.jobs().find(job=>job.runId==='retained')?.mailActivity?.phase).toBe('STOPPED');
    expect(service.mailActive()).toBeFalse();expect(mail.startRecentMailboxImport).not.toHaveBeenCalled();
  });

});
