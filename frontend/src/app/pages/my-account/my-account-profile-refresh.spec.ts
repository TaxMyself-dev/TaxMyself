import { convertToParamMap } from '@angular/router';
import { signal } from '@angular/core';
import { fakeAsync, tick } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { MyAccountPage } from './my-account.page';
import { ModuleName } from '../../shared/access-control';

describe('home overview permissions', () => {
  function setup(role: string[], isDemo: boolean, aiAccess: boolean, represented = false) {
    const page = Object.create(MyAccountPage.prototype) as MyAccountPage;
    Object.assign(page, {
      userData: { firebaseId: 'owner', role, isDemo },
      isDelegatedClientView: () => represented,
      authService: { isViewingAsClient: () => represented, canAdminOperateViewingDemoUser: () => false },
      accessService: { canAccessModule: (module: ModuleName) => module === ModuleName.AI && aiAccess },
    });
    return page;
  }

  it('allows overview reads for admins, demo owners, and AI-entitled regular owners', () => {
    expect(setup(['ADMIN'], false, false).canReadHomeOverview()).toBeTrue();
    expect(setup(['REGULAR'], true, false).canReadHomeOverview()).toBeTrue();
    expect(setup(['REGULAR'], false, true).canReadHomeOverview()).toBeTrue();
  });

  it('blocks overview reads for regular owners without AI and represented real clients', () => {
    expect(setup(['REGULAR'], false, false).canReadHomeOverview()).toBeFalse();
    expect(setup(['REGULAR'], false, true, true).canReadHomeOverview()).toBeFalse();
  });
});

describe('new home cache check', () => {
  function setup() {
    const page = Object.create(MyAccountPage.prototype);
    const result = new Subject<{ syncing: boolean }>();
    Object.assign(page, {
      directNoticeActive: signal(true), hasOpenBanking: signal(true), canReadHomeOverview: signal(true),
      isDelegatedClientView: signal(false), authService: { isViewingAsClient: signal(false) },
      syncStatusService: { syncIfCacheEmpty: jasmine.createSpy().and.returnValue(result) },
      syncProcessStatus: signal(null), startSyncStatusPolling: jasmine.createSpy(),
    });
    return { page, result };
  }

  it('does not check when hidden, disconnected, without overview access, or representing a client', () => {
    for (const flag of ['directNoticeActive', 'hasOpenBanking', 'canReadHomeOverview']) {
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

describe('dashboard after document matching', () => {
  function setup() {
    const page = Object.create(MyAccountPage.prototype);
    const route = (businessNumber: string) => convertToParamMap({ onboarding: 'documents', businessNumber });
    const params = new BehaviorSubject(route('123'));
    const updates = new Subject<any>();
    const requests: Subject<any>[] = [];
    let uid = 'owner';
    const cached = { firebaseId: uid, hasOpenBanking: false };
    const authService = {
      ownerProfileUpdates$: updates, isViewingAsClient: () => false,
      getCurrentAuthUser: () => ({ uid }), getUserDataFromLocalStorage: () => cached,
      refreshOwnerProfile: () => {
        const response = new Subject<any>();
        requests.push(response);
        return response;
      },
    };
    Object.assign(page, {
      authService, route: { queryParamMap: params, snapshot: { get queryParamMap() { return params.value; } } },
      clientPanelService: { getSelectedClientId: () => null }, userData: cached,
      directNoticeActive: signal(true), directNoticeRefresh: signal(0), destroyRef: { onDestroy: () => () => {} },
      setupCheck: signal('idle'), hasOpenBanking: signal(false),
    });
    page.observeOwnerProfile();
    page.watchSetupReturn();
    return { page, requests, updates, params, route, switchOwner: () => { uid = 'second'; } };
  }

  it('gates a cached disconnected invitation until a verified profile, then honors disconnection', () => {
    const { page, requests, updates } = setup();
    expect(page.setupCheck()).toBe('loading');
    expect(page.hasOpenBanking()).toBeFalse();
    updates.next({ firebaseId: 'unrelated', hasOpenBanking: false });
    expect(page.setupCheck()).toBe('loading');
    updates.next({ firebaseId: 'owner', hasOpenBanking: true });
    requests[0].next(null);
    expect(page.setupCheck()).toBe('idle');
    expect(page.hasOpenBanking()).toBeTrue();
    updates.next({ firebaseId: 'owner', hasOpenBanking: false });
    expect(page.hasOpenBanking()).toBeFalse();
  });

  it('handles unavailable profile, retry, a verified disconnected owner and cached reentry', () => {
    const { page, requests, updates } = setup();
    requests[0].next(null);
    expect(page.setupCheck()).toBe('failed');
    page.checkSetupProfile();
    expect(page.setupCheck()).toBe('loading');
    updates.next({ firebaseId: 'owner', hasOpenBanking: false });
    expect(page.setupCheck()).toBe('idle');
    expect(page.hasOpenBanking()).toBeFalse();
    page.ionViewWillLeave();
    expect(requests[1].observed).toBeFalse();
    page.ionViewWillEnter();
    expect(page.setupCheck()).toBe('loading');
    expect(requests.length).toBe(3);
  });

  it('drops old requests on business, owner and route changes', () => {
    const { page, requests, updates, params, route, switchOwner } = setup();
    params.next(route('456'));
    expect(requests[0].observed).toBeFalse();
    requests[0].next(null);
    expect(page.setupCheck()).toBe('loading');
    switchOwner();
    updates.next({ firebaseId: 'second', hasOpenBanking: true });
    updates.next({ firebaseId: 'owner', hasOpenBanking: false });
    requests[1].next(null);
    expect(page.setupCheck()).toBe('idle');
    expect(page.hasOpenBanking()).toBeTrue();
    params.next(route('789'));
    params.next(convertToParamMap({}));
    expect(requests[2].observed).toBeFalse();
    expect(page.setupCheck()).toBe('idle');
  });
});

describe('cached dashboard owner-profile refresh', () => {
  function setup(initial: any = null) {
    const page = Object.create(MyAccountPage.prototype) as MyAccountPage;
    const profile = new BehaviorSubject<any>(initial);
    let represented: string | null = null;
    const auth = { ownerProfileUpdates$: profile.asObservable(), isViewingAsClient: () => represented !== null,
      getCurrentAuthUser: () => ({ uid: 'owner' }), getUserDataFromLocalStorage: () => ({ firebaseId: represented ?? 'owner', hasOpenBanking: false }) };
    Object.assign(page as any, { authService: auth, route: { snapshot: { queryParamMap: convertToParamMap({}) } },
      setupCheck: signal('idle'), clientPanelService: { getSelectedClientId: () => represented },
      directNoticeActive: signal(false), directNoticeRefresh: signal(0), destroyRef: { onDestroy: () => () => {} }, hasOpenBanking: signal(true), userData: { firebaseId: 'owner', hasOpenBanking: true } });
    const refresh = spyOn(page, 'refreshOverview');
    (page as any).observeOwnerProfile();
    return { page, profile, refresh, represent: (id: string) => represented = id };
  }
  it('uses the replayed profile for entry without evicting warm rows, then refreshes on a real update', () => {
    const { page, profile, refresh } = setup({ firebaseId: 'owner', hasOpenBanking: false });
    expect(page.hasOpenBanking()).toBeFalse();
    expect(refresh).not.toHaveBeenCalled();
    profile.next({firebaseId:'owner', hasOpenBanking:true});
    expect(page.hasOpenBanking()).toBeTrue();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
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

describe('dashboard sync loading on entry', () => {
  function setup() {
    const page = Object.create(MyAccountPage.prototype);
    const statuses = new Subject();
    const read = jasmine.createSpy();
    Object.assign(page, {
      traceBanking: () => {}, restartPolling$: new Subject<void>(),
      syncStatusService: { getSyncStageStream: () => statuses },
      destroyRef: { onDestroy: () => () => {} }, waitingForSyncStart: signal(false),
      syncProcessStatus: signal(null), syncSourceResults: signal([]), syncRanThisSession: signal(false),
      bankingError: signal(null), feezbackDialogVisible: signal(false), feezbackDialogStatus: signal(null),
      transactionService: { getTransToClassify: read }, isLoadingDataTable: signal(false),
      hasOpenBanking: signal(true), betaRefresh: signal(0),
      genericService: { addComma: String }, userData: {},
    });
    page.startSyncStatusPolling(true);
    return { page, statuses, read };
  }

  it('waits through scheduling and refreshes the overview once without fetching legacy rows', fakeAsync(() => {
    const { page, statuses, read } = setup();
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
    expect(page.betaRefresh()).toBe(1);
    expect(read).not.toHaveBeenCalled();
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
  const refresh=spyOn(page,'refreshOverview');(page as any).observeClassificationChanges();
  changes.next('other');expect(refresh).not.toHaveBeenCalled();changes.next('owner');expect(refresh).toHaveBeenCalledTimes(1);
  delegated=true;changes.next('owner');expect(refresh).toHaveBeenCalledTimes(1);delegated=false;destroyed();changes.next('owner');expect(refresh).toHaveBeenCalledTimes(1);
 });
});
