import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { of } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { ClientPanelService } from 'src/app/services/clients-panel.service';
import { DevAgentPage } from './dev-agent.page';

describe('chat startup', () => {
  function page() {
    const p: any = Object.create(DevAgentPage.prototype);
    Object.assign(p, {conversationName:signal(null),metadataGeneration:0,ending:signal(false),conversationStore:{deleting:signal(new Set()),list:async()=>[]},loading: signal(null), loadGeneration: 0, chat: signal(null),
      context: signal({agentUserId:'owner',clientId:null}), setupError:signal(null),
      auth:{token:async()=>null,clientId:()=>null},apiUrl:'http://127.0.0.1:3001/', draft:'draft'});
    return p;
  }
  function deferredRead() {
    let resolve!: (response: Response) => void;
    spyOn(window,'fetch').and.returnValue(new Promise<Response>(r=>resolve=r));
    return () => resolve(new Response(JSON.stringify(JSON.stringify([{id:'m',role:'user',parts:[{type:'text',text:'old'}]}]))));
  }
  it('renders an editable composer before the session resolves and cannot send', async () => {
    TestBed.configureTestingModule({imports:[DevAgentPage],providers:[
      {provide:AngularFireAuth,useValue:{authState:of(null)}},
      {provide:ClientPanelService,useValue:{getSelectedClientId:()=>null,selectedClientId$:of(null)}},
      {provide:ActivatedRoute,useValue:{snapshot:{queryParamMap:convertToParamMap({})}}},
      {provide:Router,useValue:{navigate:()=>Promise.resolve(true)}}]});
    TestBed.overrideComponent(DevAgentPage, {add:{providers:[{provide:AngularFireAuth,useValue:{authState:of(null)}},{provide:ClientPanelService,useValue:{getSelectedClientId:()=>null,selectedClientId$:of(null)}}]}});
    TestBed.overrideProvider(MyAgentService, {useValue:{context:()=>null}});
    TestBed.overrideProvider(ClientPanelService, {useValue:{getSelectedClientId:()=>null,selectedClientId$:of(null)}});
    const fixture=TestBed.createComponent(DevAgentPage);
    spyOn(fixture.componentInstance,'startSession').and.returnValue(new Promise<void>(()=>{}));
    fixture.detectChanges();
    const textarea=fixture.nativeElement.querySelector('textarea');
    expect(textarea).not.toBeNull();
    expect(textarea.disabled).toBeFalse();
    expect(fixture.nativeElement.querySelector('[role=status]').textContent).toContain('מתחבר');
    textarea.value='draft'; textarea.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    fixture.componentInstance.send();
    expect(fixture.componentInstance.draft).toBe('draft');
    expect(fixture.nativeElement.querySelector('.composer button').disabled).toBeTrue();
    const voice=fixture.componentInstance.voice;
    voice.state.set('recording'); voice.seconds.set(65); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea')).toBeNull();
    expect(fixture.nativeElement.querySelector('.voice-time').textContent).toBe('1:05');
    expect(fixture.nativeElement.querySelector('.voice-send .pi-arrow-up')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.voice-discard .pi-trash')).not.toBeNull();
    fixture.nativeElement.querySelector('.voice-discard').click(); fixture.detectChanges();
    await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea').value).toBe('draft');
    fixture.destroy();
  });
  it('waits for history, keeps the draft and resumes only after loading', async () => {
    const finish=deferredRead(); const p=page();
    const resume=jasmine.createSpy('resume');
    const start=spyOn(p,'startChat').and.returnValue({resumeStream:resume});
    const pending=p.openChat('stored');
    expect(p.loading()).toBe('history'); expect(start).not.toHaveBeenCalled();
    p.send(); expect(p.draft).toBe('draft');
    finish(); await pending;
    expect(start).toHaveBeenCalledWith(p.context(),'stored',jasmine.arrayContaining([jasmine.objectContaining({id:'m'})]));
    expect(resume).toHaveBeenCalledTimes(1); expect(p.draft).toBe('draft');
  });
  it('does not replace a new chat with an older history response', async () => {
    const finish=deferredRead(); const p=page();
    const start=spyOn(p,'startChat').and.returnValue({resumeStream:jasmine.createSpy()});
    const pending=p.openChat('old'); p.newChat();
    finish(); await pending;
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.calls.first().args[1]).not.toBe('old');
  });
  it('discards history after the client changes or the page is destroyed', async () => {
    const finish=deferredRead(); const p=page();
    const start=spyOn(p,'startChat');
    const pending=p.openChat('old'); p.auth.clientId=()=> 'other'; p.ngOnDestroy();
    finish(); await pending;
    expect(start).not.toHaveBeenCalled(); expect(p.setupError()).toBeNull();
  });
});

describe('shared chat popup boundaries',()=>{
 function prototypePage():any{
  const p:any=Object.create(DevAgentPage.prototype);
  Object.assign(p,{conversationName:signal(null),metadataGeneration:0,ending:signal(false),conversationStore:{deleting:signal(new Set()),list:async()=>[]},loading:signal(null),loadGeneration:0,chat:signal(null),context:signal({agentUserId:crypto.randomUUID(),clientId:null}),setupError:signal(null),locale:signal('he'),auth:{token:async()=>null,clientId:()=>null},apiUrl:'http://localhost:3094/',router:{navigate:jasmine.createSpy().and.resolveTo(true)},turnCompleted:{emit:jasmine.createSpy()},scrollDown:jasmine.createSpy(),voice:{cancel:jasmine.createSpy()},draft:''});return p;
 }
 it('stores the popup conversation separately without changing main chat URL',()=>{
  const p=prototypePage();p.onboardingBusiness='111';const id=crypto.randomUUID(),context=p.context();
  p.startChat(context,id,[]);
  const key='keepintax:onboarding:'+context.agentUserId+':111';
  expect(localStorage.getItem(key)).toBe(id);expect(p.router.navigate).not.toHaveBeenCalled();localStorage.removeItem(key);
 });
 it('opens an onboarding history only in its popup route, never in ordinary chat',async()=>{
  const p=prototypePage();const start=spyOn(p,'startChat');spyOn(window,'fetch').and.resolveTo(new Response(JSON.stringify(JSON.stringify([{id:'u',role:'user',parts:[{type:'data-onboardingContext',data:{businessNumber:'111'}},{type:'text',text:'שלום'}]}]))));
  await p.openChat('stored');expect(start).not.toHaveBeenCalled();expect(p.router.navigate).toHaveBeenCalledOnceWith(['/agent/onboarding'],{queryParams:{businessNumber:'111'}});
 });
 it('does not load an ordinary conversation into the popup through stale storage',async()=>{
  const p=prototypePage();p.onboardingBusiness='111';const start=spyOn(p,'startChat').and.returnValue({resumeStream:jasmine.createSpy()});
  spyOn(window,'fetch').and.resolveTo(new Response(JSON.stringify(JSON.stringify([{id:'u',role:'user',parts:[{type:'text',text:'הוצאות'}]}]))));
  await p.openChat('wrong-mode');expect(start).toHaveBeenCalledTimes(1);expect(start.calls.first().args[1]).not.toBe('wrong-mode');expect(start.calls.first().args[2]).toEqual([]);
 });
 it('retains a typed draft on SDK send failure without overwriting a later draft',async()=>{
  const p=prototypePage();p.draft='טיוטה';p.chat.set({status:'ready',sendMessage:()=>Promise.reject(Error('offline'))});await p.send();expect(p.draft).toBe('טיוטה');
  p.chat.set({status:'ready',sendMessage:async()=>{p.draft='חדש';throw Error('offline')}});await p.send();expect(p.draft).toBe('חדש');
 });
 it('accepts a saved notice only from an actual typed receipt',()=>{
  const p=prototypePage();expect(p.profileSaveMessage({error:'failed'})).toBeNull();expect(p.profileSaveMessage({profileOperation:'share',version:{person:1,business:2}})).toBe('הפרטים נשמרו');expect(p.profileSaveMessage({profileOperation:'forget_facts',version:{person:1,business:2}})).toBe('המידע נמחק מהזיכרון');
 });
});
