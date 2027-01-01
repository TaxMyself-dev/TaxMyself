import { Injectable } from '@angular/core';
import { HttpEvent, HttpResponse } from '@angular/common/http';
import { Observable, Subject, EMPTY, concat, defer, of } from 'rxjs';
import { catchError, filter, finalize, map, shareReplay, takeUntil, tap } from 'rxjs/operators';

interface Entry { scope: string; response?: HttpResponse<unknown>; at: number; pending?: Observable<HttpEvent<unknown>>; cancel: Subject<void>; }

/** Tab-memory only. Never persist financial rows or bearer tokens. */
@Injectable({ providedIn: 'root' })
export class TransactionCacheService {
  private entries = new Map<string, Entry>();
  private sync = new Map<string, { marker: string; running: boolean }>();
  readonly ttl = 5 * 60_000;

  // Home snapshots must expire with transaction state, including logout and client switches.
  private readonly resets = new Subject<'identity' | 'data'>();
  readonly invalidations = this.resets.asObservable();

  clear(): void {
    this.resets.next('identity');
    for (const entry of this.entries.values()) entry.cancel.next();
    this.entries.clear();
    this.sync.clear();
  }

  invalidate(scope: string): void {
    this.resets.next('data');
    for (const [key, entry] of this.entries) {
      if (this.sameIdentity(entry.scope, scope)) { this.entries.delete(key); entry.cancel.next(); }
    }
  }

  private sameIdentity(a: string, b: string): boolean {
    const left = JSON.parse(a), right = JSON.parse(b);
    return left[0] === right[0] && left[1] === right[1];
  }

  observeSync(scope: string, stage: any): void {
    if (!stage) return;
    const previous = this.sync.get(scope);
    const marker = JSON.stringify([stage.runId ?? null, stage.finishedAt ?? null, stage.rowsWritten ?? null]);
    const terminal = ['completed', 'failed'].includes(stage.processStatus);
    if (terminal && previous && (previous.running || previous.marker !== marker)) this.invalidate(scope);
    this.sync.set(scope, { marker, running: stage.processStatus === 'running' });
  }

  read(scope: string, query: string, load: () => Observable<HttpEvent<unknown>>): Observable<HttpEvent<unknown>> {
    return defer(() => {
      const key = scope + '|' + query;
      let entry = this.entries.get(key);
      if (!entry) {
        // Bound memory when exploring many filter combinations.
        if (this.entries.size >= 100) {
          const oldest = this.entries.keys().next().value;
          if (oldest !== undefined) { this.entries.get(oldest)!.cancel.next(); this.entries.delete(oldest); }
        }
        entry = { scope, at: 0, cancel: new Subject<void>() };
        this.entries.set(key, entry);
      }
      const current = entry;
      const cached = current.response;
      if (cached && Date.now() - current.at < this.ttl) return of(this.copy(cached));
      if (!current.pending) {
        current.pending = defer(load).pipe(
          filter((event): event is HttpResponse<unknown> => event instanceof HttpResponse),
          tap(response => { if (this.entries.get(key) === current) { current.response = this.copy(response); current.at = Date.now(); } }),
          // A failed background refresh retains the readable snapshot and remains retryable.
          takeUntil(current.cancel),
          catchError(error => {
            if (error?.status === 401 || error?.status === 403) { this.invalidate(scope); throw error; }
            if (cached) return EMPTY;
            throw error;
          }),
          finalize(() => { current.pending = undefined; }),
          shareReplay({ bufferSize: 1, refCount: false }),
        );
      }
      const fresh = current.pending.pipe(map(event => this.copy(event as HttpResponse<unknown>)));
      return cached ? concat(of(this.copy(cached)), fresh) : fresh;
    });
  }

  private copy(response: HttpResponse<unknown>): HttpResponse<unknown> {
    return response.clone({ body: structuredClone(response.body) });
  }
}
