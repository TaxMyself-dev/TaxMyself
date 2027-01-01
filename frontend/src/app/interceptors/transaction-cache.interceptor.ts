import { Injectable, Injector } from '@angular/core';
import { HttpContext, HttpEvent, HttpHandler, HttpInterceptor, HttpRequest, HttpResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { finalize, shareReplay, tap } from 'rxjs/operators';
import { environment } from 'src/environments/environment';
import { TransactionCacheService } from '../services/transaction-cache.service';
import { AuthService } from '../services/auth.service';
import { ClientPanelService } from '../services/clients-panel.service';
import { OWNER_PROFILE_REQUEST } from '../shared/auth/owner-profile-request';
import { TRANSACTION_REQUEST_IDENTITY } from '../shared/auth/transaction-request-identity';

/** Warm reads precede Firebase token acquisition; misses still use the full auth/error chain. */
@Injectable()
export class TransactionCacheInterceptor implements HttpInterceptor {
  private readonly inFlight = new Map<string, Observable<HttpEvent<unknown>>>();

  constructor(private cache: TransactionCacheService, private injector: Injector) {}

  intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    if (!req.url.startsWith(environment.apiUrl)) return next.handle(req);
    const path = req.url.slice(environment.apiUrl.length).split('?')[0];
    const cacheRead = req.method === 'GET' && ['transactions/get-incomes', 'transactions/get-expenses', 'transactions/get-trans-to-classify'].includes(path);
    const syncRead = req.method === 'GET' && path === 'transactions/sync-status';
    const write = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method);
    const mutation = path !== 'transactions/sync-if-cache-empty' && write &&
      /^(transactions|expenses|reports|demo-data|feezback|business|documents|home-beta)(\/|$)/.test(path);
    if (!cacheRead && !syncRead && !mutation) return next.handle(req);

    // Resolve lazily only for financial requests, avoiding AuthService/HttpClient construction cycles.
    const owner = sessionStorage.getItem('tm.authOwnerUid');
    if (!owner) return next.handle(req);
    const auth = this.injector.get(AuthService);
    if (auth.getCurrentAuthUser()?.uid !== owner) return next.handle(req);
    const ownerProfile = req.context.get(OWNER_PROFILE_REQUEST);
    const identity = {
      owner,
      clientId: req.headers.get('x-client-user-id') ?? (ownerProfile ? null : this.injector.get(ClientPanelService).getSelectedClientId()),
      businessNumber: req.headers.get('businessnumber') ?? (ownerProfile ? null : auth.getActiveBusinessNumber()),
    };
    const scope = JSON.stringify([identity.owner, identity.clientId, identity.businessNumber]);
    // HttpContext is mutable: copy it so concurrent subscriptions cannot rewrite each other's identity.
    const context = new HttpContext();
    for (const key of req.context.keys()) context.set(key, req.context.get(key));
    context.set(TRANSACTION_REQUEST_IDENTITY, identity);
    const scopedRequest = req.clone({ context });

    if (cacheRead) {
      const params = req.params.keys().sort().map(key => [key, req.params.getAll(key)]);
      return this.cache.read(scope, JSON.stringify([req.url, params]), () => next.handle(scopedRequest));
    }
    if (syncRead) {
      const pending = this.inFlight.get(scope);
      if (pending) return pending;
      const poll = next.handle(scopedRequest).pipe(
        tap(event => {
          if (event instanceof HttpResponse) this.cache.observeSync(scope, (event.body as any)?.fullSync);
        }),
        finalize(() => this.inFlight.delete(scope)),
        shareReplay({bufferSize: 1, refCount: true}),
      );
      this.inFlight.set(scope, poll);
      return poll;
    }
    return next.handle(scopedRequest).pipe(tap(event => {
      if (!(event instanceof HttpResponse)) return;
      if (mutation) this.cache.invalidate(scope);
    }));
  }
}
