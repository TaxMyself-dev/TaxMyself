import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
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
  it('does not pull merely by creating or loading the setup service',()=>{expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();expect(mail.startRecentMailboxImport).not.toHaveBeenCalled();});
  it('ignores an old terminal bank result and reports a fresh partial result',async()=>{
    await service.start('owner',false);await service.check();expect(service.jobs()[0].state).toBe('running');
    sync.getSyncResponse.and.returnValue(of(stage('new','partial_success')));await service.check();expect(service.jobs()[0].state).toBe('partial');
  });
  it('continues mailbox collection when starting the bank fails',async()=>{
    sync.triggerFreshFullSync.and.returnValue(throwError(()=>Error('bank failed')));
    mail.getGmailSyncStatus.and.returnValue(of({accounts:[{id:7,accountEmail:'test@example.invalid',connected:true,initialImportCompleted:false,lastSyncStatus:'RUNNING'}],minFromDate:'2026-11-01',maxToDate:'2026-11-30'}));
    await service.start('owner',false);expect(service.jobs()[0].state).toBe('failed');expect(mail.startRecentMailboxImport).toHaveBeenCalledWith(7);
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
