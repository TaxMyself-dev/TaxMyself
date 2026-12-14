import { signal } from '@angular/core';
import { fakeAsync, flushMicrotasks, TestBed, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of, throwError } from 'rxjs';
import { SetupCollectionService } from './setup-collection.service';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { IntegrationsService } from '../../services/integrations.service';
import { SyncStatusService } from '../../services/sync-status.service';

describe('onboarding collection boundary',()=>{
  let service:SetupCollectionService,owner:ReturnType<typeof signal<string|null>>,sync:any,mail:any;
  const stage=(runId:string,resultStatus='success')=>({fullSync:{runId,processStatus:'completed',resultStatus},sourceResults:[]});
  beforeEach(()=>{sessionStorage.removeItem('keepintax.setup.collection:owner');owner=signal<string|null>('owner');
    sync={triggerFreshFullSync:jasmine.createSpy().and.returnValue(of({previousRunId:'old'})),getSyncResponse:jasmine.createSpy().and.returnValue(of(stage('old')))};
    mail={getGmailSyncStatus:jasmine.createSpy().and.returnValue(of({accounts:[],minFromDate:'2026-11-01',maxToDate:'2026-11-30'})),startInitialGmailImport:jasmine.createSpy().and.returnValue(of({started:true}))};
    TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting(),{provide:MyAgentService,useValue:{context:()=>owner(),start:jasmine.createSpy().and.resolveTo({queued:true})}},{provide:SyncStatusService,useValue:sync},{provide:IntegrationsService,useValue:mail}]});
    service=TestBed.inject(SetupCollectionService);TestBed.flushEffects();
  });
  afterEach(()=>{owner.set(null);TestBed.flushEffects();sessionStorage.removeItem('keepintax.setup.collection:owner');});
  it('does not pull merely by creating or loading the setup service',()=>{expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();expect(mail.startInitialGmailImport).not.toHaveBeenCalled();});
  it('ignores an old terminal bank result and reports a fresh partial result',async()=>{
    await service.start('owner',false);await service.check();expect(service.jobs()[0].state).toBe('running');
    sync.getSyncResponse.and.returnValue(of(stage('new','partial_success')));await service.check();expect(service.jobs()[0].state).toBe('partial');
  });
  it('continues mailbox collection when starting the bank fails',async()=>{
    sync.triggerFreshFullSync.and.returnValue(throwError(()=>Error('bank failed')));
    mail.getGmailSyncStatus.and.returnValue(of({accounts:[{id:7,accountEmail:'test@example.invalid',connected:true,initialImportCompleted:false,lastSyncStatus:'RUNNING'}],minFromDate:'2026-11-01',maxToDate:'2026-11-30'}));
    await service.start('owner',false);expect(service.jobs()[0].state).toBe('failed');expect(mail.startInitialGmailImport).toHaveBeenCalledWith(7,'2026-11-01','2026-11-30');
  });
  it('clears progress on owner change and never accepts another owner start',async()=>{await service.start('other',false);expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();owner.set(null);TestBed.flushEffects();expect(service.jobs()).toEqual([]);});

  const covered=()=>({fullSync:{runId:'fresh',processStatus:'completed',resultStatus:'success',skipReason:null,finishedAt:new Date().toISOString(),coverage:{from:'2020-01-01',to:'2099-01-01'}},sourceResults:[{sourceRecordId:7,consentId:'verified',resultRunId:'fresh',status:'success'}]});
  it('reuses an explicitly covered successful pull for all active sources',async()=>{
    sync.getSyncResponse.and.returnValue(of(covered()));await service.startBankForClassification('owner',false,[7]);
    expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();expect(service.jobs()[0].state).toBe('success');
  });
  it('refuses missing coverage, partial results, wrong run or a newly linked source without fetching again',async()=>{
    const missing=covered();delete (missing.fullSync as any).coverage;
    const partial=covered();partial.fullSync.resultStatus='partial_success';
    const wrongRun=covered();wrongRun.sourceResults[0].resultRunId='old';
    const short=covered();short.fullSync.coverage.from='2098-01-01';
    for(const response of [missing,partial,wrongRun,short]){
      sync.getSyncResponse.and.returnValue(of(response));
      expect(await service.startBankForClassification('owner',false,[7])).toBeFalse();
    }
    sync.getSyncResponse.and.returnValue(of(covered()));
    expect(await service.startBankForClassification('owner',false,[7,8])).toBeFalse();
    expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();
  });

  it('waits for the active prefetch, then accepts zero-transaction source coverage from its run',fakeAsync(()=>{
    const done=covered();
    Object.assign(done.sourceResults[0],{transactionCount:0});
    sync.getSyncResponse.and.returnValues(of({fullSync:{processStatus:'running'},sourceResults:[]}),of(done));
    let result:boolean|undefined;
    void service.startBankForClassification('owner',false,[7]).then(value=>result=value);
    flushMicrotasks();
    expect(result).toBeUndefined();
    expect(service.jobs()[0].state).toBe('running');
    tick(1000);
    expect(result).toBeTrue();
    expect(service.jobs()[0].state).toBe('success');
    expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();
  }));

  it('never starts a pull for a different owner',async()=>{
    expect(await service.startBankForClassification('other',false,[7])).toBeFalse();
    expect(sync.getSyncResponse).not.toHaveBeenCalled();
    expect(sync.triggerFreshFullSync).not.toHaveBeenCalled();
  });

  it('wakes classification exactly once after a new bank pull completes',async()=>{
    await service.startBankForClassification('owner',false,[7],false);await service.check();
    const agent=TestBed.inject(MyAgentService);expect(agent.start).not.toHaveBeenCalled();
    sync.getSyncResponse.and.returnValue(of(stage('new')));await service.check();await service.check();
    expect(agent.start).toHaveBeenCalledTimes(1);
  });
  it('never wakes classification on a failed bank pull',async()=>{
    await service.startBankForClassification('owner',false,[7],false);await service.check();
    sync.getSyncResponse.and.returnValue(of({fullSync:{runId:'new',processStatus:'failed',resultStatus:'failed'},sourceResults:[]}));
    await service.check();expect(TestBed.inject(MyAgentService).start).not.toHaveBeenCalled();
  });
});
