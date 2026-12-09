import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { of } from 'rxjs';
import { MyAgentService } from '../my-agent/my-agent.service';
import { AiChatService } from './ai-chat.service';
import { AiChatComponent } from './ai-chat.component';
import { TopNavComponent } from '../topNav/topNav.component';
import { AccessService } from '../../services/access.service';
import { AccessHandlerService } from '../../services/access-handler.service';
import { RuntimeContextService } from '../../services/pwa/runtime-context.service';
import { AppRefreshService } from '../../services/pwa/app-refresh.service';
import { ClientPanelService } from '../../services/clients-panel.service';
import { DevAgentPage } from '../../pages/dev-agent/dev-agent.page';

@Component({standalone:true,imports:[AiChatComponent],template:'@for(owner of [state.owner()];track owner){@if(owner && state.mounted()){<app-ai-chat [hidden]="!state.isOpen()" />}}'})
class Host {readonly state=TestBed.inject(AiChatService);}

describe('AI chat panel',()=>{
  let owner: ReturnType<typeof signal<string|null>>;
  beforeEach(()=>{
    owner=signal<string|null>('admin');
    TestBed.configureTestingModule({imports:[Host,TopNavComponent,NoopAnimationsModule],providers:[provideRouter([]),
      {provide:MyAgentService,useValue:{context:owner,onboardingContext:owner,unread:signal(0),inbox:async()=>({items:[]})}},
      {provide:AngularFireAuth,useValue:{authState:of(null),idToken:of('token')}},
      {provide:ClientPanelService,useValue:{getSelectedClientId:()=>null,selectedClientId$:of(null)}},
      {provide:AccessService,useValue:{getFeatureState:()=>({visible:false})}},
      {provide:AccessHandlerService,useValue:{}},
      {provide:RuntimeContextService,useValue:{isInstalledPwa:()=>false}},
      {provide:AppRefreshService,useValue:{isRefreshing:()=>false}},
    ]});
    TestBed.overrideComponent(DevAgentPage,{add:{providers:[
      {provide:AngularFireAuth,useValue:{authState:of(null),idToken:of('token')}},
      {provide:ClientPanelService,useValue:{getSelectedClientId:()=>null,selectedClientId$:of(null)}}
    ]}});
    TestBed.overrideProvider(AngularFireAuth,{useValue:{authState:of(null),idToken:of('token')}});
    spyOn(DevAgentPage.prototype,'startSession').and.callFake(async function(this:DevAgentPage){
      this.loading.set(null);this.context.set({agentUserId:'admin',clientId:null});
      this.chat.set({id:'conversation',messages:[],status:'ready',stop:async()=>{}} as any);
    });
  });
  it('opens from the navigation button without navigating',()=>{
    const state=TestBed.inject(AiChatService),f=TestBed.createComponent(TopNavComponent);
    const navigate=spyOn(TestBed.inject(Router),'navigate');f.detectChanges();
    f.nativeElement.querySelector('.ai-chat-trigger button').click();f.detectChanges();
    expect(state.isOpen()).toBeTrue();expect(state.mounted()).toBeTrue();expect(navigate).not.toHaveBeenCalled();
    owner.set(null);f.detectChanges();expect(f.nativeElement.querySelector('.ai-chat-trigger')).toBeNull();expect(state.isOpen()).toBeFalse();
  });
  it('retains the same chat, messages and draft across resize and close/reopen',async()=>{
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.detectChanges();
    state.open();f.detectChanges();await f.whenStable();f.detectChanges();
    const panel=f.debugElement.query(By.directive(AiChatComponent)).componentInstance as AiChatComponent;
    const page=panel.chat!,chat=page.chat();
    page.draft='טיוטה שלא נשלחה';(chat!.messages as any[]).push({id:'m',role:'user',parts:[{type:'text',text:'שלום'}]});
    f.detectChanges();f.nativeElement.querySelector('.resize-chat button').click();f.detectChanges();
    expect(state.expanded()).toBeTrue();expect(panel.chat).toBe(page);expect(page.chat()).toBe(chat);
    f.nativeElement.querySelector('.close-chat button').click();f.detectChanges();
    expect(state.isOpen()).toBeFalse();expect(f.nativeElement.querySelector('app-ai-chat').hidden).toBeTrue();
    state.open();f.detectChanges();expect(panel.chat).toBe(page);expect(page.draft).toBe('טיוטה שלא נשלחה');expect(page.chat()!.messages.length).toBe(1);
    f.nativeElement.querySelector('.resize-chat button').click();f.detectChanges();expect(state.expanded()).toBeFalse();
  });
  it('destroys the previous identity chat on logout, revocation or account switch',()=>{
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.detectChanges();state.open();f.detectChanges();
    const first=f.debugElement.query(By.directive(AiChatComponent)).componentInstance as AiChatComponent;
    const stop=spyOn(first.chat!.chat()!,'stop').and.resolveTo();
    owner.set('demo');f.detectChanges();expect(stop).toHaveBeenCalled();expect(f.nativeElement.querySelector('app-ai-chat')).toBeNull();expect(state.isOpen()).toBeFalse();expect(state.mounted()).toBeFalse();
    state.open();f.detectChanges();expect(f.debugElement.query(By.directive(AiChatComponent)).componentInstance).not.toBe(first);
    owner.set(null);f.detectChanges();state.open();expect(state.isOpen()).toBeFalse();expect(f.nativeElement.querySelector('app-ai-chat')).toBeNull();
  });
  it('closes on Escape and cancels microphone recording without deleting the draft',()=>{
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.detectChanges();state.open();f.detectChanges();
    const panel=f.debugElement.query(By.directive(AiChatComponent)).componentInstance as AiChatComponent;
    panel.chat!.draft='שמורה';const cancel=spyOn(panel.chat!.voice,'cancel');
    f.nativeElement.querySelector('app-ai-chat').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));f.detectChanges();
    expect(state.isOpen()).toBeFalse();expect(cancel).toHaveBeenCalled();expect(panel.chat!.draft).toBe('שמורה');
  });
  it('renders both Figma welcomes and sends a suggested question through the existing chat',()=>{
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.detectChanges();state.open();f.detectChanges();
    const panel=f.debugElement.query(By.directive(AiChatComponent)).componentInstance as AiChatComponent;
    expect(f.nativeElement.querySelector('.assistant-welcome h2').textContent).toContain('איך אני יכול לעזור לך');
    const send=spyOn(panel.chat!,'send');f.nativeElement.querySelector('.assistant-suggestions button').click();
    expect(send).toHaveBeenCalledOnceWith('כמה הוצאתי על דלק השנה?');
    state.toggleSize();f.detectChanges();expect(f.nativeElement.querySelector('.assistant-welcome h2').textContent).toContain('היי נעים להכיר');expect(f.nativeElement.querySelector('.assistant-suggestions')).toBeNull();
  });
  it('does not write panel conversation IDs into the current page URL',()=>{
    const p:any=Object.create(DevAgentPage.prototype),navigate=jasmine.createSpy();
    Object.assign(p,{assistantPanel:true,onboardingBusiness:null,apiUrl:'http://127.0.0.1:3000/',locale:signal('he'),loadGeneration:0,chat:signal(null),loading:signal(null),router:{navigate},auth:{token:async()=>null,clientId:()=>null},scrollDown:()=>{}});
    p.startChat({agentUserId:'admin',clientId:null},crypto.randomUUID(),[]);expect(navigate).not.toHaveBeenCalled();
  });
});
