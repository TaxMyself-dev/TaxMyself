import { drainEmailReadQueue, validateEmailReadLimits } from './email-read-queue';

it('overlaps the next read with saving and bounds requests, writes and buffered items', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release=resolve;});
  let activeReads=0, peakReads=0, activeWrites=0, peakWrites=0;
  const saved: number[] = [], read: number[] = [];
  const finished = drainEmailReadQueue([1,2,3,4],{requests:2,batchSize:1,writes:1,buffered:3},
    async (items, request) => request(async () => {
      activeReads++;peakReads=Math.max(peakReads,activeReads);
      await new Promise<void>(resolve=>setImmediate(resolve));
      activeReads--;read.push(items[0]);return items;
    }),
    async (item,result) => {
      activeWrites++;peakWrites=Math.max(peakWrites,activeWrites);
      await gate;saved.push(result);activeWrites--;expect(item).toBe(result);
    });
  try {
    for(let i=0;i<3;i++)await new Promise<void>(resolve=>setImmediate(resolve));
    expect(read).toEqual([1,2,3]);
    expect(saved).toEqual([]);
    expect(peakReads).toBe(2);
    expect(peakWrites).toBe(1);
  } finally {release();await finished;}
  expect(saved).toEqual([1,2,3,4]);
});

it('rejects oversubscribed batch settings', () => {
  expect(() => validateEmailReadLimits({requests:4,batchSize:50,writes:2,buffered:100})).toThrow('EMAIL_READ_LIMITS_INVALID');
});

it('stops admission and waits for in-flight saves before reporting a write failure', async () => {
  let finishWrite!: () => void;
  let enteredWrite!: () => void;
  const saved = new Promise<void>(resolve => { finishWrite = resolve; });
  const writing = new Promise<void>(resolve => { enteredWrite = resolve; });
  const read: number[] = [];
  const queue = drainEmailReadQueue([1, 2, 3], {requests:2,batchSize:1,writes:2,buffered:2},
    async group => { read.push(...group); return group; },
    async item => {
      if (item === 1) { await writing; throw new Error('write failed'); }
      enteredWrite();
      await saved;
    });
  let completed = false;
  const check = expect(queue.finally(() => { completed = true; })).rejects.toThrow('write failed');
  await writing;
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(completed).toBe(false);
  finishWrite();
  await check;
  expect(read).toEqual([1, 2]);
});
