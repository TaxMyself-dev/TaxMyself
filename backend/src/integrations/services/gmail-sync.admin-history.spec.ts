import { MailboxBusyError } from '../../email-intake/email-intake.store';
import { onboardingWindow } from '../../shared/onboarding-window';
import { GmailSyncService } from './gmail-sync.service';

describe('Email history date and ownership boundaries', () => {
  let integrations: any, importer: any, durable: any, service: GmailSyncService;
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-28T10:00:00Z'));
    integrations = { authorizeEmailDocumentSearch: jest.fn(), requireEmailDocumentSearchAuthorization: jest.fn(), isEmailDocumentSearchAuthorized: jest.fn().mockResolvedValue(true), findOwnedByIdOrThrow: jest.fn().mockResolvedValue({id: 7, firebaseId: 'client', provider: 'GOOGLE', status: 'ACTIVE', initialImportCompletedAt: new Date()}), markSyncRunning: jest.fn(), finishManualSync: jest.fn(), markSyncError: jest.fn().mockResolvedValue(undefined) };
    importer = { importFromGmail: jest.fn().mockResolvedValue({messagesFailed: 0}) };
    durable = { enabled: () => true, start: jest.fn().mockResolvedValue('run-1') };
    service = new GmailSyncService(integrations, importer, undefined, durable);
  });
  afterEach(() => jest.useRealTimers());
  it('keeps automatic recent, nightly and admin pulls blocked until an explicit request', async () => {
    integrations.isEmailDocumentSearchAuthorized.mockResolvedValue(false);
    integrations.requireEmailDocumentSearchAuthorization.mockRejectedValue(new Error('authorization required'));
    await expect(service.startRecentImport('client', 7)).rejects.toThrow('authorization required');
    await expect(service.startAdminImport('client', 7, '2026-10-01', '2026-10-02')).rejects.toThrow('authorization required');
    await expect(service.runIncrementalSync({firebaseId:'client'} as any)).resolves.toMatchObject({outcome:'skipped'});
    expect(integrations.authorizeEmailDocumentSearch).not.toHaveBeenCalled();
    expect(durable.start).not.toHaveBeenCalled();
  });
  it('checks mailbox ownership before saving the explicit authorization', async () => {
    integrations.findOwnedByIdOrThrow.mockRejectedValue(new Error('not owned'));
    await expect(service.startOnboardingImport('client',7)).rejects.toThrow('not owned');
    expect(integrations.authorizeEmailDocumentSearch).not.toHaveBeenCalled();
  });
  describe('onboarding mailbox coverage', () => {
    const cursor = new Date('2026-11-27T09:00:00Z');
    const account = {id:7, firebaseId:'client', provider:'GOOGLE', status:'ACTIVE',
      initialImportCompletedAt:cursor, initialImportFromDate:'2026-09-01', initialImportToDate:'2026-11-27',
      lastSuccessfulSyncAt:cursor, lastSyncStatus:'SUCCESS'};
    beforeEach(() => {
      durable.mailboxRuns = jest.fn().mockResolvedValue([]);
      durable.requestWake = jest.fn();
      integrations.findOwnedByIdOrThrow.mockResolvedValue(account);
    });
    it('initializes a new mailbox and tracks its exact run', async () => {
      integrations.findOwnedByIdOrThrow.mockResolvedValue({...account, initialImportCompletedAt:null});
      expect(await service.startOnboardingImport('client',7)).toEqual({started:true,runId:'run-1'});
      expect(integrations.authorizeEmailDocumentSearch).toHaveBeenCalledWith('client');
      expect(integrations.authorizeEmailDocumentSearch.mock.invocationCallOrder[0]).toBeLessThan(durable.start.mock.invocationCallOrder[0]);
      expect(durable.start).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({
        type:'INITIAL', from:'2026-09-01', to:'2026-11-28'}));
    });
    it('attaches to the scoped running pull even before the integration marker changes', async () => {
      durable.mailboxRuns.mockResolvedValue([{id:'active',pull_state:'RUNNING',sync_type:'MANUAL',query_text:await service.ownerQuery('client','2026-09-01','2026-11-28')}]);
      expect(await service.startOnboardingImport('client',7)).toEqual({started:false,alreadyRunning:true,runId:'active'});
      expect(durable.mailboxRuns).toHaveBeenCalledWith('client',7);
      expect(durable.start).not.toHaveBeenCalled();
    });
    it.each(['RUNNING','RETRY'])('defers unrelated %s history and requests the correct incremental interval afterwards',async pull_state=>{
      const old = {id:'old-range',sync_type:'MANUAL',pull_state,query_text:'after:2020/01/01 before:2020/01/03'};
      durable.mailboxRuns.mockResolvedValue([old]);
      expect(await service.startOnboardingImport('client',7)).toEqual({started:false,alreadyRunning:true,retryOnboarding:true});
      expect(durable.start).not.toHaveBeenCalled();
      durable.mailboxRuns.mockResolvedValue([{...old,pull_state:'COMPLETE',processing_state:'COMPLETE',pull_finished_at:new Date()}]);
      expect(await service.startOnboardingImport('client',7)).toEqual({started:true,runId:'run-1'});
      expect(durable.start).toHaveBeenCalledWith(account,{type:'NIGHTLY',requireNew:true,query:'after:'+Date.parse('2026-11-26T09:00:00Z')/1000});
    });
    it('does not trust a filtered or unknown active query',async()=>{
      durable.mailboxRuns.mockResolvedValue([{id:'other',sync_type:'MANUAL',pull_state:'RUNNING',query_text:'after:1 before:2000000000 from:someone'}]);
      expect(await service.startOnboardingImport('client',7)).toEqual({started:false,alreadyRunning:true,retryOnboarding:true});
    });
    it('rechecks coverage if a concurrent mailbox pull wins the lock',async()=>{
      durable.start.mockRejectedValueOnce(new MailboxBusyError());
      expect(await service.startOnboardingImport('client',7)).toEqual({started:false,alreadyRunning:true,retryOnboarding:true});
    });
    it('reuses a wider active range and fills both sides of a partial range without advancing the cursor',async()=>{
      const a=Date.parse('2026-11-26T09:00:00Z')/1000, b=Date.parse('2026-11-28T22:00:00Z')/1000;
      const manual={id:'history',sync_type:'MANUAL',pull_state:'RUNNING',query_text:'after:1 before:'+b};
      durable.mailboxRuns.mockResolvedValue([manual]);
      expect(await service.startOnboardingImport('client',7)).toEqual({started:false,alreadyRunning:true,runId:'history'});
      const middle = {...manual,query_text:'after:'+(a+3600)+' before:'+(b-3600)};
      durable.mailboxRuns.mockResolvedValue([middle]);
      expect(await service.startOnboardingImport('client',7)).toEqual({started:false,alreadyRunning:true,retryOnboarding:true});
      const completed = {...middle,pull_state:'COMPLETE',processing_state:'COMPLETE',pull_finished_at:new Date()};
      durable.mailboxRuns.mockResolvedValue([completed]);
      const left = 'after:'+a+' before:'+(a+3600);
      expect(await service.startOnboardingImport('client',7)).toEqual({started:true,runId:'run-1',retryOnboarding:true});
      expect(durable.start).toHaveBeenLastCalledWith(account,{type:'MANUAL',query:left,requireNew:true});
      durable.mailboxRuns.mockResolvedValue([{...completed,id:'run-1',query_text:left},completed]);
      durable.start.mockResolvedValue('right');
      expect(await service.startOnboardingImport('client',7)).toEqual({started:true,runId:'right',retryOnboarding:false});
      expect(durable.start).toHaveBeenLastCalledWith(account,{type:'MANUAL',query:'after:'+(b-3600)+' before:'+b,requireNew:true});
    });
    it.each(['COMPLETE','RUNNING'])('reuses a recent full scan with processing %s', async processing_state => {
      durable.mailboxRuns.mockResolvedValue([{id:'previous',sync_type:'INITIAL',pull_state:'COMPLETE',
        started_at:new Date(cursor.getTime()+230),pull_finished_at:new Date(Date.now()-60000),processing_state}]);
      expect(await service.startOnboardingImport('client',7)).toEqual({
        started:false,reused:true,runId:'previous',completed:processing_state==='COMPLETE'});
      expect(durable.start).not.toHaveBeenCalled();
    });
    it('reuses an exact recent connection scan without advancing the automatic cursor', async () => {
      const query_text = await service.ownerQuery('client','2026-09-01','2026-11-28');
      durable.mailboxRuns.mockResolvedValue([{id:'reconnected',sync_type:'MANUAL',query_text,
        pull_state:'COMPLETE',pull_finished_at:new Date(),processing_state:'COMPLETE'}]);
      expect(await service.startOnboardingImport('client',7)).toEqual({
        started:false,reused:true,completed:true,runId:'reconnected'});
      expect(durable.start).not.toHaveBeenCalled();
    });
    it.each(['PARTIAL','FAILED','COMPLETE'])('uses the last good cursor after %s with 24 hours of overlap',async pull_state=>{
      durable.mailboxRuns.mockResolvedValue([{sync_type:'NIGHTLY',pull_state,started_at:cursor,pull_finished_at:cursor}]);
      await service.startOnboardingImport('client',7);
      expect(durable.start).toHaveBeenCalledWith(account,{type:'NIGHTLY',requireNew:true,query:'after:'+Date.parse('2026-11-26T09:00:00Z')/1000});
    });
    it('clamps both automatic paths to the plan boundary in Jerusalem and ignores manual recency',async()=>{
      service = new GmailSyncService(integrations,importer,undefined,durable,
        {importWindow:async()=>({mailFrom:'2026-11-27'})} as any);
      durable.mailboxRuns.mockResolvedValue([{sync_type:'MANUAL',pull_state:'COMPLETE',started_at:cursor,pull_finished_at:new Date()}]);
      await service.startOnboardingImport('client',7);
      await service.runIncrementalSync(account as any);
      expect(durable.start).toHaveBeenCalledTimes(2);
      const expected = {type:'NIGHTLY',query:'after:'+Date.parse('2026-11-26T22:00:00Z')/1000};
      expect(durable.start.mock.calls[0][1]).toEqual({...expected,requireNew:true});
      expect(durable.start.mock.calls[1][1]).toEqual(expected);
    });
    it.each([{lastSuccessfulSyncAt:null},{initialImportFromDate:'2026-10-01'}])('repairs missing coverage %j',async patch=>{
      integrations.findOwnedByIdOrThrow.mockResolvedValue({...account,...patch});
      await service.startOnboardingImport('client',7);
      expect(durable.start).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({
        type:'INITIAL',from:'2026-09-01',to:'2026-11-28'}));
      expect(durable.requestWake).toHaveBeenCalled();
    });
  });
  it('bounds trial fallback and initial imports in Jerusalem and rejects raw query overrides', async () => {
    service = new GmailSyncService(integrations, importer, undefined, durable, { importWindow: async () => ({trial:true,mailFrom: onboardingWindow().from}) } as any);
    await expect(service.ownerQuery('client')).resolves.toBe('after:' + Date.parse('2026-08-31T21:00:00Z')/1000 +
      ' before:' + Date.parse('2026-11-28T22:00:00Z')/1000);
    await expect(service.ownerQuery('client', undefined, undefined, 'in:anywhere')).rejects.toThrow('הניסיון');
    await expect(service.startInitialImport('client', 7, '2026-08-31', '2026-09-03')).rejects.toThrow('הניסיון');
    expect(durable.start).not.toHaveBeenCalled();
    jest.setSystemTime(new Date('2026-12-31T22:30:00Z'));
    expect(await service.ownerQuery('client')).toContain('after:' + Date.parse('2026-10-31T22:00:00Z')/1000);
    await service.startAdminImport('client',7,'2025-01-01','2025-12-01');
    expect(durable.start).toHaveBeenCalledTimes(1);
  });
  it('allows paid history across tax years up to the original bank boundary', async () => {
    service = new GmailSyncService(integrations, importer, undefined, durable,
      {importWindow:async () => ({trial:false, mailFrom:'2025-06-15'})} as any);
    await expect(service.ownerQuery('client','2025-06-14','2026-11-28')).rejects.toThrow('2025-06-15');
    await expect(service.ownerQuery('client','2025-06-15','2025-06-15')).resolves.toBe(
      'after:' + Date.parse('2025-06-14T21:00:00Z')/1000 + ' before:' + Date.parse('2025-06-15T21:00:00Z')/1000);
    await expect(service.ownerQuery('client',undefined,undefined,'after:1')).rejects.toThrow();
  });
  it('keeps automatic connection scans recent even for a paid mailbox',async()=>{
    service = new GmailSyncService(integrations,importer,undefined,durable,
      {importWindow:async()=>({trial:false,mailFrom:'2025-06-15'})} as any);
    await service.startRecentImport('client',7);
    expect(durable.start).toHaveBeenCalledWith(expect.objectContaining({id:7}),
      expect.objectContaining({type:'MANUAL',from:'2026-09-01',to:'2026-11-28'}));
    expect(durable.start.mock.calls[0][1].query).not.toContain(String(Date.parse('2025-06-15')/1000));
  });
  it('starts the automatic recent scan without requiring an initial import action',async()=>{
    integrations.findOwnedByIdOrThrow.mockResolvedValue({id:7,provider:'GOOGLE',status:'ACTIVE',initialImportCompletedAt:null});
    const initial=jest.spyOn(service,'startInitialImport').mockResolvedValue({started:true});
    await service.startRecentImport('client',7);
    expect(initial).toHaveBeenCalledWith('client',7,'2026-09-01','2026-11-28');
  });
  it('joins an existing automatic scan instead of scheduling a duplicate',async()=>{
    integrations.findOwnedByIdOrThrow.mockResolvedValue({id:7,provider:'GOOGLE',status:'ACTIVE',
      lastSyncStatus:'RUNNING',lastSyncStartedAt:new Date()});
    expect(await service.startRecentImport('client',7)).toMatchObject({started:false,alreadyRunning:true});
    expect(durable.start).not.toHaveBeenCalled();
  });
  it('uses January 1 of the current Israel year including the local year rollover', () => {
    expect(service.getMinFromDate()).toBe('2026-01-01');
    expect(() => service.buildDateRangeQuery('2025-12-31', '2026-01-01')).toThrow();
    expect(service.buildDateRangeQuery('2026-01-01', '2026-01-01')).toBe('after:2026/01/01 before:2026/01/02');
    jest.setSystemTime(new Date('2026-12-31T22:30:00Z'));
    expect(service.getMinFromDate()).toBe('2027-01-01');
  });
  it('queues the selected client mailbox from an unrestricted historical date as MANUAL', async () => {
    await expect(service.startAdminImport('client', 7, '1999-01-01', '2026-11-28')).resolves.toEqual({started: true, runId: 'run-1'});
    expect(integrations.findOwnedByIdOrThrow).toHaveBeenCalledWith(7, 'client');
    expect(durable.start).toHaveBeenCalledWith(expect.objectContaining({id: 7}), {type: 'MANUAL', query: 'after:1999/01/01 before:2026/11/29', from: '1999-01-01', to: '2026-11-28'});
    expect(integrations.markSyncRunning).not.toHaveBeenCalled();
  });
  it.each([['2025-02-30','2026-01-01'], ['2026-11-28','2026-11-29'], ['2026-02-01','2026-01-01'], ['', '2026-01-01']])('rejects invalid ranges %s %s', async (from,to) => {
    await expect(service.startAdminImport('client', 7, from, to)).rejects.toThrow(); expect(durable.start).not.toHaveBeenCalled();
  });
  it('does not permit a mailbox owned by a different client', async () => {
    integrations.findOwnedByIdOrThrow.mockRejectedValue(new Error('not owned'));
    await expect(service.startAdminImport('other', 7, '1999-01-01','2026-01-01')).rejects.toThrow('not owned');
    expect(durable.start).not.toHaveBeenCalled();
  });
  it.each([{status:'EXPIRED'}, {status:'ACTIVE',remoteDisconnectPending:true}, {status:'ACTIVE',lastSyncStatus:'RUNNING',lastSyncStartedAt:new Date('2026-11-28T09:00:00Z')}])('rejects unavailable or busy mailboxes', async patch => {
    integrations.findOwnedByIdOrThrow.mockResolvedValue({id:7,provider:'GOOGLE',...patch});
    await expect(service.startAdminImport('client',7,'1999-01-01','2026-01-01')).rejects.toThrow();
    expect(durable.start).not.toHaveBeenCalled();
  });
  it('uses the legacy import without changing initial/nightly cursors', async () => {
    durable.enabled = () => false;
    await service.startAdminImport('client',7,'1999-01-01','2026-01-01');
    await Promise.resolve(); await Promise.resolve();
    expect(importer.importFromGmail).toHaveBeenCalledWith(expect.objectContaining({id:7}), {query:'after:1999/01/01 before:2026/01/02',includeFileDetails:false});
    expect(integrations.finishManualSync).toHaveBeenCalledWith(7,false);
  });
});
