import { signal } from '@angular/core';
import { fakeAsync, tick } from '@angular/core/testing';
import { BehaviorSubject, ReplaySubject, Subject } from 'rxjs';
import { MyAccountPage } from './my-account.page';
import { ModuleName } from '../../shared/access-control';

describe('new home default', () => {
  function setup(role: string[], isDemo: boolean, aiAccess: boolean, represented = false) {
    const page = Object.create(MyAccountPage.prototype) as MyAccountPage;
    Object.assign(page, {
      userData: { firebaseId: 'owner', role, isDemo },
      homeOverride: signal(null),
      isDelegatedClientView: () => represented,
      authService: { isViewingAsClient: () => represented, canAdminOperateViewingDemoUser: () => false },
      accessService: { canAccessModule: (module: ModuleName) => module === ModuleName.AI && aiAccess },
    });
    return page;
  }

  it('uses the new home immediately for admins, demo owners, and AI-entitled regular owners', () => {
    expect(setup(['ADMIN'], false, false).showNewHome()).toBeTrue();
    expect(setup(['REGULAR'], true, false).showNewHome()).toBeTrue();
    expect(setup(['REGULAR'], false, true).showNewHome()).toBeTrue();
  });

  it('keeps the legacy default for regular owners without AI and represented real clients', () => {
    expect(setup(['REGULAR'], false, false).showNewHome()).toBeFalse();
    expect(setup(['REGULAR'], false, true, true).showNewHome()).toBeFalse();
  });

  it('lets an eligible owner choose the old home for the current page', () => {
    const page = setup(['REGULAR'], false, true);
    page.toggleHome();
    expect(page.showNewHome()).toBeFalse();
    page.toggleHome();
    expect(page.showNewHome()).toBeTrue();
  });
});

describe('new home cache check', () => {
  function setup() {
    const page = Object.create(MyAccountPage.prototype);
    const result = new Subject<{ syncing: boolean }>();
    Object.assign(page, {
      directNoticeActive: signal(true), hasOpenBanking: signal(true), showNewHome: signal(true),
      isDelegatedClientView: signal(false), authService: { isViewingAsClient: signal(false) },
      syncStatusService: { syncIfCacheEmpty: jasmine.createSpy().and.returnValue(result) },
      startSyncStatusPolling: jasmine.createSpy(),
    });
    return { page, result };
  }

  it('does not check when hidden, disconnected, on the old home, or representing a client', () => {
    for (const flag of ['directNoticeActive', 'hasOpenBanking', 'showNewHome']) {
      const { page } = setup();
      page[flag].set(false);
      page.checkNewHomeCache();
      expect(page.syncStatusService.syncIfCacheEmpty).not.toHaveBeenCalled();
    }
    const { page } = setup();
    page.isDelegatedClientView.set(true);
    page.checkNewHomeCache();
    expect(page.syncStatusService.syncIfCacheEmpty).not.toHaveBeenCalled();
  });

  for (const syncing of [true, false]) {
    it('uses the server cache decision to resume status polling (' + syncing + ')', () => {
      const { page, result } = setup();
      page.checkNewHomeCache();
      expect(page.syncStatusService.syncIfCacheEmpty).toHaveBeenCalledTimes(1);
      result.next({ syncing });
      expect(page.startSyncStatusPolling).toHaveBeenCalledTimes(syncing ? 1 : 0);
      result.complete();
    });
  }
});

describe('cached dashboard owner-profile refresh', () => {
  function setup() {
    const page = Object.create(MyAccountPage.prototype) as MyAccountPage;
    const profile = new BehaviorSubject<any>(null);
    let represented: string | null = null;
    const auth = { ownerProfileUpdates$: profile.asObservable(), isViewingAsClient: () => represented !== null,
      getCurrentAuthUser: () => ({ uid: 'owner' }), getUserDataFromLocalStorage: () => ({ firebaseId: represented ?? 'owner', hasOpenBanking: false }) };
    Object.assign(page as any, { authService: auth, clientPanelService: { getSelectedClientId: () => represented },
      directNoticeActive: signal(false), directNoticeRefresh: signal(0), destroyRef: { onDestroy: () => () => {} }, hasOpenBanking: signal(true), userData: { firebaseId: 'owner', hasOpenBanking: true } });
    (page as any).observeOwnerProfile();
    return { page, profile, represent: (id: string) => represented = id };
  }
  it('shows the disconnected banner predicate when a delayed authoritative profile arrives without remounting', () => {
    const { page, profile } = setup();
    expect(page.hasOpenBanking()).toBeTrue();
    profile.next({ firebaseId: 'owner', hasOpenBanking: false });
    expect(page.hasOpenBanking()).toBeFalse(); expect(page.isDelegatedClientView()).toBeFalse();
    expect(page.userData.hasOpenBanking).toBeFalse();
  });
  it('does not copy the owner banking state into a represented dashboard', () => {
    const { page, profile, represent } = setup(); represent('client');
    profile.next({ firebaseId: 'owner', hasOpenBanking: false });
    expect(page.hasOpenBanking()).toBeTrue();
  });
  it('ignores another owner and rereads the effective tab profile on Ionic reentry', () => {
    const { page, profile } = setup();
    profile.next({ firebaseId: 'another-owner', hasOpenBanking: false });
    expect(page.hasOpenBanking()).toBeTrue();
    page.ionViewWillEnter(); expect(page.hasOpenBanking()).toBeFalse();
  });
});

describe('dashboard background cache refresh', () => {
  it('keeps loading after an empty cached result until the refresh finishes', () => {
    const page = Object.create(MyAccountPage.prototype) as MyAccountPage;
    const rows = new Subject<any[]>();
    Object.assign(page as any, { transactionService: { getTransToClassify: () => rows }, isLoadingDataTable: signal(false),
      hasOpenBanking: signal(true), transactionRows: new ReplaySubject(1), destroyRef: { onDestroy: () => () => {} } });
    page.getTransToClassify(); expect(page.isLoadingDataTable()).toBeTrue();
    const received: any[] = []; const subscription = page.transToClassify.subscribe(value => received.push(value));
    rows.next([]); expect(page.isLoadingDataTable()).toBeTrue(); expect(received.length).toBe(1);
    rows.next([]); expect(received.length).toBe(1);
    rows.complete(); expect(page.isLoadingDataTable()).toBeFalse(); subscription.unsubscribe();
  });
});

describe('dashboard stable rows during status-triggered refresh', () => {
  it('does not replace the async-pipe source or drop existing rows while the next read is pending', () => {
    const page = Object.create(MyAccountPage.prototype) as MyAccountPage;
    const first = new Subject<any[]>(), next = new Subject<any[]>(); let requests = 0;
    Object.assign(page as any, {
      transactionService: { getTransToClassify: () => ++requests === 1 ? first : next },
      isLoadingDataTable: signal(false), hasOpenBanking: signal(true), transactionRows: new ReplaySubject(1),
      destroyRef: { onDestroy: () => () => {} }, genericService: { addComma: String }, userData: {},
    });
    page.getTransToClassify(); const source = page.transToClassify; const received: any[] = [];
    const subscription = source.subscribe(value => received.push(value));
    first.next([{ id: 1, sum: 10 }]);
    page.getTransToClassify(); expect(page.transToClassify).toBe(source);
    expect(received.length).toBe(1); expect(received[0][0].id).toBe(1);
    first.next([{ id: 99, sum: 10 }]); expect(received.length).toBe(1);
    next.next([{ id: 1, sum: 10 }]); expect(received.length).toBe(1);
    next.next([{ id: 2, sum: 20 }]); expect(received[1][0].id).toBe(2);
    expect(page.isLoadingDataTable()).toBeFalse(); subscription.unsubscribe(); next.complete();
  });
});

describe('dashboard sync loading on entry', () => {
  function setup() {
    const page = Object.create(MyAccountPage.prototype);
    const statuses = new Subject();
    const firstRead = new Subject<any[]>();
    const finalRead = new Subject<any[]>();
    const read = jasmine.createSpy().and.returnValues(firstRead, finalRead);
    Object.assign(page, {
      traceBanking: () => {}, restartPolling$: new Subject<void>(),
      syncStatusService: { getSyncStageStream: () => statuses },
      destroyRef: { onDestroy: () => () => {} }, waitingForSyncStart: signal(false),
      syncProcessStatus: signal(null), syncSourceResults: signal([]), syncRanThisSession: signal(false),
      bankingError: signal(null), feezbackDialogVisible: signal(false), feezbackDialogStatus: signal(null),
      transactionService: { getTransToClassify: read }, isLoadingDataTable: signal(false),
      hasOpenBanking: signal(true), transactionRows: new ReplaySubject(1),
      genericService: { addComma: String }, userData: {},
    });
    page.startSyncStatusPolling(true);
    firstRead.next([]);
    firstRead.complete();
    return { page, statuses, finalRead };
  }

  it('keeps a loading reason from the initial empty response through sync and the final read', fakeAsync(() => {
    const { page, statuses, finalRead } = setup();
    const loading = () => page.waitingForSyncStart() || page.syncProcessStatus() === 'running' || page.isLoadingDataTable();
    expect(loading()).toBeTrue();
    statuses.next({ stageState: { processStatus: 'completed', finishedAt: new Date(0).toISOString() }, sourceResults: [] });
    expect(loading()).toBeTrue();
    statuses.next({ stageState: { processStatus: 'running' }, sourceResults: [] });
    expect(page.waitingForSyncStart()).toBeFalse();
    tick(30_000);
    expect(loading()).toBeTrue();
    statuses.next({ stageState: { processStatus: 'completed' }, sourceResults: [] });
    expect(page.syncProcessStatus()).toBeNull();
    expect(loading()).toBeTrue();
    finalRead.next([{ id: 1, sum: 10 }]);
    finalRead.complete();
    expect(loading()).toBeFalse();
  }));

  it('ends the scheduling indicator after the grace period if no sync is confirmed', fakeAsync(() => {
    const { page, statuses } = setup();
    expect(page.waitingForSyncStart()).toBeTrue();
    tick(10_000);
    expect(page.waitingForSyncStart()).toBeFalse();
    expect(page.isLoadingDataTable()).toBeFalse();
    statuses.complete();
  }));
});

describe('dashboard classification event scope',()=>{
 it('refreshes only for the current owner and unsubscribes on destroy',()=>{
  const page=Object.create(MyAccountPage.prototype) as MyAccountPage,changes=new Subject<string>();let delegated=false;let destroyed:()=>void=()=>{};
  Object.assign(page as any,{transactionService:{classificationsChanged$:changes},authService:{isViewingAsClient:()=>delegated,getCurrentAuthUser:()=>({uid:'owner'})},isDelegatedClientView:()=>delegated,destroyRef:{onDestroy:(fn:()=>void)=>{destroyed=fn;return ()=>{};}}});
  const refresh=spyOn(page,'getTransToClassify');(page as any).observeClassificationChanges();
  changes.next('other');expect(refresh).not.toHaveBeenCalled();changes.next('owner');expect(refresh).toHaveBeenCalledTimes(1);
  delegated=true;changes.next('owner');expect(refresh).toHaveBeenCalledTimes(1);delegated=false;destroyed();changes.next('owner');expect(refresh).toHaveBeenCalledTimes(1);
 });
});
