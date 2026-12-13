import { signal, DestroyRef } from '@angular/core';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Subject, of } from 'rxjs';
import { MyAccountPage } from './my-account.page';

describe('banking readiness diagnostic logging',()=>{
  function page(response:any){
    TestBed.configureTestingModule({});
    const page:any=Object.create(MyAccountPage.prototype);
    Object.assign(page,{bankingTracePage:'page-test',feezbackDialogStatus:signal('awaiting-webhook'),
      feezbackDialogVisible:signal(true),feezbackDialogTitle:signal(''),feezbackDialogIcon:signal(null),
      bankingError:signal(null),stopWebhookPoll$:new Subject<void>(),destroyRef:TestBed.inject(DestroyRef),
      syncStatusService:{triggerPostConsentSync:()=>of(response)}});
    return page;
  }
  it('records readiness exhaustion and the actual dialog state without changing the polling budget',fakeAsync(()=>{
    const log=spyOn(console,'info');const p=page({status:'pending'});
    p.pollForWebhookReady();tick(44*4000);
    expect(p.feezbackDialogStatus()).toBe('failure');
    const records=log.calls.allArgs().map(args=>JSON.parse(args[0].slice('[BankingFlow] '.length)));
    expect(records.filter(r=>r.event==='readiness_request').length).toBe(45);
    expect(records.some(r=>r.event==='readiness_exhausted'&&r.attempt===45&&r.dialogStatus==='awaiting-webhook')).toBeTrue();
    expect(records.every(r=>r.pageTrace==='page-test'&&Number.isFinite(Date.parse(r.at)))).toBeTrue();
  }));
  it('records a completed readiness response and verified profile before enabling pull',()=>{
    const log=spyOn(console,'info');const p=page({status:'completed'});
    Object.assign(p,{authService:{restoreUserData:()=>of({hasOpenBanking:true})},hasOpenBanking:signal(false),
      agentConsentReturn:signal(false),isDelegatedClientView:()=>false});
    p.pollForWebhookReady();expect(p.feezbackDialogStatus()).toBe('prompt');
    const text=log.calls.allArgs().map(a=>a[0]).join(' ');
    expect(text).toContain('readiness_response');expect(text).toContain('readiness_profile');
  });
  it('records why a completed pull does not finish a dialog awaiting discovery',()=>{
    const log=spyOn(console,'info');const p=page({status:'pending'});
    const apply=jasmine.createSpy('applyTerminalDialogState');
    Object.assign(p,{syncProcessStatus:signal('running'),syncSourceResults:signal([]),waitingForSyncStart:signal(false),
      restartPolling$:new Subject<void>(),transToClassify:{},getTransToClassify:jasmine.createSpy(),
      applyTerminalDialogState:apply,
      syncStatusService:{getSyncStageStream:()=>of({stageState:{processStatus:'completed',runId:'run-test',
        resultStatus:'success',finishedAt:new Date().toISOString(),rowsWritten:793},sourceResults:[]})}});
    p.startSyncStatusPolling();
    expect(p.feezbackDialogStatus()).toBe('awaiting-webhook');expect(apply).not.toHaveBeenCalled();
    const records=log.calls.allArgs().map(a=>JSON.parse(a[0].slice('[BankingFlow] '.length)));
    expect(records.some(r=>r.event==='sync_poll_response'&&r.status==='completed'&&
      r.runId==='run-test'&&r.terminalDialogEligible===false&&r.rowsWritten===793)).toBeTrue();
  });
});
