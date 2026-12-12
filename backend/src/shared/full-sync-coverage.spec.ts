import { recordFullSyncCoverage, fullSyncCoverage } from './full-sync-coverage';
describe('full sync range proof', () => {
  afterEach(() => jest.useRealTimers());
  it('requires exact owner/run, expires, and rejects malformed ranges', () => {
    jest.useFakeTimers().setSystemTime(0);
    expect(fullSyncCoverage('new', 'r')).toBeNull();
    recordFullSyncCoverage('owner', 'r', '2026-10-01', '2026-12-12');
    expect(fullSyncCoverage('owner', 'r')).toEqual({
      from: '2026-10-01',
      to: '2026-12-12',
    });
    expect(fullSyncCoverage('other', 'r')).toBeNull();
    expect(fullSyncCoverage('owner', 'new')).toBeNull();
    recordFullSyncCoverage('invalid', 'r', 'bad', '2026-12-12');
    expect(fullSyncCoverage('invalid', 'r')).toBeNull();
    jest.advanceTimersByTime(86400000);
    expect(fullSyncCoverage('owner', 'r')).toBeNull();
  });
});
