import { signal } from '@angular/core';
import { BehaviorSubject, ReplaySubject, Subject } from 'rxjs';
import { MyAccountPage } from './my-account.page';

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
  it('shows the first cached result without waiting for the refresh to complete', () => {
    const page = Object.create(MyAccountPage.prototype) as MyAccountPage;
    const rows = new Subject<any[]>();
    Object.assign(page as any, { transactionService: { getTransToClassify: () => rows }, isLoadingDataTable: signal(false), transactionSnapshotReady: signal(false),
      hasOpenBanking: signal(true), transactionRows: new ReplaySubject(1), destroyRef: { onDestroy: () => () => {} } });
    page.getTransToClassify(); expect(page.isLoadingDataTable()).toBeTrue();
    const received: any[] = []; const subscription = page.transToClassify.subscribe(value => received.push(value));
    rows.next([]); expect(page.isLoadingDataTable()).toBeFalse(); expect(received.length).toBe(1);
    rows.next([]); expect(received.length).toBe(1); expect(page.transactionSnapshotReady()).toBeTrue(); subscription.unsubscribe();
  });
});

describe('dashboard stable rows during status-triggered refresh', () => {
  it('does not replace the async-pipe source or drop existing rows while the next read is pending', () => {
    const page = Object.create(MyAccountPage.prototype) as MyAccountPage;
    const first = new Subject<any[]>(), next = new Subject<any[]>(); let requests = 0;
    Object.assign(page as any, {
      transactionService: { getTransToClassify: () => ++requests === 1 ? first : next },
      isLoadingDataTable: signal(false), transactionSnapshotReady: signal(false), hasOpenBanking: signal(true), transactionRows: new ReplaySubject(1),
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

describe('dashboard classification event scope',()=>{
 it('refreshes only for the current owner and unsubscribes on destroy',()=>{
  const page=Object.create(MyAccountPage.prototype) as MyAccountPage,changes=new Subject<string>();let delegated=false;let destroyed:()=>void=()=>{};
  Object.assign(page as any,{transactionService:{classificationsChanged$:changes},authService:{isViewingAsClient:()=>delegated,getCurrentAuthUser:()=>({uid:'owner'})},isDelegatedClientView:()=>delegated,destroyRef:{onDestroy:(fn:()=>void)=>{destroyed=fn;return ()=>{};}}});
  const refresh=spyOn(page,'getTransToClassify');(page as any).observeClassificationChanges();
  changes.next('other');expect(refresh).not.toHaveBeenCalled();changes.next('owner');expect(refresh).toHaveBeenCalledTimes(1);
  delegated=true;changes.next('owner');expect(refresh).toHaveBeenCalledTimes(1);delegated=false;destroyed();changes.next('owner');expect(refresh).toHaveBeenCalledTimes(1);
 });
});
