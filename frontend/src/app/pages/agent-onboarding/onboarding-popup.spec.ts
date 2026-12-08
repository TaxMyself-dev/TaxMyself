import { ComponentFixture, TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { provideHttpClient } from "@angular/common/http";
import { provideHttpClientTesting } from "@angular/common/http/testing";
import { provideRouter } from "@angular/router";
import { provideNoopAnimations } from "@angular/platform-browser/animations";
import { AngularFireAuth } from "@angular/fire/compat/auth";
import { of } from "rxjs";
import { OnboardingPage } from "./onboarding.page";
import { DevAgentPage } from "../dev-agent/dev-agent.page";
import { ClientPanelService } from "src/app/services/clients-panel.service";
import { MyAgentService } from "../../components/my-agent/my-agent.service";

describe("popup embeds the actual main chat", () => {
  let fixture: ComponentFixture<OnboardingPage>;
  let previousDisplay = "";
  beforeEach(() => {
    previousDisplay = document.body.style.display;
    document.body.style.display = "block";
    const auth = { authState: of(null), idToken: of("fixture") };
    const client = {
      getSelectedClientId: () => null,
      selectedClientId$: of(null),
    };
    TestBed.configureTestingModule({
      imports: [OnboardingPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        { provide: AngularFireAuth, useValue: auth },
        { provide: ClientPanelService, useValue: client },
        { provide: MyAgentService, useValue: { context: () => null } },
      ],
    });
    TestBed.overrideComponent(DevAgentPage, {
      add: {
        providers: [
          { provide: AngularFireAuth, useValue: auth },
          { provide: ClientPanelService, useValue: client },
          { provide: MyAgentService, useValue: { context: () => null } },
        ],
      },
    });
    spyOn(OnboardingPage.prototype, "ngOnInit").and.resolveTo();
    spyOn(DevAgentPage.prototype, "ngOnInit").and.resolveTo();
    fixture = TestBed.createComponent(OnboardingPage);
    document.body.appendChild(fixture.nativeElement);
    const page = fixture.componentInstance;
    page.selected = "111";
    page.businesses.set([{ number: "111", name: "נגרות" }]);
    page.snapshot.set({
      businessNumber: "111",
      version: { person: 0, business: 1 },
      invitation: "started",
      story: { person: "", business: "" },
      facts: [],
      fields: [],
      missing: ["business_stage"],
      turns: [],
      opening: "ספרו לי על העסק",
    });
    fixture.detectChanges();
    const screen = fixture.debugElement.query(By.directive(DevAgentPage))
      .componentInstance as DevAgentPage;
    screen.loading.set(null);
    screen.context.set({ agentUserId: "owner", clientId: null });
    screen.chat.set({
      id: "chat",
      status: "ready",
      messages: [
        { id: "u", role: "user", parts: [{ type: "text", text: "אני נגר" }] },
        {
          id: "a",
          role: "assistant",
          parts: [{ type: "text", text: "אילו עבודות נגרות אתם עושים?" }],
        },
      ],
      stop: jasmine.createSpy(),
      sendMessage: jasmine.createSpy().and.resolveTo(),
    } as any);
    fixture.detectChanges();
  });
  afterEach(() => {
    fixture.destroy();
    fixture.nativeElement.remove();
    document.body.style.display = previousDisplay;
  });
  it("uses the main chat component inside the accessible modal and shows the model question without unrelated choices", async () => {
    await fixture.whenStable();
    fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelector(
      "[role=dialog]"
    ) as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("אילו עבודות נגרות");
    const screen = fixture.debugElement.query(By.directive(DevAgentPage))
      .componentInstance as DevAgentPage;
    expect(fixture.componentInstance.chatScreen()).toBe(screen);
    expect(screen.onboardingBusiness).toBe("111");
    expect(dialog.querySelector(".quick-options")).toBeNull();
    expect(dialog.textContent).not.toContain("לא פעיל כרגע");
    expect(dialog.querySelector(".embedded .bar")).toBeNull();
    expect(dialog.querySelector(".voice-start")).not.toBeNull();
    const messages = dialog.querySelector(".messages") as HTMLElement;
    const bounds = dialog.getBoundingClientRect();
    expect(
      messages.getBoundingClientRect().height / bounds.height
    ).toBeGreaterThan(2 / 3);
  });
  it("hides waiting on first streamed text using the shared renderer", () => {
    const screen = fixture.componentInstance.chatScreen()!;
    const chat = screen.chat()!;
    screen.chat.set({
      ...chat,
      status: "streaming",
      messages: [
        { id: "u", role: "user", parts: [{ type: "text", text: "שאלה" }] },
        { id: "a", role: "assistant", parts: [] },
      ],
    } as any);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector(".thinking")).not.toBeNull();
    screen.chat.set({
      ...screen.chat()!,
      messages: [
        { id: "u", role: "user", parts: [{ type: "text", text: "שאלה" }] },
        {
          id: "a",
          role: "assistant",
          parts: [{ type: "text", text: "תחילת תשובה" }],
        },
      ],
    } as any);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector(".thinking")).toBeNull();
    expect(fixture.componentInstance.busy()).toBeTrue();
  });
  it("never shows a saved notice while the common profile tool is pending", () => {
    const screen = fixture.componentInstance.chatScreen()!;
    const base = screen.chat()!;
    const tool = {
      type: "tool-updateUserProfile",
      toolCallId: "save",
      state: "input-available",
      input: {},
    };
    screen.chat.set({
      ...base,
      status: "streaming",
      messages: [{ id: "a", role: "assistant", parts: [tool] }],
    } as any);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector(".profile-save")).toBeNull();
    screen.chat.set({
      ...base,
      messages: [
        {
          id: "a",
          role: "assistant",
          parts: [{ ...tool, state: "output-error", errorText: "conflict" }],
        },
      ],
    } as any);
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector(".profile-save").textContent
    ).toContain("לא הצלחנו לשמור");
    screen.chat.set({
      ...base,
      messages: [
        {
          id: "a",
          role: "assistant",
          parts: [
            {
              ...tool,
              state: "output-available",
              output: {
                profileOperation: "share",
                version: { person: 0, business: 2 },
              },
            },
          ],
        },
      ],
    } as any);
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector(".profile-save").textContent
    ).toContain("הפרטים נשמרו");
    screen.chat.set({
      ...base,
      messages: [
        {
          id: "a",
          role: "assistant",
          parts: [
            {
              ...tool,
              state: "output-available",
              output: { error: "not a receipt" },
            },
          ],
        },
      ],
    } as any);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector(".profile-save")).toBeNull();
  });
});
