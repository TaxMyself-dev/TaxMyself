import { Injectable } from '@angular/core';
import { HttpEvent, HttpHandler, HttpInterceptor, HttpRequest, HttpResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { environment } from 'src/environments/environment';
import { TransactionCacheService } from '../services/transaction-cache.service';

/** Registered after AuthInterceptor: scope uses the actual outgoing identity headers. */
@Injectable()
export class TransactionCacheInterceptor implements HttpInterceptor {
  constructor(private cache: TransactionCacheService) {}

  intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    if (!req.url.startsWith(environment.apiUrl)) return next.handle(req);
    const owner = sessionStorage.getItem('tm.authOwnerUid');
    if (!owner || !req.headers.has('Authorization')) return next.handle(req);
    const scope = JSON.stringify([owner, req.headers.get('x-client-user-id'), req.headers.get('businessnumber')]);
    const path = req.url.slice(environment.apiUrl.length).split('?')[0];
    if (req.method === 'GET' && ['transactions/get-incomes', 'transactions/get-expenses', 'transactions/get-trans-to-classify'].includes(path)) {
      const params = req.params.keys().sort().map(key => [key, req.params.getAll(key)]);
      return this.cache.read(scope, JSON.stringify([req.url, params]), () => next.handle(req));
    }
    return next.handle(req).pipe(tap(event => {
      if (!(event instanceof HttpResponse)) return;
      if (req.method === 'GET' && path === 'transactions/sync-status') {
        this.cache.observeSync(scope, (event.body as any)?.fullSync);
      } else if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) &&
        /^(transactions|expenses|reports|demo-data|feezback|business|documents)(\/|$)/.test(path)) {
        this.cache.invalidate(scope);
      }
    }));
  }
}
