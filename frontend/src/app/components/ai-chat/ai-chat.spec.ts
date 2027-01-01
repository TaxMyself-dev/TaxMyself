import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { of } from 'rxjs';
import { MyAgentService } from '../my-agent/my-agent.service';
import { AiChatService } from './ai-chat.service';
import { AiChatWarmupService } from './ai-chat-warmup.service';
import { AiChatComponent } from './ai-chat.component';
import { TopNavComponent } from '../topNav/topNav.component';
import { SettingsMenuService } from '../../services/settings-menu.service';
import { AccessService } from '../../services/access.service';
import { AccessHandlerService } from '../../services/access-handler.service';
import { RuntimeContextService } from '../../services/pwa/runtime-context.service';
import { AppRefreshService } from '../../services/pwa/app-refresh.service';
import { ClientPanelService } from '../../services/clients-panel.service';
import { DevAgentPage } from '../../pages/dev-agent/dev-agent.page';

@Component({standalone:true,selector:'app-dashboard-layout-probe',template:'<div class="page-wrapper">תוכן דף הבית</div>',styleUrls:['../../pages/my-account/my-account.page.scss']})
class DashboardLayoutProbe {}
@Component({standalone:true,imports:[AiChatComponent,DashboardLayoutProbe],
  styleUrls:['../../app.component.scss'],
  host:{style:'display:flex;position:relative;direction:rtl;width:1200px;height:600px;min-height:0'},
  template:'<div class="app-workspace" [class.chat-open]="state.isOpen()" [class.chat-expanded]="state.expanded()" [class.chat-mobile]="mobile()" [style.--ai-chat-width.px]="state.width()"><div class="app-content"><app-dashboard-layout-probe/></div>@for(owner of [state.owner()];track owner){@if(owner && state.mounted()){<app-ai-chat class="workspace-chat" [mobile]="mobile()" [hidden]="!state.isOpen()" />}}</div>'})
class Host {readonly state=TestBed.inject(AiChatService); readonly mobile=signal(false);}

describe('AI chat panel',()=>{
  let owner: ReturnType<typeof signal<string|null>>;
  beforeEach(()=>{
    document.body.style.setProperty('display','block','important');
    owner=signal<string|null>('admin');
    TestBed.configureTestingModule({imports:[Host,TopNavComponent,NoopAnimationsModule],providers:[provideRouter([]),
      {provide:AiChatWarmupService,useValue:{prepare:jasmine.createSpy('prepare')}},
      {provide:MyAgentService,useValue:{context:owner,chatContext:owner,onboardingContext:()=>null,unread:signal(0),inbox:async()=>({items:[]})}},
      {provide:AngularFireAuth,useValue:{authState:of(null),idToken:of('token')}},
      {provide:ClientPanelService,useValue:{getSelectedClientId:()=>null,selectedClientId$:of(null)}},
      {provide:SettingsMenuService,useValue:{isMobile:()=>false}},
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
  it('opens from navigation for an eligible owner independently of the onboarding screen',()=>{
    owner.set('regular-owner');
    const state=TestBed.inject(AiChatService),f=TestBed.createComponent(TopNavComponent);
    const navigate=spyOn(TestBed.inject(Router),'navigate');f.detectChanges();
    f.nativeElement.querySelector('.ai-chat-trigger button').click();f.detectChanges();
    expect(state.isOpen()).toBeTrue();expect(state.mounted()).toBeTrue();expect(navigate).not.toHaveBeenCalled();
    owner.set(null);f.detectChanges();expect(f.nativeElement.querySelector('.ai-chat-trigger')).toBeNull();expect(state.isOpen()).toBeFalse();
  });
  it('retains the same chat, messages and draft across resize and minimize/reopen',async()=>{
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.detectChanges();
    state.open();f.detectChanges();await f.whenStable();f.detectChanges();
    const panel=f.debugElement.query(By.directive(AiChatComponent)).componentInstance as AiChatComponent;
    const page=panel.chat!,chat=page.chat();
    page.draft='טיוטה שלא נשלחה';(chat!.messages as any[]).push({id:'m',role:'user',parts:[{type:'text',text:'שלום'}]});
    f.detectChanges();f.nativeElement.querySelector('.resize-chat button').click();f.detectChanges();
    expect(state.expanded()).toBeTrue();expect(panel.chat).toBe(page);expect(page.chat()).toBe(chat);
    f.nativeElement.querySelector('.minimize-chat button').click();f.detectChanges();
    expect(state.isOpen()).toBeFalse();expect(f.nativeElement.querySelector('app-ai-chat').hidden).toBeTrue();
    state.open();f.detectChanges();expect(panel.chat).toBe(page);expect(page.draft).toBe('טיוטה שלא נשלחה');expect(page.chat()!.messages.length).toBe(1);
    f.nativeElement.querySelector('.resize-chat button').click();f.detectChanges();expect(state.expanded()).toBeFalse();
  });
  it('X waits for server cancellation, destroys the session and opens a fresh component',async()=>{
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.detectChanges();state.open();f.detectChanges();await f.whenStable();
    const panel=f.debugElement.query(By.directive(AiChatComponent)).componentInstance as AiChatComponent;
    panel.chat!.draft='old';let finish!:(value:boolean)=>void;
    spyOn(panel.chat!,'endConversation').and.returnValue(new Promise(resolve=>finish=resolve));
    const closing=panel.close();f.detectChanges();expect(state.isOpen()).toBeTrue();expect(panel.closing()).toBeTrue();
    finish(true);await closing;f.detectChanges();expect(state.mounted()).toBeFalse();expect(f.nativeElement.querySelector('app-ai-chat')).toBeNull();
    state.open();f.detectChanges();const next=f.debugElement.query(By.directive(AiChatComponent)).componentInstance as AiChatComponent;
    expect(next).not.toBe(panel);expect(next.chat!.draft).toBe('');
  });
  it('keeps the conversation visible when ending fails',async()=>{
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.detectChanges();state.open();f.detectChanges();
    const panel=f.debugElement.query(By.directive(AiChatComponent)).componentInstance as AiChatComponent;
    panel.chat!.draft='retain';spyOn(panel.chat!,'endConversation').and.resolveTo(false);
    await panel.close();expect(state.isOpen()).toBeTrue();expect(panel.chat!.draft).toBe('retain');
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
  it('pushes the actual dashboard stylesheet into the remaining width without overlap',()=>{
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.detectChanges();state.open();f.detectChanges();
    const content=f.nativeElement.querySelector('.app-content'),panel=f.nativeElement.querySelector('app-ai-chat');
    const page=f.nativeElement.querySelector('.page-wrapper');
    expect(Math.round(panel.getBoundingClientRect().width)).toBe(421);
    expect(Math.round(content.getBoundingClientRect().width)).toBe(779);
    expect(page.getBoundingClientRect().width).toBeLessThanOrEqual(content.getBoundingClientRect().width);
    expect(content.getBoundingClientRect().right).toBeLessThanOrEqual(panel.getBoundingClientRect().left+1);
    expect(getComputedStyle(panel).position).toBe('static');
    state.close();f.detectChanges();expect(Math.round(content.getBoundingClientRect().width)).toBe(1200);
  });
  it('overlays the mobile page without resizing it and keeps minimize and end available', async () => {
    const f = TestBed.createComponent(Host);
    const { state, mobile } = f.componentInstance;
    mobile.set(true);
    f.detectChanges();
    const content = f.nativeElement.querySelector('.app-content') as HTMLElement;
    const before = content.getBoundingClientRect();
    state.open(); f.detectChanges();
    await Promise.resolve(); f.detectChanges();
    const panel = f.nativeElement.querySelector('app-ai-chat') as HTMLElement;
    const bounds = panel.getBoundingClientRect();
    expect(getComputedStyle(panel).position).toBe('fixed');
    expect(bounds.width).toBeGreaterThan(window.innerWidth * 0.9);
    expect(bounds.height).toBeGreaterThan(window.innerHeight * 0.8);
    expect(content.getBoundingClientRect().width).toBe(before.width);
    expect(content.getBoundingClientRect().left).toBe(before.left);
    expect(panel.querySelector('[role="dialog"][aria-modal="true"]')).not.toBeNull();
    expect(panel.querySelector('.chat-width-handle')).toBeNull();
    expect(panel.querySelector('.close-chat button')).not.toBeNull();
    panel.querySelector<HTMLButtonElement>('.minimize-chat button')!.click();
    f.detectChanges();
    expect(panel.hidden).toBeTrue();
    expect(state.mounted()).toBeTrue();
    f.destroy();
  });
  it('drags the RTL boundary, retains the live chat and stops resizing after release',()=>{
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.detectChanges();state.open();f.detectChanges();
    const panel=f.debugElement.query(By.directive(AiChatComponent)).componentInstance as AiChatComponent;
    const original=panel.chat;original!.draft='נשארת';
    const handle=f.nativeElement.querySelector('.chat-width-handle'),workspace=f.nativeElement.querySelector('.app-workspace');
    spyOn(handle,'setPointerCapture');
    handle.dispatchEvent(new PointerEvent('pointerdown',{pointerId:7,button:0,bubbles:true}));
    handle.dispatchEvent(new PointerEvent('pointermove',{pointerId:7,clientX:workspace.getBoundingClientRect().right-600,bubbles:true}));f.detectChanges();
    expect(state.width()).toBe(600);expect(state.resizing()).toBeTrue();
    expect(Math.round(f.nativeElement.querySelector('.app-content').getBoundingClientRect().width)).toBe(600);
    expect(panel.chat).toBe(original);expect(original!.draft).toBe('נשארת');
    handle.dispatchEvent(new PointerEvent('pointerup',{pointerId:7,bubbles:true}));
    handle.dispatchEvent(new PointerEvent('pointermove',{pointerId:7,clientX:0,bubbles:true}));
    expect(state.resizing()).toBeFalse();expect(state.width()).toBe(600);
    state.toggleSize();f.detectChanges();expect(f.nativeElement.querySelector('.chat-width-handle')).toBeNull();
    expect(Math.round(f.nativeElement.querySelector('app-ai-chat').getBoundingClientRect().width)).toBe(1200);
    state.toggleSize();f.detectChanges();expect(state.width()).toBe(600);expect(panel.chat).toBe(original);
  });
  it('supports keyboard resizing with limits, reset, and retained custom width after reopening',()=>{
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.detectChanges();state.open();f.detectChanges();
    const handle=f.nativeElement.querySelector('.chat-width-handle');
    handle.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));f.detectChanges();
    expect(state.width()).toBe(441);expect(handle.getAttribute('aria-valuenow')).toBe('441');
    handle.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));f.detectChanges();expect(state.width()).toBe(880);
    handle.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}));f.detectChanges();expect(state.width()).toBe(320);
    handle.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));f.detectChanges();expect(state.width()).toBe(421);
    state.setWidth(560,1200);state.close();f.detectChanges();state.open();f.detectChanges();expect(state.width()).toBe(560);
  });
  it('keeps two non-overlapping panes on narrow screens instead of covering or hiding the page',()=>{
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.nativeElement.style.width='600px';f.detectChanges();state.open();f.detectChanges();
    f.debugElement.query(By.directive(AiChatComponent)).componentInstance.constrainWidth();f.detectChanges();
    const content=f.nativeElement.querySelector('.app-content'),panel=f.nativeElement.querySelector('app-ai-chat');
    expect(state.width()).toBe(320);expect(getComputedStyle(content).visibility).toBe('visible');
    expect(getComputedStyle(content).display).not.toBe('none');expect(getComputedStyle(panel).position).toBe('static');
    expect(content.getBoundingClientRect().right).toBeLessThanOrEqual(panel.getBoundingClientRect().left+1);
  });
  it('keeps the editable name and all three commands usable at minimum, default and expanded widths',async()=>{
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.detectChanges();state.open();f.detectChanges();await f.whenStable();
    const panel=f.debugElement.query(By.directive(AiChatComponent)).componentInstance as AiChatComponent;
    panel.chat!.conversationName.set('בדיקת הוצאות שנתיות ושיחה עם שם ארוך');panel.chat!.chat()!.messages.push({id:'u',role:'user',parts:[{type:'text',text:'הוצאות'}]});
    for(const width of [320,421,880]){
      state.setWidth(width,1200);f.detectChanges();
      const commands=f.nativeElement.querySelector('.panel-commands').getBoundingClientRect(),title=f.nativeElement.querySelector('.conversation-heading').getBoundingClientRect();
      expect(title.width).toBeGreaterThan(0);expect(title.right).toBeLessThanOrEqual(commands.left);expect(f.nativeElement.querySelectorAll('.panel-commands button').length).toBe(3);
      const name=f.nativeElement.querySelector('app-conversation-name');name.querySelector('button').click();f.detectChanges();
      expect(name.scrollWidth).toBeLessThanOrEqual(Math.ceil(name.getBoundingClientRect().width)+1);
      name.querySelector('input').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));f.detectChanges();
      // Escape from the editor cancels editing without minimizing the panel.
      expect(state.isOpen()).toBeTrue();
    }
    state.toggleSize();f.detectChanges();expect(f.nativeElement.querySelector('.conversation-heading').getBoundingClientRect().width).toBeGreaterThan(800);
  });
  it('captures panel headers in the same browser session when the visual recorder is attached',async()=>{
    if(!(window as any).__recordConversationVisuals)return;
    const f=TestBed.createComponent(Host),state=f.componentInstance.state;f.detectChanges();state.open();f.detectChanges();await f.whenStable();
    const panel=f.debugElement.query(By.directive(AiChatComponent)).componentInstance as AiChatComponent;
    panel.chat!.conversationName.set('הוצאות דלק שנתיות');panel.chat!.chat()!.messages.push({id:'u',role:'user',parts:[{type:'text',text:'כמה הוצאתי על דלק השנה?'}]});
    for(const width of [320,421,880]){
      state.setWidth(width,1200);f.detectChanges();
      (window as any).__conversationShot='panel-'+width;
      await new Promise<void>((resolve,reject)=>{const started=Date.now();const timer=setInterval(()=>{if(!(window as any).__conversationShot){clearInterval(timer);resolve();}else if(Date.now()-started>5000){clearInterval(timer);reject(Error('Visual recorder timed out'));}},50);});
    }
  },20000);
  it('does not write panel conversation IDs into the current page URL',()=>{
    const p:any=Object.create(DevAgentPage.prototype),navigate=jasmine.createSpy();
    Object.assign(p,{questionDrafts:signal({}),editNotes:signal({}),editingApproval:signal(null),interactionPending:signal(new Set()),conversationName:signal(null),metadataGeneration:0,context:signal(null),ending:signal(false),conversationStore:{deleting:signal(new Set())},assistantPanel:true,onboardingBusiness:null,apiUrl:'http://127.0.0.1:3000/',locale:signal('he'),loadGeneration:0,chat:signal(null),loading:signal(null),router:{navigate},auth:{token:async()=>null,clientId:()=>null},scrollDown:()=>{}});
    p.startChat({agentUserId:'admin',clientId:null},crypto.randomUUID(),[]);expect(navigate).not.toHaveBeenCalled();
  });
});
