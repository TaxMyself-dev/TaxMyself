import { TestBed } from "@angular/core/testing";
import { signal } from '@angular/core';
import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { provideRouter } from "@angular/router";
import { provideNoopAnimations } from "@angular/platform-browser/animations";
import { AngularFireAuth } from "@angular/fire/compat/auth";
import { of } from "rxjs";
import { OnboardingPage } from "./onboarding.page";
import { INTRO_STEPS } from "./onboarding-flow";
import { AgentVoice, VoiceEvents } from '../dev-agent/agent-voice';

describe("onboarding popup flow", () => {
  let page: OnboardingPage;
  let http: HttpTestingController;
  const snapshot = () => ({
    businessNumber: "111",
    version: { person: 1, business: 2 },
    invitation: "started",
    story: { person: "", business: "", approved: "" },
    facts: [],
    turns: [],
    missing: [],
    opening: "ספר לי קצת על העסק",
    fields: INTRO_STEPS.map((step) => ({
      key: step.key,
      label: step.key,
      question: "שאלה " + step.key,
      scope: "business",
      value: null,
      state: "unasked",
    })),
  });
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        { provide: AngularFireAuth, useValue: { idToken: of("token") } },
      ],
    });
    TestBed.overrideComponent(OnboardingPage, {add:{providers:[{provide:AngularFireAuth,useValue:{idToken:of('fixture')}}]}});
    page = TestBed.runInInjectionContext(() => new OnboardingPage());
    http = TestBed.inject(HttpTestingController);
    page.selected = "111";
    page.businesses.set([{ number: "111", name: "סטודיו בדיקה" }]);
    page.snapshot.set(snapshot());
    page.chat.set({
      status: "ready",
      messages: [],
      sendMessage: jasmine.createSpy().and.resolveTo(),
    } as any);
  });
  afterEach(() => http.verify());
  it("has seven guided questions plus narrative and counts explicit skips", () => {
    expect(page.progress()).toBe(0);
    const state = snapshot();
    state.turns = [{ source_text: "סיפור", assistant_text: "" }] as any;
    state.fields[0].state = "known";
    state.fields[1].state = "skipped";
    page.snapshot.set(state);
    expect(page.progress()).toBe(3);
    expect(page.guidedQuestion()?.key).toBe("workplace");
    expect(page.summaryFields().length).toBe(0);
  });
  it("sends the explicit skip only to the dedicated onboarding conversation", async () => {
    await page.skip();
    expect(page.chat()!.sendMessage).toHaveBeenCalledWith({
      text: jasmine.stringContaining("activity"),
    }, {body:{onboardingAnswer:{field:"activity",choice:"__skip__",version:{person:1,business:2}}}});
    expect(page.draft).toBe("");
  });
  it("does not replace an unsent draft with a quick answer", async () => {
    page.draft = "טיוטה";
    await page.answer("ייעוץ");
    expect(page.chat()!.sendMessage).not.toHaveBeenCalled();
    expect(page.draft).toBe("טיוטה");
  });
  it("saves the edited summary with scope and versions, then reopens it", async () => {
    page.summaryText.set("ישן");
    page.editSummary();
    page.summaryDraft = "סיכום ערוך";
    page.finishEditing();
    const saving = page.saveSummary();
    const req = http.expectOne(page.api + "api/agent-profile/summary");
    expect(req.request.body).toEqual({
      businessNumber: "111",
      version: { person: 1, business: 2 },
      summary: "סיכום ערוך",
    });
    const state = snapshot();
    state.story.approved = "סיכום ערוך";
    req.flush(state);
    await saving;
    expect(page.saved()).toBeTrue();
    page.closeDialog();
    page.showSavedSummary();
    expect(page.visible()).toBeTrue();
    expect(page.summaryText()).toBe("סיכום ערוך");
  });
  it("keeps the summary draft after a version conflict without showing success", async () => {
    page.summaryText.set("לא לאבד");
    const saving = page.saveSummary();
    http
      .expectOne(page.api + "api/agent-profile/summary")
      .flush({}, { status: 409, statusText: "Conflict" });
    await saving;
    expect(page.saved()).toBeFalse();
    expect(page.summaryText()).toBe("לא לאבד");
    expect(page.error()).toContain("הפרופיל השתנה");
  });
  it("refreshes versions without discarding an unsaved summary", async () => {
    page.summary.set(true);
    page.summaryText.set("סיכום ערוך שלא נשמר");
    spyOn<any>(page, "openChat").and.resolveTo();
    const refreshing = page.refresh();
    const request = http.expectOne(r => r.url === page.api + "api/agent-profile");
    const next = snapshot();
    next.version.business = 3;
    request.flush(next);
    await refreshing;
    expect(page.summary()).toBeTrue();
    expect(page.summaryText()).toBe("סיכום ערוך שלא נשמר");
    expect(page.snapshot()?.version.business).toBe(3);
    expect(page.saved()).toBeFalse();
  });
  it('hides waiting on the first visible streamed text while keeping the chat busy', () => {
    const status=signal('streaming');
    const turns=signal<any[]>([
      {id:'old',role:'assistant',parts:[{type:'text',text:'תשובה קודמת'}]},
      {id:'user',role:'user',parts:[{type:'text',text:'שאלה חדשה'}]},
    ]);
    page.chat.set({get status(){return status();},get messages(){return turns();}} as any);
    expect(page.waitingForResponse()).toBeTrue();
    turns.update(messages=>[...messages,{id:'answer',role:'assistant',parts:[{type:'text',text:' ' }]}]);
    expect(page.waitingForResponse()).toBeTrue();
    turns.update(messages=>[...messages.slice(0,-1),{id:'answer',role:'assistant',parts:[{type:'text',text:'התחלת תשובה'}]}]);
    expect(page.waitingForResponse()).toBeFalse();
    expect(page.busy()).toBeTrue();
    turns.update(messages=>[...messages,{id:'next',role:'user',parts:[{type:'text',text:'עוד שאלה'}]}]);
    expect(page.waitingForResponse()).toBeTrue();
    status.set('ready');
    expect(page.waitingForResponse()).toBeFalse();
  });
  it('hides the summary waiting line once its answer starts too', () => {
    page.summarizing.set(true);
    expect(page.waitingForResponse()).toBeTrue();
    page.chat.set({status:'streaming',messages:[{id:'summary',role:'assistant',parts:[{type:'text',text:'הסיפור שלך'}]}]} as any);
    expect(page.waitingForResponse()).toBeFalse();
  });
  it("renders the entire conversation inside an accessible modal", async () => {
    spyOn(OnboardingPage.prototype, 'ngOnInit').and.resolveTo();
    const previousDisplay=document.body.style.display;
    document.body.style.display='block';
    const fixture = TestBed.createComponent(OnboardingPage);
    const view = fixture.componentInstance;

    view.snapshot.set(snapshot());
    const send = jasmine.createSpy('send').and.resolveTo();
    view.chat.set({status:'ready', messages:[{id:'user',role:'user',parts:[{type:'text',text:'אני נגר עצמאי'}]}], sendMessage:send, stop:async()=>{}} as any);
    view.agentUserId.set('owner');
    view.selected="111";
    view.businesses.set([{ number: "111", name: "סטודיו בדיקה" },{number:"222",name:"עסק נוסף"}]);
    fixture.detectChanges();
    await fixture.whenStable();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector('[aria-label="שיחת ההיכרות"]')).not.toBeNull();
    expect(dialog?.querySelector('.step-count')).toBeNull();
    expect(dialog?.querySelectorAll('.chat-header').length).toBe(1);
    expect(document.getElementById(dialog!.getAttribute('aria-labelledby')!)).not.toBeNull();
    expect(dialog?.querySelector('.chat-header')?.textContent).toContain('היכרות עם העסק');
    expect(dialog?.querySelector('.conversation-heading, .chat-welcome, .progress-track, .business-switch, .conversation-note')).toBeNull();
    expect(dialog?.querySelector('.turns .quick-options')).not.toBeNull();
    expect(dialog?.querySelector('.microphone button')?.classList.contains('yellow')).toBeTrue();
    const input=dialog!.querySelector('.composer textarea') as HTMLTextAreaElement;
    expect(input.rows).toBe(1);
    expect(input.placeholder).toBe('תשאל אותי הכל…');
    const composer=dialog!.querySelector('.composer')!;
    expect(composer.nextElementSibling?.classList.contains('conversation-controls')).toBeTrue();
    expect(dialog?.textContent).not.toContain('העתקת התשובה');
    expect(dialog?.querySelector('.pi-copy')).toBeNull();
    expect(
      fixture.nativeElement.querySelector("main .conversation")
    ).toBeNull();
    const dialogRect=dialog!.getBoundingClientRect();
    const log=dialog!.querySelector('.turns')!;
    const logRect=log.getBoundingClientRect();
    console.info('Compact onboarding layout', JSON.stringify({width:innerWidth,height:innerHeight,dialogHeight:dialogRect.height,chatHeight:logRect.height,chatRatio:logRect.height/dialogRect.height}));
    expect(logRect.height).toBeGreaterThan(dialogRect.height * 2 / 3);
    expect(dialog!.querySelector('.p-dialog-header')!.getBoundingClientRect().height).toBeLessThan(80);
    expect(dialog!.querySelector('.conversation')!.scrollWidth).toBeLessThanOrEqual(dialog!.querySelector('.conversation')!.clientWidth + 1);
    expect(dialog!.querySelector('.conversation-controls')!.getBoundingClientRect().bottom).toBeLessThanOrEqual(dialogRect.bottom);
    const skip = Array.from(dialog!.querySelectorAll('button')).find(button => button.textContent?.trim() === 'דילוג על השאלה')!;
    expect(skip.disabled).toBeFalse();
    skip.click();
    await fixture.whenStable();
    expect(send).toHaveBeenCalledTimes(1);
    expect(dialog!.querySelector('app-p-button[buttontext="הקלטת הודעה קולית"]')).not.toBeNull();
    fixture.destroy();
    document.body.style.display=previousDisplay;
  });
  it('does not consume quick answers while the chat is unavailable', async () => {
    page.chat.set(null);
    expect(page.canInteract()).toBeFalse();
    await page.skip();
    expect(page.draft).toBe('');
    expect(page.error()).toContain('רענון המידע');
    await page.answer('ייעוץ');
    expect(page.draft).toBe('');
  });
  it('retains a typed draft when the SDK reports a failed send', async () => {
    const chat:any={status:'ready',messages:[],sendMessage:async()=>{chat.status='error';}};
    page.chat.set(chat);
    page.draft='לא לאבד טקסט';
    await page.send();
    expect(page.draft).toBe('לא לאבד טקסט');
  });
  it('sends dictated text to this onboarding chat without replacing the typed draft', async () => {
    let events!:VoiceEvents;
    const voice=new AgentVoice(async (_options,e)=>{events=e;return {stop:async()=>{e.text('תשובה קולית');},cancel:()=>{}};});
    Object.assign(page,{voice});
    page.agentUserId.set('owner');
    page.draft='טיוטה קיימת';
    await page.startVoice();
    events.captureStarted();events.connected();
    await voice.finish();
    expect(page.chat()!.sendMessage).toHaveBeenCalledOnceWith({text:'תשובה קולית'});
    expect(page.draft).toBe('טיוטה קיימת');
  });
  it('cancels recording when the popup closes and never sends late audio', async () => {
    let events!:VoiceEvents;
    const cancel=jasmine.createSpy('cancel');
    const voice=new AgentVoice(async (_options,e)=>{events=e;return {stop:async()=>{},cancel};});
    Object.assign(page,{voice});page.agentUserId.set('owner');
    await page.startVoice();events.captureStarted();events.connected();
    page.closeDialog();events.text('מאוחר');await voice.finish();
    expect(cancel).toHaveBeenCalled();
    expect(page.chat()!.sendMessage).not.toHaveBeenCalled();
    expect(voice.active).toBeFalse();
  });
  it('recovers from summary send failure instead of leaving the popup thinking forever', async () => {
    (page.chat()!.sendMessage as jasmine.Spy).and.rejectWith(new Error('offline'));
    await page.finish();
    expect(page.summarizing()).toBeFalse();
    expect(page.error()).toContain('לא הצלחנו להכין');
  });
  it('sends a button choice with its field and displayed profile version', async () => {
    await page.answer('ייעוץ');
    expect(page.chat()!.sendMessage).toHaveBeenCalledWith({text:'activity: ייעוץ'},{body:{onboardingAnswer:{field:'activity',choice:'ייעוץ',version:{person:1,business:2}}}});
  });
  it('keeps typed messages on the unrestricted conversational path', async () => {
    page.draft='אני רוצה להסביר משהו אחר';
    await page.send();
    expect(page.chat()!.sendMessage).toHaveBeenCalledWith({text:'אני רוצה להסביר משהו אחר'});
  });

});
