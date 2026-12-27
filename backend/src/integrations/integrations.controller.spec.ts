import { GmailSyncService } from './services/gmail-sync.service';
import { IntegrationsController } from './integrations.controller';

describe('Mailbox owner-only controller', () => {
  let connections: any;
  let controller: IntegrationsController;
  beforeEach(() => {
    connections = { connect: jest.fn(), complete: jest.fn(), disconnect: jest.fn() };
    controller = new IntegrationsController(connections, {} as any, {} as any, {} as any, {} as any);
  });

  it('routes explicit Find Documents requests through owner-only authorization', async () => {
    const sync = { startOnboardingImport:jest.fn(), startRecentImport:jest.fn() };
    const api = new IntegrationsController(connections, {} as any, {} as any, {} as any, sync as any);
    const user = {firebaseId:'owner'};
    await api.recentMailboxImport({user} as any, 7, 'onboarding');
    await api.recentMailboxImport({user} as any, 7);
    expect(sync.startOnboardingImport).toHaveBeenCalledWith('owner',7);
    expect(sync.startRecentImport).toHaveBeenCalledWith('owner',7);
    await api.recentMailboxImport({user} as any, 7, 'find-documents');
    expect(sync.startOnboardingImport).toHaveBeenLastCalledWith('owner',7);
    expect(() => api.recentMailboxImport({user,isDelegatedAccess:true} as any,7,'onboarding')).toThrow('owner');
    expect(sync.startOnboardingImport).toHaveBeenCalledTimes(2);
  });
  it('creates Outlook connections only for owners and validates reconnect IDs', async () => {
    await controller.connectOutlook({user:{firebaseId:'owner'}} as any,'42');
    expect(connections.connect).toHaveBeenCalledWith('owner',42,undefined,'MICROSOFT');
    await controller.connectOutlook({user:{firebaseId:'owner'}} as any,'42','123456789');
    expect(connections.connect).toHaveBeenCalledWith('owner',42,'123456789','MICROSOFT');
    await expect(controller.connectOutlook({user:{firebaseId:'owner'}} as any,'42',' ')).rejects.toThrow('Invalid connection business');
    await expect(controller.connectOutlook({user:{firebaseId:'client'},isDelegatedAccess:true} as any)).rejects.toThrow('owner');
    await expect(controller.connectOutlook({user:{firebaseId:'owner'}} as any,'NaN')).rejects.toThrow();
  });
  it('returns Outlook callback state without exposing connection identifiers', async () => {
    process.env.OUTLOOK_FRONTEND_URL='http://localhost:4200/settings?tab=permissions';
    const res={redirect:jest.fn()};
    await controller.outlookCallback(res as any,'ca-ms','success','opaque');
    expect(connections.complete).toHaveBeenCalledWith('opaque','ca-ms','success','MICROSOFT');
    const url=new URL(res.redirect.mock.calls[0][0]);
    expect(url.searchParams.get('outlookIntegration')).toBe('success');
    expect(url.searchParams.has('state')).toBe(false);
  });
  it('does not let a represented client request create a mailbox connection', async () => {
    await expect(controller.connect({ user: { firebaseId: 'client', actorFirebaseId: 'accountant' }, isDelegatedAccess: true } as any)).rejects.toThrow('owner');
    expect(connections.connect).not.toHaveBeenCalled();
  });
  it('does not let admin impersonation read mailbox attachments', async () => {
    await expect(controller.gmailAttachments({ user: { firebaseId: 'client', actorFirebaseId: 'admin' }, isAdminImpersonation: true } as any, 1)).rejects.toThrow('owner');
  });
  it('does not accept malformed reconnect targets', async () => {
    await expect(controller.connect({ user: { firebaseId: 'owner', actorFirebaseId: 'owner' } } as any, 'NaN')).rejects.toThrow();
    expect(connections.connect).not.toHaveBeenCalled();
  });
  it('passes the selected business to the server-owned OAuth attempt',async()=>{
    await controller.connect({user:{firebaseId:'owner'}} as any,undefined,'123456789');
    expect(connections.connect).toHaveBeenCalledWith('owner',undefined,'123456789');
    await expect(controller.connect({user:{firebaseId:'owner'}} as any,undefined,' ')).rejects.toThrow();
  });
  it('keeps mailbox routing reads and writes owner-only',async()=>{
    const routing:any={get:jest.fn(),save:jest.fn()};
    const guarded=new IntegrationsController(connections,{} as any,{} as any,{} as any,{} as any,undefined,routing);
    const represented:any={user:{firebaseId:'client',actorFirebaseId:'agent'},isDelegatedAccess:true};
    await expect(guarded.routing(represented,17)).rejects.toThrow('owner');
    await expect(guarded.saveRouting(represented,17,{rules:[]})).rejects.toThrow('owner');
    expect(routing.get).not.toHaveBeenCalled();expect(routing.save).not.toHaveBeenCalled();
    await guarded.saveRouting({user:{firebaseId:'owner'}} as any,17,{rules:[]});
    expect(routing.save).toHaveBeenCalledWith('owner',17,{rules:[]});
  });
  it('constructs callback redirects with correct query delimiters', async () => {
    process.env.GMAIL_FRONTEND_URL = 'http://localhost:4200/settings?tab=permissions';
    const response = { redirect: jest.fn() };
    await controller.callback(response as any, 'ca-a', 'success', 'opaque');
    const url = new URL(response.redirect.mock.calls[0][0]);
    expect(url.searchParams.get('tab')).toBe('permissions');
    expect(url.searchParams.get('googleIntegration')).toBe('success');
    expect(url.searchParams.has('state')).toBe(false);
  });
});


describe('Manual Gmail date range', () => {
  const owner = { user: { firebaseId: 'owner' } } as any;
  let controller: IntegrationsController;
  let runs: any;
  let fallback: any;
  let sync: any;
  beforeEach(() => {
    runs = { enabled: () => true, startManual: jest.fn().mockResolvedValue({started:true}) };
    fallback = { importAllForUser: jest.fn() };
    sync = new GmailSyncService({} as any, {} as any);
    jest.spyOn(sync, 'getMinFromDate').mockReturnValue('2025-01-01');
    jest.spyOn(sync, 'getMaxToDate').mockReturnValue('2026-11-21');
    controller = new IntegrationsController({} as any, {requireEmailDocumentSearchAuthorization:jest.fn()} as any, {} as any, fallback, sync, runs);
  });
  it('sends the inclusive date query to every selected account', async () => {
    await controller.gmailImport(owner, {integrationIds:[1,2],fromDate:'2025-01-01',toDate:'2026-11-21'});
    expect(runs.startManual).toHaveBeenCalledWith('owner',[1,2],{businessNumber:undefined,query:'after:2025/01/01 before:2026/11/22'});
  });
  it.each([
    {fromDate:'2025-01-01'}, {toDate:'2026-11-21'},
    {fromDate:'2024-12-31',toDate:'2025-01-01'},
    {fromDate:'2025-01-01',toDate:'2026-11-22'},
    {fromDate:'2026-02-30',toDate:'2026-03-01'},
    {fromDate:'2026-02-02',toDate:'2026-02-01'},
    {fromDate:'2025-01-01',toDate:'2026-11-21',q:'in:anywhere'},
    {fromDate:'',toDate:'2026-11-21'},
  ])('rejects invalid/ambiguous range before scheduling: %j', async dates => {
    await expect(controller.gmailImport(owner,{integrationIds:[1,2],...dates})).rejects.toThrow();
    expect(runs.startManual).not.toHaveBeenCalled();
    expect(fallback.importAllForUser).not.toHaveBeenCalled();
  });
  it('uses identical range validation and query on the legacy path', async () => {
    runs.enabled = () => false;
    await controller.gmailImport(owner,{integrationIds:[1],fromDate:'2025-12-31',toDate:'2025-12-31'});
    expect(fallback.importAllForUser).toHaveBeenCalledWith('owner',[1],expect.objectContaining({query:'after:2025/12/31 before:2026/01/01'}));
  });
  it('preserves the no-date API fallback for existing clients', async () => {
    await controller.gmailImport(owner,{integrationIds:[1]});
    expect(runs.startManual).toHaveBeenCalledWith('owner',[1],{businessNumber:undefined,query:undefined});
  });
});

describe('Explicit admin mailbox operations', () => {
  it('requires Firebase authentication and real actor admin authorization on both routes', async () => {
    const { GUARDS_METADATA } = await import('@nestjs/common/constants');
    const { FirebaseAuthGuard } = await import('../guards/firebase-auth.guard');
    const { AdminGuard } = await import('../guards/admin.guard');
    for (const method of ['adminEmailAccounts','adminEmailImport']) {
      expect(Reflect.getMetadata(GUARDS_METADATA, IntegrationsController.prototype[method])).toEqual([FirebaseAuthGuard,AdminGuard]);
    }
  });
  it('lists only safe mailbox fields and passes the explicit client to the import service', async () => {
    const sync: any = {getSyncStatus:jest.fn().mockResolvedValue({maxToDate:'2026-11-28',accounts:[{id:7,accountEmail:'a@example.com',provider:'GOOGLE',connected:true,remoteDisconnectPending:false,lastSyncStatus:null,secret:'hidden'}]}), startAdminImport:jest.fn()};
    const controller = new IntegrationsController({} as any,{} as any,{} as any,{} as any,sync);
    const response = await controller.adminEmailAccounts('client');
    expect(sync.getSyncStatus).toHaveBeenCalledWith('client');
    expect(response.accounts[0]).not.toHaveProperty('secret');
    await controller.adminEmailImport('client',{integrationId:7,fromDate:'1999-01-01',toDate:'2026-11-28'});
    expect(sync.startAdminImport).toHaveBeenCalledWith('client',7,'1999-01-01','2026-11-28');
  });
});

describe('Owner controls for stopped email work',()=>{
 function fixture(run:any={scan_state:'DONE'}) {
  const lifecycle:any={owned:jest.fn().mockResolvedValue({...run,query_text:'after:1789419600 before:1789506000'}),inspect:jest.fn().mockResolvedValue({phase:'WAITING'})};
  const sync:any={ownerQuery:jest.fn().mockResolvedValue('validated')};const runs:any={requestWake:jest.fn()};
  const controller=new IntegrationsController({} as any,{requireEmailDocumentSearchAuthorization:jest.fn()} as any,{} as any,{} as any,sync,runs,undefined,undefined,lifecycle);
  return {controller,lifecycle,sync,runs};
 }
 const request:any={user:{firebaseId:'owner'}};
 it.each([{...request,isDelegatedAccess:true},{...request,isAdminImpersonation:true},{user:{firebaseId:'owner',actorFirebaseId:'other'}}])('rejects represented actors before retry or cancellation',async req=>{
  const t=fixture();await expect(t.controller.cancelEmailRun(req,'id')).rejects.toThrow();await expect(t.controller.retryEmailRun(req,'id')).rejects.toThrow();expect(t.lifecycle.inspect).not.toHaveBeenCalled();expect(t.lifecycle.owned).not.toHaveBeenCalled();
 });
 it('rechecks current date eligibility before restarting an unfinished scan',async()=>{
  const t=fixture({scan_state:'PAGING'});await t.controller.retryEmailRun(request,'id');
  expect(t.sync.ownerQuery).toHaveBeenCalledWith('owner','2026-09-15','2026-09-15');expect(t.lifecycle.inspect).toHaveBeenCalledWith('owner','id','retry');
 });
 it('also validates a drained listing with paused unread source items',async()=>{
  const t=fixture({scan_state:'DONE',has_pending_sources:'1'});t.sync.ownerQuery.mockRejectedValue(new Error('not entitled'));
  await expect(t.controller.retryEmailRun(request,'id')).rejects.toThrow('not entitled');expect(t.lifecycle.inspect).not.toHaveBeenCalled();expect(t.runs.requestWake).not.toHaveBeenCalled();
 });
 it('resumes retained document processing without pulling historical mail again',async()=>{
  const t=fixture();await t.controller.retryEmailRun(request,'id');expect(t.sync.ownerQuery).not.toHaveBeenCalled();expect(t.runs.requestWake).toHaveBeenCalled();
 });
});
