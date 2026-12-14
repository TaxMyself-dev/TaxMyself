import { convertToParamMap } from '@angular/router';
import { MyAccountPage } from '../my-account/my-account.page';
import { readSetupBankReturn, ownerSetupReturn, pendingSetupBankAttempt } from '../../services/owner-setup-return';
describe('onboarding Feezback return isolation',()=>{
 afterEach(()=>{sessionStorage.removeItem('keepintax.setup.return');sessionStorage.removeItem('keepintax.setup.bank-return');});
 const marker=(owner='owner',path='/my-account')=>sessionStorage.setItem('keepintax.setup.return',JSON.stringify({owner,business:'biz',path}));
 it('binds the return marker to the real owner and safe local route',()=>{marker();expect(ownerSetupReturn('owner')).toBeTrue();expect(ownerSetupReturn('other')).toBeFalse();marker('owner','//outside.invalid');expect(ownerSetupReturn('owner')).toBeFalse();});
 it('returns onboarding to setup without starting the normal post-consent popup or sync',()=>{
  marker();const navigateByUrl=jasmine.createSpy().and.resolveTo(true), clear=jasmine.createSpy();
  const page:any={route:{snapshot:{queryParamMap:convertToParamMap({feezbackStatus:'success'})}},authService:{getCurrentAuthUser:()=>({uid:'owner'})},router:{navigateByUrl},openBankingNavigation:{clear}};
  (MyAccountPage.prototype as any).initFeezbackDialogFromReturnUrl.call(page);
  expect(clear).toHaveBeenCalled();expect(navigateByUrl).toHaveBeenCalledWith('/agent/setup',{replaceUrl:true});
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
 it('keeps the ordinary failure return outside onboarding unchanged',()=>{
  const returnToOrigin=jasmine.createSpy();const page:any={route:{snapshot:{queryParamMap:convertToParamMap({feezbackStatus:'failure'})}},authService:{getCurrentAuthUser:()=>({uid:'owner'})},openBankingNavigation:{returnToOrigin}};
  (MyAccountPage.prototype as any).initFeezbackDialogFromReturnUrl.call(page);expect(returnToOrigin).toHaveBeenCalled();
 });
});
