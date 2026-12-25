import { AutomationActivityService } from '../../services/automation-activity.service';
import { AiChatWarmupService } from '../../components/ai-chat/ai-chat-warmup.service';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NEVER } from 'rxjs';
import { AppComponent } from '../../app.component';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { AccessService } from '../../services/access.service';
import { BillingStateService } from '../../services/billing-state.service';
import { GenericService } from '../../services/generic.service';
import { StartupService } from '../../services/startup.service';
import { NetworkStatusService } from '../../services/pwa/network-status.service';
import { AppRefreshService } from '../../services/pwa/app-refresh.service';
import { DocumentRetryMonitor } from '../../services/document-retry-monitor.service';
describe('main AI menu',()=>{
  it('includes ordinary AI owners in development while preserving owner context', () => {
    const context = signal<string | null>('entitled-regular');
    const service: MyAgentService = Object.create(MyAgentService.prototype);
    spyOn(service, 'context').and.callFake(context);
    expect(service.onboardingContext()).toBe('entitled-regular');
    context.set(null);
    expect(service.onboardingContext()).toBeNull();
  });
  it('omits the standalone AI tab even for admin and demo owners',()=>{
    const owner=signal<string|null>(null);
    const rolloutOwner=signal<string|null>(null);
    TestBed.configureTestingModule({providers:[
      {provide:AiChatWarmupService,useValue:{prepare:()=>{}}},
      {provide:AutomationActivityService,useValue:{latest:signal(null),connect:()=>()=>{}}},
      {provide:DocumentRetryMonitor,useValue:{}},
      {provide:MyAgentService,useValue:{context:owner,chatContext:owner,onboardingContext:rolloutOwner}},
      {provide:GenericService,useValue:{businesses:signal([])}},
      {provide:BillingStateService,useValue:{billingState:signal(null),isLoading:signal(false),error:signal(null)}},
      {provide:AccessService,useValue:{canAccessModule:()=>false,getFeatureState:()=>({visible:true})}},
      {provide:NetworkStatusService,useValue:{reconnectedAt:signal(0)}},
      {provide:AppRefreshService,useValue:{refreshSharedState:async()=>{}}},
      {provide:StartupService,useValue:{whenReady:async()=>{},releaseStartupLoader:()=>{}}},
    ]});
    const app=TestBed.runInInjectionContext(()=>new AppComponent({} as any,{events:NEVER} as any,{} as any,{} as any,{} as any,{} as any));
    expect(app.menuItems().some(item=>item.routerLink==='/ai')).toBeFalse();
    owner.set('entitled-regular');expect(app.menuItems().some(item=>item.routerLink==='/ai')).toBeFalse();
    rolloutOwner.set('entitled-admin');expect(app.menuItems().some(item=>item.routerLink==='/ai')).toBeFalse();
    rolloutOwner.set('entitled-demo');expect(app.menuItems().some(item=>item.routerLink==='/ai')).toBeFalse();
    expect(app.menuItems().some(item=>item.routerLink==='/admin-panel')).toBeFalse();
    rolloutOwner.set(null);expect(app.menuItems().some(item=>item.routerLink==='/ai')).toBeFalse();
  });
});
