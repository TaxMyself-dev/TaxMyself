import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { HTTP_INTERCEPTORS, HttpClient } from '@angular/common/http';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { Subject } from 'rxjs';
import { AuthInterceptor } from './auth.interceptor';
import { TransactionCacheInterceptor } from './transaction-cache.interceptor';
import { AuthService } from '../services/auth.service';
import { ClientPanelService } from '../services/clients-panel.service';
import { NetworkStatusService } from '../services/pwa/network-status.service';
import { SyncStatusService } from '../services/sync-status.service';
import { GenericTableComponent } from '../components/generic-table/generic-table.component';
import { GenericService } from '../services/generic.service';
import { provideRouter } from '@angular/router';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { environment } from 'src/environments/environment';

describe('cached navigation before Firebase token acquisition', () => {
  let http: HttpClient; let controller: HttpTestingController; let token: Subject<string>;
  let business: string | null; let client: string | null;
  const url = environment.apiUrl + 'transactions/get-incomes';
  beforeEach(() => {
    sessionStorage.setItem('tm.authOwnerUid', 'owner'); token = new Subject<string>(); business = 'a'; client = null;
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule], providers: [
      { provide: HTTP_INTERCEPTORS, useClass: TransactionCacheInterceptor, multi: true },
      { provide: HTTP_INTERCEPTORS, useClass: AuthInterceptor, multi: true },
      { provide: AngularFireAuth, useValue: { idToken: token } },
      { provide: AuthService, useValue: { getCurrentAuthUser: () => ({ uid: 'owner' }), getActiveBusinessNumber: () => business } },
      { provide: ClientPanelService, useValue: { getSelectedClientId: () => client } },
      { provide: NetworkStatusService, useValue: {} },
    ] }); http = TestBed.inject(HttpClient); controller = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { controller.verify(); sessionStorage.removeItem('tm.authOwnerUid'); });
  it('returns warm rows immediately when returning to a page without waiting for a token', () => {
    // Explicit headers let the previous implementation warm its downstream cache.
    http.get(url, { headers: { Authorization: 'Bearer first', businessnumber: 'a' } }).subscribe();
    token.next('first'); controller.expectOne(url).flush([{ id: 1 }]);
    const received = jasmine.createSpy(); http.get(url).subscribe(received);
    expect(received).toHaveBeenCalledOnceWith([{ id: 1 }]); controller.expectNone(url);
  });
  it('shows a stale snapshot before token acquisition while refreshing in the background', fakeAsync(() => {
    http.get(url).subscribe(); token.next('first'); controller.expectOne(url).flush([{ id: 1 }]);
    tick(5 * 60_000 + 1); const received: any[] = [];
    http.get(url).subscribe(value => received.push(value));
    expect(received).toEqual([[{ id: 1 }]]); controller.expectNone(url);
    token.next('refreshed'); controller.expectOne(url).flush([{ id: 2 }]);
    expect(received).toEqual([[{ id: 1 }], [{ id: 2 }]]);
  }));
  it('does not dispatch an old-owner read after the actor changes while waiting for a token', () => {
    http.get(url).subscribe();
    spyOn(TestBed.inject(AuthService), 'getCurrentAuthUser').and.returnValue({ uid: 'other-owner' } as any);
    token.next('new-owner-token'); controller.expectNone(url);
  });
  it('preserves an explicitly captured owner context when global business/client selection becomes non-null', () => {
    business = null; client = null; http.get(url).subscribe(); business = 'b'; client = 'client-b'; token.next('first');
    const request = controller.expectOne(url);
    expect(request.request.headers.has('businessnumber')).toBeFalse();
    expect(request.request.headers.has('x-client-user-id')).toBeFalse(); request.flush([]);
  });
  it('keeps concurrent subscriptions to the same request scoped independently', () => {
    const read = http.get(url); client = 'client-a'; read.subscribe();
    business = 'b'; client = 'client-b'; read.subscribe(); token.next('first');
    const requests = controller.match(url); expect(requests.length).toBe(2);
    expect(requests.map(r => r.request.headers.get('businessnumber'))).toEqual(['a', 'b']);
    expect(requests.map(r => r.request.headers.get('x-client-user-id'))).toEqual(['client-a', 'client-b']);
    requests.forEach(r => r.flush([]));
  });
  it('freezes the business and client of a cold read while token acquisition is pending', () => {
    client = 'client-a'; http.get(url).subscribe(); business = 'b'; client = 'client-b'; token.next('first');
    const request = controller.expectOne(url);
    expect(request.request.headers.get('businessnumber')).toBe('a');
    expect(request.request.headers.get('x-client-user-id')).toBe('client-a'); request.flush([]);
  });
});

describe('cashflow cached-row presentation', () => {
  it('keeps opted-in readable rows visible through both table loading and running sync', () => {
    TestBed.configureTestingModule({ imports: [GenericTableComponent, NoopAnimationsModule], providers: [
      provideRouter([]), { provide: GenericService, useValue: { isMobile: () => false } },
    ] });
    const fixture = TestBed.createComponent(GenericTableComponent);
    fixture.componentRef.setInput('preserveRowsDuringSync', true);
    fixture.componentRef.setInput('dataTable', [{ id: 1, name: 'cached' }]);
    fixture.componentRef.setInput('isLoadingState', true); fixture.componentRef.setInput('useSyncState', true);
    fixture.componentRef.setInput('processStatus', 'running');
    expect(fixture.componentInstance.effectiveIsLoading()).toBeFalse();
    fixture.componentRef.setInput('dataTable', []); expect(fixture.componentInstance.effectiveIsLoading()).toBeTrue();
  });
});

describe('navigation sync-status transport recovery', () => {
  it('does not turn a transient status failure into a failed transaction pull', fakeAsync(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    const controller = TestBed.inject(HttpTestingController); const values: any[] = [];
    const subscription = TestBed.inject(SyncStatusService).getSyncStageStream().subscribe(value => values.push(value));
    tick(); controller.expectOne(r => r.url.endsWith('transactions/sync-status')).flush({}, { status: 503, statusText: 'temporary' });
    expect(values[0]?.stageState).toBeNull(); expect(subscription.closed).toBeFalse();
    tick(3000); const request = controller.match(r => r.url.endsWith('transactions/sync-status'));
    expect(request.length).toBe(1);
    request.forEach(r => r.flush({ fullSync: { processStatus: 'completed' }, sourceResults: [] }));
    expect(values[values.length - 1]?.stageState?.processStatus).toBe('completed');
    subscription.unsubscribe(); controller.verify();
  }));
});
