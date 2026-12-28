import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ConversationStore, ConversationScope, conversationKey, conversationLabel } from './conversation-store.service';
import { ConversationNameComponent } from './conversation-name.component';
import { ConversationHistoryComponent } from './conversation-history.component';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { MyAgentService } from '../my-agent/my-agent.service';
import { AiChatService } from './ai-chat.service';
import { provideRouter } from '@angular/router';
import { Router } from '@angular/router';
import { of } from 'rxjs';
describe('conversation names and history',()=>{
 const scope:ConversationScope={apiUrl:'http://localhost:3001/',context:{agentUserId:'owner',clientId:null},auth:{token:async()=>'token',clientId:()=>null}};
 it('uses a readable old-chat fallback without invoking AI',()=>{expect(conversationLabel({name:null,firstText:'הוצאות דלק'})).toBe('הוצאות דלק');expect(conversationLabel({name:'שם ידני',firstText:'old'})).toBe('שם ידני');});
 it('saves trimmed manual names through the existing change contract and scoped event',async()=>{
  const request=spyOn(window,'fetch').and.resolveTo(new Response(null,{status:204}));const store=new ConversationStore(),events:any[]=[];store.changes.subscribe(event=>events.push(event));
  await store.rename(scope,'chat','  דוח שנתי  ');
  expect(JSON.parse(request.calls.mostRecent().args[1]!.body as string)).toEqual({userId:'owner',conversationId:'chat',change:{name:'דוח שנתי'}});
  expect(events).toEqual([{key:conversationKey(scope,'chat'),name:'דוח שנתי'}]);expect(request.calls.mostRecent().args[0]).not.toContain('nameAgent');
 });
 it('stops a server answer before deleting and emits only after confirmed deletion',async()=>{
  let finish!:(value:Response)=>void;const request=spyOn(window,'fetch').and.callFake(()=>new Promise(resolve=>finish=resolve));const store=new ConversationStore(),events:any[]=[];store.changes.subscribe(e=>events.push(e));
  const pending=store.remove(scope,'chat');await new Promise(resolve=>setTimeout(resolve));expect(request.calls.first().args[0]).toContain('/chats/chat/stop');expect(store.deleting().size).toBe(1);expect(events.length).toBe(0);
  finish(new Response(null,{status:204}));await new Promise(resolve=>setTimeout(resolve));expect(request.calls.mostRecent().args[0]).toContain('deleteAgentChatConversation');expect(events.length).toBe(0);
  finish(new Response(null,{status:204}));await pending;expect(events[0].deleted).toBeTrue();expect(store.deleting().size).toBe(0);
 });
 it('does not delete or announce deletion when stop fails',async()=>{const request=spyOn(window,'fetch').and.resolveTo(new Response(null,{status:500})),store=new ConversationStore();let changed=false;store.changes.subscribe(()=>changed=true);await expectAsync(store.remove(scope,'chat')).toBeRejected();expect(request).toHaveBeenCalledTimes(1);expect(changed).toBeFalse();expect(store.deleting().size).toBe(0);});
 it('renders the shared name editor, saves on Enter and retains draft on failure',async()=>{
  TestBed.configureTestingModule({imports:[ConversationNameComponent],providers:[provideRouter([])]});const f=TestBed.createComponent(ConversationNameComponent),c=f.componentInstance;f.componentRef.setInput('conversationId','chat');f.componentRef.setInput('title','דלק');f.detectChanges();
  c.edit();f.detectChanges();const input=f.nativeElement.querySelector('input');expect(input).not.toBeNull();input.value='שם חדש';input.dispatchEvent(new Event('input'));f.detectChanges();
  c.rename=jasmine.createSpy().and.rejectWith(Error('offline'));await c.save();f.detectChanges();expect(c.editing).toBeTrue();expect(c.draft).toBe('שם חדש');expect(f.nativeElement.querySelector('[role=alert]')).not.toBeNull();
  c.rename=jasmine.createSpy().and.resolveTo();input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await f.whenStable();expect(c.rename).toHaveBeenCalledWith('chat','שם חדש');expect(c.editing).toBeFalse();
 });
 it('gives the mobile conversation name its own line above the actions',()=>{
  TestBed.configureTestingModule({imports:[ConversationNameComponent],providers:[provideRouter([])]});
  const fixture=TestBed.createComponent(ConversationNameComponent);
  fixture.componentRef.setInput('conversationId','chat');
  fixture.componentRef.setInput('title','שם ארוך לשיחה שמופיע בשדה עריכה ברוחב מלא');
  fixture.detectChanges();
  fixture.componentInstance.edit();
  fixture.detectChanges();
  const editor=fixture.nativeElement.querySelector('fieldset') as HTMLFieldSetElement;
  const input=editor.querySelector('input') as HTMLInputElement;
  expect(matchMedia('(max-width: 768px)').matches).toBeTrue();
  expect(getComputedStyle(editor).display).toBe('grid');
  expect(getComputedStyle(input.closest('label')!).gridColumnEnd).toBe('-1');
  expect(input.value).toContain('ברוחב מלא');
  expect(input.getAttribute('aria-label')).toBe('שם השיחה');
  fixture.destroy();
 });
 it('ignores an old rename completion after switching conversations',async()=>{const c=new ConversationNameComponent();let finish!:()=>void;c.conversationId='old';c.draft='old name';c.editing=true;c.rename=()=>new Promise(resolve=>finish=resolve);const pending=c.save();c.conversationId='new';c.ngOnChanges({conversationId:{}});c.editing=true;c.draft='new draft';finish();await pending;expect(c.editing).toBeTrue();expect(c.draft).toBe('new draft');});
 it('limits recent conversations and message search to the chosen business and opens the assistant',async()=>{
  const store=new ConversationStore(),panel={owner:()=> 'owner',openConversation:jasmine.createSpy()};
  spyOn(window,'fetch').and.callFake(async()=>new Response(JSON.stringify({userId:'owner'})));
  const list=spyOn(store,'list').and.resolveTo([{id:'one',name:'דלק',createdAt:'today'}]);
  TestBed.configureTestingModule({imports:[ConversationHistoryComponent],providers:[provideRouter([]),{provide:MyAgentService,useValue:{context:()=> 'owner'}},{provide:AngularFireAuth,useValue:{idToken:of('token')}},{provide:ConversationStore,useValue:store},{provide:AiChatService,useValue:panel}]});
  TestBed.overrideComponent(ConversationHistoryComponent,{add:{providers:[{provide:AngularFireAuth,useValue:{idToken:of('token')}}]}});
  TestBed.overrideProvider(AngularFireAuth,{useValue:{idToken:of('token')}});
  const f=TestBed.createComponent(ConversationHistoryComponent),c=f.componentInstance;
  f.componentRef.setInput('businessNumber','123');f.detectChanges();await f.whenStable();
  c.query='דלק';await c.load();f.detectChanges();
  expect(list.calls.mostRecent().args[1]).toEqual({business:'123',unassigned:false,words:'דלק'});
  expect(f.nativeElement.querySelector('details')).toBeNull();
  c.open('one');expect(panel.openConversation).toHaveBeenCalledWith('one');
  c.toggleScope();await c.load();expect(list.calls.mostRecent().args[1].unassigned).toBeTrue();expect(list.calls.mostRecent().args[1].business).toBeUndefined();f.destroy();
 });
 it('isolates history by owner and makes no requests when viewing a client',async()=>{
  const owner=signal<string|null>('owner'),store=new ConversationStore();let finish!:(rows:any[])=>void;let started!:()=>void;const ready=new Promise<void>(resolve=>started=resolve);
  spyOn(window,'fetch').and.resolveTo(new Response(JSON.stringify({userId:'owner'})));spyOn(store,'list').and.callFake(()=>{started();return new Promise(resolve=>finish=resolve);});
  TestBed.configureTestingModule({imports:[ConversationHistoryComponent],providers:[provideRouter([]),{provide:MyAgentService,useValue:{context:owner}},{provide:AngularFireAuth,useValue:{idToken:of('token')}},{provide:ConversationStore,useValue:store},{provide:AiChatService,useValue:{owner:()=>null}}]});
  TestBed.overrideComponent(ConversationHistoryComponent,{add:{providers:[{provide:AngularFireAuth,useValue:{idToken:of('token')}}]}});
  TestBed.overrideProvider(AngularFireAuth,{useValue:{idToken:of('token')}});
  const f=TestBed.createComponent(ConversationHistoryComponent);f.detectChanges();await ready;owner.set(null);f.detectChanges();finish([{id:'secret',name:'private',createdAt:''}]);await f.whenStable();f.detectChanges();expect(f.componentInstance.rows()).toEqual([]);expect(f.nativeElement.textContent).not.toContain('private');expect(window.fetch).toHaveBeenCalledTimes(1);
 });
});
