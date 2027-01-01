import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subject, catchError, map, Observable, EMPTY, of, switchMap, exhaustMap, timeout, takeWhile, tap, throwError, timer } from 'rxjs';
import { BankingSupportError, bankingRequestError } from '../components/open-banking-management/open-banking-error.component';
import { environment } from 'src/environments/environment';

export type TriggerSyncStatus = 'started' | 'running' | 'already_running';

/**
 * Response shape from POST /transactions/post-consent-sync.
 *   completed — webhook-triggered sync already covered this consent flow; data is fresh, no polling needed.
 *   pending   — webhook hasn't fired or isn't done yet; frontend should poll /sync-status until terminal.
 */
export type PostConsentStatus = 'completed' | 'pending' | 'failed';

/** Frontend-facing lifecycle status. This is the only field that drives polling and reload decisions. */
export type ProcessStatus = 'running' | 'completed' | 'failed' | 'skipped';

/** Backend-facing outcome quality. Passed through for logging/debugging; must not drive polling logic. */
export type ResultStatus = 'none' | 'success' | 'partial_success' | 'failed';

/**
 * Per-source sync statuses.
 * 'skipped_direct' is TERMINAL and intentional: the source is a Direct/Debit
 * card whose transactions are received through the bank-account feed — the
 * card feed is deliberately not imported. Never render it as failed/pending
 * and never offer a retry/pull button for it.
 */
export type SourceSyncStatus = 'not_synced' | 'success' | 'failed' | 'skipped_direct';

export interface SourceResult {
  resultRunId?: string | null;
  supportError?: BankingSupportError;
  type: 'bank' | 'card';
  sourceId: string;
  sourceRecordId?: number;
  connectionRole?: 'primary' | 'spouse';
  resourceId?: string | null;
  status: SourceSyncStatus;
  transactionCount: number;
  consentId: string | null;
  error?: string;
}

export interface StageState {
  coverage?: { from: string; to: string } | null;
  runId?: string | null;
  supportError?: BankingSupportError;
  processStatus: ProcessStatus;
  resultStatus:  ResultStatus;
  rowsWritten: number;
  finishedAt: string | null;
  failureReason: string | null;
  skipReason: 'no_access' | 'cache_exists' | null;
}

export interface SyncResponse {
  fullSync: StageState;
  sourceResults: SourceResult[];
}

export function isPreviousPullResult(stage: StageState | null, previousRunId?: string | null): boolean {
  return !!stage && previousRunId !== undefined && (!stage.runId || stage.runId === previousRunId) &&
    !(stage.runId === undefined && stage.supportError);
}

export function currentPullSourceResults(response: SyncResponse | null): SourceResult[] {
  const stage = response?.fullSync;
  return stage?.runId && !stage.skipReason
    ? response!.sourceResults.filter(source=>source.resultRunId===stage.runId && source.status!=='not_synced') : [];
}

const TERMINAL_STATUSES: ProcessStatus[] = ['completed', 'failed', 'skipped'];

@Injectable({ providedIn: 'root' })
export class SyncStatusService {
  private lastActivity = '';
  private readonly syncEvents = new Subject<void>();
  readonly activityChanged = this.syncEvents.asObservable();
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}transactions/sync-status`;
  private readonly triggerUrl = `${environment.apiUrl}transactions/trigger-sync`;
  private readonly postConsentSyncUrl = `${environment.apiUrl}transactions/post-consent-sync`;
  private readonly retryUrl = `${environment.apiUrl}transactions/retry-source`;

  /**
   * Calls POST /transactions/trigger-sync.
   * Returns { status: 'started' } if the sync was kicked off,
   * or { status: 'running' } if one is already in progress.
   * Throws on 403 (no Open Banking access) or other HTTP errors.
   */
  triggerSync(): Observable<{ status: TriggerSyncStatus }> {
    return this.http.post<{ status: TriggerSyncStatus }>(this.triggerUrl, {}).pipe(
      tap(res => console.log('[SyncStatus] triggerSync response:', res.status)),
      catchError(err => {
        console.error('[SyncStatus] triggerSync failed:', err?.status ?? err?.message ?? err);
        throw err;
      }),
    );
  }

  syncIfCacheEmpty(): Observable<{ syncing: boolean }> {
    return this.http.post<{ syncing: boolean }>(`${environment.apiUrl}transactions/sync-if-cache-empty`, {});
  }

  /** Capture the preceding run so an old cached error cannot finish this new retry. */
  triggerFreshFullSync(canStart:()=>boolean): Observable<{ previousRunId: string | null | undefined }> {
    return this.getSyncResponse().pipe(switchMap(previous => {
      if(!canStart())return EMPTY;
      if(!previous)return throwError(()=>new Error('Could not read the preceding sync state'));
      return this.triggerSync().pipe(map(result=>({previousRunId:
        result.status==='started' ? previous.fullSync.runId ?? null : undefined})));
    }));
  }

  /**
   * Called by the my-account page when the user returns from the Feezback consent portal
   * (`?feezbackStatus=success`). Backend refreshes Source rows and reports whether a
   * webhook-triggered sync has already covered this consent flow:
   *   - 'completed' → fresh data already in DB; frontend can skip polling.
   *   - 'pending'   → webhook hasn't fired yet; frontend polls /sync-status.
   */
  triggerPostConsentSync(): Observable<{ status: PostConsentStatus; supportError?: BankingSupportError }> {
    return this.http.post<{ status: PostConsentStatus; supportError?: BankingSupportError }>(this.postConsentSyncUrl, {}).pipe(
      tap(res => console.log('[SyncStatus] triggerPostConsentSync response:', res.status)),
      catchError(err => {
        console.error('[SyncStatus] triggerPostConsentSync failed:', err?.status ?? err?.message ?? err);
        throw err;
      }),
    );
  }

  private isTerminalStatus(status: ProcessStatus): boolean {
    return TERMINAL_STATUSES.includes(status);
  }

  /**
   * DEV-ONLY — seeds user_sync_state + user_source_sync_state with the given scenario
   * for the current user. Backed by `POST /transactions/dev/simulate-sync?scenario=...`,
   * which 403s in production.
   */
  simulateScenario(scenario: 'success' | 'allFailed' | 'partialSync' | 'partialConsent'): Observable<{ status: string; scenario: string }> {
    const url = `${environment.apiUrl}transactions/dev/simulate-sync?scenario=${scenario}`;
    return this.http.post<{ status: string; scenario: string }>(url, {}).pipe(
      tap(res => console.log('[SyncStatus] simulateScenario response:', res)),
      catchError(err => {
        console.error('[SyncStatus] simulateScenario failed:', err?.status ?? err?.message ?? err);
        throw err;
      }),
    );
  }

  /** DEV-ONLY — Stage B: simulate the UserDataIsAvailable webhook arriving. */
  simulateWebhook(scenario: string): Observable<{ status: string; scenario: string }> {
    const url = `${environment.apiUrl}transactions/dev/simulate-webhook?scenario=${scenario}`;
    return this.http.post<{ status: string; scenario: string }>(url, {}).pipe(
      tap(res => console.log('[SyncStatus] simulateWebhook response:', res)),
      catchError(err => {
        console.error('[SyncStatus] simulateWebhook failed:', err?.status ?? err?.message ?? err);
        throw err;
      }),
    );
  }

  /** DEV-ONLY — Stage C: simulate the manual transaction pull. */
  simulatePull(scenario: string): Observable<{ status: string; scenario: string }> {
    const url = `${environment.apiUrl}transactions/dev/simulate-pull?scenario=${scenario}`;
    return this.http.post<{ status: string; scenario: string }>(url, {}).pipe(
      tap(res => console.log('[SyncStatus] simulatePull response:', res)),
      catchError(err => {
        console.error('[SyncStatus] simulatePull failed:', err?.status ?? err?.message ?? err);
        throw err;
      }),
    );
  }

  /** DEV-ONLY — clears the simulated sync state for the current user. */
  resetSim(): Observable<{ status: string }> {
    const url = `${environment.apiUrl}transactions/dev/reset-sim`;
    return this.http.post<{ status: string }>(url, {}).pipe(
      tap(res => console.log('[SyncStatus] resetSim response:', res)),
      catchError(err => {
        console.error('[SyncStatus] resetSim failed:', err?.status ?? err?.message ?? err);
        throw err;
      }),
    );
  }

  retrySource(type: 'bank' | 'card', sourceId: string, sourceRecordId?: number): Observable<SourceResult> {
    return this.http.post<SourceResult>(this.retryUrl, { type, sourceId, sourceRecordId }).pipe(
      tap(() => this.syncEvents.next()),
      tap(res => console.log('[SyncStatus] retrySource response:', res.status)),
      catchError(err => {
        console.error('[SyncStatus] retrySource failed:', err?.message ?? err);
        throw err;
      }),
    );
  }

  /** Single HTTP poll — returns null on network/HTTP error. */
  getSyncResponse(): Observable<SyncResponse | null> {
    return this.http.get<SyncResponse>(this.url).pipe(
      tap(result => {
        const stage = result?.fullSync;
        if (stage?.processStatus === 'running' || stage?.rowsWritten > 0) {
          const key = JSON.stringify([sessionStorage.getItem('tm.authOwnerUid'), stage.runId,
            stage.processStatus, stage.finishedAt, stage.rowsWritten]);
          if (this.lastActivity !== key) {
            this.lastActivity = key;
            this.syncEvents.next();
          }
        }
      }),
      timeout(15_000),
      catchError((err) => {
        console.log('[SyncStatus] HTTP error while fetching sync status:', err?.status ?? err?.message ?? err);
        return of(null);
      }),
    );
  }

  /**
   * Raw polling loop: polls every `intervalMs` ms, emits every response (including
   * nulls on HTTP error), completes when the sync is terminal OR after
   * `maxAttempts` polls (10-minute ceiling at 3 s interval). A full sync
   * (Feezback pull + FX/classification processing across several bank/card
   * sources) has been observed taking ~5 minutes for a fresh full-year pull;
   * the 10 min budget leaves real margin above that instead of cutting it
   * close. On timeout the consumer's catchError treats it as "still probably
   * running" rather than a hard failure (see my-account.page.ts / transactions.page.ts).
   */
  private pollUntilDone(
    intervalMs = 3000,
    maxAttempts = 200,
  ): Observable<SyncResponse | null> {
    let attemptNum = 0;

    return timer(0, intervalMs).pipe(
      tap(() =>
        console.log(`[SyncStatus] Poll attempt ${++attemptNum}`),
      ),
      exhaustMap(() => this.getSyncResponse()),
      tap((res) => console.log('[SyncStatus] Response received:', res?.fullSync?.processStatus ?? 'unavailable')),
      switchMap((res) => {
        // Bound every session, including callers waiting past an old terminal
        // result for a newer job. Slow requests complete before the next starts.
        if (attemptNum >= maxAttempts) {
          console.log(`[SyncStatus] Polling timed out after ${attemptNum} attempts`);
          return throwError(() => new Error(`Polling timed out`));
        }
        return of(res);
      }),
      // No takeWhile here: callers use their own takeWhile to stop the stream.
      // Removing it keeps the timer alive so callers that skip a stale terminal
      // state can continue polling until they see the status they expect.
    );
  }

  /**
   * Single unified polling stream for a page or component.
   * Emits the StageState on every poll (including null on HTTP error).
   * Completes automatically when the sync reaches a terminal processStatus.
   *
   * Use this as the single source of truth for both UI state updates and reload decisions.
   */
  getSyncStageStream(): Observable<{ stageState: StageState | null; sourceResults: SourceResult[] }> {
    return this.pollUntilDone(3000).pipe(
      map(res => ({
        stageState: res?.fullSync ?? null,
        sourceResults: currentPullSourceResults(res),
      })),
      catchError(error => of({ stageState: {
        processStatus: 'failed' as const, resultStatus:'failed' as const, rowsWritten:0,
        finishedAt:new Date().toISOString(), failureReason:null, skipReason:null,
        supportError:bankingRequestError(error, 'OB-03'),
      }, sourceResults:[] })),
    );
  }

}
