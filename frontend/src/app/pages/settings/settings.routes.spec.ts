import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthGuard } from '../../shared/guard/auth.guard';
import { BillingGuard } from '../../shared/guard/billing.guard';
import { SettingsNewPage } from '../settings-new/settings-new.page';
import { AuthService } from '../../services/auth.service';
import { SETTINGS_ROUTES, resumeSetupAfterMail } from './settings.routes';

@Component({standalone:true,template:'settings'})
class SettingsStub {}

@Component({standalone:true,template:'setup'})
class SetupStub {}

describe('canonical settings route',()=>{
 let auth:jasmine.Spy, billing:jasmine.Spy;
 const returnKey = 'keepintax.setup.return';
 afterEach(() => sessionStorage.removeItem(returnKey));
 beforeEach(()=>{
  auth=jasmine.createSpy().and.returnValue(true);billing=jasmine.createSpy().and.returnValue(true);
  TestBed.configureTestingModule({providers:[
   provideRouter([{path:'',pathMatch:'full',component:SettingsStub},{path:'agent/setup',component:SetupStub},...SETTINGS_ROUTES.map(route=>route.path==='settings'?{...route,loadComponent:()=>Promise.resolve(SettingsStub)}:route)]),
   {provide:AuthService,useValue:{isViewingAsClient:()=>false,getCurrentAuthUser:()=>({uid:'owner'})}},
   {provide:AuthGuard,useValue:{canActivate:auth}},{provide:BillingGuard,useValue:{canActivate:billing}},
  ]});
 });
 it('loads the redesigned screen at the original URL with unchanged guards',async()=>{
  const canonical=SETTINGS_ROUTES.find(route=>route.path==='settings')!;
  expect(canonical.canActivate).toEqual([AuthGuard,BillingGuard,resumeSetupAfterMail]);
  expect(await canonical.loadComponent!()).toBe(SettingsNewPage);
  const harness=await RouterTestingHarness.create();await harness.navigateByUrl('/settings',SettingsStub);
  expect(TestBed.inject(Router).url).toBe('/settings');expect(auth).toHaveBeenCalled();expect(billing).toHaveBeenCalled();
 });
 it('redirects old new-settings bookmarks while preserving OAuth, agent and fragment state',async()=>{
  const harness=await RouterTestingHarness.create();await harness.navigateByUrl('/settings-new?tab=permissions&googleIntegration=success&section=agent&notice=n#banking',SettingsStub);
  const url=TestBed.inject(Router).parseUrl(TestBed.inject(Router).url);
  expect(url.root.children['primary'].segments[0].path).toBe('settings');
  expect(url.queryParams).toEqual({tab:'permissions',googleIntegration:'success',section:'agent',notice:'n'});
  expect(url.fragment).toBe('banking');expect(auth).toHaveBeenCalled();expect(billing).toHaveBeenCalled();
 });
 for(const path of ['/settings','/settings-new'])it(`retains authentication on ${path}`,async()=>{
  auth.and.returnValue(false);const harness=await RouterTestingHarness.create();await harness.navigateByUrl(path);
  expect(TestBed.inject(Router).url).toBe('/');expect(billing).not.toHaveBeenCalled();
 });
 for (const [param, result] of [['googleIntegration', 'success'], ['outlookIntegration', 'error']]) {
  it(`routes onboarding ${param} ${result} directly to setup`, async () => {
   sessionStorage.setItem(returnKey, JSON.stringify({owner:'owner', business:'biz', path:'/my-account', step:2}));
   const harness = await RouterTestingHarness.create();
   const reason = result === 'error' ? '&reason=account_conflict' : '';
   await harness.navigateByUrl(`/settings?tab=permissions&${param}=${result}${reason}`, SetupStub);
   expect(TestBed.inject(Router).url).toBe(`/agent/setup?${param}=${result}${reason}`);
  });
 }
 it('keeps callbacks with a different owner on settings', async () => {
  sessionStorage.setItem(returnKey, JSON.stringify({owner:'other', business:'biz', path:'/my-account', step:2}));
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/settings?tab=permissions&googleIntegration=success', SettingsStub);
  expect(TestBed.inject(Router).url).toBe('/settings?tab=permissions&googleIntegration=success');
 });
 it('retains the billing gate',async()=>{
  billing.and.returnValue(false);const harness=await RouterTestingHarness.create();await harness.navigateByUrl('/settings');
  expect(TestBed.inject(Router).url).toBe('/');
 });
});
