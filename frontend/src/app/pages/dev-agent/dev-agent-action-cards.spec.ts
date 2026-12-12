import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { of } from 'rxjs';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { ClientPanelService } from '../../services/clients-panel.service';
import { DevAgentPage } from './dev-agent.page';
import { actionCard } from './action-card';
import { devAgentApprovalView } from './dev-agent-chat-parts';

describe('AI question and action cards',()=>{
 beforeAll(()=>{document.body.style.setProperty('display','block','important'); const frame=window.frameElement as HTMLElement|null;if(frame)frame.style.cssText='display:block;width:1440px;height:1000px;border:0;';});
 const question:any={type:'tool-askUserQuestion',toolCallId:'q1',state:'input-available',input:{question:'אילו פרטים להוסיף?',options:[]}};
 const action:any={type:'tool-createClient',toolCallId:'a1',state:'approval-requested',input:{name:'אבי נמני',email:'avi@example.com'},approval:{id:'approve1'}};
 beforeEach(()=>{
  TestBed.configureTestingModule({imports:[DevAgentPage],providers:[provideRouter([]),providePrimeNG({theme:{preset:Aura}}),{provide:AngularFireAuth,useValue:{idToken:of('token'),authState:of(null)}},{provide:ClientPanelService,useValue:{getSelectedClientId:()=>null,selectedClientId$:of(null)}},{provide:MyAgentService,useValue:{context:()=>null}}]});
  TestBed.overrideProvider(AngularFireAuth,{useValue:{idToken:of('token'),authState:of(null)}});
  TestBed.overrideComponent(DevAgentPage,{add:{providers:[{provide:AngularFireAuth,useValue:{idToken:of('token'),authState:of(null)}},{provide:ClientPanelService,useValue:{getSelectedClientId:()=>null,selectedClientId$:of(null)}}]}});
  spyOn(DevAgentPage.prototype,'startSession').and.callFake(async function(this:DevAgentPage){this.loading.set(null);});
 });
 function render(parts:any[],mode='panel',width=421){
  const fixture=TestBed.createComponent(DevAgentPage),page=fixture.componentInstance;
  fixture.componentRef.setInput('assistantPanel',mode==='panel'||mode==='expanded');fixture.componentRef.setInput('assistantExpanded',mode==='expanded');
  if(mode==='onboarding')fixture.componentRef.setInput('onboardingBusiness','123');
  const chat:any={id:'chat1',status:'ready',messages:[{id:'assistant1',role:'assistant',parts:structuredClone(parts)}],addToolOutput:jasmine.createSpy().and.resolveTo(),addToolApprovalResponse:jasmine.createSpy().and.resolveTo(),sendMessage:jasmine.createSpy().and.resolveTo(),stop:async()=>{}};
  page.chat.set(chat);page.loading.set(null);const el=fixture.nativeElement as HTMLElement;el.style.cssText=`display:flex;width:${width}px;height:780px;flex-direction:column;`;fixture.detectChanges();return {fixture,page,chat,el};
 }
 it('binds a written answer to the open question, never to approval',async()=>{
  const {fixture,page,chat,el}=render([question]);const input=el.querySelector('.question input') as HTMLInputElement;
  expect(input.getAttribute('aria-label')).toContain(question.input.question);input.value='רק שם, בלי טלפון';input.dispatchEvent(new Event('input'));fixture.detectChanges();
  await page.answerQuestionText(page.question(chat.messages[0].parts[0])!);
  expect(chat.addToolOutput).toHaveBeenCalledWith(jasmine.objectContaining({toolCallId:'q1',output:{text:'רק שם, בלי טלפון'}}));expect(chat.addToolApprovalResponse).not.toHaveBeenCalled();
 });
 it('keeps failed written answers, rejects oversized text and stale questions',async()=>{
  const {page,chat}=render([question]);const q=page.question(chat.messages[0].parts[0])!;
  page.setQuestionDraft('q1','x'.repeat(2001));await page.answerQuestionText(q);expect(chat.addToolOutput).not.toHaveBeenCalled();
  page.setQuestionDraft('q1','התשובה שלי');chat.addToolOutput.and.rejectWith(Error('network'));await page.answerQuestionText(q);expect(page.questionDrafts()['q1']).toBe('התשובה שלי');expect(page.interactionPending().size).toBe(0);
  chat.addToolOutput.calls.reset();chat.messages.push({id:'new-user',role:'user',parts:[]});await page.answerQuestionText(q);expect(chat.addToolOutput).not.toHaveBeenCalled();
 });
 it('prevents double approval, clarification approval and unknown action execution',async()=>{
  const {page,chat}=render([action]);let finish!:()=>void;chat.addToolApprovalResponse.and.returnValue(new Promise<void>(resolve=>finish=resolve));
  const first=page.answerApproval('approve1',true,null,'assistant1');await page.answerApproval('approve1',true,null,'assistant1');expect(chat.addToolApprovalResponse).toHaveBeenCalledTimes(1);finish();await first;
  chat.addToolApprovalResponse.calls.reset();chat.messages[0].parts.push(structuredClone(question));await page.answerApproval('approve1',true,null,'assistant1');expect(chat.addToolApprovalResponse).not.toHaveBeenCalled();
  chat.messages[0].parts=[{...action,type:'tool-unknownAction'}];await page.answerApproval('approve1',true,null,'assistant1');expect(chat.addToolApprovalResponse).not.toHaveBeenCalled();
 });
 it('sends corrections as a new message requiring a fresh approval',async()=>{
  const {page,chat}=render([action]);page.setEditNote('approve1','להוסיף טלפון 0501234567');await page.reviseApproval('approve1','assistant1',chat.messages[0].parts[0]);
  expect(chat.sendMessage).toHaveBeenCalledWith({text:jasmine.stringContaining('0501234567')});expect(chat.addToolApprovalResponse).not.toHaveBeenCalled();expect(chat.sendMessage.calls.mostRecent().args[0].text).toContain('בלי אישור מפורש');
 });
 it('describes exact contact changes, clearing and fallback without raw tool identifiers',()=>{
  const card=actionCard({type:'tool-updateClient',input:{clientRowId:42,changes:{phone:''},expected:{phone:'0501234567'}}} as any);
  expect(card.fields).toEqual([{label:'טלפון',value:'0501234567 ← ללא ערך'}]);expect(card.supported).toBeFalse();expect(actionCard({type:'tool-unknown'}).supported).toBeFalse();
 });
 it('identifies the update target from successful stored lookup and blocks an unidentified target',()=>{
  const update:any={type:'tool-updateClient',toolCallId:'u1',state:'approval-requested',approval:{id:'update1'},input:{clientRowId:42,changes:{phone:'0501234567'},expected:{phone:''}}};
  const lookup:any={type:'tool-listClients',state:'output-available',output:{clients:[{clientRowId:42,name:'הלקוח הנכון'},{clientRowId:43,name:'לקוח אחר'}]}};
  const known=render([lookup,update]);expect(known.el.textContent).toContain('הלקוח הנכון');expect(known.el.textContent).not.toContain('לקוח אחר');expect((known.el.querySelector('.approve button') as HTMLButtonElement).disabled).toBeFalse();
  const missing=render([update]);expect((missing.el.querySelector('.approve button') as HTMLButtonElement).disabled).toBeTrue();
  const failed=actionCard(update,[{role:'assistant',parts:[{...lookup,state:'output-error'}]}]);expect(failed.supported).toBeFalse();
 });
 it('shows closed states after reload, with no executable controls',()=>{
  for(const [state,status] of [['output-available','completed'],['output-denied','denied'],['output-error','error']]){
   const {el,chat}=render([{...action,state,output:{status:'created'}}]);expect(el.querySelector('.approve')).toBeNull();expect(devAgentApprovalView(chat.messages[0].parts[0],'assistant1',chat.messages)?.status).toBe(status);
  }
 });
 for(const mode of ['route','panel','expanded','onboarding']) for(const width of [320,421,960]) it(`fits ${mode} at ${width}px with accessible shared controls`,()=>{
  const {el}=render([question,action],mode,width);const cards=Array.from(el.querySelectorAll<HTMLElement>('.interaction-card'));expect(cards.length).toBe(2);
  for(const card of cards){const rect=card.getBoundingClientRect();expect(rect.width).toBeGreaterThan(100);expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth+1);expect(rect.right).toBeLessThanOrEqual(el.getBoundingClientRect().right+1);}
  expect(el.textContent).toContain('אבי נמני');expect(el.textContent).not.toContain('Approve');expect(el.textContent).not.toContain('tool-createClient');
  expect((el.querySelector('.approve button') as HTMLButtonElement).disabled).toBeTrue();
 });
 it('Enter on the back button never sends changes, while Enter in the field submits them',()=>{
  const {page,fixture,el}=render([action]);page.editingApproval.set('approve1');page.setEditNote('approve1','טלפון חדש');fixture.detectChanges();
  const revise=spyOn(page,'reviseApproval').and.resolveTo();
  const buttons=el.querySelectorAll('.action-revision app-p-button button');
  buttons[buttons.length-1].dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));expect(revise).not.toHaveBeenCalled();
  el.querySelector('.action-revision input')!.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));expect(revise).toHaveBeenCalledOnceWith('approve1','assistant1',jasmine.any(Object));
 });
 it('Enter in a written question field answers that question',()=>{
  const {page,el}=render([question]);const answer=spyOn(page,'answerQuestionText').and.resolveTo();
  el.querySelector('.question-reply input')!.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));expect(answer).toHaveBeenCalledOnceWith(jasmine.objectContaining({toolCallId:'q1'}));
 });
 it('retains tested question, action and edit DOM for visual review in this browser session',()=>{
  const previews:Record<string,{node:HTMLElement;styles:string}>={};
  for(const mode of ['panel','expanded','onboarding']) {
   const q=render([question],mode,mode==='expanded'?960:421);
   previews[mode+'-question']={node:q.el.cloneNode(true) as HTMLElement,styles:Array.from(document.querySelectorAll('style')).map(s=>s.textContent).join('\n')};
   const {el,fixture,page}=render([action],mode,mode==='expanded'?960:421);
   previews[mode]={node:el.cloneNode(true) as HTMLElement,styles:Array.from(document.querySelectorAll('style')).map(s=>s.textContent).join('\n')};
   page.editingApproval.set('approve1');page.setEditNote('approve1','להוסיף טלפון 0501234567');fixture.detectChanges();previews[mode+'-edit']={node:el.cloneNode(true) as HTMLElement,styles:previews[mode].styles};
  }
  (window as any).__showActionCardPreview=(mode:string,width:number)=>{
   document.querySelector('#action-card-visual')?.remove();
   const host=document.createElement('div');host.id='action-card-visual';host.style.cssText='position:fixed;inset:0;background:white;z-index:999999;overflow:auto;';document.body.append(host);
   const root=host.attachShadow({mode:'open'}),style=document.createElement('style');style.textContent=previews[mode].styles;root.append(style);
   const node=previews[mode].node.cloneNode(true) as HTMLElement;node.removeAttribute('id');node.style.width=width+'px';node.style.height='900px';root.append(node);return true;
  };
 });

});
