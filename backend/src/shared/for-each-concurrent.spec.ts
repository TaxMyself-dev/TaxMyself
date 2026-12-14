import { forEachConcurrent } from './for-each-concurrent';

const gate = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};
const flush = () => new Promise(setImmediate);

it('refills a free slot while other initial requests remain active; each item runs once', async () => {
  const gates = Array.from({ length: 7 }, gate),
    started: number[] = [];
  let active = 0,
    peak = 0;
  const pending = forEachConcurrent(gates, 3, async (g, i) => {
    started.push(i);
    peak = Math.max(peak, ++active);
    await g.promise;
    active--;
  });
  expect(started).toEqual([0, 1, 2]);
  gates[1].resolve();
  await flush();
  expect(started).toEqual([0, 1, 2, 3]);
  gates[3].resolve();
  await flush();
  expect(started).toEqual([0, 1, 2, 3, 4]);
  gates.forEach((g) => g.resolve());
  await pending;
  expect(started).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(peak).toBe(3);
  expect(active).toBe(0);
});

it('stops admitting after an unexpected error and drains admitted work before rejecting', async () => {
  const held = gate(),
    started: number[] = [],
    error = Error('failed');
  let settled = false;
  const pending = forEachConcurrent([0, 1, 2, 3, 4], 3, async (i) => {
    started.push(i);
    if (i === 1) throw error;
    await held.promise;
  }).catch((e) => {
    settled = true;
    expect(e).toBe(error);
  });
  await flush();
  expect(started).toEqual([0, 1, 2]);
  expect(settled).toBe(false);
  held.resolve();
  await pending;
  expect(settled).toBe(true);
  expect(started).toEqual([0, 1, 2]);
});

it('handles an empty queue and rejects invalid capacity', async () => {
  const work = jest.fn();
  await forEachConcurrent([], 3, work);
  expect(work).not.toHaveBeenCalled();
  await expect(forEachConcurrent([1], 0, work)).rejects.toThrow(
    'INVALID_CONCURRENCY',
  );
});
