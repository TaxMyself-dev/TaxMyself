import { isWebinarOwner } from '../pages/onboarding-demo-provider/onboarding-demo-connector.service';
import { Injectable, Injector, NgZone, computed, signal } from '@angular/core';
import { ClientPanelService } from './clients-panel.service';
import { AngularFirestore } from '@angular/fire/compat/firestore';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { Router } from '@angular/router';
import { Observable, catchError, defer, filter, firstValueFrom, from, switchMap, take, EMPTY, tap, BehaviorSubject, finalize, throwError, map, of, timeout } from 'rxjs';
import { HttpClient, HttpContext, HttpHeaders } from '@angular/common/http';
import { User, UserCredential } from '@firebase/auth-types';
import { sendEmailVerification } from '@angular/fire/auth';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
} from 'firebase/auth';
import { environment } from 'src/environments/environment';
import { ExpenseDataService } from './expense-data.service';
import { GenericService } from './generic.service';
import { IUserData } from '../shared/interface';
import { IdentitySessionStorageService } from '../shared/auth/identity-session-storage.service';
import { OWNER_PROFILE_REQUEST } from '../shared/auth/owner-profile-request';

@Injectable({
  providedIn: 'root'
})
export class AuthService {

  token: string;
  private userDetails: IUserData = null;
  /** כשהרואה חשבון צופה בלקוח – נתוני הלקוח (לא נשמר במטמון הדפדפן) */
  private viewAsUserData: IUserData | null = null;
  private refreshInterval: any;
  private tokenListenerInitialized = false; // Ensure the listener is initialized only once
  private ownerProfileRequestVersion = 0;
  private readonly ownerProfileUpdates = new BehaviorSubject<IUserData | null>(null);
  readonly ownerProfileUpdates$ = this.ownerProfileUpdates.asObservable();


  /**
   * The Firebase-restored user, or null when Firebase has confirmed there is
   * no session. `undefined` means Firebase has not finished restoring yet —
   * "unknown", which is NOT the same as "signed out".
   */
  private readonly authUser = signal<User | null | undefined>(undefined);

  /** True once Firebase has finished restoring the persisted session. */
  readonly authInitialized = signal<boolean>(false);

  /**
   * Read-only view of {@link authInitialized} for guards/components. Together
   * with {@link currentUser} this is the app's auth initialization state:
   * `authReady() === false` → "initializing"; afterwards `currentUser()` is
   * either the signed-in user ("authenticated") or null ("unauthenticated").
   */
  readonly authReady = this.authInitialized.asReadonly();

  /** The restored Firebase user as a signal (null once known to be signed out). */
  readonly currentUser = computed<User | null>(() => this.authUser() ?? null);

  /** Resolves when {@link authInitialized} first becomes true. */
  private authInitPromise!: Promise<void>;

  constructor(
    private genericService: GenericService,
    public afs: AngularFirestore,
    public afAuth: AngularFireAuth,
    public router: Router,
    private http: HttpClient,
    public ngZone: NgZone,
    private injector: Injector,
    private identityStorage: IdentitySessionStorageService,
  ) {
    this.initAuthState();
  }

  /**
   * Subscribe to Firebase's restored auth state and make it the single source
   * of truth for "is the user signed in".
   *
   * The session lives in sessionStorage in every runtime (see
   * `shared/auth/firebase-auth-persistence.ts`), so it survives a refresh of the
   * same tab/app window and dies with the browsing context. `authState` emits
   * the restored user even when the device is offline and the SDK could not
   * refresh the ID token, so this stays correct without connectivity.
   */
  private initAuthState(): void {
    this.authInitPromise = new Promise<void>((resolve) => {
      this.afAuth.authState.subscribe({
        next: (user) => {
          if (this.authUser()?.uid !== user?.uid) {
            this.bankingEntryOwner = undefined;
            this.ownerProfileRequestVersion++;
            this.ownerProfileUpdates.next(null);
          }
          this.identityStorage.setAuthenticatedUid(user?.uid ?? null);
          this.authUser.set((user as User | null) ?? null);
          if (!this.authInitialized()) {
            this.authInitialized.set(true);
          }
          resolve();
        },
        error: (err) => {
          // Never strand the app on an auth-stream error: mark initialization
          // done with "no user" so guards can make a decision. This does NOT
          // sign anybody out — no signOut() call, no storage cleared.
          console.error('[AuthService] authState stream error:', err);
          this.ownerProfileRequestVersion++;
          this.ownerProfileUpdates.next(null);
          this.identityStorage.setAuthenticatedUid(null);
          this.authUser.set(null);
          this.authInitialized.set(true);
          resolve();
        },
      });
    });
  }

  /**
   * Wait (bounded) for Firebase to restore the persisted session.
   *
   * The bound exists only so a hung SDK can never leave the router on a blank
   * screen forever. Restoration is a local web-storage read and normally
   * completes in milliseconds, offline included.
   */
  async waitForAuthInit(timeoutMs = 15_000): Promise<void> {
    if (this.authInitialized()) {
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    await Promise.race([
      this.authInitPromise,
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          console.warn(`[AuthService] auth init exceeded ${timeoutMs}ms — proceeding as "unknown".`);
          resolve();
        }, timeoutMs);
      }),
    ]).finally(() => clearTimeout(timer!));
  }

  /** The restored Firebase user, or null when signed out / not yet known. */
  getCurrentAuthUser(): User | null {
    return this.authUser() ?? null;
  }

  /**
   * Resolves once the app's auth state actually reflects a signed-in user.
   *
   * `signInWithEmailAndPassword()` resolving is not the same thing: AngularFire
   * delivers `authState` through its own schedulers, so for a few ticks
   * afterwards {@link isLoggedIn} can still be false. Anything that routes into
   * the authenticated app right after a login must await this first, or
   * AuthGuard may run against the pre-login state and bounce back to /login.
   *
   * Only call this on a path where a credential was just accepted — it waits
   * for a user to appear, not for a verdict.
   */
  async waitForAuthenticatedUser(): Promise<void> {
    if (this.authUser()) {
      return;
    }
    await firstValueFrom(
      this.afAuth.authState.pipe(filter((user): user is User => !!user), take(1)),
    );
  }

  /** Reset any persisted view-as / x-client-user-id state. Called from
   *  logout() and the start of a fresh login so a stale delegated-client id
   *  from a previous session can't ride along on the next request (which
   *  would 403 once the new logged-in user lacks delegation to that client).
   *  Lazy-resolved via Injector to break the circular import with
   *  ClientPanelService (which depends on AuthService). */
  private clearDelegationState(): void {
    this.clearDelegatedClientContext();
  }

  /**
   * Return to the signed-in identity and synchronously discard every piece
   * of state that belonged to the represented client. The selected-client
   * emission then causes AppComponent to reload the signed-in user's data.
   */
  clearDelegatedClientContext(): void {
    this.viewAsUserData = null;
    this.setActiveBusinessNumber(null);
    this.genericService.clearBusinesses();
    this.injector.get(ClientPanelService).clearSelectedClient();
  }

  public isLoggedIn$ = new BehaviorSubject<string>("");
  public error = signal<string>("");
  public isVerfyEmail$ = new BehaviorSubject<boolean>(false);
  public isToastOpen$ = new BehaviorSubject<boolean>(false);
  public tokenRefreshed$ = new BehaviorSubject<string | null>(null);

  private activeBusinessNumberSig = signal<string | null>(null);

  setActiveBusinessNumber(bn: string | null) {
    this.activeBusinessNumberSig.set(bn);
  }

  getActiveBusinessNumber(): string | null {
    return this.activeBusinessNumberSig();
  }

  setActiveBusinessNumberByName(businessName: string | null): void {
    console.log("🚀 ~ AuthService ~ setActiveBusinessNumberByName ~ businessName:", businessName)
    if (!businessName) {
      this.setActiveBusinessNumber(null);
      return;
    }

    const match = this.genericService.businessSelectItems().find((item) => item.name === businessName);
    const value = match?.value;

    if (typeof value === 'string') {
      this.setActiveBusinessNumber(value);
      return;
    }

    if (value !== undefined && value !== null) {
      this.setActiveBusinessNumber(String(value));
      return;
    }

    this.setActiveBusinessNumber(null);
  }

  /**
   * The single logout entry point for the entire application. Every logout
   * trigger (settings menu, forced 401 sign-out, etc.) must funnel through here.
   *
   * Clears, in order: in-memory app state (root singletons survive client-side
   * navigation and would otherwise leak into the next session in the same tab),
   * the Firebase auth session, then every auth/user storage key explicitly.
   * Finally redirects to /login with `replaceUrl` so the back button cannot
   * return to a protected page.
   */
  async logout(): Promise<void> {
    // 1. Firebase — await so the persisted session is fully cleared before we
    //    tear the app down.
    try {
      await this.afAuth.signOut();
    } catch (err) {
      console.error('Firebase signOut failed during logout:', err);
    }

    // 2. Remove every auth/user-related storage item explicitly (never *.clear()).
    this.clearAuthStorage();

    // 3. Full application reload. Angular boots from scratch, so every singleton
    //    service, signal, computed and in-memory cache is recreated clean — no
    //    manual per-service resets needed. replace() (not assign) so the
    //    authenticated page can't be reached via the Back button.
    window.location.replace('/login');
  }

  /**
   * Explicit allow-list of every auth/user-related storage key written anywhere
   * in the app. Kept explicit (not localStorage.clear()) so unrelated keys are
   * left untouched and every cleared key is auditable.
   */
  private clearAuthStorage(): void {
    this.identityStorage.clearIdentityCache();
    Object.keys(sessionStorage).filter(key => key.startsWith('tm.documentWorkspace.v1:'))
      .forEach(key => sessionStorage.removeItem(key));
    const localKeys = [
      // Legacy shared-origin cache keys. New identity data is tab-scoped via
      // IdentitySessionStorageService, but remove old deployments' values.
      'userData',
      'businesses',
      'token',                    // legacy, never written today — cleared defensively
      'shaam_access_token',
      'shaam_token_expires_in',
      'shaam_token_timestamp',
      'tm.lastProtectedRoute',    // legacy route-restore key, no longer written
    ];
    const sessionKeys = [
      'isLoggedIn',
      'tm.selectedClientId',
      'tm.selectedClientName',
      'draft_businessNumber',
      'draft_docType',
      'tm.demoSimulateBankLoader',
      'chunkReloadFor',
    ];
    localKeys.forEach((k) => localStorage.removeItem(k));
    sessionKeys.forEach((k) => sessionStorage.removeItem(k));
  }

  /** טעינת נתוני המשתמש "האפקטיבי" – כשהרואה חשבון צופה בלקוח מחזיר נתוני הלקוח */
  loadViewAsUserData(): Observable<IUserData | null> {
    return this.signIn().pipe(
      tap((data: unknown) => {
        this.viewAsUserData = (data as IUserData) ?? null;
      }),
      catchError(() => {
        this.viewAsUserData = null;
        return [null];
      })
    );
  }

  clearViewAsUserData(): void {
    this.viewAsUserData = null;
  }

  /** האם כרגע במצב צפייה כרואה חשבון (לא יכול לערוך/להפיק) */
  isViewingAsClient(): boolean {
    return this.viewAsUserData != null;
  }

  /** True only when the backend marked the represented user as a registered demo. */
  isViewingDemoUser(): boolean {
    return this.viewAsUserData?.isDemo === true;
  }

  /**
   * The one exception to view-only document creation: a real ADMIN may operate
   * a backend-verified demo profile. Admins viewing real clients and non-admin
   * presenters remain view-only.
   */
  canAdminOperateViewingDemoUser(): boolean {
    if (!this.isViewingAsClient() || !this.isViewingDemoUser()) return false;
    const realUser = this.getRealUserDataFromLocalStorage();
    return !!realUser?.role?.includes('ADMIN');
  }


  getUserBussinesNumber(): string {
    const userBusinesses = this.getUserBusinessesFromLocalStorage();
    console.log("🚀 ~ AuthService ~ getUserBussinesNumber ~ userBusinesses:", userBusinesses)
    const businessNumber = userBusinesses.businessNumber;
    console.log("🚀 ~ AuthService ~ getUserBussinesNumber ~ businessNumber:", businessNumber)
    console.log('%c special log', 'color: red; font-size: 20px; font-weight: bold; background-color: black; ', businessNumber)
    return businessNumber;
  }



  getUserDataFromLocalStorage(): IUserData | null {
    if (this.viewAsUserData != null) {
      return this.viewAsUserData;
    }
    return this.getRealUserDataFromLocalStorage();
  }

  /**
   * Returns the *real* logged-in user from this tab's identity cache, bypassing any view-as
   * overlay. Use this when you need to know who actually holds the session —
   * e.g., to decide where the "exit client view" button should navigate.
   */
  getRealUserDataFromLocalStorage(): IUserData | null {
    return this.identityStorage.getUserData();
  }

  getUserBusinessesFromLocalStorage(): IUserData | null {
    return this.identityStorage.getBusinesses() as unknown as IUserData | null;
  }

  /** Cache the real signed-in profile in this tab only. */
  storeUserData(userData: IUserData): boolean {
    const stored = this.identityStorage.setUserData(userData);
    if (stored) {
      this.ownerProfileRequestVersion++;
      this.ownerProfileUpdates.next(userData);
    }
    return stored;
  }

  /** Fresh real-owner read; does not enter/exit delegation or trigger login sync. */
  refreshOwnerProfile(): Observable<IUserData | null> {
    return defer(() => {
      const uid = this.getCurrentAuthUser()?.uid;
      if (!uid) return of(null);
      const version = ++this.ownerProfileRequestVersion;
      return this.http.get<IUserData>(`${environment.apiUrl}auth/signin`, {
        context: new HttpContext().set(OWNER_PROFILE_REQUEST, true),
        headers: new HttpHeaders({ 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' }),
      }).pipe(
        timeout(10_000),
        map(profile => {
          if (version !== this.ownerProfileRequestVersion || this.getCurrentAuthUser()?.uid !== uid || profile?.firebaseId !== uid) return null;
          return this.storeUserData(profile) ? profile : null;
        }),
        // A transient outage keeps the existing tab cache and Firebase session.
        catchError(() => of(null)),
      );
    });
  }

  /**
   * Refresh the effective profile. Owner reads revalidate the tab cache;
   * represented-client reads retain their existing view-as semantics.
   * @returns Observable that emits the restored userData or null if restoration fails
   */
  restoreUserData(): Observable<IUserData | null> {
    if (!this.isViewingAsClient() && !sessionStorage.getItem('tm.selectedClientId')) return this.refreshOwnerProfile();
    return this.signIn().pipe(
      tap((userData: IUserData) => {
        // Never persist into the base `userData` slot while impersonating —
        // this request resolves to the impersonated client (via the
        // x-client-user-id header) and would otherwise clobber the
        // accountant's own cached profile with the client's data.
        if (userData && !this.isViewingAsClient() && !sessionStorage.getItem('tm.selectedClientId')) {
          this.storeUserData(userData);
          // console.log('✅ userData restored from backend');
        }
      }),
      catchError((error) => {
        console.error('❌ Failed to restore userData from backend:', error);
        return [null];
      })
    );
  }


  handleErrorLogin(err: string): void {
    console.log("err string: ", err);
    if (err === "auth/user-not-found" || err === "auth/invalid-email" || err === 'auth/invalid-login-credentials' || err === "auth/wrong-password" || err === "auth/invalid-credential") {
      this.error.set("user");
    }
  }


  private bankingEntryOwner?: string;

  resumeBankingSession(): void {
    const profile = this.getUserDataFromLocalStorage();
    if (!profile?.hasOpenBanking || this.bankingEntryOwner !== profile.firebaseId) return;
    void this.recoverBankingOnEntry(profile, true);
  }

  /** Once per app load, after Firebase and MFA. Do not delay navigation for the provider pull. */
  async recoverBankingOnEntry(profile: IUserData, resume = false): Promise<void> {
    const uid = this.getCurrentAuthUser()?.uid;
    if (!uid || isWebinarOwner(uid) || uid !== profile.firebaseId || (!resume && this.bankingEntryOwner === uid) ||
        this.isViewingAsClient() || sessionStorage.getItem('tm.selectedClientId')) return;
    this.bankingEntryOwner = uid;
    try {
      await firstValueFrom(this.http.post(environment.apiUrl + 'transactions/recover-cache', {}).pipe(timeout(3000)));
    } catch {
      // Offline or temporarily unavailable. Keep the session and allow the next app entry to retry.
    }
  }

  /**
   * @param freshLogin pass `true` ONLY from the actual login screen. The
   * backend triggers the post-login Feezback sync (and prints the LOGIN
   * banner) only when this flag is set, so session-restore / view-as /
   * page-navigation calls to /auth/signin don't re-trigger a sync.
   */
  signIn(freshLogin = false): any {
    if (freshLogin) {
      this.bankingEntryOwner = this.getCurrentAuthUser()?.uid; // /signin already schedules the login sync.
      // Fresh login: drop any leftover delegated-client id before the
      // request fires, otherwise the AuthInterceptor will attach
      // x-client-user-id from a previous session and the new user
      // (no delegation, no admin role) will get a 403.
      this.clearDelegationState();
      // This request makes the backend fire the post-login Feezback sync
      // (see the doc-comment above). my-account.page.ts reads and clears
      // this flag on its next ngOnInit to know it should wait for that
      // sync's 'running' state instead of trusting whatever stale/no-sync
      // status /transactions/sync-status happens to return first — the
      // backend sync only starts a bit after this request resolves (Drive
      // provisioning check runs first), so an immediate poll can otherwise
      // race it and see "nothing running" before the sync has even begun.
      sessionStorage.setItem('tm.freshLoginSync', 'true');
    }
    const url = `${environment.apiUrl}auth/signin${freshLogin ? '?freshLogin=true' : ''}`;
    // Identical URL for the accountant's own session and for view-as/impersonation
    // (freshLogin aside) — explicitly defeat any browser/intermediate caching so a
    // switch between identities never serves back an earlier caller's response.
    return this.http.get(url, {
      headers: new HttpHeaders({ 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' }),
    });
  }

  getSignupErrorMessage(error: any): string {
    const message = error?.error?.message;
    if (typeof message === 'string' && message.trim()) return message;
    if (Array.isArray(message)) {
      const messages = message.filter((item: unknown) => typeof item === 'string' && item.trim());
      if (messages.length) return messages.join('\n');
    }
    const err = typeof error === 'string' ? error : error?.code;
    switch (err) {

      case 'auth/email-already-in-use':
        return 'כתובת האימייל כבר רשומה במערכת. נסה להתחבר או להשתמש באימייל אחר.';

      case 'auth/invalid-email':
        return 'כתובת האימייל אינה תקינה. אנא בדוק והזן כתובת נכונה.';

      case 'auth/network-request-failed':
        return 'בעיה בחיבור לאינטרנט. אנא בדוק את החיבור ונסה שוב.';

      case 'auth/user-disabled':
        return 'החשבון שלך הושבת. לפרטים נוספים פנה לתמיכה.';

      case 'auth/user-not-found':
        return 'לא נמצא חשבון עם כתובת האימייל שהוזנה.';

      case 'auth/missing-email':
        return 'יש להזין כתובת אימייל כדי להמשיך.';

      case 'auth/too-many-requests':
        return 'בוצעו יותר מדי ניסיונות בזמן קצר. אנא נסה שוב בעוד מספר דקות.';

      default:
        return 'אירעה שגיאה לא צפויה. אנא נסה שוב מאוחר יותר.';
    }
  }



  SignUp(formData: any): Observable<any> {
    let uid: string = "";
    return from(this.afAuth.createUserWithEmailAndPassword(formData.personal.email, formData.personal.password))
      .pipe(
        catchError((err) => {
          console.log("err in create user: ", err);
          return throwError(() => err);

        }),
        tap((userCredentialData: UserCredential) => uid = userCredentialData.user.uid),
        switchMap((userCredentialData: UserCredential) => from(sendEmailVerification(userCredentialData.user))),
        catchError((err) => {
          console.log("err in send email verify: ", err);
          return throwError(() => err);
        }),
        tap(() => this.isVerfyEmail$.next(true)),
        switchMap(() => {
          const url = `${environment.apiUrl}auth/signup`
          formData.personal.firebaseId = uid;
          return this.http.post(url, formData);

        }),
        catchError((err) => {
          this.afAuth.currentUser.then((user) => {
            user.delete();
          }).catch((err) => {
            console.log("err:", err);
          })
          return throwError(() => err);
        })
      )
  }


  SendVerificationMail(mailAddress?: string, password?: string): Observable<any> {
    return from(this.afAuth.currentUser).pipe(
      switchMap((user) => {
        if (user) {
          // משתמש מחובר – שלח מייל אימות
          return from(user.sendEmailVerification());
        }

        // אם המשתמש לא מחובר אבל יש אימייל וסיסמה – ננסה להתחבר ואז לשלוח מייל
        if (mailAddress && password) {
          return from(this.afAuth.signInWithEmailAndPassword(mailAddress, password)).pipe(
            switchMap((cred) => {
              if (cred.user) {
                return from(cred.user.sendEmailVerification());
              } else {
                return throwError(() => new Error('User not found after login'));
              }
            })
          );
        }

        // אין משתמש ואין פרטי התחברות
        return throwError(() => {
          const err: any = new Error('No user signed in, and no credentials provided');
          err.code = 'auth/user-not-found';
          return err;
        });
      }),
      catchError((err) => {
        console.log("err in send email verify", err);
        return throwError(() => err);
      })
    );
  }




  ForgotPassword(passwordResetEmail: string): Observable<any> {
    return from(this.afAuth.sendPasswordResetEmail(passwordResetEmail));
  }


  /**
   * Whether a Firebase session is currently restored. Firebase's restored state
   * is the single authority — app storage (`userData`, `businesses`) holds
   * cached UI data only and never decides whether the user is signed in.
   *
   * Returns false while restoration is still pending; callers that must not
   * race initialization should `await waitForAuthInit()` first (AuthGuard does).
   */
  get isLoggedIn(): boolean {
    return !!this.authUser();
  }

  /** True only once Firebase has confirmed there is no session. */
  get isDefinitelySignedOut(): boolean {
    return this.authInitialized() && this.authUser() === null;
  }


  updateUser(updatedData: any): Observable<any> {
    const url = `${environment.apiUrl}auth/update-user`;
    return this.http.patch(url, updatedData);
  }

  getChildren(): Observable<any[]> {
    const url = `${environment.apiUrl}auth/children`;
    return this.http.get<any[]>(url);
  }

  updateChildren(children: Array<{ childFName: string; childLName: string; childDate: string }>): Observable<any[]> {
    const url = `${environment.apiUrl}auth/children`;
    return this.http.patch<any[]>(url, { children });
  }

  deleteChild(childIndex: number): Observable<void> {
    const url = `${environment.apiUrl}auth/children/${childIndex}`;
    return this.http.delete<void>(url);
  }


  async signInWithGoogle(): Promise<{ isNewUser: boolean; userData?: any; googleUser: { email: string; displayName: string } }> {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ hl: 'iw' });
    const result = await signInWithPopup(getAuth(), provider);
    return this.completeGoogleSignInForCurrentUser(result.user);
  }

  async completeGoogleSignInForCurrentUser(user = getAuth().currentUser): Promise<{ isNewUser: boolean; userData?: any; googleUser: { email: string; displayName: string } }> {
    if (!user) {
      throw new Error('Google sign-in did not produce an authenticated user');
    }
    const googleUser = {
      email: user.email,
      displayName: user.displayName,
    };
    try {
      // Real login (Google SSO) → freshLogin=true so the post-login sync runs.
      const userData = await firstValueFrom(this.signIn(true));
      return { isNewUser: false, userData, googleUser };
    } catch (err: any) {
      // ONLY treat an explicit 404 (user not found in our DB) as "new user".
      // Any other error (network blip, 500, timeout, auth issue) means "we
      // don't know" — re-throw so the caller surfaces a real error instead of
      // assuming the user is new and deleting their Firebase account.
      if (err?.status === 404) {
        // signInWithPopup() just created this Firebase Auth user, but our DB
        // confirms they were never registered. Remove it now so the email
        // doesn't stay stuck as a ghost account (which later causes
        // "email already in use" when they try to register for real).
        await this.deleteUnregisteredGoogleUser(user as any);
        return { isNewUser: true, googleUser };
      }
      throw err;
    }
  }

  /** Best-effort cleanup for the ghost Firebase user created by
   *  signInWithPopup() when the backend reports the account isn't
   *  registered. Never throws — a freshly-created sign-in is "recent" so
   *  delete() should not need re-authentication, but if it ever fails we log
   *  and let the caller fall through to its existing signOut() + "please
   *  register" handling rather than blocking the user. */
  private async deleteUnregisteredGoogleUser(user: User | null): Promise<void> {
    if (!user) {
      return;
    }
    try {
      await user.delete();
    } catch (deleteErr) {
      console.error('Failed to delete unregistered Google Firebase user:', deleteErr);
    }
  }

}

