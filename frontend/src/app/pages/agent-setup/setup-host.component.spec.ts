import { setupRoute } from './setup.route';
import { GenericService } from '../../services/generic.service';
import { AuthGuard } from '../../shared/guard/auth.guard';
import { BillingGuard } from '../../shared/guard/billing.guard';
import { ModuleAccessGuard } from '../../shared/guard/module-access.guard';
import { environment } from 'src/environments/environment';
import { SetupConnectionUpdates } from './setup-connection-updates.service';
import { EMPTY as noConnectionUpdates } from 'rxjs';
import { Component, OnDestroy, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { BehaviorSubject } from 'rxjs';
import { SetupHostComponent } from './setup-host.component';
import { AuthService } from '../../services/auth.service';
import { AccessService } from '../../services/access.service';
import { ClientPanelService } from '../../services/clients-panel.service';
import { ModuleName } from '../../shared/access-control';
import { provideRouter, Router } from '@angular/router';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { onboardingAccessGuard } from '../../shared/guard/onboarding-access.guard';
import { AiPage } from '../ai/ai.page';

let created: number;
let destroyed: number;
@Component({selector:'app-owner-setup',standalone:true,template:'<span>onboarding</span>'})
class OnboardingProbe implements OnDestroy {
  constructor(){created++;}
  ngOnDestroy(){destroyed++;}
}

describe('AI-authorized onboarding host', () => {
  let fixture: ComponentFixture<SetupHostComponent>;
  let allowed: ReturnType<typeof signal<boolean>>;
  const loadBusinesses = jasmine.createSpy('loadBusinesses');
  let uid: ReturnType<typeof signal<{uid:string}|null>>;
  let client: BehaviorSubject<string|null>;
  let profile: ReturnType<typeof signal<any>>;
  const originalRollout = environment.enableAiOnboardingForAllEntitledOwners;
  afterEach(() => { environment.enableAiOnboardingForAllEntitledOwners = originalRollout; });
  beforeEach(() => {
    environment.enableAiOnboardingForAllEntitledOwners = false;
    created=destroyed=0;
    loadBusinesses.calls.reset();
    allowed=signal(false);
    uid=signal<{uid:string}|null>({uid:'owner'});
    client=new BehaviorSubject<string|null>(null);
    profile=signal<any>({firebaseId:'owner',role:['ADMIN'],isDemo:false});
    TestBed.overrideProvider(SetupConnectionUpdates, {useValue:{watch:()=>noConnectionUpdates}});
    TestBed.configureTestingModule({
      imports:[SetupHostComponent],
      providers:[
        provideHttpClient(),provideHttpClientTesting(),provideRouter([setupRoute,{path:'my-account',component:OnboardingProbe}]),
        {provide:GenericService,useValue:{businesses:()=>[],loadBusinessesFromServer:loadBusinesses}},
        {provide:AuthGuard,useValue:{canActivate:async()=>{
          await Promise.resolve();
          profile.set({firebaseId:uid()?.uid,role:['REGULAR'],isDemo:true});
          return true;
        }}},
        {provide:BillingGuard,useValue:{canActivate:async()=>true}},
        {provide:ModuleAccessGuard,useValue:{canActivate:async()=>{await Promise.resolve();allowed.set(true);return true;}}},
        {provide:AccessService,useValue:{canAccessModule:(module:ModuleName)=>module===ModuleName.AI&&allowed()}},
        {provide:AuthService,useValue:{currentUser:uid,isViewingAsClient:()=>false,ownerProfileUpdates$:new BehaviorSubject(null),getRealUserDataFromLocalStorage:profile}},
        {provide:ClientPanelService,useValue:{selectedClientId$:client}},
      ],
    }).overrideComponent(SetupHostComponent,{set:{imports:[OnboardingProbe]}});
    fixture=TestBed.createComponent(SetupHostComponent);
    fixture.detectChanges();
  });
  for (const key of ['exempt','licensed']) {
    it('waits for the cold admin tab profile and loads businesses for '+key, async()=>{
      uid.set({uid:'onboarding-demo-'+key+'-v1'});
      profile.set(null);
      const router=TestBed.inject(Router);
      await router.navigateByUrl('/agent/setup');
      expect(router.url).toBe('/agent/setup');
      expect(loadBusinesses).toHaveBeenCalledTimes(1);
      fixture.detectChanges();
      expect(mounted()).toBeTrue();
    });
  }
  it('keeps represented clients out after the cold profile resolves', async()=>{
    uid.set({uid:'onboarding-demo-exempt-v1'});
    client.next('represented-client');
    const router=TestBed.inject(Router);
    await router.navigateByUrl('/agent/setup');
    expect(router.url).toBe('/my-account');
    expect(loadBusinesses).not.toHaveBeenCalled();
  });
  it('opens setup for ordinary AI owners when the wider rollout is enabled', () => {
    environment.enableAiOnboardingForAllEntitledOwners = true;
    profile.set({firebaseId:'owner',role:['REGULAR'],isDemo:false});
    allowed.set(true); fixture.detectChanges();
    expect(mounted()).toBeTrue();
    expect(routeAllowed()).toBeTrue();
  });
  const mounted=()=>!!fixture.nativeElement.querySelector('app-owner-setup');
  const routeAllowed=()=>TestBed.runInInjectionContext(()=>onboardingAccessGuard({} as any,{} as any));
  it('hides onboarding and blocks direct links for an ordinary AI owner without removing AI access',()=>{
    profile.set({firebaseId:'owner',role:['REGULAR'],isDemo:false});allowed.set(true);fixture.detectChanges();
    expect(mounted()).toBeFalse();expect(created).toBe(0);
    expect(TestBed.inject(MyAgentService).context()).toBe('owner');
    expect(TestBed.inject(Router).serializeUrl(routeAllowed() as any)).toBe('/my-account');
  });
  it('allows a registered demo owner and removes onboarding when the demo flag is revoked',()=>{
    profile.set({firebaseId:'owner',role:['REGULAR'],isDemo:true});allowed.set(true);fixture.detectChanges();
    expect(mounted()).toBeTrue();expect(routeAllowed()).toBeTrue();
    profile.set({firebaseId:'owner',role:['REGULAR'],isDemo:false});fixture.detectChanges();
    expect(mounted()).toBeFalse();expect(destroyed).toBe(1);
  });
  it('fails closed for absent or stale-owner cached profiles',()=>{
    allowed.set(true);profile.set(null);fixture.detectChanges();expect(mounted()).toBeFalse();
    profile.set({firebaseId:'previous-owner',role:['ADMIN'],isDemo:true});fixture.detectChanges();expect(mounted()).toBeFalse();
  });
  it('hides the AI landing setup entry for ordinary owners and shows it for eligible owners',()=>{
    allowed.set(true);profile.set({firebaseId:'owner',role:['REGULAR']});
    const page=TestBed.createComponent(AiPage);page.detectChanges();
    expect(page.nativeElement.querySelector('[href="/agent/setup"]')).toBeNull();
    expect(page.nativeElement.querySelector('[href="/agent/chat"]')).not.toBeNull();
    profile.set({firebaseId:'owner',role:['ADMIN']});page.detectChanges();
    expect(page.nativeElement.querySelector('[href="/agent/setup"]')).not.toBeNull();page.destroy();
  });
  it('does not create onboarding while AI access is missing or not yet loaded',()=>{
    expect(mounted()).toBeFalse();expect(created).toBe(0);
    fixture.detectChanges();expect(created).toBe(0);
  });
  it('creates onboarding on AI grant and destroys it immediately on revocation',()=>{
    allowed.set(true);fixture.detectChanges();expect(mounted()).toBeTrue();expect(created).toBe(1);
    allowed.set(false);fixture.detectChanges();expect(mounted()).toBeFalse();expect(destroyed).toBe(1);
  });
  it('does not mount for signed-out or represented-client contexts even with AI',()=>{
    allowed.set(true);client.next('represented-client');fixture.detectChanges();expect(mounted()).toBeFalse();
    client.next(null);uid.set(null);fixture.detectChanges();expect(mounted()).toBeFalse();expect(created).toBe(0);
  });
});
