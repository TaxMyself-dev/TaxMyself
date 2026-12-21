export interface EmailPullLane<T extends { id: string }> {
  name: string; slots: number; producer?: boolean;
  next: (started: ReadonlySet<string>) => Promise<T | undefined>;
  process: (item: T) => Promise<void>;
}

/** One run lease, bounded slots, bounded admission. Producers wake consumers.
 * Every started operation settles before the shared lease may be released.
 */
export async function drainEmailLanes<T extends { id: string }>(
  lanes: EmailPullLane<T>[], canStart: () => boolean, maxItems = 100,
) {
  const started = new Set<string>();
  const errors: Array<{ lane: string; error: unknown }> = [];
  const active = new Map<string, number>();
  const counts: Record<string, number> = {};
  let producers = lanes.filter(lane => lane.producer).reduce((n, lane) => n + lane.slots, 0);
  let revision = 0, totalActive = 0, peakActive = 0;
  const waiters = new Set<() => void>();
  const notify = () => { revision++; for (const wake of [...waiters]) wake(); };
  const wait = (before: number) => new Promise<void>(resolve => {
    if (revision !== before) return resolve();
    const wake = () => { clearTimeout(timer); waiters.delete(wake); resolve(); };
    const timer = setTimeout(wake, 1000); waiters.add(wake);
  });
  const ready = () => !errors.length && started.size < maxItems && canStart();
  await Promise.all(lanes.flatMap(lane => Array.from({ length: lane.slots }, async () => {
    try {
      while (ready()) {
        const before = revision;
        const item = await lane.next(started);
        if (!ready()) break;
        if (item && started.has(item.id)) continue;
        if (!item) {
          if (lane.producer ? !(active.get(lane.name) || 0) : (!producers && !(active.get(lane.name) || 0))) break;
          await wait(before); continue;
        }
        started.add(item.id); counts[lane.name] = (counts[lane.name] || 0) + 1;
        active.set(lane.name, (active.get(lane.name) || 0) + 1);
        totalActive++; peakActive = Math.max(peakActive, totalActive);
        try { await lane.process(item); }
        finally { totalActive--; active.set(lane.name, (active.get(lane.name) || 1) - 1); notify(); }
      }
    } catch (error) { errors.push({ lane: lane.name, error }); notify(); }
    finally { if (lane.producer) { producers--; notify(); } }
  })));
  return { admitted: started.size, counts, peakActive, errors };
}
