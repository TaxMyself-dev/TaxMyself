import { createHash } from 'crypto';
import type { UserSyncState } from '../../transactions/user-sync-state.entity';

/** Explicit metadata only: never serialize provider payloads or exceptions. */
export function bankingFlowState(userId: string, state?: Partial<UserSyncState> | null) {
  return {
    ownerTrace: createHash('sha256').update(userId ?? '').digest('hex').slice(0, 16),
    consentStartedAt: state?.lastConsentInitiatedAt ?? null,
    discoveryFinishedAt: state?.lastSourcesRefreshAt ?? null,
    discoveryAttemptAt: state?.lastSourcesRefreshAttemptAt ?? null,
    discoveryFailed: !!state?.sourcesRefreshFailureReason,
    runId: state?.fullRunId ?? null,
    processStatus: state?.fullProcessStatus ?? null,
    resultStatus: state?.fullResultStatus ?? null,
    syncStartedAt: state?.fullStartedAt ?? null,
    syncFinishedAt: state?.fullFinishedAt ?? null,
    rowsWritten: state?.fullRowsWritten ?? null,
  };
}

export function bankingFlowTrace(logger: { log(message: string): void }, event: string,
  userId: string, state?: Partial<UserSyncState> | null, decision?: string) {
  logger.log('[BankingFlow] ' + JSON.stringify({ at: new Date().toISOString(), event,
    ...bankingFlowState(userId, state), ...(decision ? { decision } : {}) }));
}
