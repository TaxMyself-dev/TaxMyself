import { fullSyncCoverage } from './full-sync-coverage';

describe('full sync range proof', () => {
  const proof = {
    fullRunId: 'current', fullCoverageRunId: 'current',
    fullProcessStatus: 'completed', fullResultStatus: 'success', fullSkipReason: null,
    fullCoverageFrom: '2026-10-01', fullCoverageTo: '2026-12-12',
  } as const;

  it('reads the persisted range and rejects missing, malformed and stale proof', () => {
    expect(fullSyncCoverage(proof)).toEqual({ from: '2026-10-01', to: '2026-12-12' });
    expect(fullSyncCoverage()).toBeNull();
    expect(fullSyncCoverage({ ...proof, fullRunId: 'new' })).toBeNull();
    expect(fullSyncCoverage({ ...proof, fullCoverageFrom: null })).toBeNull();
    expect(fullSyncCoverage({ ...proof, fullCoverageFrom: 'bad' })).toBeNull();
    expect(fullSyncCoverage({ ...proof, fullCoverageFrom: '2026-12-13' })).toBeNull();
    expect(fullSyncCoverage({ ...proof, fullResultStatus: 'partial_success' })).toBeNull();
    expect(fullSyncCoverage({ ...proof, fullSkipReason: 'cache_exists' })).toBeNull();
  });
});
