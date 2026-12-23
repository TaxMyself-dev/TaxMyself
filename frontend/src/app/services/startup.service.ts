import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import { isFirebaseAuthPersistenceReady } from '../shared/auth/firebase-auth-persistence';
import { firstValueFrom } from 'rxjs';

/**
 * Single, explicit "startup ready" gate for the whole app.
 *
 * Startup is ready once Firebase has resolved the initial (restored) auth state.
 * Creating the Auth instance is done synchronously in `main.ts` before bootstrap,
 * so it is already finished by the time this service can be constructed
 * (asserted below).
 *
 * Connectivity does not need awaiting here — {@link NetworkStatusService}
 * establishes its initial value synchronously from `navigator.onLine` in its
 * constructor, so by the time any guard reads it the value is already correct.
 *
 * Guards and the login redirect all await {@link whenReady} so that NO routing
 * decision (enter app vs. show login) is ever made before Firebase has resolved
 * the session — this is what removes the login-page flash and the races between
 * Firebase's first emission, the guards, and the login redirect.
 *
 * Startup owns its screen until the first navigation settles. In-page actions
 * independently use GenericService, even if they start during navigation.
 */
@Injectable({ providedIn: 'root' })
export class StartupService {
  private readonly auth = inject(AuthService);
  private readonly starting = signal(true);
  readonly showScreenLoader = this.starting.asReadonly();

  private readonly _ready = signal<boolean>(false);
  /** True once Firebase has resolved the initial auth state. */
  readonly ready = this._ready.asReadonly();

  private readyPromise: Promise<void> | null = null;

  constructor() {
    if (!isFirebaseAuthPersistenceReady()) {
      // main.ts runs initializeFirebaseAuthPersistence() before bootstrap; if
      // that ever stops being true, Auth is running on the SDK default
      // persistence — a permanent login shared across tabs.
      console.error('[StartupService] Firebase Auth persistence was not initialized before bootstrap.');
    }

    void this.whenReady();
  }

  /** Resolves once initialization has finished. Memoized — safe to await often. */
  whenReady(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = this.auth.waitForAuthInit().then(async () => {
        // A tab cache survives browser refresh; revalidate it once per app load.
        // The owner-only request preserves any represented-client context.
        if (this.auth.isLoggedIn) await firstValueFrom(this.auth.refreshOwnerProfile());
        this._ready.set(true);
      });
    }
    return this.readyPromise;
  }

  releaseStartupLoader(): void {
    this.starting.set(false);
  }
}
