import { Injectable } from '@angular/core';
import { HttpInterceptor, HttpRequest, HttpHandler } from '@angular/common/http';
import { catchError, switchMap, take, timeout } from 'rxjs/operators';
import { EMPTY, throwError, TimeoutError } from 'rxjs';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { AuthService } from '../services/auth.service';
import { ClientPanelService } from '../services/clients-panel.service';
import { AuthUnavailableError } from '../shared/errors/auth-unavailable.error';
import { NetworkStatusService } from '../services/pwa/network-status.service';
import { TRANSACTION_REQUEST_IDENTITY } from '../shared/auth/transaction-request-identity';
import { OWNER_PROFILE_REQUEST } from '../shared/auth/owner-profile-request';

/**
 * How long to wait for Firebase to hand us an ID token before giving up.
 *
 * This bounds *token acquisition only* — never the request itself, so
 * long-running sync/import/upload calls keep an unlimited response time.
 *
 * Offline, the SDK retries a token refresh against securetoken.googleapis.com
 * and `idToken` may not emit for a long time. Without this bound every request
 * hung before `next.handle()` was ever called, which is what stalled the guards
 * and left the router on a blank screen.
 */
const TOKEN_WAIT_MS = 10_000;

/**
 * HTTP header values must be ISO-8859-1 — `XMLHttpRequest.setRequestHeader`
 * throws synchronously otherwise, which (for `businessnumber`, sourced from
 * free-text business data) has taken down the whole request pipeline for a
 * session when a business record held non-Latin1 text in that field. Header
 * values are gated through this before being attached.
 */
const isHeaderSafe = (value: string): boolean => /^[\x20-\x7E]*$/.test(value);

@Injectable()
export class AuthInterceptor implements HttpInterceptor {

  constructor(
    private afAuth: AngularFireAuth,
    private authService: AuthService,
    private clientPanelService: ClientPanelService,
    private network: NetworkStatusService,
  ) {}

  intercept(req: HttpRequest<any>, next: HttpHandler) {
    return this.afAuth.idToken.pipe(
      take(1),
      timeout(TOKEN_WAIT_MS),
      catchError((err) => {
        if (err instanceof TimeoutError) {
          // Stop here rather than retrying or downgrading to an anonymous
          // request: sending a protected call without a token would come back
          // as a 401 and be indistinguishable from a real credential failure.
          // A typed, status-less error keeps AuthErrorInterceptor from
          // treating this as a rejected session.
          //
          // This failure happens BEFORE next.handle(), so AuthErrorInterceptor
          // (which is downstream) never observes it — report the connectivity
          // classification here so it is not lost. The service decides between
          // OFFLINE and a backend probe; it never logs the user out.
          console.warn(`[AuthInterceptor] no ID token within ${TOKEN_WAIT_MS}ms — aborting locally:`, req.url);
          this.network.reportAuthUnavailable();
          return throwError(() => new AuthUnavailableError(req.url));
        }
        return throwError(() => err);
      }),
      switchMap(token => {
        // Reaching here means Firebase resolved. A null token is a genuine
        // "no session" (public endpoints, login/signup) — unchanged behavior.
        const ownerProfile = req.context.get(OWNER_PROFILE_REQUEST);
        const identity = req.context.get(TRANSACTION_REQUEST_IDENTITY);
        if (identity && this.authService.getCurrentAuthUser()?.uid !== identity.owner) return EMPTY;
        const businessNumber = ownerProfile ? null : identity ? identity.businessNumber : this.authService.getActiveBusinessNumber();
        const clientId = ownerProfile ? null : identity ? identity.clientId : this.clientPanelService.getSelectedClientId();
        if (!token && !businessNumber && !clientId) {
          return next.handle(req);
        }

        const headers: Record<string, string> = {};
        if (token && !req.headers.has('Authorization')) {
          headers['Authorization'] = `Bearer ${token}`;
        }
        if (businessNumber && !req.headers.has('businessnumber')) {
          if (isHeaderSafe(businessNumber)) {
            headers['businessnumber'] = businessNumber;
          } else {
            // Drop rather than throw — a bad businessNumber (free text landing
            // in what should be a numeric field) must not silently break every
            // request for the rest of the session (see AuthService.loadViewAsUserData()).
            console.warn('[AuthInterceptor] dropping non-header-safe businessnumber value');
          }
        }
        /** כשהרואה חשבון צופה בלקוח – כל הבקשות עם מזהה הלקוח כדי להציג את נתוניו */
        // A page that acts on one specific client row (without globally
        // entering that client's account) may provide its own explicit
        // x-client-user-id. Preserve it instead of replacing it with any
        // stale/global impersonation context.
        if (clientId && !req.headers.has('x-client-user-id')) {
          headers['x-client-user-id'] = clientId;
        }

        return next.handle(
          req.clone({
            setHeaders: headers
          })
        );
      })
    );
  }
}
