export interface EmailReadLimits { requests: number; batchSize: number; writes: number; buffered: number }

/** FIFO admission. A reservation is held until its group's last write completes. */
export function permits(capacity: number) {
  let active = 0;
  const waiting: { weight: number; enter: (release: () => void) => void }[] = [];
  const pump = () => {
    while (waiting[0] && active + waiting[0].weight <= capacity) {
      const { weight, enter } = waiting.shift()!;
      active += weight;
      enter(() => { active -= weight; pump(); });
    }
  };
  return (weight = 1, signal?: AbortSignal) => new Promise<() => void>((resolve, reject) => {
    const abort = () => {
      const index = waiting.indexOf(ticket);
      if (index !== -1) waiting.splice(index, 1);
      reject(new Error('QUEUE_ADMISSION_ABORTED'));
      pump();
    };
    const ticket = { weight, enter: (release: () => void) => {
      signal?.removeEventListener('abort', abort);
      resolve(release);
    } };
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort', abort, { once: true });
    waiting.push(ticket);
    pump();
  });
}

export function validateEmailReadLimits(limits: EmailReadLimits) {
  const { requests, batchSize, writes, buffered } = limits;
  if (![requests, batchSize, writes, buffered].every(value => Number.isInteger(value) && value > 0) ||
      requests > 50 || batchSize > 50 || requests * batchSize > 100 || writes > 8 ||
      buffered < batchSize || buffered > 200) throw new Error('EMAIL_READ_LIMITS_INVALID');
  return limits;
}

export async function drainEmailReadQueue<T, V>(
  items: readonly T[], limits: EmailReadLimits,
  read: (group: T[], request: <R>(call: () => Promise<R>) => Promise<R>) => Promise<V[]>,
  save: ((item: T, result: V) => Promise<void>) | { size: number; save: (entries: { item: T; result: V }[]) => Promise<void> },
) {
  validateEmailReadLimits(limits);
  const admit = permits(limits.buffered), fetchSlot = permits(limits.requests), writeSlot = permits(limits.writes);
  const request = async <R>(call: () => Promise<R>) => {
    const release = await fetchSlot();
    try { return await call(); } finally { release(); }
  };
  let offset = 0;
  let failed = false;
  let firstError: unknown;
  const saving = new Set<Promise<void>>();
  const remember = (error: unknown) => { if (!failed) { failed = true; firstError = error; } };

  const pending: { item: T; result: V; done: () => void }[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    const entries = pending.splice(0);
    void (async () => {
      const release = await writeSlot();
      try {
        if (!failed && typeof save !== 'function') await save.save(entries);
      } catch (error) {
        remember(error);
      } finally {
        release();
        for (const entry of entries) entry.done();
      }
    })();
  };
  const enqueue = (item: T, result: V) => new Promise<void>(done => {
    pending.push({ item, result, done });
    if (typeof save !== 'function' && pending.length >= save.size) flush();
    else timer ??= setTimeout(flush, 200);
  });
  await Promise.all(Array.from({length: Math.min(limits.requests, Math.ceil(items.length / limits.batchSize))}, async () => {
    while (!failed && offset < items.length) {
      const group = items.slice(offset, offset += limits.batchSize);
      const releaseGroup = await admit(group.length);
      if (failed) { releaseGroup(); return; }
      try {
        const results = await read(group, request);
        if (results.length !== group.length) throw new Error('EMAIL_READ_QUEUE_RESULT_MISMATCH');
        const job = Promise.all(group.map(async (item, index) => {
          if (typeof save !== 'function') return enqueue(item, results[index]);
          const release = await writeSlot();
          try { await save(item, results[index]); } catch (error) { remember(error); } finally { release(); }
        })).then(() => {}).finally(() => { releaseGroup(); saving.delete(job); });
        saving.add(job);
      } catch (error) { remember(error); releaseGroup(); }
    }
  }));
  await Promise.all(saving);
  if (failed) throw firstError;
}
