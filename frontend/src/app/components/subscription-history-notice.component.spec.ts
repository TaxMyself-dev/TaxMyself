import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SubscriptionHistoryNoticeComponent } from './subscription-history-notice.component';
import { BillingStateService } from '../services/billing-state.service';
import { AuthService } from '../services/auth.service';
describe('subscription history guidance',()=>{
  let state:any;let fixture:any;
  beforeEach(()=>{
    localStorage.removeItem('tm.upgradeGuidance.owner');
    state={billingState:signal({upgradeNotice:{id:12,bankIncluded:true}}),effectiveStatus:()=> 'ACTIVE',hasBillingOverride:()=>false};
    TestBed.configureTestingModule({imports:[SubscriptionHistoryNoticeComponent],providers:[provideRouter([]),
      {provide:BillingStateService,useValue:state},{provide:AuthService,useValue:{getCurrentAuthUser:()=>({uid:'owner'})}}]});
    fixture=TestBed.createComponent(SubscriptionHistoryNoticeComponent);fixture.detectChanges();
  });
  afterEach(()=>localStorage.removeItem('tm.upgradeGuidance.owner'));
  it('explains automatic bank history and manual older mail with a settings link',()=>{
    expect(fixture.nativeElement.textContent).toContain('היסטוריית התנועות מתחילה אוטומטית');
    expect(fixture.nativeElement.textContent).toContain('מושכים ידנית');
    expect(fixture.nativeElement.querySelector('a').getAttribute('href')).toBe('/settings?tab=permissions');
  });
  it('dismisses only the current owner event and shows a later upgrade',()=>{
    fixture.componentInstance.dismiss();fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('aside')).toBeNull();
    expect(fixture.nativeElement.style.display).toBe('none');
    state.billingState.set({upgradeNotice:{id:13,bankIncluded:true}});fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('aside')).not.toBeNull();
  });
  it('does not promise bank history on a plan without banking',()=>{
    state.billingState.set({upgradeNotice:{id:12,bankIncluded:false}});fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('היסטוריית התנועות');
    expect(fixture.nativeElement.textContent).toContain('מושכים ידנית');
  });
  it('does not show activation guidance for an expired trial',()=>{
    state.effectiveStatus=()=> 'TRIAL_EXPIRED';state.billingState.set({upgradeNotice:{id:14,bankIncluded:true}});fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('aside')).toBeNull();
  });
});
