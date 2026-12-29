import { AsyncLocalStorage } from 'node:async_hooks';
import { AutoClassificationController } from '../auto-classification/auto-classification.controller';
import { AutoClassificationService } from '../auto-classification/auto-classification.service';
import { onboardingWindow } from '../shared/onboarding-window';
import { UserSyncState } from '../transactions/user-sync-state.entity';
import { UserSourceSyncState } from '../transactions/user-source-sync-state.entity';
import { UserSyncStateService } from '../transactions/user-sync-state.service';
import { FeezbackService } from './feezback.service';

describe('owner onboarding bank recovery', () => {
  const request: any = { user: { firebaseId: 'owner' } };
  function fixture() {
    const range = onboardingWindow();
    const state: any = {
      fullProcessStatus: 'completed', fullResultStatus: 'success', fullRunId: 'login',
      fullCoverageRunId: 'older', fullCoverageFrom: '2025-01-01', fullCoverageTo: '2025-02-01',
      fullRowsWritten: 1, fullSkipReason: null, fullFailureReason: null,
      fullStartedAt: new Date(100), fullFinishedAt: new Date(200), triggeredBy: 'login',
    };
    const rows = ['bank', 'card'].map((type, i) => ({
      sourceRecordId: i + 1, type, sourceId: type, consentId: type, resourceId: type,
      connectionRole: 'primary', status: 'success', transactionCount: i ? 58 : 22, resultRunId: null,
    }));
    const stateRepo = {
      findOne: async () => ({ ...state }),
      update: jest.fn(async (where, patch) => {
        if (where.fullRunId && where.fullRunId !== state.fullRunId) return { affected: 0 };
        Object.assign(state, patch);
        return { affected: 1 };
      }),
    };
    const sources = {
      find: async () => rows.map(row => ({ ...row })),
      findOne: async ({ where }) => rows[where.sourceRecordId - 1],
      update: jest.fn(async (where, patch) => Object.assign(rows[where.sourceRecordId - 1], patch)),
    };
    const user = { hasOpenBanking: true, email: 'owner@example.invalid' };
    const users = { findOne: async () => user, manager: { query: async () => [] } };
    const getRepository = type => type === UserSyncState ? stateRepo : type === UserSourceSyncState ? sources : users;
    Object.assign(stateRepo, { manager: { transaction: fn => fn({ getRepository }) } });
    const sync = new UserSyncStateService(stateRepo as any, sources as any, {} as any);
    (sync as any).resolveSource = async (_, src) => ({ id: src.sourceRecordId });
    const billing = { hasModuleAccess: async () => true, importWindow: async () => ({ from: '2020-01-01', to: range.to }) };
    const bank = Object.assign(Object.create(FeezbackService.prototype), {
      userSyncStateService: sync, userRepository: users, billingService: billing,
      withConnectedUserLock: async (_, action) => action(),
      runningFullSyncByUser: new Map(), pullRunScope: new AsyncLocalStorage(), onboardingPullWindow: new AsyncLocalStorage(),
      processingService: { hasTransactionCache: async () => true },
      logger: { error: jest.fn(), log: jest.fn(), warn: jest.fn() },
      refreshUserSources: jest.fn().mockResolvedValue({ complete: true, hasOpenBanking: true }),
      userSubs: async () => ['owner_sub'],
      pullExpectedIdentitySources: jest.fn(async (_, sub, type, from, to) => ({
        normalizedTransactions: [], __identityResults: rows.filter(r => r.type === type).map(r => ({ ...r })),
      })),
    });
    const automation = Object.assign(Object.create(AutoClassificationService.prototype), {
      db: { getRepository, query: jest.fn().mockResolvedValue([{ available: 1 }]) },
      domain: { assertAiAccess: jest.fn() }, billing,
    });
    const controller = new AutoClassificationController(automation, bank);
    return { controller, bank, sync, state, rows, range, sources, automation };
  }

  it('recovers two untagged successful sources with stale coverage and existing expenses, then survives login and admin saves', async () => {
    const { controller, bank, sync, rows, state, range, sources } = fixture();
    expect(await controller.onboardingBankReadiness(request)).toEqual({ status: 'failed' });
    await controller.retryOnboardingBank(request);
    await bank.runningFullSyncByUser.get('owner');
    expect(bank.pullExpectedIdentitySources).toHaveBeenCalledTimes(2);
    for (const row of rows) {
      expect(bank.pullExpectedIdentitySources).toHaveBeenCalledWith('owner', 'owner_sub', row.type, range.from, range.to);
      expect(row.resultRunId).toBe(state.fullRunId);
    }
    expect(state.fullRunId).not.toBe('login');
    expect(state.fullCoverageRunId).toBe(state.fullRunId);
    expect(await controller.onboardingBankReadiness(request)).toEqual({ status: 'ready' });
    const before = { ...state };
    await bank.triggerFullSync('owner', 'login');
    expect(state).toEqual(before);
    sources.update.mockClear();
    // A saved admin request may add transactions but has no authority to replace the run.
    const result = (i: number) => async () => ({
      normalizedTransactions: [{}], sourceResults: [{ ...rows[i], transactionCount: 1 }],
    });
    Object.assign(bank, {
      feezbackApiService: { withDebugTrace: async fn => ({ result: await fn(), httpCalls: [] }) },
      getAndSaveBankTransactions: result(0), getAndSaveUserCardTransactions: result(1),
      persistNormalizedTransactions: async () => ({ newlySavedToCache: 1 }),
    });
    const admin = await bank.adminPullTransactionsForDateRange('owner', range.from, range.to, 'booked', rows, true, 'owner_sub');
    expect(admin.status).toBe('success');
    expect(admin.databaseSaveResult.saved).toBe(1);
    await sync.markCacheReadyAfterSourcePull('owner', 'partial_success', 1);
    expect(sources.update).not.toHaveBeenCalled();
    expect(state).toEqual(before);
    expect(await controller.retryOnboardingBank(request)).toEqual({ status: 'ready' });
    expect(bank.pullExpectedIdentitySources).toHaveBeenCalledTimes(2);
  });

  it('reuses a completed pull after validating sources for an abandoned connection', async () => {
    const { controller, bank, state, rows, range } = fixture();
    Object.assign(state, {
      lastConsentInitiatedAt: new Date(300),
      onboardingPull: { runId: state.fullRunId, ...range },
      fullCoverageRunId: state.fullRunId, fullCoverageFrom: range.from, fullCoverageTo: range.to,
    });
    rows.forEach(row => { row.resultRunId = state.fullRunId; });
    expect(await controller.onboardingBankReadiness(request)).toEqual({ status: 'partial', connectionPending: true });
    expect(await controller.retryOnboardingBank(request)).toEqual({ status: 'ready' });
    expect(bank.refreshUserSources).toHaveBeenCalledWith('owner', 'permissions-refresh');
    expect(bank.pullExpectedIdentitySources).not.toHaveBeenCalled();
    expect(state.lastConsentInitiatedAt).toBeNull();
  });

  it('keeps a consent that began during retry source verification', async () => {
    const { controller, bank, state } = fixture();
    const newest = new Date(400);
    state.lastConsentInitiatedAt = new Date(300);
    bank.refreshUserSources.mockImplementationOnce(async () => {
      state.lastConsentInitiatedAt = newest;
      return { complete: true, hasOpenBanking: true };
    });
    expect(await controller.retryOnboardingBank(request)).toEqual({ status: 'waiting' });
    expect(state.lastConsentInitiatedAt).toEqual(newest);
    expect(bank.pullExpectedIdentitySources).not.toHaveBeenCalled();
  });

  it('keeps a tagged card outcome when the administrator pulls just that card', async () => {
    const { bank, rows, sources } = fixture();
    Object.assign(rows[1], { resultRunId: 'original' });
    Object.assign(bank, {
      adminHistory: new AsyncLocalStorage(), identityScope: new AsyncLocalStorage(),
      getAndSaveUserCardTransactionsInternal: async () => ({ cards: [{ cardResourceId: 'card', transactions: [{}] }] }),
    });
    const result = await bank.adminRetrySource('owner', 'card', 'card', 2);
    expect(result).toMatchObject({ status: 'success', transactionCount: 1 });
    expect(sources.update).not.toHaveBeenCalled();
    expect(rows[1]).toMatchObject({ resultRunId: 'original', transactionCount: 58 });
  });

  it('does not restore an older login snapshot over a newer claim', async () => {
    const { sync, state } = fixture();
    const previous = { ...state };
    Object.assign(state, { fullRunId: 'newer', fullProcessStatus: 'running' });
    await sync.markSyncSkipped('owner', 'cache_exists', previous, 'superseded');
    expect(state.fullRunId).toBe('newer');
    expect(state.fullProcessStatus).toBe('running');
  });

  it('rejects impersonation and ignores in-flight retries', async () => {
    const { controller, bank, state } = fixture();
    await expect(controller.retryOnboardingBank({ ...request, isAdminImpersonation: true })).rejects.toMatchObject({ status: 403 });
    state.fullProcessStatus = 'running';
    expect(await controller.retryOnboardingBank(request)).toEqual({ status: 'waiting' });
    expect(bank.pullExpectedIdentitySources).not.toHaveBeenCalled();
  });

  it('keeps an empty result blocked, and permits a fresh bounded retry', async () => {
    const { controller, bank, automation } = fixture();
    automation.db.query.mockResolvedValue([]);
    for (let i = 0; i < 2; i++) {
      await controller.retryOnboardingBank(request);
      await bank.runningFullSyncByUser.get('owner');
      expect(await controller.onboardingBankReadiness(request)).toEqual({ status: 'empty' });
    }
    expect(bank.pullExpectedIdentitySources).toHaveBeenCalledTimes(4);
  });
});
