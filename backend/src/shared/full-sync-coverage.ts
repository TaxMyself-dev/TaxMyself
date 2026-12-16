import type { UserSyncState } from '../transactions/user-sync-state.entity';

type FullSyncProof = Pick<UserSyncState,
  'fullRunId' | 'fullProcessStatus' | 'fullResultStatus' | 'fullSkipReason' |
  'fullCoverageRunId' | 'fullCoverageFrom' | 'fullCoverageTo'
>;

export function fullSyncCoverage(state?: FullSyncProof | null) {
  if (!state?.fullRunId || state.fullCoverageRunId !== state.fullRunId ||
      state.fullProcessStatus !== 'completed' || state.fullResultStatus !== 'success' ||
      state.fullSkipReason) return null;
  const { fullCoverageFrom: from, fullCoverageTo: to } = state;
  if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return null;
  return { from, to };
}
