import { onboardingWindow } from '../../shared/onboarding-window';
import { GmailSyncService } from './gmail-sync.service';

describe('Email history date and ownership boundaries', () => {
  let integrations: any, importer: any, durable: any, service: GmailSyncService;
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-28T10:00:00Z'));
    integrations = { findOwnedByIdOrThrow: jest.fn().mockResolvedValue({id: 7, firebaseId: 'client', provider: 'GOOGLE', status: 'ACTIVE', initialImportCompletedAt: new Date()}), markSyncRunning: jest.fn(), finishManualSync: jest.fn(), markSyncError: jest.fn().mockResolvedValue(undefined) };
    importer = { importFromGmail: jest.fn().mockResolvedValue({messagesFailed: 0}) };
    durable = { enabled: () => true, start: jest.fn().mockResolvedValue('run-1') };
    service = new GmailSyncService(integrations, importer, undefined, durable);
  });
  afterEach(() => jest.useRealTimers());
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
