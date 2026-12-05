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
  let uid: ReturnType<typeof signal<{uid:string}|null>>;
  let client: BehaviorSubject<string|null>;
  beforeEach(() => {
    created=destroyed=0;
    allowed=signal(false);
    uid=signal<{uid:string}|null>({uid:'owner'});
    client=new BehaviorSubject<string|null>(null);
    TestBed.configureTestingModule({
      imports:[SetupHostComponent],
      providers:[
        provideHttpClient(),provideHttpClientTesting(),
        {provide:AccessService,useValue:{canAccessModule:(module:ModuleName)=>module===ModuleName.AI&&allowed()}},
        {provide:AuthService,useValue:{currentUser:uid,isViewingAsClient:()=>false,ownerProfileUpdates$:new BehaviorSubject(null)}},
        {provide:ClientPanelService,useValue:{selectedClientId$:client}},
      ],
    }).overrideComponent(SetupHostComponent,{set:{imports:[OnboardingProbe]}});
    fixture=TestBed.createComponent(SetupHostComponent);
    fixture.detectChanges();
  });
  const mounted=()=>!!fixture.nativeElement.querySelector('app-owner-setup');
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
