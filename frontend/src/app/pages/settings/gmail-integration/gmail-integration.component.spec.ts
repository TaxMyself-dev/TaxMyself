import { BillingStateService } from 'src/app/services/billing-state.service';
const activeBilling = { provide: BillingStateService, useValue: { effectiveStatus: () => 'ACTIVE' } };
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
beforeEach(() => TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] }));
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';
import { EMPTY, Subject, of, throwError } from 'rxjs';
import { MessageService, ConfirmationService } from 'primeng/api';
import { AuthService } from 'src/app/services/auth.service';
import { GenericService } from 'src/app/services/generic.service';
import { GmailSyncStateService } from 'src/app/services/gmail-sync-state.service';
import { GmailAccountSyncStatus, IntegrationsService } from 'src/app/services/integrations.service';
import { GmailIntegrationComponent } from './gmail-integration.component';

describe('Gmail connection controls', () => {
  let component: GmailIntegrationComponent;
  let connect: jasmine.Spy;
  let refresh: jasmine.Spy;
  let disconnect: jasmine.Spy;
  let confirm: jasmine.Spy;
  let notify: jasmine.Spy;
  let viewingAsClient: boolean;
  beforeEach(() => {
    viewingAsClient = false;
    connect = jasmine.createSpy().and.returnValue(EMPTY);
    refresh = jasmine.createSpy();
    disconnect = jasmine.createSpy();
    confirm = jasmine.createSpy();
    notify = jasmine.createSpy();
    TestBed.configureTestingModule({ providers: [
      { provide: AuthService, useValue: { isViewingAsClient: () => viewingAsClient } },
      { provide: IntegrationsService, useValue: { getOutlookConnectUrl: connect,getGoogleConnectUrl: connect,getEmailRouting:()=>of({settings:{businessNumber:'123456789',rules:[]},businesses:[{businessNumber:'123456789',businessName:'עסק'}]}),getEmailRoutingOptions:()=>of({businesses:[{businessNumber:'123456789',businessName:'עסק'}]}), disconnectEmailIntegration: disconnect } },
      { provide: GmailSyncStateService, useValue: { refresh, accounts: signal([]), status: signal(null) } },
      { provide: GenericService, useValue: { isMobile: signal(false) } },
      { provide: MessageService, useValue: { add: notify } },
      { provide: ConfirmationService, useValue: { confirm } },
    ] });
    component = TestBed.runInInjectionContext(() => new GmailIntegrationComponent());
  });
  it('does not claim an old unverified connection was revoked by the provider',()=>{
    const text=component.connectionIssueMessage({lastSyncError:null} as any);
    expect(text).toContain('לא ניתן לאמת');expect(text).not.toContain('פגה');expect(text).not.toContain('בוטלה');
  });
  it('distinguishes permissions, reconnect and retry messages',()=>{
    expect(component.syncErrorMessage({lastSyncError:'EMAIL_ACCESS_DENIED'} as any)).toContain('הרשאות');
    expect(component.syncErrorMessage({lastSyncError:'EMAIL_RECONNECT_REQUIRED'} as any)).toContain('לחבר מחדש');
    expect(component.syncErrorMessage({lastSyncError:'EMAIL_RETRY_PENDING'} as any)).toContain('אוטומטית');
    expect(component.syncErrorMessage({lastSyncError:'secret raw provider failure'} as any)).not.toContain('secret');
  });
  it('clears Outlook loading before navigation and allows retry after Back', () => {
    const response = new Subject<{url: string}>();
    connect.and.returnValue(response);
    const navigate = spyOn<any>(component, 'navigateToProvider').and.callFake(() => {
      expect(component.connecting()).toBeFalse();
    });
    component.connectGmail(undefined, 'MICROSOFT');
    expect(component.connectingProvider()).toBe('MICROSOFT');
    component.connectGmail();expect(connect).toHaveBeenCalledTimes(1);
    response.next({url:'https://connect.composio.dev/synthetic'});response.complete();
    expect(navigate).toHaveBeenCalledTimes(1);
    connect.and.returnValue(EMPTY);component.connectGmail(undefined,'MICROSOFT');
    expect(connect).toHaveBeenCalledTimes(2);
  });
  it('clears loading and refreshes verified state on browser-history restore', () => {
    component.connectingProvider.set('MICROSOFT');
    component.onPageShow({persisted:true} as PageTransitionEvent);
    expect(component.connecting()).toBeFalse();expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('preserves active requests on ordinary pageshow and owner-only refresh on restore', () => {
    component.connectingProvider.set('GOOGLE');component.onPageShow({persisted:false} as PageTransitionEvent);
    expect(component.connectingProvider()).toBe('GOOGLE');viewingAsClient=true;
    component.onPageShow({persisted:true} as PageTransitionEvent);
    expect(component.connecting()).toBeFalse();expect(refresh).not.toHaveBeenCalled();
  });
  it('clears loading on failed or empty connect responses', () => {
    connect.and.returnValue(throwError(()=>new Error('unavailable')));
    component.connectGmail(undefined,'MICROSOFT');expect(component.connecting()).toBeFalse();
    connect.and.returnValue(EMPTY);component.connectGmail();expect(component.connecting()).toBeFalse();
  });

  it('passes the selected Outlook row when reconnecting', () => {
    component.connectGmail(43, 'MICROSOFT');
    expect(connect).toHaveBeenCalledOnceWith(43,'123456789');
  });
  it('passes the selected row when reconnecting', () => {
    component.connectGmail(42);
    expect(connect).toHaveBeenCalledOnceWith(42,'123456789');
    expect(component.connectionDialogVisible()).toBeFalse();
  });
  it('does not create connections in represented-client mode', () => {
    viewingAsClient = true;
    component.connectGmail();
    expect(connect).not.toHaveBeenCalled();
  });
  it('does not load mailbox status in represented-client mode', () => {
    viewingAsClient = true;
    component.ngOnInit();
    expect(refresh).not.toHaveBeenCalled();
  });

  for (const { provider, label, id } of [
    { provider: 'GOOGLE', label: 'Gmail', id: 42 } as const,
    { provider: 'MICROSOFT', label: 'Outlook', id: 43 } as const,
  ]) {
    it(`disconnects ${label} through the shared email service after confirmation`, () => {
      const response = new Subject<void>();
      disconnect.and.returnValue(response);
      component.confirmDisconnectMailbox({ id, provider, accountEmail: null } as GmailAccountSyncStatus);
      const confirmation = confirm.calls.mostRecent().args[0];
      expect(confirmation.header).toBe(`ניתוק הרשאת ${label}`);
      expect(confirmation.message).toContain(`חשבון ${label}`);
      expect(disconnect).not.toHaveBeenCalled();

      confirmation.accept();
      expect(disconnect).toHaveBeenCalledOnceWith(id);
      expect(component.isDisconnecting(id)).toBeTrue();
      response.next();
      response.complete();

      expect(component.isDisconnecting(id)).toBeFalse();
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledOnceWith(jasmine.objectContaining({
        severity: 'success', detail: `הרשאת ${label} נותקה בהצלחה`,
      }));
    });

    it(`shows a ${label} error and refreshes the pending disconnection state`, () => {
      disconnect.and.returnValue(throwError(() => new Error('remote failure')));
      component.confirmDisconnectMailbox({ id, provider } as GmailAccountSyncStatus);
      confirm.calls.mostRecent().args[0].accept();

      expect(disconnect).toHaveBeenCalledOnceWith(id);
      expect(component.isDisconnecting(id)).toBeFalse();
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledOnceWith(jasmine.objectContaining({
        severity: 'error', detail: `לא הצלחנו לנתק את הרשאת ${label}. נסה שוב.`,
      }));
    });
  }
});

describe('Mailbox routing settings',()=>{
  let component:GmailIntegrationComponent;
  let get:jasmine.Spy,save:jasmine.Spy;
  let represented=false;
  beforeEach(()=>{
    represented=false;
    get=jasmine.createSpy().and.returnValue(of({settings:{businessNumber:'123456789',rules:[]},businesses:[{businessNumber:'123456789',businessName:'עסק א'}]}));
    save=jasmine.createSpy().and.returnValue(EMPTY);
    TestBed.configureTestingModule({providers:[
      {provide:AuthService,useValue:{isViewingAsClient:()=>represented}},
      {provide:IntegrationsService,useValue:{getEmailRouting:get,saveEmailRouting:save}},
      {provide:GmailSyncStateService,useValue:{refresh:()=>{},isStarting:()=>false,accounts:signal([]),status:signal(null)}},
      {provide:GenericService,useValue:{isMobile:signal(false)}},
      {provide:MessageService,useValue:{add:()=>{}}},{provide:ConfirmationService,useValue:{}},
    ]});
    component=TestBed.runInInjectionContext(()=>new GmailIntegrationComponent());
  });
  it('supports adding/removing several rules and saves the clicked mailbox only',()=>{
    component.openRouting(17);component.addRoutingRule();component.addRoutingRule();
    component.routingRules()[0].patchValue({sender:'a@example.com',action:'BLOCK'});
    component.routingRules()[1].patchValue({sender:'b@example.com',action:'BUSINESS',businessNumber:'123456789'});
    component.removeRoutingRule(0);component.saveRouting();component.saveRouting();
    expect(save).toHaveBeenCalledOnceWith(17,{businessNumber:'123456789',rules:[{sender:'b@example.com',action:'BUSINESS',businessNumber:'123456789'}]});
  });
  it('retains editable rules after a rejected save and permits retry',()=>{
    save.and.returnValue(throwError(()=>new Error('invalid rules')));
    component.openRouting(17);component.addRoutingRule();component.routingRules()[0].patchValue({sender:'a@example.com'});component.saveRouting();
    expect(component.routingBusy()).toBeFalse();expect(component.routingAccountId()).toBe(17);
    expect(component.routingRules().length).toBe(1);expect(component.routingError()).toContain('לא ניתן לשמור');
  });
  it('does not read or save settings in represented-client mode',()=>{
    represented=true;component.openRouting(17);component.saveRouting();expect(get).not.toHaveBeenCalled();expect(save).not.toHaveBeenCalled();
  });
});

describe('Business selection before Google connect',()=>{
  function setup(businesses:{businessNumber:string;businessName:string}[],previous:string|null=null){
    const connect=jasmine.createSpy().and.returnValue(EMPTY);
    TestBed.configureTestingModule({providers:[
      {provide:AuthService,useValue:{isViewingAsClient:()=>false}},
      {provide:IntegrationsService,useValue:{getGoogleConnectUrl:connect,getEmailRoutingOptions:()=>of({businesses}),getEmailRouting:()=>of({businesses,settings:{businessNumber:previous,rules:[]}})}},
      {provide:GmailSyncStateService,useValue:{refresh:()=>{},isStarting:()=>false,accounts:signal([]),status:signal(null)}},
      {provide:GenericService,useValue:{isMobile:signal(false)}},{provide:MessageService,useValue:{add:()=>{}}},{provide:ConfirmationService,useValue:{}},
    ]});
    return {component:TestBed.runInInjectionContext(()=>new GmailIntegrationComponent()),connect};
  }
  const first={businessNumber:'123456789',businessName:'עסק א'},second={businessNumber:'987654321',businessName:'עסק ב'};
  it('goes directly to Google for one business without displaying a selection dialog',()=>{
    const t=setup([first]);t.component.connectGmail();
    expect(t.component.connectionDialogVisible()).toBeFalse();expect(t.connect).toHaveBeenCalledOnceWith(undefined,'123456789');
  });
  it('waits for an explicit valid business when more than one exists',()=>{
    const t=setup([first,second]);t.component.connectGmail();
    expect(t.component.connectionDialogVisible()).toBeTrue();expect(t.connect).not.toHaveBeenCalled();
    t.component.confirmConnection();expect(t.connect).not.toHaveBeenCalled();
    t.component.connectionForm.setValue({businessNumber:'foreign'});t.component.confirmConnection();expect(t.connect).not.toHaveBeenCalled();
    t.component.connectionForm.setValue({businessNumber:'987654321'});t.component.confirmConnection();
    expect(t.connect).toHaveBeenCalledOnceWith(undefined,'987654321');
  });
  it('preselects the existing business on reconnect and preserves the chosen mailbox id',()=>{
    const t=setup([first,second],'987654321');t.component.connectGmail(42);
    expect(t.component.connectionForm.value.businessNumber).toBe('987654321');expect(t.connect).not.toHaveBeenCalled();
    t.component.confirmConnection();expect(t.connect).toHaveBeenCalledOnceWith(42,'987654321');
  });
  it('does not initiate Google when the account has no businesses',()=>{
    const t=setup([]);t.component.connectGmail();
    expect(t.component.connectionError()).toContain('להוסיף עסק');expect(t.connect).not.toHaveBeenCalled();
  });
});

describe('Rendered mailbox routing controls',()=>{
  let originalBodyDisplay:string;
  beforeEach(()=>{originalBodyDisplay=document.body.style.display;document.body.style.display='block';});
  afterEach(()=>{document.body.style.display=originalBodyDisplay;});
  it('renders the multi-business choice with application controls and a non-overflowing action footer',async()=>{
    const connect=jasmine.createSpy().and.returnValue(EMPTY);
    await TestBed.configureTestingModule({imports:[GmailIntegrationComponent],providers:[activeBilling,
      provideNoopAnimations(),provideRouter([]),providePrimeNG({theme:{preset:Aura}}),
      {provide:AuthService,useValue:{isViewingAsClient:()=>false}},
      {provide:IntegrationsService,useValue:{getGoogleConnectUrl:connect,getEmailRoutingOptions:()=>of({businesses:[{businessNumber:'123456789',businessName:'עסק א'},{businessNumber:'987654321',businessName:'עסק ב'}]})}},
      {provide:GmailSyncStateService,useValue:{refresh:()=>{},isStarting:()=>false,loading:signal(false),unavailable:signal(false),delayed:signal(new Set()),accounts:signal([]),status:signal(null)}},
      {provide:GenericService,useValue:{isMobile:signal(false)}},{provide:MessageService,useValue:{add:()=>{}}},{provide:ConfirmationService,useValue:{}},
    ]}).compileComponents();
    const fixture=TestBed.createComponent(GmailIntegrationComponent);fixture.detectChanges();fixture.componentInstance.connectGmail();fixture.detectChanges();await fixture.whenStable();fixture.detectChanges();
    const dialog=fixture.nativeElement.querySelector('.email-connect-dialog') as HTMLElement;
    expect(dialog.querySelector('app-input-select')).not.toBeNull();
    const button=Array.from(dialog.querySelectorAll('button')).find(item=>item.textContent?.includes('המשך לחיבור Google'))!;
    expect(button.disabled).toBeTrue();expect(connect).not.toHaveBeenCalled();
    fixture.componentInstance.connectionForm.setValue({businessNumber:'987654321'});fixture.detectChanges();await fixture.whenStable();fixture.detectChanges();
    await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    const footer=dialog.querySelector('.email-routing-footer') as HTMLElement;
    expect(button.getBoundingClientRect().height).toBeGreaterThan(28);expect(footer.scrollWidth).toBeLessThanOrEqual(footer.clientWidth+1);
    button.click();expect(connect).toHaveBeenCalledOnceWith(undefined,'987654321');fixture.destroy();
  });
  it('renders multiple editable rules and sends changes made through the form',async()=>{
    const config={settings:{businessNumber:'123456789',rules:[{sender:'old@example.com',action:'BLOCK'}]},businesses:[{businessNumber:'123456789',businessName:'עסק לדוגמה'}]};
    const save=jasmine.createSpy().and.returnValue(of({settings:config.settings}));
    await TestBed.configureTestingModule({imports:[GmailIntegrationComponent],providers:[activeBilling,
      provideNoopAnimations(),provideRouter([]),providePrimeNG({theme:{preset:Aura}}),
      {provide:AuthService,useValue:{isViewingAsClient:()=>false}},
      {provide:IntegrationsService,useValue:{getEmailRouting:()=>of(config),saveEmailRouting:save}},
      {provide:GmailSyncStateService,useValue:{refresh:()=>{},isStarting:()=>false,loading:signal(false),unavailable:signal(false),delayed:signal(new Set()),accounts:signal([]),status:signal(null)}},
      {provide:GenericService,useValue:{isMobile:signal(false)}},
      {provide:MessageService,useValue:{add:()=>{}}},{provide:ConfirmationService,useValue:{}},
    ]}).compileComponents();
    const fixture=TestBed.createComponent(GmailIntegrationComponent);fixture.detectChanges();
    fixture.componentInstance.openRouting(17);fixture.detectChanges();await fixture.whenStable();fixture.detectChanges();
    const fieldset=fixture.nativeElement.querySelector('.email-routing-content') as HTMLElement;
    expect(fieldset.textContent).toContain('זיהוי עסק חד־משמעי');
    expect(fieldset.querySelector('app-input-select')).not.toBeNull();
    const sender=fieldset.querySelector('app-input-text input') as HTMLInputElement;
    sender.value='new@example.com';sender.dispatchEvent(new Event('input'));fixture.detectChanges();await fixture.whenStable();
    const saveButton=Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(button=>button.textContent?.includes('שמור הגדרות'))!;
    await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    expect(saveButton.closest('app-p-button')).not.toBeNull();
    expect(saveButton.getBoundingClientRect().height).toBeGreaterThan(28);
    const grid=fieldset.querySelector('.email-routing-rule-fields') as HTMLElement;
    expect(getComputedStyle(grid).gridTemplateColumns.split(' ').length).toBe(window.innerWidth<=520?1:2);
    expect(sender.getBoundingClientRect().width).toBeLessThanOrEqual(grid.getBoundingClientRect().width+1);
    saveButton.click();expect(save).toHaveBeenCalledOnceWith(17,jasmine.objectContaining({rules:[{sender:'new@example.com',action:'BLOCK'}]}));
    fixture.destroy();
  });
});


describe('Manual Gmail date selection', () => {
  let component: GmailIntegrationComponent;
  let pull: jasmine.Spy;
  beforeEach(() => {
    pull=jasmine.createSpy().and.returnValue(EMPTY);
    TestBed.configureTestingModule({providers:[
      {provide:AuthService,useValue:{isViewingAsClient:()=>false}},
      {provide:IntegrationsService,useValue:{importGmail:pull}},
      {provide:GmailSyncStateService,useValue:{refresh:()=>{},isStarting:()=>false,accounts:signal([{id:1,connected:true,initialImportCompleted:false}]),status:signal({minFromDate:'2025-01-01',maxToDate:'2026-11-21'})}},
      {provide:GenericService,useValue:{isMobile:signal(false)}},
      {provide:MessageService,useValue:{add:()=>{}}},
      {provide:ConfirmationService,useValue:{}},
    ]});
    component=TestBed.runInInjectionContext(()=>new GmailIntegrationComponent());
    component.openImportDialog();
  });
  it('requires both dates before sending',()=>{
    component.importSelected();expect(pull).not.toHaveBeenCalled();
    component.manualImportForm.patchValue({fromDate:new Date(2025,0,1)});
    component.importSelected();expect(pull).not.toHaveBeenCalled();
  });
  it('rejects reversed, out-of-bounds and invalid dates',()=>{
    for(const [fromDate,toDate] of [
      [new Date(2024,11,31),new Date(2025,0,1)],
      [new Date(2025,0,1),new Date(2026,10,22)],
      [new Date(2026,1,2),new Date(2026,1,1)],
      [new Date(NaN),new Date(2026,1,1)],
    ]) { component.manualImportForm.setValue({fromDate,toDate});component.importSelected(); }
    expect(pull).not.toHaveBeenCalled();
  });
  it('sends local calendar dates without a timezone shift and locks inputs',()=>{
    component.manualImportForm.setValue({fromDate:new Date(2025,0,1),toDate:new Date(2026,10,21)});
    component.importSelected();
    expect(pull).toHaveBeenCalledOnceWith([1],'2025-01-01','2026-11-21');
    expect(component.manualImportForm.disabled).toBeTrue();
    component.importSelected();expect(pull).toHaveBeenCalledTimes(1);
  });
  it('preserves dates and enables retry after an API failure',()=>{
    pull.and.returnValue(throwError(()=>new Error('failed')));
    component.manualImportForm.setValue({fromDate:new Date(2025,0,1),toDate:new Date(2025,0,1)});
    component.importSelected();
    expect(component.importDialogVisible()).toBeTrue();
    expect(component.manualImportForm.enabled).toBeTrue();
    expect(component.manualRangeValid()).toBeTrue();
  });
  it('resets dates when the dialog reopens',()=>{
    component.manualImportForm.setValue({fromDate:new Date(2025,0,1),toDate:new Date(2025,0,1)});
    component.closeImportDialog();component.openImportDialog();
    expect(component.manualImportForm.getRawValue()).toEqual({fromDate:null,toDate:null});
  });
});

describe('Latest Gmail pull presentation',()=>{
  for (const [admin, represented, visible] of [[false,false,false],[true,false,true],[true,true,false]]) {
    it('checks the signed-in role and owner context: '+[admin,represented], async()=>{
      await TestBed.configureTestingModule({imports:[GmailIntegrationComponent],providers:[
        provideNoopAnimations(),provideRouter([]),providePrimeNG({theme:{preset:Aura}}),
        {provide:AuthService,useValue:{isViewingAsClient:()=>represented,getRealUserDataFromLocalStorage:()=>({role:admin?['ADMIN']:['USER']})}},
        {provide:IntegrationsService,useValue:{}},
        {provide:GmailSyncStateService,useValue:{refresh:()=>{},isStarting:()=>false,unavailable:signal(false),loading:signal(false),
          accounts:signal([{id:17,connected:true,initialImportCompleted:true,accountEmail:'a@example.com'}]),status:signal({runs:[]})}},
        {provide:GenericService,useValue:{isMobile:signal(false)}},{provide:MessageService,useValue:{}},{provide:ConfirmationService,useValue:{}},
      ]}).compileComponents();
      const fixture=TestBed.createComponent(GmailIntegrationComponent);
      fixture.detectChanges();
      const host:HTMLElement=fixture.nativeElement;
      const control=Array.from(host.querySelectorAll('button')).find(b=>b.textContent?.includes('אבחון משיכה למנהל'));
      expect(!!control).toBe(visible);
      expect(host.querySelector('app-email-pipeline')).toBeNull();
      control?.click();fixture.detectChanges();
      expect(!!host.querySelector('app-email-pipeline')).toBe(visible);
      fixture.destroy();
    });
  }
  it('renders one closed summary per mailbox and keeps processing active after pull completion',async()=>{
    const account={id:17,connected:true,initialImportCompleted:true,lastSyncStatus:'SUCCESS'};
    const run={id:'latest',integrationId:17,pull_state:'COMPLETE',processing_state:'RUNNING',messages:{SCANNED:7,BLOCKED:2},attachments:{IMPORTED:4,DUPLICATE:1},documents:{READY:4}};
    const status=signal<any>({runs:[run,{...run,id:'old',processing_state:'COMPLETE'}]});
    await TestBed.configureTestingModule({imports:[GmailIntegrationComponent],providers:[activeBilling,
      provideNoopAnimations(),provideRouter([]),providePrimeNG({theme:{preset:Aura}}),
      {provide:AuthService,useValue:{isViewingAsClient:()=>false}},
      {provide:IntegrationsService,useValue:{}},
      {provide:GmailSyncStateService,useValue:{refresh:()=>{},isStarting:()=>false,loading:signal(false),unavailable:signal(false),delayed:signal(new Set()),accounts:signal([account]),status}},
      {provide:GenericService,useValue:{isMobile:signal(false)}},{provide:MessageService,useValue:{add:()=>{}}},{provide:ConfirmationService,useValue:{}},
    ]}).compileComponents();
    const fixture=TestBed.createComponent(GmailIntegrationComponent);

    fixture.detectChanges();
    const host:HTMLElement=fixture.nativeElement;
    const details=host.querySelector('details.gmail-last-run') as HTMLDetailsElement;
    expect(host.querySelectorAll('details.gmail-last-run').length).toBe(1);expect(details.open).toBeFalse();
    expect(host.querySelector('.gmail-running')?.textContent).toContain('משיכת המסמכים הסתיימה. ניתוח המסמכים מתבצע כעת.');
    expect(details.textContent).toContain('עיבוד: ניתוח ועיבוד מתבצעים');
    status.set({runs:[{...run,pull_state:'RUNNING',processing_state:'WAITING'}]});fixture.detectChanges();
    expect(host.querySelector('.gmail-running')?.textContent).toContain('משיכת המסמכים מהמייל מתבצעת כעת.');
    status.set({runs:[run]});fixture.detectChanges();
    expect(host.querySelector('.gmail-running')?.textContent).toContain('משיכת המסמכים הסתיימה. ניתוח המסמכים מתבצע כעת.');
    const counts = () => Array.from(details.querySelectorAll('.mail-counts dd'), cell => cell.textContent?.trim());
    // Only the seven scanned messages count, not the two blocked messages.
    expect(counts()).toEqual(['7','לא ידוע','לא ידוע','4','1','0']);
    expect(host.querySelector('.gmail-run-diagnostics')).toBeNull();
    details.open=true;fixture.detectChanges();expect(details.open).toBeTrue();
    expect(host.querySelector('app-email-pipeline')).toBeNull();
    expect(host.textContent).not.toContain('אבחון משיכה למנהל');
    fixture.componentInstance.syncState.delayed.set(new Set([17]));
    fixture.detectChanges();
    expect(host.querySelector('.pi-spinner')).toBeNull();
    expect(host.textContent).toContain('לא נצפה שינוי');
    fixture.componentInstance.syncState.delayed.set(new Set());
    status.set({runs:[{...run,processing_state:'COMPLETE'}]});fixture.detectChanges();
    expect(host.querySelector('.gmail-running')).toBeNull();
    status.set({runs:[{...run,processing_state:'ATTENTION',documents:{BLOCKED_LIMIT:1,BLOCKED_INVALID:1}}]});
    fixture.detectChanges();
    expect(host.textContent).not.toContain('נסה שוב לעבד מסמכים');
    status.set({runs:[{...run,scan_state:'DONE',pull_state:'PARTIAL',processing_state:'ATTENTION',error_code:null,attachments:{BLOCKED:2},documents:{PASSWORD_REQUIRED:1},issues:[{scope:'link',state:'BLOCKED',code:'LINK_ACCESS_REQUIRED',count:2}]}]});
    fixture.detectChanges();
    expect(counts()[5]).toBe('2');
    expect(details.textContent).toContain('נדרשת התחברות או הרשאה');
    expect(details.textContent).toContain('מסמכים מוגנים בסיסמה');
    expect(details.textContent).not.toContain('כשלים:');
    expect(host.textContent).toContain('סריקת המיילים הסתיימה');
    expect(Array.from(details.querySelectorAll('button')).some(b=>b.textContent?.includes('נסה שוב לעבד'))).toBeFalse();
    const empty = {...run, scan_state:'DONE', processing_state:'COMPLETE', error_code:'TRANSIENT',
      messages:{SCANNED:6}, sourceCounts:{attachments:0,links:0}, attachments:{}, documents:{}, issues:[]};
    status.set({runs:[empty]});fixture.detectChanges();
    expect(host.textContent).toContain('נסרקו 6 הודעות מייל ולא נמצאו מסמכים לייבוא.');
    expect(counts()).toEqual(['6','0','0','0','0','0']);
    status.set({runs:[{...empty, sourceCounts:{attachments:2,links:1}, attachments:{DUPLICATE:2,FILTERED:1}}]});
    fixture.detectChanges();
    expect(counts()).toEqual(['6','2','1','0','2','0']);
    expect(host.textContent).not.toContain('לא נמצאו מסמכים לייבוא');
    status.set({runs:[{...empty, messages:{SCANNED:1}}]});fixture.detectChanges();
    expect(host.textContent).toContain('נסרקה הודעת מייל אחת ולא נמצאו מסמכים לייבוא.');
    status.set({runs:[{...empty, pull_state:'PARTIAL'}]});fixture.detectChanges();
    expect(host.textContent).not.toContain('לא נמצאו מסמכים לייבוא');
    fixture.destroy();
  });
});

describe('mailbox-wide processing retries',()=>{
 let component:GmailIntegrationComponent,send:jasmine.Spy,refresh:jasmine.Spy,viewing=false;
 beforeEach(()=>{viewing=false;send=jasmine.createSpy().and.returnValue(new Subject());refresh=jasmine.createSpy();TestBed.configureTestingModule({providers:[
  {provide:AuthService,useValue:{isViewingAsClient:()=>viewing}}, {provide:IntegrationsService,useValue:{retryMailboxProcessing:send}},
  {provide:GmailSyncStateService,useValue:{refresh,status:signal(null),accounts:signal([])}},
  {provide:GenericService,useValue:{isMobile:signal(false)}},{provide:MessageService,useValue:{add:jasmine.createSpy()}},{provide:ConfirmationService,useValue:{}}
 ]});component=TestBed.runInInjectionContext(()=>new GmailIntegrationComponent())});
 it('uses the clicked account and blocks repeated clicks',()=>{component.retryMailboxProcessing(17);component.retryMailboxProcessing(17);component.retryMailboxProcessing(18);expect(send).toHaveBeenCalledOnceWith(17);expect(component.retryAccountId()).toBe(17)});
 it('does not mutate mailboxes in represented-client mode',()=>{viewing=true;component.retryMailboxProcessing(17);expect(send).not.toHaveBeenCalled()});
 it('refreshes server state and reports unsafe skips',()=>{send.and.returnValue(of({results:[{fileId:'a',status:'UNKNOWN_OUTCOME'}],retried:2,skipped:1}));component.retryMailboxProcessing(17);expect(component.retryAccountId()).toBeNull();expect(refresh).toHaveBeenCalled();expect(component.retryFeedback()[17]).toContain('בדיקה ידנית')});
 it('unlocks after configuration errors',()=>{send.and.returnValue(throwError(()=>({status:503})));component.retryMailboxProcessing(17);expect(component.retryAccountId()).toBeNull();expect(component.retryFeedback()[17]).toContain('הגדרות')});
});

describe('First Find Documents action in settings', () => {
  for (const width of [375, 1100]) it('shows the explicit action at '+width+'px until the server reports authorization', async () => {
    document.body.style.display = 'block';
    const account = {id:17, provider:'GOOGLE', connected:true, status:'ACTIVE', accountEmail:'mail@example.com'};
    const status = signal({emailDocumentSearchAuthorized:false});
    const findDocuments = jasmine.createSpy();
    await TestBed.configureTestingModule({imports:[GmailIntegrationComponent],providers:[
      provideRouter([]), provideNoopAnimations(), providePrimeNG({theme:{preset:Aura}}), activeBilling,
      {provide:AuthService,useValue:{isViewingAsClient:()=>false}},
      {provide:GenericService,useValue:{isMobile:signal(width < 600)}},
      {provide:GmailSyncStateService,useValue:{status,findDocuments,refresh:()=>{},isStarting:()=>false,
        accounts:signal([account]),loading:signal(false),unavailable:signal(false),delayed:signal(new Set())}},
      {provide:MessageService,useValue:{add:()=>{}}},
      {provide:ConfirmationService,useValue:{confirm:()=>{}}},
    ]}).compileComponents();
    const fixture = TestBed.createComponent(GmailIntegrationComponent);
    fixture.nativeElement.style.display = 'block';
    fixture.nativeElement.style.width = width + 'px';
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const buttons = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'));
    const explicit = buttons().find(button => button.textContent?.trim() === 'תמצא לי את המסמכים');
    expect(explicit).toBeDefined();
    const bounds = explicit!.getBoundingClientRect();
    expect(bounds.width).toBeGreaterThan(0);
    expect(bounds.width).toBeLessThanOrEqual(width);
    expect(findDocuments).not.toHaveBeenCalled();
    explicit!.click();
    expect(findDocuments).toHaveBeenCalledOnceWith(17);
    status.set({emailDocumentSearchAuthorized:true});
    fixture.detectChanges();
    expect(buttons().some(button => button.textContent?.trim() === 'תמצא לי את המסמכים')).toBeFalse();
    fixture.destroy();
  });
});

describe('rendered retry warning',()=>{
 for(const width of [375,1100])it('shows a working mailbox retry control at '+width+'px',async()=>{
  document.body.style.display='block';const send=jasmine.createSpy().and.returnValue(new Subject());
  const account={id:17,accountEmail:'mail@example.com',connected:true,status:'ACTIVE',initialImportCompleted:true,lastSyncStatus:'SUCCESS',passwordRequiredCount:8,canRetryProcessing:true};
  const status={runs:[{id:'run',integrationId:17,pull_state:'COMPLETE',processing_state:'ATTENTION',messages:{},attachments:{},documents:{WORK_BLOCKED:13}}]};
  await TestBed.configureTestingModule({imports:[GmailIntegrationComponent],providers:[activeBilling,provideNoopAnimations(),provideRouter([]),providePrimeNG({theme:{preset:Aura}}),
   {provide:AuthService,useValue:{isViewingAsClient:()=>false}}, {provide:IntegrationsService,useValue:{retryMailboxProcessing:send}},
   {provide:GmailSyncStateService,useValue:{refresh:()=>{},isStarting:()=>false,status:signal(status),accounts:signal([account]),loading:signal(false),unavailable:signal(false),delayed:signal(new Set())}},
   {provide:GenericService,useValue:{isMobile:signal(width<600)}},{provide:MessageService,useValue:{add:()=>{}}},{provide:ConfirmationService,useValue:{}}
  ]}).compileComponents();
  const fixture=TestBed.createComponent(GmailIntegrationComponent);fixture.nativeElement.style.display='block';fixture.nativeElement.style.width=width+'px';fixture.detectChanges();await fixture.whenStable();fixture.detectChanges();
  const warning=fixture.nativeElement.querySelector('.gmail-error') as HTMLElement;expect(warning).not.toBeNull();
  const button=Array.from(warning.querySelectorAll('button')).find(b=>b.textContent?.trim() === 'נסה שוב לעבד מסמכים')!;
  expect(button).toBeTruthy();expect(button.classList.contains('black')).toBeTrue();expect(warning.textContent).not.toContain('יחודש עיבוד המסמכים');expect(button.disabled).toBeFalse();expect(warning.scrollWidth).toBeLessThanOrEqual(warning.clientWidth+1);
  button.click();fixture.detectChanges();expect(send).toHaveBeenCalledOnceWith(17);expect(button.disabled).toBeTrue();fixture.destroy();
 });
});

describe('Durable mailbox wait and stop controls',()=>{
 async function setup(phase:string,canRetry=false,canCancel=true) {
  const run:any={id:'run',integrationId:17,pull_state:phase==='STOPPED'?'PARTIAL':'COMPLETE',processing_state:'RUNNING',documents:{MOVE_PENDING:3},messages:{SCANNED:15},attachments:{IMPORTED:4},activity:{phase,lastProgressAt:'2026-12-24T00:00:00Z',idleSeconds:phase==='STOPPED'?300:60,canRetry,canCancel}};
  const control=jasmine.createSpy().and.returnValue(of({activity:{...run.activity,phase:'WAITING',canRetry:false}}));const confirm=jasmine.createSpy();
  await TestBed.configureTestingModule({imports:[GmailIntegrationComponent],providers:[activeBilling,provideNoopAnimations(),provideRouter([]),providePrimeNG({theme:{preset:Aura}}),
   {provide:AuthService,useValue:{isViewingAsClient:()=>false}}, {provide:IntegrationsService,useValue:{controlEmailRun:control}},
   {provide:GmailSyncStateService,useValue:{refresh:()=>{},isStarting:()=>false,loading:signal(false),unavailable:signal(false),delayed:signal(new Set()),accounts:signal([{id:17,connected:true,lastSyncStatus:'SUCCESS'}]),status:signal({runs:[run]})}},
   {provide:GenericService,useValue:{isMobile:signal(false)}},{provide:MessageService,useValue:{}},{provide:ConfirmationService,useValue:{confirm}}
  ]}).compileComponents();
  const fixture=TestBed.createComponent(GmailIntegrationComponent);fixture.detectChanges();
  return {fixture,run,control,confirm,host:fixture.nativeElement as HTMLElement};
 }
 it('shows waiting and minute-delay explanations without an analysis spinner',async()=>{
  const t=await setup('WAITING');expect(t.host.textContent).toContain('ממתינים לטיפול');expect(t.host.querySelector('.pi-spinner')).toBeNull();
  t.run.activity.phase='DELAYED';t.fixture.detectChanges();expect(t.host.textContent).toContain('לא נרשמה התקדמות');expect(t.host.querySelector('.pi-spinner')).toBeNull();t.fixture.destroy();
 });
 it('shows stopped work with retry and cancellation and reports an explicit retry outcome',async()=>{
  const t=await setup('STOPPED',true);expect(t.host.textContent).toContain('חמש דקות');
  const retry=Array.from(t.host.querySelectorAll('button')).find(b=>b.textContent?.trim()==='נסה שוב')!;expect(retry).toBeTruthy();retry.click();t.fixture.detectChanges();
  expect(t.control).toHaveBeenCalledOnceWith('run','retry');expect(t.host.textContent).toContain('הטיפול חודש');t.fixture.destroy();
 });
 it('confirms cancellation and displays its persisted result',async()=>{
  const t=await setup('DELAYED');t.control.and.returnValue(of({activity:{...t.run.activity,phase:'CANCELLED',canCancel:false}}));
  const cancel=Array.from(t.host.querySelectorAll('button')).find(b=>b.textContent?.includes('ביטול יתרת הטיפול'))!;cancel.click();expect(t.control).not.toHaveBeenCalled();
  t.confirm.calls.mostRecent().args[0].accept();t.fixture.detectChanges();expect(t.control).toHaveBeenCalledOnceWith('run','cancel');expect(t.host.textContent).toContain('יתרת הטיפול בוטלה');expect(t.host.querySelector('.pi-spinner')).toBeNull();t.fixture.destroy();
 });
 it('keeps a stopped earlier run actionable after a newer run starts',async()=>{
  const t=await setup('WAITING');
  const older={...t.run,id:'older',startedAt:'2026-12-23T21:00:00Z',activity:{...t.run.activity,phase:'STOPPED',canRetry:true,canCancel:true}};
  t.fixture.componentInstance.syncState.status.set({runs:[t.run,older]} as any);t.fixture.detectChanges();
  const details=t.host.querySelector('details.gmail-stopped-runs')!;
  expect(details.textContent).toContain('משיכות קודמות שנעצרו');
  const retry=Array.from(details.querySelectorAll('button')).find(b=>b.textContent?.trim()==='נסה שוב')!;
  retry.click();expect(t.control).toHaveBeenCalledOnceWith('older','retry');t.fixture.destroy();
 });
 it('keeps cancellation feedback visible after an older run disappears from the list',async()=>{
  const t=await setup('WAITING');
  const older={...t.run,id:'older',activity:{...t.run.activity,phase:'STOPPED',canRetry:true,canCancel:true}};
  t.fixture.componentInstance.syncState.status.set({runs:[t.run,older]} as any);t.fixture.detectChanges();
  t.control.and.returnValue(of({activity:{...older.activity,phase:'CANCELLED',canRetry:false,canCancel:false}}));
  t.fixture.componentInstance.controlRun(older,'cancel');t.confirm.calls.mostRecent().args[0].accept();
  t.fixture.componentInstance.syncState.status.set({runs:[t.run]} as any);t.fixture.detectChanges();
  expect(t.host.textContent).toContain('יתרת הטיפול בוטלה');t.fixture.destroy();
 });
 it('never offers retry while a submitted operation is still stopping',async()=>{
  const t=await setup('STOPPING',false,false);expect(t.host.textContent).toContain('לסיום בטוח');expect(t.host.textContent).not.toContain('נסה שוב');t.fixture.destroy();
 });
});
