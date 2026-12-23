import { provideNoopAnimations } from "@angular/platform-browser/animations";
import { TestBed } from "@angular/core/testing";
import { provideHttpClient } from "@angular/common/http";
import {
  provideHttpClientTesting,
  HttpTestingController,
} from "@angular/common/http/testing";
import { provideRouter, Router } from "@angular/router";
import { OnboardingInvitationComponent } from "./onboarding-invitation.component";
describe("normal application onboarding invitation", () => {
  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
  });
  afterEach(() => TestBed.inject(HttpTestingController).verify());
  function create(uid = "owner", session = "login-1", allowed = true) {
    const fixture = TestBed.createComponent(OnboardingInvitationComponent);
    fixture.componentRef.setInput("ownerUid", uid);
    fixture.componentRef.setInput("sessionId", session);
    fixture.componentRef.setInput("allowPopup", allowed);
    fixture.detectChanges();
    return fixture;
  }
  it("renders the Figma copy and resumes the saved setup from the CTA", () => {
    const f = create();
    const navigate = spyOn(TestBed.inject(Router), "navigate").and.resolveTo(true);
    f.componentRef.setInput("firstName", "פיני");
    f.detectChanges();
    const reminder: HTMLElement = f.nativeElement.querySelector(".reminder");
    expect(reminder.dir).toBe("rtl");
    expect(reminder.textContent).toContain("פיני");
    expect(reminder.textContent).toContain("אני רואה שלא סיימת את תהליך האונבורדינג");
    const button = reminder.querySelector<HTMLButtonElement>(".reminder-continue button")!;
    expect(button.textContent?.trim()).toBe("שנמשיך?");
    button.click();
    expect(navigate).toHaveBeenCalledOnceWith(["/agent/setup"]);
    expect(f.componentInstance.visible()).toBeFalse();
  });

  it("shows at most once per owner login and offers it on the next login", () => {
    const f = create();
    f.componentInstance.later();
    expect(f.componentInstance.visible()).toBeFalse();
    f.destroy();
    const second = create();
    expect(second.componentInstance.visible()).toBeFalse();
    second.destroy();
    const next = create("owner", "login-2");
    expect(next.componentInstance.visible()).toBeTrue();
    next.destroy();
  });
  it("waits until loading or a blocking overlay finishes", () => {
    const f = create("owner", "login-1", false);
    f.componentRef.setInput("allowPopup", true);
    f.detectChanges();
    expect(f.componentInstance.visible()).toBeTrue();
    f.componentRef.setInput("allowPopup", false);
    f.detectChanges();
    expect(f.componentInstance.visible()).toBeFalse();
    f.destroy();
  });
  it("keeps dismissal scoped to the signed-in owner", () => {
    const f = create("alice");
    f.componentInstance.later();
    f.componentRef.setInput("ownerUid", "bob");
    f.detectChanges();
    expect(f.componentInstance.visible()).toBeTrue();
    f.componentRef.setInput("ownerUid", "alice");
    f.detectChanges();
    expect(f.componentInstance.visible()).toBeFalse();
  });
  it("does not display without an owner", () => {
    expect(create("").componentInstance.visible()).toBeFalse();
  });
  it("waits for an existing banking or consent dialog to close", async () => {
    const blocker = document.createElement("div");
    blocker.className = "p-dialog-mask";
    document.body.appendChild(blocker);
    const f = create();
    expect(f.componentInstance.visible()).toBeFalse();
    blocker.remove();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    f.detectChanges();
    expect(f.componentInstance.visible()).toBeTrue();
    f.destroy();
  });
});
