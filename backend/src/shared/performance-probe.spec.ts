import {
  timed,
  withPerformanceProbe,
  PerformanceSample,
} from './performance-probe';
describe('request-local performance probe', () => {
  it('does not mix concurrent request measurements', async () => {
    const a: PerformanceSample[] = [],
      b: PerformanceSample[] = [];
    await Promise.all([
      withPerformanceProbe(
        (s) => a.push(s),
        () =>
          timed('a', async () => {
            await Promise.resolve();
            return 1;
          }),
      ),
      withPerformanceProbe(
        (s) => b.push(s),
        () => timed('b', async () => 2),
      ),
    ]);
    expect(a.map((s) => s.phase)).toEqual(['a']);
    expect(b.map((s) => s.phase)).toEqual(['b']);
    expect(a[0].ms).toBeGreaterThanOrEqual(0);
  });
  it('preserves results/errors and ignores observer failures', async () => {
    await expect(
      withPerformanceProbe(
        () => {
          throw Error('observer');
        },
        () => timed('work', async () => 7),
      ),
    ).resolves.toBe(7);
    await expect(
      withPerformanceProbe(
        () => {},
        () =>
          timed('work', async () => {
            throw Error('work');
          }),
      ),
    ).rejects.toThrow('work');
    await expect(timed('inactive', async () => 8)).resolves.toBe(8);
  });
});
