import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { ActivatedRoute, convertToParamMap } from "@angular/router";
import { OnboardingPage } from "./onboarding.page";

describe("onboarding shell around the main chat", () => {
  let page: OnboardingPage, http: HttpTestingController, screen: any;
  const snapshot = () => ({
    businessNumber: "111",
    version: { person: 1, business: 2 },
    story: { person: "", business: "", approved: "" },
    fields: [],
    facts: [],
    turns: [],
    missing: [],
    opening: "ספרו על העסק",
    invitation: "started",
  });
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap({}) } },
        },
      ],
    });
    page = TestBed.runInInjectionContext(() => new OnboardingPage());
    http = TestBed.inject(HttpTestingController);
    screen = {
      chat: signal({
        status: "ready",
        messages: [
          {
            id: "user",
            role: "user",
            parts: [{ type: "text", text: "סיפור" }],
          },
        ],
      }),
      loading: signal(null),
      isBusy: (chat: any) => ["submitted", "streaming"].includes(chat.status),
      voice: { active: false, cancel: jasmine.createSpy() },
      draft: "",
      send: jasmine.createSpy().and.resolveTo(),
      reloadChat: jasmine.createSpy(),
    };
    Object.defineProperty(page, "chatScreen", { value: () => screen });
    page.selected = "111";
    page.snapshot.set(snapshot());
  });
  afterEach(() => http.verify());
  it("skips the actual last question through standard text, without field/choice metadata", async () => {
    await page.skip();
    expect(screen.send).toHaveBeenCalledOnceWith(
      "אני מעדיף לדלג על השאלה האחרונה. אפשר להמשיך לנושא אחר."
    );
  });
  it("keeps an unsent draft intact and cannot send skip/finish while streaming", async () => {
    screen.draft = "טיוטה";
    await page.skip();
    await page.finish();
    expect(screen.send).not.toHaveBeenCalled();
    expect(screen.draft).toBe("טיוטה");
    screen.draft = "";
    screen.chat.set({ ...screen.chat(), status: "streaming" });
    await page.skip();
    await page.finish();
    expect(screen.send).not.toHaveBeenCalled();
  });
  it("requests summary in the same chat and only displays it after a successful completed response", async () => {
    await page.finish();
    expect(screen.send.calls.mostRecent().args[0]).toContain("סכם לי בסיפור");
    expect(page.summary()).toBeFalse();
    const done = page.answerFinished({
      isError: false,
      isAbort: false,
      isDisconnect: false,
      text: "סיכום טבעי",
    });
    http
      .expectOne(page.api + "api/agent-profile?businessNumber=111")
      .flush(snapshot());
    await done;
    expect(page.summary()).toBeTrue();
    expect(page.summaryText()).toBe("סיכום טבעי");
    expect(page.saved()).toBeFalse();
  });
  for (const flag of ["isError", "isAbort", "isDisconnect"] as const)
    it("does not approve an incomplete summary: " + flag, async () => {
      await page.finish();
      const done = page.answerFinished({
        isError: false,
        isAbort: false,
        isDisconnect: false,
        text: "תשובה חלקית",
        [flag]: true,
      });
      http
        .expectOne(page.api + "api/agent-profile?businessNumber=111")
        .flush(snapshot());
      await done;
      expect(page.summary()).toBeFalse();
      expect(page.summarizing()).toBeFalse();
      expect(page.error()).toContain("לא הושלמה");
    });
  it("saves edited summary only on explicit approval, with exact scope and versions", async () => {
    page.summaryText.set("ישן");
    page.editSummary();
    page.summaryDraft = "סיפור ערוך";
    page.finishEditing();
    const done = page.saveSummary();
    const req = http.expectOne(page.api + "api/agent-profile/summary");
    expect(req.request.body).toEqual({
      businessNumber: "111",
      version: snapshot().version,
      summary: "סיפור ערוך",
    });
    req.flush({
      ...snapshot(),
      story: { ...snapshot().story, approved: "סיפור ערוך" },
    });
    await done;
    expect(page.saved()).toBeTrue();
    page.summary.set(false);
    page.showSavedSummary();
    expect(page.summary()).toBeTrue();
    expect(page.summaryText()).toBe("סיפור ערוך");
  });
  it("retains edited summary on a version conflict without claiming approval", async () => {
    page.summaryText.set("טיוטת סיכום");
    const done = page.saveSummary();
    http
      .expectOne(page.api + "api/agent-profile/summary")
      .flush(
        { message: "הפרופיל השתנה" },
        { status: 409, statusText: "Conflict" }
      );
    await done;
    expect(page.saved()).toBeFalse();
    expect(page.summaryText()).toBe("טיוטת סיכום");
    expect(page.error()).toContain("השתנה");
  });
  it("reopens a stale approved summary without dropping it", () => {
    page.snapshot.set({
      ...snapshot(),
      story: { ...snapshot().story, approved: "סיכום שמור" },
      summary: { id: "s", approvedAt: "2026-12-02", current: false },
    });
    page.showSavedSummary();
    expect(page.summaryText()).toBe("סיכום שמור");
    expect(page.saved()).toBeTrue();
  });
  it("deletes only the identified fact with the displayed versions", async () => {
    page.summary.set(true);
    page.summaryText.set("ישן");
    const done = page.forget("fact");
    const req = http.expectOne(page.api + "api/agent-profile/forget");
    expect(req.request.body).toEqual({
      businessNumber: "111",
      factId: "fact",
      version: snapshot().version,
    });
    req.flush(snapshot());
    await done;
    expect(page.summary()).toBeFalse();
    expect(page.summaryText()).toBe("");
  });
  it("refreshes profile versions without discarding an unsaved edited summary", async () => {
    page.summaryText.set("טיוטה");
    page.summary.set(true);
    const done = page.refresh();
    http
      .expectOne(page.api + "api/agent-profile?businessNumber=111")
      .flush({ ...snapshot(), version: { person: 4, business: 7 } });
    await done;
    expect(page.summaryText()).toBe("טיוטה");
    expect(page.snapshot()?.version).toEqual({ person: 4, business: 7 });
  });
  it("cancels the shared voice controller when closing the popup", () => {
    page.closeDialog();
    expect(screen.voice.cancel).toHaveBeenCalledTimes(1);
    expect(page.visible()).toBeFalse();
  });
});
