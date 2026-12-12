import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { of } from 'rxjs';
import { ClientPanelService } from '../../services/clients-panel.service';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { DevAgentPage } from './dev-agent.page';

describe('product chat tool presentation',()=>{
 const auth={idToken:of('token'),authState:of(null)};
 const clients={getSelectedClientId:()=>null,selectedClientId$:of(null)};
 const rawTool={type:'tool-queryExpenses',toolCallId:'read',state:'output-available',input:{private:'INPUT_CANARY'},output:{private:'OUTPUT_CANARY'}};
 function message(parts:any[]){return {id:'assistant',role:'assistant',parts};}
 beforeEach(()=>{
  TestBed.configureTestingModule({imports:[DevAgentPage],providers:[provideRouter([]),{provide:AngularFireAuth,useValue:auth},{provide:ClientPanelService,useValue:clients},{provide:MyAgentService,useValue:{context:()=>null}}]});
  TestBed.overrideComponent(DevAgentPage,{add:{providers:[{provide:AngularFireAuth,useValue:auth},{provide:ClientPanelService,useValue:clients}]}});
  TestBed.overrideProvider(AngularFireAuth,{useValue:auth});
  spyOn(DevAgentPage.prototype,'startSession').and.callFake(async function(this:DevAgentPage){this.loading.set(null);});
 });
 function render(parts:any[],status='ready',panel=false,expanded=false,diagnostic=false,onboarding=false){
  const fixture=TestBed.createComponent(DevAgentPage),page=fixture.componentInstance;
  fixture.componentRef.setInput('assistantPanel',panel);fixture.componentRef.setInput('assistantExpanded',expanded);
  if(onboarding)fixture.componentRef.setInput('onboardingBusiness','123');
  Object.defineProperty(page,'diagnosticView',{value:diagnostic});
  const chat:any={id:'chat',status,messages:[{id:'user',role:'user',parts:[{type:'text',text:'בדיקת הוצאות'}]},message(parts)],stop:async()=>{}};
  page.chat.set(chat);page.loading.set(null);fixture.detectChanges();
  return {fixture,page,chat,element:fixture.nativeElement as HTMLElement};
 }
 for(const mode of ['route','panel','expanded','onboarding']){
  it('hides tools, reasoning and metadata in '+mode+' without empty assistant bubbles',()=>{
   const {element}=render([rawTool,{type:'reasoning',text:'REASONING_CANARY'},{type:'data-debug',data:'DATA_CANARY'},{type:'text',text:''}],'streaming',mode==='panel'||mode==='expanded',mode==='expanded',false,mode==='onboarding');
   expect(element.querySelector('.message.assistant')).toBeNull();expect(element.querySelector('.thinking[role=status]')).not.toBeNull();
   expect(element.querySelector('.tool,.reasoning,.data,.status')).toBeNull();expect(element.textContent).not.toContain('queryExpenses');expect(element.textContent).not.toContain('CANARY');
  });
 }
 it('keeps thinking during tools after an introductory text and removes it on completion',()=>{
  const {fixture,element,chat}=render([{type:'text',text:'בודק את ההוצאות'},rawTool],'streaming',true);
  expect(element.querySelector('.thinking')).not.toBeNull();expect(element.textContent).toContain('בודק את ההוצאות');expect(element.textContent).not.toContain('queryExpenses');
  chat.status='ready';chat.messages[1].parts.push({type:'text',text:'הכי הרבה הוצאת על שכירות'});fixture.detectChanges();
  expect(element.querySelector('.thinking')).toBeNull();expect(element.textContent).toContain('הכי הרבה הוצאת על שכירות');expect(element.textContent).not.toContain('בודק את ההוצאות');
 });
 it('shows only the last completed step and preserves all final paragraphs and stored parts',()=>{
  const parts=[{type:'step-start'},{type:'text',text:'אבדוק את שנת 2025'},rawTool,{type:'step-start'},{type:'text',text:'זו התשובה הסופית',state:'done'},{type:'text',text:'פסקה נוספת',state:'done'}];
  const {page,chat,element}=render(parts);expect(element.textContent).not.toContain('אבדוק את שנת 2025');expect(element.textContent).toContain('זו התשובה הסופית');expect(element.textContent).toContain('פסקה נוספת');
  expect(chat.messages[1].parts).toBe(parts);expect(parts.length).toBe(6);expect(page.messageParts(chat.messages[1],chat).length).toBe(5);
 });
 it('does not truncate ordinary answers with multiple text parts and no tool steps',()=>{
  const {element}=render([{type:'text',text:'חלק ראשון'},{type:'text',text:'חלק שני'}]);expect(element.textContent).toContain('חלק ראשון');expect(element.textContent).toContain('חלק שני');
 });
 it('keeps the introduction if a tool turn ended without a final text answer',()=>{
  const {element}=render([{type:'text',text:'בודק את ההוצאות'},rawTool,{type:'step-start'}]);expect(element.textContent).toContain('בודק את ההוצאות');
 });
 it('keeps partial text after interruption or a stream error',()=>{
  const parts=[{type:'text',text:'אבדוק קודם'},rawTool,{type:'text',text:'תשובה חלקית',state:'streaming'}];
  const {fixture,chat,element}=render(parts);expect(element.textContent).toContain('אבדוק קודם');expect(element.textContent).toContain('תשובה חלקית');
  chat.status='error';parts[2].state='done';fixture.detectChanges();expect(element.textContent).toContain('אבדוק קודם');
 });
 it('filters old completed answers while the next turn is streaming',()=>{
  const {fixture,chat,element}=render([{type:'text',text:'הקדמה ישנה'},rawTool,{type:'text',text:'תשובה ישנה'}],'streaming');
  chat.messages.push({id:'next-user',role:'user',parts:[{type:'text',text:'ומה ב־2025?'}]},{id:'next-answer',role:'assistant',parts:[{type:'text',text:'בודק כעת את 2025'}]});fixture.detectChanges();
  expect(element.textContent).not.toContain('הקדמה ישנה');expect(element.textContent).toContain('תשובה ישנה');expect(element.textContent).toContain('בודק כעת את 2025');expect(element.querySelector('.thinking')).not.toBeNull();
 });
 it('preserves question and approval parts alongside the final text',()=>{
  const {fixture,page,element}=render([{type:'text',text:'הקדמה להסתרה'},rawTool,{type:'text',text:'הסבר סופי'}]);spyOn(page,'approvalView').and.returnValue({id:'approval',active:true} as any);fixture.detectChanges();
  expect(element.textContent).not.toContain('הקדמה להסתרה');expect(element.querySelector('.approve')).not.toBeNull();expect(element.textContent).toContain('הסבר סופי');
 });
 it('keeps the entire transcript in diagnostic mode',()=>{
  const {element}=render([{type:'text',text:'הקדמה טכנית'},rawTool,{type:'text',text:'תשובה סופית'}],'ready',false,false,true);expect(element.textContent).toContain('הקדמה טכנית');expect(element.textContent).toContain('תשובה סופית');
 });
 it('keeps technical details in the diagnostic route',()=>{
  const {element}=render([rawTool,{type:'reasoning',text:'REASONING_CANARY'},{type:'data-debug',data:'DATA_CANARY'}],'ready',false,false,true);
  expect(element.querySelector('.tool')).not.toBeNull();expect(element.querySelector('.reasoning')).not.toBeNull();expect(element.querySelector('.data')).not.toBeNull();expect(element.textContent).toContain('OUTPUT_CANARY');
 });
 it('preserves an actionable question without revealing tool details',()=>{
  const {fixture,page,element}=render([{type:'tool-askUserQuestion',toolCallId:'question',state:'input-available',input:{question:'איזה עסק לבדוק?',options:[{label:'העסק שלי',value:'own'}]}}]);
  const answer=spyOn(page,'answerQuestion');(element.querySelector('.question-options button') as HTMLButtonElement).click();fixture.detectChanges();
  expect(element.textContent).toContain('איזה עסק לבדוק?');expect(answer).toHaveBeenCalled();expect(element.querySelector('.tool')).toBeNull();
 });
 it('preserves approval controls with product wording instead of tool names',()=>{
  const {fixture,page,element}=render([rawTool]);spyOn(page,'approvalView').and.returnValue({id:'approval',active:true} as any);const answer=spyOn(page,'answerApproval');fixture.detectChanges();
  expect(element.textContent).toContain('בקשת פעולה');expect(element.textContent).not.toContain('queryExpenses');expect((element.querySelector('.approve button') as HTMLButtonElement).disabled).toBeTrue();expect(answer).not.toHaveBeenCalled();
 });
});
