import { AsyncLocalStorage } from 'node:async_hooks';
import { FeezbackService } from './feezback.service';
import { TransactionsController } from '../transactions/transactions.controller';

function fixture() {
  const state = {
    fullProcessStatus: 'completed', fullResultStatus: 'success', fullRowsWritten: 0,
    fullCoverageFrom: '2026-10-01', fullCoverageTo: '2026-12-22', fullRunId: 'a', fullCoverageRunId: 'a',
    fullFinishedAt: new Date(),
  };
  const source = { consentId: 'linked', resultRunId: 'a', status: 'success', transactionCount: 0 };
  const claim = jest.fn().mockResolvedValue({ acquired: true, runId: 'b' });
  const service = Object.assign(Object.create(FeezbackService.prototype), {
    runningFullSyncByUser: new Map(), pullRunScope: new AsyncLocalStorage(),
    withConnectedUserLock: async (_, fn) => fn(),
    processingService: { hasTransactionCache: jest.fn().mockResolvedValue(false) },
    userSyncStateService: { getSyncState: jest.fn().mockResolvedValue(state), markSyncRunning: claim,
      getSourceResults: async () => [source] },
    billingService: { importWindow: jest.fn().mockResolvedValue({ from: '2026-10-01', to: '2026-12-22' }) },
    doFullSync: jest.fn().mockResolvedValue(undefined),
  });
  return { service, source, state, claim };
}

describe('bank cache recovery on authenticated entry', () => {
  function fullPull(from = '2026-10-01') {
    const { service, source, state, claim } = fixture();
    delete service.doFullSync;
    state.fullRowsWritten = 10;
    Object.assign(source, { sourceRecordId: 1, sourceId: '1234', resourceId: 'account', type: 'bank', connectionRole: 'primary' });
    service.userRepository = { findOne: async () => ({ hasOpenBanking: true }) };
    service.billingService.hasModuleAccess = async () => true;
    service.billingService.importWindow.mockResolvedValue({ from, to: '2026-12-22' });
    service.userSubs = async () => ['owner_sub'];
    service.getAndSaveBankTransactions = jest.fn().mockResolvedValue({
      normalizedTransactions: [], __identityResults: [{ ...source, transactionCount: 0 }],
    });
    service.userSyncStateService.updateSourceResults = async (_, rows) => {
      Object.assign(source, rows[0], { resultRunId: rows[0].runId });
    };
    service.userSyncStateService.markSyncFinished = async (_, status, result, count, reason, runId, coverage) => {
      Object.assign(state, { fullRunId: runId, fullProcessStatus: status, fullResultStatus: result,
        fullRowsWritten: count, fullCoverageRunId: runId, fullCoverageFrom: coverage?.from, fullCoverageTo: coverage?.to });
    };
    service.sleep = jest.fn().mockResolvedValue(undefined);
    service.logger = { error: jest.fn(), warn: jest.fn(), log: jest.fn() };
    service.userSyncStateService.markSyncFailed = jest.fn();
    return { service, source, state, claim };
  }

  it('rechecks access and recovers from transient preparation failures under one claim', async () => {
    const { service, claim } = fullPull();
    service.billingService.importWindow.mockRejectedValueOnce({ code: 'ECONNRESET' }).mockRejectedValueOnce({ status: 503 });
    await service.triggerFullSync('owner', 'login');
    expect(service.sleep.mock.calls).toEqual([[5000], [5000]]);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(service.getAndSaveBankTransactions).toHaveBeenCalledTimes(1);
  });

  it.each([[503, 3], [403, 1]])('bounds preparation for status %s at %s attempts', async (status, count) => {
    const { service } = fullPull();
    service.billingService.hasModuleAccess = jest.fn().mockRejectedValue({ status });
    await service.triggerFullSync('owner', 'login');
    expect(service.billingService.hasModuleAccess).toHaveBeenCalledTimes(count);
    expect(service.sleep).toHaveBeenCalledTimes(count - 1);
    expect(service.getAndSaveBankTransactions).not.toHaveBeenCalled();
    expect(service.userSyncStateService.markSyncFailed).toHaveBeenCalledTimes(1);
  });

  it.each([2, 3, 4])('stops on source success or after three attempts (success on %s)', async successOn => {
    const { service, source, state, claim } = fullPull();
    service.getAndSaveBankTransactions.mockRejectedValue({ status: 503 });
    let attempts = 1;
    service.retrySource = jest.fn(async () => {
      source.status = ++attempts === successOn ? 'success' : 'failed';
      return source;
    });
    await service.triggerFullSync('owner', 'login');
    expect(service.getAndSaveBankTransactions).toHaveBeenCalledTimes(1);
    expect(service.retrySource).toHaveBeenCalledTimes(Math.min(successOn, 3) - 1);
    expect(service.sleep).toHaveBeenCalledTimes(Math.min(successOn, 3) - 1);
    expect(state.fullResultStatus).toBe(successOn > 3 ? 'failed' : 'success');
    await service.recoverEmptyCache('owner');
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it.each(['2026-10-01', '2025-06-15'])('requests the entitled range from %s once across login and restore', async from => {
    const { service, state, claim } = fullPull(from);
    await service.triggerFullSync('owner', 'login');
    expect(service.getAndSaveBankTransactions).toHaveBeenCalledWith('owner', 'owner_sub', 'booked', from, '2026-12-22', ['account']);
    expect(state).toMatchObject({ fullRunId: 'b', fullResultStatus: 'success', fullCoverageFrom: from, fullRowsWritten: 0 });
    await service.recoverEmptyCache('owner');
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it('does not turn a genuine zero into another pull on refresh or fresh login', async () => {
    const { service, claim } = fixture();
    await service.recoverEmptyCache('owner');
    await service.triggerFullSync('owner', 'login');
    expect(claim).not.toHaveBeenCalled();
    expect(service.billingService.importWindow).toHaveBeenCalledWith('owner');
  });
  it.each(['missing', 'deleted', 'dedup', 'new day', 'upgrade', 'new consent'])('recovers a %s cache with a full login pull', async scenario => {
    const { service, state, source } = fixture();
    if (scenario === 'missing') service.userSyncStateService.getSyncState.mockResolvedValue(null);
    if (scenario === 'deleted') state.fullRowsWritten = 12;
    if (scenario === 'dedup') source.transactionCount = 3;
    if (scenario === 'new day') state.fullCoverageTo = '2026-12-21';
    if (scenario === 'upgrade') service.billingService.importWindow.mockResolvedValue({ from: '2025-06-15', to: '2026-12-22' });
    if (scenario === 'new consent') source.status = 'not_synced';
    await service.recoverEmptyCache('owner');
    expect(service.doFullSync).toHaveBeenCalledWith('owner', 'login', expect.any(String), null, 'b', true);
  });
  it('leaves populated sessions alone, and does not limit manual pulls', async () => {
    const { service, claim } = fixture();
    service.processingService.hasTransactionCache.mockResolvedValue(true);
    await service.recoverEmptyCache('owner');
    expect(claim).not.toHaveBeenCalled();
    await service.triggerFullSync('owner', 'manual');
    expect(claim).toHaveBeenCalledWith('owner', 'manual');
  });
  it('backs off on failure and respects a competing worker claim', async () => {
    const { service, state, claim } = fixture();
    state.fullResultStatus = 'failed';
    await service.recoverEmptyCache('owner');
    expect(claim).not.toHaveBeenCalled();
    state.fullFinishedAt = new Date(Date.now() - 16 * 60_000);
    claim.mockResolvedValue({ acquired: false });
    await service.recoverEmptyCache('owner');
    expect(claim).toHaveBeenCalledTimes(1);
    expect(service.doFullSync).not.toHaveBeenCalled();
  });
  it('responds after claiming and shares a pending pull across entries', async () => {
    const { service, state, claim } = fixture();
    state.fullRowsWritten = 2;
    let finish: () => void;
    service.doFullSync.mockReturnValue(new Promise<void>(resolve => finish = resolve));
    await service.recoverEmptyCache('owner');
    await service.recoverEmptyCache('owner');
    expect(claim).toHaveBeenCalledTimes(1);
    finish();
    await service.triggerFullSync('owner', 'login');
    expect(service.runningFullSyncByUser.size).toBe(0);
  });
  it('requires a connected owner and ignores impersonation', async () => {
    const recoverEmptyCache = jest.fn();
    const owner = { email: 'owner@example.org', hasOpenBanking: false };
    const controller = Object.assign(Object.create(TransactionsController.prototype), {
      usersService: { findByFirebaseId: async () => owner }, feezbackService: { recoverEmptyCache },
    });
    const user = { firebaseId: 'owner', role: 'user' };
    await controller.recoverCache({ user });
    owner.hasOpenBanking = true;
    await controller.recoverCache({ user, isAdminImpersonation: true });
    await controller.recoverCache({ user: { ...user, role: 'agent' } });
    expect(recoverEmptyCache).not.toHaveBeenCalled();
    await controller.recoverCache({ user });
    expect(recoverEmptyCache).toHaveBeenCalledWith('owner');
  });
});

it('retains the owner activity context on both cache recovery entry points',async()=>{
 const {INTERCEPTORS_METADATA}=await import('@nestjs/common/constants');
 const {FeezbackUserActivityInterceptor}=await import('./core/feezback-user-activity.interceptor');
 for(const method of ['recoverCache','syncIfCacheEmpty'])expect(Reflect.getMetadata(INTERCEPTORS_METADATA,TransactionsController.prototype[method])).toContain(FeezbackUserActivityInterceptor);
});
