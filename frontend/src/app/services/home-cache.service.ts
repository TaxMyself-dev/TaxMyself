import { Injectable, inject } from '@angular/core';
import { Observable, concat, defer, finalize, of, shareReplay, Subject, takeUntil, tap } from 'rxjs';
import { TransactionCacheService } from './transaction-cache.service';

interface Snapshot {
  at: number;
  value?: unknown;
  pending?: Observable<unknown>;
}

/** Bounded tab memory. Financial responses are never persisted in browser storage. */
@Injectable({ providedIn: 'root' })
export class HomeCacheService {
  private readonly entries = new Map<string, Snapshot>();
  private readonly identityChanged = new Subject<void>();
  readonly sessionEnded = this.identityChanged.asObservable();
  private recoveredOwner?: string;
  private terminal?: string;

  constructor() {
    inject(TransactionCacheService).invalidations.subscribe(reason => {
      this.clear();
      if (reason === 'identity') {
        this.identityChanged.next();
        this.terminal = undefined;
        this.recoveredOwner = undefined;
      }
    });
  }

  clear() {
    this.entries.clear();
  }

  clearOverview() {
    for (const key of this.entries.keys()) {
      if (!key.startsWith('direct:')) this.entries.delete(key);
    }
  }

  needsRecovery(owner: string) {
    return !owner || owner !== this.recoveredOwner;
  }

  recovered(owner: string) {
    this.recoveredOwner = owner;
  }

  changedSync(owner: string, marker: string) {
    const next = JSON.stringify([owner, marker]);
    const changed = this.terminal !== undefined && this.terminal !== next;
    this.terminal = next;
    return changed;
  }

  read<T>(key: string, load: () => Observable<T>, force = false, ttl = 30_000,
          stale = true, cacheable: (value: T) => boolean = () => true): Observable<T> {
    return defer(() => {
      let entry = this.entries.get(key);
      if (!entry) {
        if (this.entries.size >= 10) this.entries.delete(this.entries.keys().next().value!);
        entry = { at: 0 };
        this.entries.set(key, entry);
      }
      const current = entry;
      const age = Date.now() - current.at;
      const cached = current.value as T | undefined;
      if (!force && !current.pending && cached !== undefined && age < ttl) return of(cached);
      if (!current.pending) {
        current.pending = defer(load).pipe(
          takeUntil(this.identityChanged),
          tap({
            next: value => {
              if (this.entries.get(key) !== current) return;
              if (!cacheable(value)) this.entries.delete(key);
              else {
                current.value = value;
                current.at = Date.now();
              }
            },
            error: err => {
              if (err.status === 401 || err.status === 403) this.clear();
            },
          }),
          finalize(() => { current.pending = undefined; }),
          shareReplay({ bufferSize: 1, refCount: true }),
        );
      }
      const pending = current.pending as Observable<T>;
      return !force && stale && cached !== undefined && age < 300_000 ? concat(of(cached), pending) : pending;
    });
  }
}
