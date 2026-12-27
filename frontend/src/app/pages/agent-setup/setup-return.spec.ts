import { convertToParamMap } from '@angular/router';
import { MyAccountPage } from '../my-account/my-account.page';
import { readSetupBankReturn, ownerSetupReturn, pendingSetupBankAttempt, rememberPendingSetupBankReturn } from '../../services/owner-setup-return';
describe('onboarding Feezback return isolation',()=>{
 afterEach(()=>{
  sessionStorage.removeItem('keepintax.setup.return');
  sessionStorage.removeItem('keepintax.setup.bank-return');
  localStorage.removeItem('keepintax.setup.pending-bank-return:owner');
 });
 const marker=(owner='owner',path='/my-account')=>sessionStorage.setItem('keepintax.setup.return',JSON.stringify({owner,business:'biz',path}));
 it('binds the return marker to the real owner and safe local route',()=>{marker();expect(ownerSetupReturn('owner')).toBeTrue();expect(ownerSetupReturn('other')).toBeFalse();marker('owner','//outside.invalid');expect(ownerSetupReturn('owner')).toBeFalse();});
 it('returns onboarding to setup without starting the normal post-consent popup or sync',()=>{
  marker();const navigateByUrl=jasmine.createSpy().and.resolveTo(true), clear=jasmine.createSpy();
  const page:any={route:{snapshot:{queryParamMap:convertToParamMap({feezbackStatus:'success'})}},authService:{getCurrentAuthUser:()=>({uid:'owner'})},router:{navigateByUrl},openBankingNavigation:{clear}};
  (MyAccountPage.prototype as any).initFeezbackDialogFromReturnUrl.call(page);
  expect(clear).toHaveBeenCalled();expect(navigateByUrl).toHaveBeenCalledWith('/agent/setup',{replaceUrl:true});
 });
 it('keeps self-reset unavailable even when an old profile flag is present', () => {
  const page = Object.assign(Object.create(MyAccountPage.prototype), {userData:{canSelfResetDemoData:true}});
  expect(page.resetDemoData).toBeUndefined();
 });
 it('records an exact browser callback as waiting and retains it across modal reopen',()=>{
  sessionStorage.setItem('keepintax.setup.return',JSON.stringify({owner:'owner',business:'biz',path:'/my-account',step:1,bankAttempt:'matched',bankConnected:true}));
  const page:any={route:{snapshot:{queryParamMap:convertToParamMap({feezbackStatus:'success',onboardingAttempt:'other'})}},authService:{getCurrentAuthUser:()=>({uid:'owner'})},router:{navigateByUrl:jasmine.createSpy()},openBankingNavigation:{clear(){}}};
  expect(ownerSetupReturn('owner', 'other')).toBeFalse();
  expect(pendingSetupBankAttempt('owner')).toBe('matched');
  expect(pendingSetupBankAttempt('other')).toBeUndefined();
  expect(readSetupBankReturn('owner')).toBeNull();
  page.route.snapshot.queryParamMap=convertToParamMap({feezbackStatus:'success',onboardingAttempt:'matched'});
  (MyAccountPage.prototype as any).initFeezbackDialogFromReturnUrl.call(page);
  sessionStorage.removeItem('keepintax.setup.return');
  expect(readSetupBankReturn('owner')?.phase).toBe('waiting');
  expect(readSetupBankReturn('other')).toBeNull();
 });
 function returnToDashboard(status: string, attempt: string, owner = 'owner') {
  const navigateByUrl = jasmine.createSpy('navigateByUrl');
  const clear = jasmine.createSpy('clear');
  (MyAccountPage.prototype as any).initFeezbackDialogFromReturnUrl.call({
    route: { snapshot: { queryParamMap: convertToParamMap({ feezbackStatus: status, onboardingAttempt: attempt }) } },
    authService: { getCurrentAuthUser: () => ({ uid: owner }) },
    router: { navigateByUrl },
    openBankingNavigation: { clear },
  });
  return { navigateByUrl, clear };
 }

 function rememberBankAttempt(attempt: string) {
  rememberPendingSetupBankReturn({
    owner: 'owner', business: 'biz', path: '/my-account', step: 1,
    bankAttempt: attempt, bankConnected: true, bankSources: [{ id: 7, billId: 3, active: true }],
  });
 }

 it('recovers the bank return in a new tab and waits for server verification', () => {
  rememberBankAttempt('matched');
  const { navigateByUrl, clear } = returnToDashboard('success', 'matched');

  expect(clear).toHaveBeenCalled();
  expect(navigateByUrl).toHaveBeenCalledOnceWith('/agent/setup', { replaceUrl: true });
  expect(readSetupBankReturn('owner')).toEqual(jasmine.objectContaining({
    phase: 'waiting', business: 'biz', sources: [{ id: 7, billId: 3, active: true }],
  }));
 });

 it('retains previous sources on a cancellation received in a new tab', () => {
  rememberBankAttempt('matched');
  const { navigateByUrl } = returnToDashboard('failure', 'matched');

  expect(navigateByUrl).toHaveBeenCalledOnceWith('/agent/setup', { replaceUrl: true });
  expect(readSetupBankReturn('owner')).toEqual(jasmine.objectContaining({
    phase: 'failed', connected: true, sources: [{ id: 7, billId: 3, active: true }],
  }));
 });

 it('does not start onboarding or dashboard sync for an outdated or different-owner callback', () => {
  rememberBankAttempt('old');
  sessionStorage.setItem('keepintax.setup.return', JSON.stringify({
    owner: 'owner', business: 'biz', path: '/my-account', step: 1, bankAttempt: 'old',
  }));
  rememberBankAttempt('current');
  for (const [attempt, owner] of [['old', 'owner'], ['current', 'other']]) {
    const { navigateByUrl, clear } = returnToDashboard('success', attempt, owner);
    expect(navigateByUrl).toHaveBeenCalledOnceWith('/my-account', { replaceUrl: true });
    expect(clear).not.toHaveBeenCalled();
    expect(readSetupBankReturn(owner)).toBeNull();
  }
 });

 it('discards an expired cross-tab attempt', () => {
  rememberBankAttempt('matched');
  const afterExpiry = Date.now() + 31 * 60_000;
  spyOn(Date, 'now').and.returnValue(afterExpiry);
  const { navigateByUrl } = returnToDashboard('success', 'matched');

  expect(navigateByUrl).toHaveBeenCalledOnceWith('/my-account', { replaceUrl: true });
  expect(readSetupBankReturn('owner')).toBeNull();
 });

 it('keeps the ordinary failure return outside onboarding unchanged',()=>{
  const returnToOrigin=jasmine.createSpy();const page:any={route:{snapshot:{queryParamMap:convertToParamMap({feezbackStatus:'failure'})}},authService:{getCurrentAuthUser:()=>({uid:'owner'})},openBankingNavigation:{returnToOrigin}};
  (MyAccountPage.prototype as any).initFeezbackDialogFromReturnUrl.call(page);expect(returnToOrigin).toHaveBeenCalled();
 });
});
