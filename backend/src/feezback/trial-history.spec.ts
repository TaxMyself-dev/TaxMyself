import { FeezbackService } from './feezback.service';
import { AsyncLocalStorage } from 'node:async_hooks';

describe('bank history entitlement', () => {
  afterEach(() => jest.useRealTimers());
  it('waits for a running trial pull and only refreshes a connected, eligible plan', async () => {
    const triggerFullSync = jest.fn();
    const hasModuleAccess = jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const service = Object.assign(Object.create(FeezbackService.prototype), {
      userRepository: { findOne: async () => ({hasOpenBanking: true, email: 'user@example.org'}) },
      billingService: {hasModuleAccess}, runningFullSyncByUser: new Map(), triggerFullSync,
    });
    await service.completeTrialHistory('owner');
    expect(triggerFullSync).not.toHaveBeenCalled();
    let finish!: () => void;
    service.runningFullSyncByUser.set('owner', new Promise<void>(resolve => { finish = resolve; }));
    const result = service.completeTrialHistory('owner');
    await Promise.resolve();
    await Promise.resolve();
    expect(triggerFullSync).not.toHaveBeenCalled();
    finish();
    await result;
    expect(triggerFullSync).toHaveBeenCalledWith('owner', 'manual');
  });
  it('uses the fixed paid window for full sync and direct account requests', async () => {
    const bounds = {from:'2025-06-15',to:'2026-12-22',trial:false};
    const service = Object.assign(Object.create(FeezbackService.prototype), {
      billingService: {importWindow: jest.fn().mockResolvedValue(bounds)},
    });
    expect(await service.ownerHistoryWindow('owner')).toEqual({from:bounds.from,to:bounds.to});
    await expect(service.getAccountTransactions('owner_sub','link','booked','2025-06-14',bounds.to))
      .rejects.toThrow('2025-06-15');
  });
  it('keeps admin retries isolated from concurrent owner pulls, including January', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T22:30:00Z'));
    const service = Object.assign(Object.create(FeezbackService.prototype), {
      adminHistory: new AsyncLocalStorage<boolean>(),
      billingService: { importWindow: async () => ({from:'2026-11-01',to:'2027-01-01',trial:true}) },
      getSyncWindow: () => ({ from: '2026-01-01', to: '2027-01-01' }),
      retrySource: async () => service.ownerHistoryWindow('owner'),
    });
    const [admin, trial] = await Promise.all([service.adminRetrySource('owner','bank','id'), service.ownerHistoryWindow('owner')]);
    expect(admin.from).toBe('2026-01-01');
    expect(trial).toEqual({from:'2026-11-01',to:'2027-01-01'});
    await expect(service.getAccountTransactions('owner_sub', 'link', 'booked','2026-01-01','2027-01-01'))
      .rejects.toThrow('הניסיון');
  });
});
