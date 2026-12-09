import { signal } from '@angular/core';
import { DevAgentPage } from './dev-agent.page';
describe('STOP then immediate send', () => {
 let page:any, chat:any, finish:(r:Response)=>void, request:jasmine.Spy;
 beforeEach(()=>{
 chat={id:'conversation',status:'streaming',stop:jasmine.createSpy().and.callFake(async()=>{chat.status='ready';}),sendMessage:jasmine.createSpy().and.resolveTo()};
 page=Object.create(DevAgentPage.prototype);
 Object.assign(page,{ending:signal(false),conversationStore:{deleting:signal(new Set())},chat:signal(chat),context:signal({agentUserId:'owner',clientId:'client'}),draft:'continue',apiUrl:'http://localhost:3000/',auth:{token:async()=>'token',clientId:()=>'client'},setupError:signal(null),scrollDown:()=>{}});
 request=spyOn(window,'fetch').and.callFake(()=>new Promise<Response>(resolve=>{finish=resolve;}));
 });
 async function started(){await Promise.resolve();await Promise.resolve();await Promise.resolve();await Promise.resolve();}
 it('waits for authenticated server cancellation before sending',async()=>{
 page.stop();const sending=page.send();await started();
 expect(request).toHaveBeenCalledWith('http://localhost:3000/api/agent/chats/conversation/stop',{method:'POST',headers:{Authorization:'Bearer token','x-client-user-id':'client'}});
 expect(chat.sendMessage).not.toHaveBeenCalled();finish(new Response(null,{status:204}));await sending;
 expect(chat.sendMessage).toHaveBeenCalledOnceWith({text:'continue'});
 });
 it('keeps the draft on cancellation failure and deduplicates STOP',async()=>{
 page.stop();page.stop();const sending=page.send();await started();finish(new Response(null,{status:500}));await sending;
 expect(request).toHaveBeenCalledTimes(1);expect(chat.sendMessage).not.toHaveBeenCalled();expect(page.draft).toBe('continue');expect(page.setupError()).toContain('בשרת');
 });
 it('does not send into a switched conversation',async()=>{
 page.stop();const sending=page.send();await started();page.chat.set({...chat,id:'other'});finish(new Response(null,{status:204}));await sending;expect(chat.sendMessage).not.toHaveBeenCalled();
 });
});
