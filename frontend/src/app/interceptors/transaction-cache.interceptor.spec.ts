import { IdentitySessionStorageService } from '../shared/auth/identity-session-storage.service';
import { ClientPanelService } from '../services/clients-panel.service';
import { AuthService } from '../services/auth.service';
import { LoadingController } from '@ionic/angular';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { HTTP_INTERCEPTORS, HttpClient, HttpHeaders, HttpResponse } from '@angular/common/http';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { Subject, combineLatest, of, throwError } from 'rxjs';
import { TransactionCacheService } from '../services/transaction-cache.service';
import { TransactionCacheInterceptor } from './transaction-cache.interceptor';
import { environment } from 'src/environments/environment';

describe('TransactionCacheService', () => {
  let cache: TransactionCacheService;
  const scope = JSON.stringify(['owner', 'client', 'business']);
  beforeEach(() => cache = new TransactionCacheService());
  it('shares concurrent requests, caches empty arrays and isolates caller mutations', () => {
    const pending = new Subject<HttpResponse<any>>();
    const load = jasmine.createSpy().and.returnValue(pending);
    const values: any[] = [];
    cache.read(scope, 'query', load).subscribe(v => values.push(v));
    cache.read(scope, 'query', load).subscribe(v => values.push(v));
    expect(load).toHaveBeenCalledTimes(1);
    pending.next(new HttpResponse({ body: [] })); pending.complete();
    values[0].body.push('changed');
    expect(values[1].body).toEqual([]);
    cache.read(scope, 'query', load).subscribe(v => expect((v as HttpResponse<any>).body).toEqual([]));
    expect(load).toHaveBeenCalledTimes(1);
  });
  it('shows stale data immediately and performs just one shared refresh after five minutes', fakeAsync(() => {
    cache.read(scope, 'q', () => of(new HttpResponse({ body: ['old'] }))).subscribe();
    tick(cache.ttl + 1);
    const pending = new Subject<HttpResponse<any>>();
    const load = jasmine.createSpy().and.returnValue(pending);
    const a: any[] = [], b: any[] = [];
    cache.read(scope, 'q', load).subscribe(v => a.push((v as HttpResponse<any>).body));
    cache.read(scope, 'q', load).subscribe(v => b.push((v as HttpResponse<any>).body));
    expect(a).toEqual([['old']]); expect(load).toHaveBeenCalledTimes(1);
    pending.next(new HttpResponse({ body: ['new'] })); pending.complete();
    expect(a).toEqual([['old'], ['new']]); expect(b).toEqual(a);
  }));
  it('retains stale data on refresh failure and retries later', fakeAsync(() => {
    cache.read(scope, 'q', () => of(new HttpResponse({ body: ['old'] }))).subscribe();
    tick(cache.ttl + 1);
    const values: any[] = [];
    cache.read(scope, 'q', () => throwError(() => new Error('offline'))).subscribe(v => values.push(v));
    expect(values.length).toBe(1);
    const load = jasmine.createSpy().and.returnValue(of(new HttpResponse({ body: ['new'] })));
    cache.read(scope, 'q', load).subscribe(); expect(load).toHaveBeenCalledTimes(1);
  }));
  it('updates a stale cashflow table while the other table is a fresh cache hit', fakeAsync(() => {
    cache.read(scope, 'income', () => of(new HttpResponse({ body: ['income-old'] }))).subscribe();
    tick(cache.ttl + 1);
    cache.read(scope, 'expense', () => of(new HttpResponse({ body: ['expense-fresh'] }))).subscribe();
    const pending = new Subject<HttpResponse<any>>(); const values: any[] = [];
    combineLatest([
      cache.read(scope, 'income', () => pending),
      cache.read(scope, 'expense', () => { throw new Error('should use cache'); }),
    ]).subscribe(pair => values.push(pair.map(v => (v as HttpResponse<any>).body)));
    pending.next(new HttpResponse({ body: ['income-new'] })); pending.complete();
    expect(values).toEqual([[['income-old'], ['expense-fresh']], [['income-new'], ['expense-fresh']]]);
  }));
  it('propagates authorization errors during background refresh instead of masking revoked access', fakeAsync(() => {
    cache.read(scope, 'q', () => of(new HttpResponse({ body: [] }))).subscribe(); tick(cache.ttl + 1);
    const denied = { status: 403 }; const error = jasmine.createSpy();
    cache.read(scope, 'q', () => throwError(() => denied)).subscribe({ error });
    expect(error).toHaveBeenCalledWith(denied);
    const load = jasmine.createSpy().and.returnValue(of(new HttpResponse({ body: [] })));
    cache.read(scope, 'q', load).subscribe(); expect(load).toHaveBeenCalledTimes(1);
  }));
  it('does not cache initial errors', () => {
    cache.read(scope, 'q', () => throwError(() => new Error('error'))).subscribe({ error: () => {} });
    const load = jasmine.createSpy().and.returnValue(of(new HttpResponse({ body: [] })));
    cache.read(scope, 'q', load).subscribe(); expect(load).toHaveBeenCalledTimes(1);
  });
  it('cancels late results on invalidation and clears all businesses for the affected identity only', () => {
    const pending = new Subject<HttpResponse<any>>(); const received = jasmine.createSpy();
    cache.read(scope, 'q', () => pending).subscribe(received);
    const otherBusiness = JSON.stringify(['owner', 'client', 'other']);
    const otherClient = JSON.stringify(['owner', 'other-client', 'business']);
    cache.read(otherBusiness, 'q', () => of(new HttpResponse({ body: ['old'] }))).subscribe();
    cache.read(otherClient, 'q', () => of(new HttpResponse({ body: ['other'] }))).subscribe();
    cache.invalidate(scope); pending.next(new HttpResponse({ body: ['late'] }));
    expect(received).not.toHaveBeenCalled();
    const load = jasmine.createSpy().and.returnValue(of(new HttpResponse({ body: [] })));
    cache.read(otherClient, 'q', load).subscribe(); expect(load).not.toHaveBeenCalled();
    cache.read(otherBusiness, 'q', load).subscribe(); expect(load).toHaveBeenCalledTimes(1);
  });
  it('ignores a repeated old terminal sync but invalidates on a new run or running-to-terminal transition', () => {
    const terminal = { processStatus: 'completed', runId: 'old', finishedAt: 'yesterday' };
    cache.observeSync(scope, terminal);
    cache.read(scope, 'q', () => of(new HttpResponse({ body: [] }))).subscribe();
    const load = jasmine.createSpy().and.returnValue(of(new HttpResponse({ body: [] })));
    cache.observeSync(scope, terminal); cache.read(scope, 'q', load).subscribe(); expect(load).not.toHaveBeenCalled();
    cache.observeSync(scope, { ...terminal, runId: 'new' });
    cache.read(scope, 'q', load).subscribe(); expect(load).toHaveBeenCalledTimes(1);
    cache.observeSync(scope, { ...terminal, runId: 'new', processStatus: 'running' });
    cache.observeSync(scope, { ...terminal, runId: 'new' });
    cache.read(scope, 'q', load).subscribe(); expect(load).toHaveBeenCalledTimes(2);
  });
  it('clears pending responses and cached snapshots at the identity lifecycle boundary', () => {
    const pending = new Subject<HttpResponse<any>>(); const received = jasmine.createSpy();
    cache.read(scope, 'q', () => pending).subscribe(received); cache.clear();
    pending.next(new HttpResponse({ body: ['private'] })); expect(received).not.toHaveBeenCalled();
    const load = jasmine.createSpy().and.returnValue(of(new HttpResponse({ body: [] })));
    cache.read(scope, 'q', load).subscribe(); expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('TransactionCacheInterceptor', () => {
  let http: HttpClient; let controller: HttpTestingController;
  const headers = new HttpHeaders({ Authorization: 'Bearer test', businessnumber: 'business' });
  const url = environment.apiUrl + 'transactions/get-incomes';
  let saved: string | null;
  beforeEach(() => {
    saved = sessionStorage.getItem('tm.authOwnerUid'); sessionStorage.setItem('tm.authOwnerUid', 'owner');
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule], providers: [
      { provide: AuthService, useValue: { getCurrentAuthUser: () => ({ uid: sessionStorage.getItem('tm.authOwnerUid') }), getActiveBusinessNumber: () => 'business' } },
      { provide: ClientPanelService, useValue: { getSelectedClientId: () => null } },
      { provide: HTTP_INTERCEPTORS, useClass: TransactionCacheInterceptor, multi: true },
    ] });
    http = TestBed.inject(HttpClient); controller = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { controller.verify(); saved === null ? sessionStorage.removeItem('tm.authOwnerUid') : sessionStorage.setItem('tm.authOwnerUid', saved); });
  it('coalesces the entry and completed-status reload used by both pages', () => {
    for (const endpoint of ['get-incomes', 'get-expenses', 'get-trans-to-classify']) {
      const entryUrl = environment.apiUrl + 'transactions/' + endpoint;
      http.get(entryUrl, { headers }).subscribe(); http.get(entryUrl, { headers }).subscribe();
      controller.expectOne(entryUrl).flush([]);
      http.get(entryUrl, { headers }).subscribe(); controller.expectNone(entryUrl);
    }
  });
  it('isolates owner, represented client, business, filter and endpoint', () => {
    http.get(url, { headers }).subscribe(); controller.expectOne(url).flush(['owner']);
    for (const variant of [headers.set('x-client-user-id', 'a'), headers.set('x-client-user-id', 'b'), headers.set('businessnumber', 'other')]) {
      http.get(url, { headers: variant }).subscribe(); controller.expectOne(url).flush([]);
    }
    sessionStorage.setItem('tm.authOwnerUid', 'other-owner');
    http.get(url, { headers }).subscribe(); controller.expectOne(url).flush([]);
    http.get(url, { headers, params: { startDate: '2026-01-01' } }).subscribe(); controller.expectOne(r => r.params.has('startDate')).flush([]);
    http.get(environment.apiUrl + 'transactions/get-expenses', { headers }).subscribe(); controller.expectOne(environment.apiUrl + 'transactions/get-expenses').flush([]);
  });
  it('invalidates after successful classification and preserves cache after failed mutations', () => {
    http.get(url, { headers }).subscribe(); controller.expectOne(url).flush([]);
    const mutation = environment.apiUrl + 'transactions/classify-trans';
    http.post(mutation, {}, { headers }).subscribe({ error: () => {} }); controller.expectOne(mutation).flush({}, { status: 500, statusText: 'failure' });
    http.get(url, { headers }).subscribe(); controller.expectNone(url);
    http.post(mutation, {}, { headers }).subscribe(); controller.expectOne(mutation).flush({});
    http.get(url, { headers }).subscribe(); controller.expectOne(url).flush([]);
  });
  it('shares overlapping bank polls only inside one identity and releases them after completion', () => {
    const status = environment.apiUrl + 'transactions/sync-status';
    const replies = jasmine.createSpy();
    http.get(status, { headers }).subscribe(replies);
    http.get(status, { headers }).subscribe(replies);
    const first = controller.expectOne(status);
    http.get(status, { headers: headers.set('x-client-user-id','client') }).subscribe();
    controller.expectOne(status).flush({});
    first.flush({});
    expect(replies).toHaveBeenCalledTimes(2);
    http.get(status, { headers }).subscribe();
    controller.expectOne(status).flush({});
  });
  it('refreshes after a new terminal sync, but not for an old completed run on entry', () => {
    const syncUrl = environment.apiUrl + 'transactions/sync-status';
    const status = (runId: string) => {
      http.get(syncUrl, { headers }).subscribe();
      controller.expectOne(syncUrl).flush({ fullSync: { processStatus: 'completed', runId, finishedAt: runId } });
    };
    http.get(url, { headers }).subscribe(); controller.expectOne(url).flush(['cached']);
    status('old'); http.get(url, { headers }).subscribe(); controller.expectNone(url);
    status('old'); http.get(url, { headers }).subscribe(); controller.expectNone(url);
    status('new'); http.get(url, { headers }).subscribe(); controller.expectOne(url).flush(['updated']);
  });
  it('never caches unrelated GETs or unauthenticated transaction requests', () => {
    for (let i = 0; i < 2; i++) {
      sessionStorage.removeItem('tm.authOwnerUid');
      http.get(url).subscribe(); controller.expectOne(url).flush([]);
      sessionStorage.setItem('tm.authOwnerUid', 'owner');
      http.get(environment.apiUrl + 'billing/me', { headers }).subscribe(); controller.expectOne(environment.apiUrl + 'billing/me').flush({});
    }
  });
});

describe('transaction cache identity lifecycle', () => {
  let cache: TransactionCacheService;
  const scope = JSON.stringify(['owner', null, 'business']);
  beforeEach(() => { cache = new TransactionCacheService(); });
  afterEach(() => { sessionStorage.clear(); });
  it('clears on logout and owner replacement, while preserving cache on repeated auth-state emissions', () => {
    const identity = new IdentitySessionStorageService(cache);
    identity.setAuthenticatedUid('owner');
    const reset = spyOn(cache, 'clear').and.callThrough();
    identity.setAuthenticatedUid('owner'); expect(reset).not.toHaveBeenCalled();
    identity.setAuthenticatedUid('another-owner'); expect(reset).toHaveBeenCalledTimes(1);
    identity.clearIdentityCache(); expect(reset).toHaveBeenCalledTimes(2);
  });
  it('clears when the authoritative banking permission changes', () => {
    const identity = new IdentitySessionStorageService(cache); identity.setAuthenticatedUid('owner');
    identity.setUserData({ firebaseId: 'owner', hasOpenBanking: true } as any);
    const reset = spyOn(cache, 'clear').and.callThrough();
    identity.setUserData({ firebaseId: 'owner', hasOpenBanking: false } as any);
    expect(reset).toHaveBeenCalledTimes(1);
  });
  it('cancels old-client reads before announcing client selection and exit', () => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule], providers: [
      { provide: TransactionCacheService, useValue: cache }, { provide: LoadingController, useValue: {} },
      { provide: AuthService, useValue: {} },
    ] });
    const clients = TestBed.inject(ClientPanelService);
    const pending = new Subject<HttpResponse<any>>(); const received = jasmine.createSpy();
    cache.read(scope, 'q', () => pending).subscribe(received);
    clients.setSelectedClient('a', 'Client A'); pending.next(new HttpResponse({ body: ['owner-private'] }));
    expect(received).not.toHaveBeenCalled();
    const reset = spyOn(cache, 'clear').and.callThrough();
    clients.setSelectedClientId('b'); clients.clearSelectedClient(); expect(reset).toHaveBeenCalledTimes(2);
  });
});
