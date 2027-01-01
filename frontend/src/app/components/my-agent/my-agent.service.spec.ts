import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { BehaviorSubject } from 'rxjs';
import { signal } from '@angular/core';
import { MyAgentService } from './my-agent.service';
import { AuthService } from '../../services/auth.service';
import { ClientPanelService } from '../../services/clients-panel.service';
import { BillingStateService, EffectiveBillingStatus } from '../../services/billing-state.service';
import { AccessService } from '../../services/access.service';
describe('My Agent identity and access',()=>{
 function setup(){const status=signal<EffectiveBillingStatus|null>(null);const uid=signal<any>({uid:'owner'}),selected=new BehaviorSubject<string|null>(null),profile=new BehaviorSubject({role:['REGULAR']}),allowed=signal(true);
  TestBed.configureTestingModule({providers:[{provide:BillingStateService,useValue:{effectiveStatus:status}},provideHttpClient(),provideHttpClientTesting(),{provide:AccessService,useValue:{canAccessModule:()=>allowed()}},{provide:AuthService,useValue:{currentUser:uid,isViewingAsClient:()=>false,ownerProfileUpdates$:profile,getRealUserDataFromLocalStorage:()=>profile.value}},{provide:ClientPanelService,useValue:{selectedClientId$:selected}}]});
  return {status,api:TestBed.inject(MyAgentService),http:TestBed.inject(HttpTestingController),uid,selected,profile,allowed};}
 afterEach(()=>TestBed.inject(HttpTestingController).verify());
 it('drops an old owner status response',fakeAsync(()=>{const f=setup();let rejected=false;void f.api.status().catch(()=>rejected=true);const request=f.http.expectOne(r=>r.url.endsWith('/agent-automation'));f.uid.set({uid:'other'});request.flush({});tick();expect(rejected).toBeTrue();}));
 it('detects represented-client context immediately',()=>{const f=setup();f.selected.next('client');expect(f.api.context()).toBeNull();});
 it('allows a regular owner with AI and hides it immediately on revocation',()=>{const f=setup();expect(f.api.context()).toBe('owner');f.allowed.set(false);expect(f.api.canAccessAi()).toBeFalse();expect(f.api.context()).toBeNull();});
 it('does not let the admin role bypass missing AI access',()=>{const f=setup();f.profile.next({role:['ADMIN']});f.allowed.set(false);expect(f.api.context()).toBeNull();});

 it('uses the AI module for chat and onboarding even when the billing status alone does not imply access', () => {
  const f = setup();
  for (const status of ['TRIAL_EXPIRED', 'TRIAL', 'ACTIVE'] as const) {
   f.status.set(status);
   // Complimentary full access can grant every module independently of subscription status.
   f.allowed.set(true);
   expect(f.api.chatContext()).toBe('owner');
   expect(f.api.onboardingContext()).toBe('owner');
   f.allowed.set(false);
   expect(f.api.chatContext()).toBeNull();
   expect(f.api.onboardingContext()).toBeNull();
  }
  f.allowed.set(true);
  f.selected.next('client');
  expect(f.api.chatContext()).toBeNull();
  expect(f.api.onboardingContext()).toBeNull();
  f.selected.next(null);
  f.uid.set(null);
  expect(f.api.chatContext()).toBeNull();
  expect(f.api.onboardingContext()).toBeNull();
 });
});
