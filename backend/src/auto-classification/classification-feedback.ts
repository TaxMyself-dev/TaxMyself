import type { EntityManager, EntitySubscriberInterface, QueryRunner } from 'typeorm';
import { classificationDiagnostic } from './classification-telemetry';
import { localResearchEnabled } from './classification-privacy';

// Keep only callbacks for writes made by this worker. A savepoint release
// is not a commit. Discard rolled-back changes, including nested changes.
const pending = new WeakMap<QueryRunner, { depth: number; emit: () => void }[]>();
const depth = (runner: QueryRunner) => (runner as any).transactionDepth ?? (runner.isTransactionActive ? 1 : 0);
const observer: EntitySubscriberInterface = {
  afterTransactionCommit({ queryRunner: runner }) {
    const events = pending.get(runner);
    if (!events) return;
    if (runner.isTransactionActive) {
      for (const event of events) event.depth = Math.min(event.depth, depth(runner));
      return;
    }
    pending.delete(runner);
    for (const event of events) event.emit();
  },
  afterTransactionRollback({ queryRunner: runner }) {
    if (!runner.isTransactionActive) pending.delete(runner);
    else if (pending.has(runner)) pending.set(runner, pending.get(runner)!.filter(e => e.depth <= depth(runner)));
  },
};

export function recordClassificationWrite(manager: EntityManager | undefined, owner: string, business: string | null | undefined,
  phase: string, externalId: string | undefined, snapshot: () => Record<string, unknown>) {
  if (!localResearchEnabled()) return;
  try {
    const emit = classificationDiagnostic(owner, business);
    if (!emit) return;
    const value = snapshot();
    const publish = () => emit(phase, () => ({ ...value, externalId }));
    const runner = manager?.queryRunner;
    if (!runner?.isTransactionActive) return publish();
    if (!manager.connection.subscribers.includes(observer)) manager.connection.subscribers.push(observer);
    const events = pending.get(runner) ?? [];
    events.push({ depth: depth(runner), emit: publish });
    pending.set(runner, events);
  } catch { try { console.warn('CLASSIFICATION_WRITE_TRACE_UNAVAILABLE'); } catch {} }
}
