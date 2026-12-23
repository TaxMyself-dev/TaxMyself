import {
  AfterViewInit,
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  inject,
  signal,
} from "@angular/core";
import { Router } from "@angular/router";
import { ButtonComponent } from "../../components/button/button.component";
import { ButtonColor, ButtonSize } from "../../components/button/button.enum";
import { ONBOARDING_PATH } from "./onboarding-navigation";
@Component({
  selector: "app-onboarding-invitation",
  standalone: true,
  templateUrl: "./onboarding-invitation.component.html",
  styleUrl: "./onboarding-invitation.component.scss",
  imports: [ButtonComponent],
  host: { "[class.reminder-visible]": "visible()" },
})
export class OnboardingInvitationComponent
  implements OnChanges, AfterViewInit, OnDestroy
{
  @Input({ required: true }) ownerUid = "";
  @Input() sessionId = "";
  @Input() allowPopup = true;
  @Input() firstName = "";
  @Output() dismissed = new EventEmitter<void>();
  readonly visible = signal(false);
  readonly ButtonColor = ButtonColor;
  readonly ButtonSize = ButtonSize;
  private readonly router = inject(Router);
  readonly onboardingPath = ONBOARDING_PATH;
  readonly show = signal(false);
  private overlayObserver?: MutationObserver;
  private seen = new Set<string>();
  private get key() {
    return (
      "keepintax.onboarding.invitation:" + this.ownerUid + ":" + this.sessionId
    );
  }
  ngOnChanges(changes: SimpleChanges) {
    if (Object.keys(changes).every(key => key === "firstName")) return;
    this.close();
    if (!this.ownerUid || !this.allowPopup || this.wasSeen()) return;
    this.show.set(true);
    this.openIfReady();
  }
  ngAfterViewInit() {
    this.openIfReady();
  }
  private wasSeen() {
    if (this.seen.has(this.key)) return true;
    try {
      return sessionStorage.getItem(this.key) === "seen";
    } catch {
      return false;
    }
  }
  private openIfReady() {
    if (!this.show() || !this.allowPopup || this.visible()) return;
    const blocked = Array.from(
      document.querySelectorAll(
        "ion-modal,ion-alert,.p-dialog-mask,dialog[open]"
      )
    ).some((element) => {
      if (element.getAttribute("aria-hidden") === "true")
        return false;
      const style = getComputedStyle(element);
      return style.display !== "none" && style.visibility !== "hidden";
    });
    if (blocked) {
      if (!this.overlayObserver) {
        this.overlayObserver = new MutationObserver(() => this.openIfReady());
        this.overlayObserver.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["class", "style", "open", "aria-hidden"],
        });
      }
      return;
    }
    this.overlayObserver?.disconnect();
    this.overlayObserver = undefined;
    this.visible.set(true);
    this.seen.add(this.key);
    try {
      sessionStorage.setItem(this.key, "seen");
    } catch {
      /* In-memory fallback keeps navigation quiet. */
    }
  }
  close() {
    this.overlayObserver?.disconnect();
    this.overlayObserver = undefined;
    this.show.set(false);
    this.visible.set(false);
  }
  continueOnboarding() {
    this.close();
    void this.router.navigate([this.onboardingPath]);
  }
  later() {
    // The setup host has already persisted the deferral. Closing the bubble
    // only suppresses this login's invitation.
    this.dismissed.emit();
    this.close();
  }
  ngOnDestroy() {
    this.close();
  }
}
