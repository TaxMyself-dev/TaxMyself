import { randomUUID } from 'crypto';
import { Subject, filter } from 'rxjs';

// Same-process delivery after persisted discovery; normal setup polling remains
// the reconciliation path across replicas, missed webhooks and network failures.
const epoch = randomUUID();
let sequence = 0;
const versions = new Map<string, string>();
const updates = new Subject<{ owner: string; revision: string }>();
export function bankingRevision(owner: string): string {
  return versions.get(owner) ?? `${epoch}:0`;
}
export function publishBankingSources(owner: string): void {
  const revision = `${epoch}:${++sequence}`;
  versions.delete(owner);
  versions.set(owner, revision);
  if (versions.size > 4096) versions.delete(versions.keys().next().value);
  updates.next({ owner, revision });
}
export function waitForBankingSources(
  owner: string, after?: string, signal?: AbortSignal,
): Promise<string> {
  if (after !== bankingRevision(owner) || signal?.aborted)
    return Promise.resolve(bankingRevision(owner));
  return new Promise(resolve => {
    let timer: ReturnType<typeof setTimeout>;
    let subscription: ReturnType<typeof updates.subscribe>;
    const finish = () => {
      clearTimeout(timer);
      subscription?.unsubscribe();
      signal?.removeEventListener('abort', finish);
      resolve(bankingRevision(owner));
    };
    subscription = updates.pipe(filter(event => event.owner === owner)).subscribe(finish);
    timer = setTimeout(finish, 25000);
    signal?.addEventListener('abort', finish, { once: true });
    if (after !== bankingRevision(owner) || signal?.aborted) finish();
  });
}
