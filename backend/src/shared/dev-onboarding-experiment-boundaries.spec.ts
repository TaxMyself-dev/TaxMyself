import { ClassificationPreviewService } from '../classification-preview/preview.service';
import { FeezbackService } from '../feezback/feezback.service';
import { SetupController } from '../agent-onboarding/setup.controller';
import {
  OnboardingAiGuard,
  SetupOwnerGuard,
} from '../agent-onboarding/onboarding.controller';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { GUARDS_METADATA } from '@nestjs/common/constants';

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2027-01-15T12:00:00Z') });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('DEV timing integration boundaries', () => {
  const old = { ...process.env };
  beforeEach(() => {
    process.env.DEV_ONBOARDING_TIMING = 'true';
    process.env.DB_DATABASE = 'keepintax-dev';
    process.env.NODE_ENV = 'test';
  });
  afterEach(() => {
    process.env = { ...old };
  });
  it('bounds full pull and source retry with the same server window', () => {
    const service = Object.create(FeezbackService.prototype);
    expect(service.getSyncWindow('test-no-journal')).toEqual(
      expect.objectContaining({ from: '2026-11-01' }),
    );
    process.env.DB_DATABASE = 'keepintax-prod';
    expect(service.getSyncWindow('test-no-journal').from).not.toBe(
      '2026-11-01',
    );
  });
  it('suppresses login and webhook pulls before they can acquire a sync lock', async () => {
    const service = Object.create(FeezbackService.prototype);
    service.withConnectedUserLock = jest.fn();
    await service.triggerFullSync('test-no-journal', 'login');
    await service.triggerFullSync('test-no-journal', 'webhook');
    await service.triggerFullSync('test-no-journal', 'manual');
    expect(service.withConnectedUserLock).not.toHaveBeenCalled();
  });
  it('keeps the owner and onboarding guard on experiment start, which is unavailable outside DEV', async () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, SetupController)).toEqual([
      FirebaseAuthGuard,
      SetupOwnerGuard,
    ]);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, SetupController.prototype.startExperiment),
    ).toEqual([OnboardingAiGuard]);
    const controller = Object.create(SetupController.prototype);
    process.env.DB_DATABASE = 'keepintax-prod';
    await expect(
      controller.startExperiment({} as any, { businessNumber: '123' }),
    ).rejects.toThrow('DEV_EXPERIMENT_DISABLED');
  });
});

describe('provider output filtering', () => {
  it('rejects out-of-window provider rows before persistence, including retry paths', async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DB_DATABASE: 'keepintax-dev',
      DEV_ONBOARDING_TIMING: 'true',
    });
    try {
      const service = Object.create(FeezbackService.prototype);
      service.withConnectedUserLock = async (_owner, work) => work();
      service.pullRunScope = { getStore: () => undefined };
      service.sourceRepository = { find: async () => [{ id: 7 }] };
      service.userSyncStateService = {
        getSourceResults: async () => [
          { sourceRecordId: 7, consentId: 'valid' },
        ],
      };
      service.processEligibleTransactions = jest.fn(async () => ({
        newlySavedToCache: 1,
      }));
      service.logger = { log: jest.fn(), error: jest.fn() };
      await service.processTransactionsWithDuplicateAlert(
        'timing-owner',
        [
          { sourceRecordId: 7, transactionDate: '2026-10-31' },
          { sourceRecordId: 7, transactionDate: '2026-11-03' },
          { sourceRecordId: 7, transactionDate: '2099-01-01' },
        ],
        'test',
      );
      expect(service.logger.error).not.toHaveBeenCalled();
      expect(service.processEligibleTransactions).toHaveBeenCalledWith(
        'timing-owner',
        [{ sourceRecordId: 7, transactionDate: '2026-11-03' }],
        'test',
      );
    } finally {
      process.env = saved;
    }
  });
});
