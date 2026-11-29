import { TestBed } from "@angular/core/testing";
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
    });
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
  it("renders the entire conversation inside an accessible modal", async () => {
    spyOn(OnboardingPage.prototype, 'ngOnInit').and.resolveTo();
    const fixture = TestBed.createComponent(OnboardingPage);
    const view = fixture.componentInstance;

    view.snapshot.set(snapshot());
    view.businesses.set([{ number: "111", name: "סטודיו בדיקה" }]);
    fixture.detectChanges();
    await fixture.whenStable();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector('[aria-label="שיחת ההיכרות"]')).not.toBeNull();
    expect(
      fixture.nativeElement.querySelector("main .conversation")
    ).toBeNull();
    fixture.destroy();
  });
});
