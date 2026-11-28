import { of, throwError } from 'rxjs';
import { ClientsDashboardComponent } from './clients-dashboard.component';

describe('ClientsDashboardComponent admin view-as sync', () => {
  const buildComponent = (syncResult: any = { status: 'started' }) => {
    const adminPanelService = {
      syncUserIfEmpty: jasmine.createSpy().and.returnValue(of(syncResult)),
    };
    const authService = {
      loadViewAsUserData: jasmine.createSpy().and.returnValue(of(null)),
    };
    const clientPanelService = {
      setSelectedClient: jasmine.createSpy(),
    };
    const router = { navigate: jasmine.createSpy() };
    const messageService = { add: jasmine.createSpy() };
    const component = new ClientsDashboardComponent(
      adminPanelService as any,
      {} as any,
      {} as any,
      messageService as any,
      {} as any,
      authService as any,
      clientPanelService as any,
      router as any,
    );

    return {
      component,
      adminPanelService,
      authService,
      clientPanelService,
      router,
      messageService,
    };
  };

  beforeEach(() => sessionStorage.removeItem('tm.freshLoginSync'));

  it('asks the backend to sync before enabling impersonation and marks the next page as fresh', () => {
    const context = buildComponent({ status: 'started' });

    (context.component as any).enterAsUser('client-1', 'Client One');

    expect(context.adminPanelService.syncUserIfEmpty).toHaveBeenCalledWith('client-1');
    expect(context.clientPanelService.setSelectedClient).toHaveBeenCalledWith('client-1', 'Client One');
    expect(context.authService.loadViewAsUserData).toHaveBeenCalled();
    expect(context.router.navigate).toHaveBeenCalledWith(['/my-account']);
    expect(sessionStorage.getItem('tm.freshLoginSync')).toBe('true');
  });

  it('does not set the fresh-sync flag when the completed cache needs no refresh', () => {
    const context = buildComponent({ status: 'not_needed' });

    (context.component as any).enterAsUser('client-1', 'Client One');

    expect(sessionStorage.getItem('tm.freshLoginSync')).toBeNull();
    expect(context.router.navigate).toHaveBeenCalledWith(['/my-account']);
  });

  it('still enters the account and warns when the conditional sync request fails', () => {
    const context = buildComponent();
    context.adminPanelService.syncUserIfEmpty.and.returnValue(
      throwError(() => new Error('network')),
    );

    (context.component as any).enterAsUser('client-1', 'Client One');

    expect(context.messageService.add).toHaveBeenCalled();
    expect(context.clientPanelService.setSelectedClient).toHaveBeenCalledWith('client-1', 'Client One');
    expect(context.router.navigate).toHaveBeenCalledWith(['/my-account']);
  });
});

describe('Admin email history', () => {
  let component: ClientsDashboardComponent, api: any;
  beforeEach(() => {
    api = {getEmailAccounts:jasmine.createSpy().and.returnValue(of({maxToDate:'2026-11-28',accounts:[{id:7,accountEmail:'a@example.com',provider:'GOOGLE',connected:true,lastSyncStatus:null},{id:8,accountEmail:'b@example.com',provider:'MICROSOFT',connected:false,lastSyncStatus:null}]})),importEmailHistory:jasmine.createSpy().and.returnValue(of({started:true}))};
    component = new ClientsDashboardComponent(api,{} as any,{} as any,{add:jasmine.createSpy()} as any,{} as any,{} as any,{} as any,{} as any);
    component.openEmailDialog({firebaseId:'client',fullName:'Client'} as any);
  });
  it('lists the client mailboxes and disables disconnected choices', () => {
    expect(api.getEmailAccounts).toHaveBeenCalledWith('client');
    expect(component.emailAccounts().length).toBe(2);
    expect(component.emailOptions().map(x=>x.value)).toEqual([7]);
  });
  it('sends only the selected mailbox and permits a historical date', () => {
    component.emailForm.setValue({integrationId:7,fromDate:new Date(1999,0,1),toDate:new Date(2026,10,28)});
    component.pullEmailHistory();
    expect(api.importEmailHistory).toHaveBeenCalledWith('client',7,'1999-01-01','2026-11-28');
    expect(component.emailClient()).toBeNull();
  });
  it('rejects reversed/future ranges and unavailable mailbox selections', () => {
    for (const values of [ {integrationId:7,fromDate:new Date(2026,1,1),toDate:new Date(2026,0,1)}, {integrationId:7,fromDate:new Date(1999,0,1),toDate:new Date(2026,11,1)}, {integrationId:8,fromDate:new Date(1999,0,1),toDate:new Date(2026,0,1)} ]) {
      component.emailForm.setValue(values); component.pullEmailHistory();
    }
    expect(api.importEmailHistory).not.toHaveBeenCalled();
  });
  it('keeps the form open with an error after a failed request', () => {
    api.importEmailHistory.and.returnValue(throwError(()=>({status:409})));
    component.emailForm.setValue({integrationId:7,fromDate:new Date(1999,0,1),toDate:new Date(2026,0,1)});
    component.pullEmailHistory(); expect(component.emailError()).toBeTruthy(); expect(component.emailBusy()).toBeFalse(); expect(component.emailClient()).not.toBeNull();
  });
});
