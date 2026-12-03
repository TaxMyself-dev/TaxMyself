import { Component, effect, inject, OnDestroy, signal } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from "@angular/forms";
import { NavigationEnd, Router } from "@angular/router";
import { firstValueFrom, Subscription, filter } from "rxjs";
import { DialogModule } from "primeng/dialog";
import { ButtonComponent } from "../../components/button/button.component";
import { ButtonColor, ButtonSize } from "../../components/button/button.enum";
import { InputTextComponent } from "../../components/input-text/input-text.component";
import { InputSelectComponent } from "../../components/input-select/input-select.component";
import { InputDateComponent } from "../../components/input-date/input-date.component";
import {
  IntegrationsService,
  GmailSyncStatus,
} from "../../services/integrations.service";
import {
  MyAgentService,
  AgentStatus,
} from "../../components/my-agent/my-agent.service";
import { StartupService } from "../../services/startup.service";
import { environment } from "src/environments/environment";
import { OnboardingDemoConnector } from "../onboarding-demo-provider/onboarding-demo-connector.service";
interface Answers {
  activity: string;
  workplace: string;
  vehicle: string;
  vehicleUse: string;
  materials: string;
  materialDetails: string;
  employees: string;
}
interface SetupState {
  syntheticConnections?: boolean;
  businessNumber: string;
  businesses: { number: string; name: string; type: string }[];
  ownerName: string;
  spouseName: string;
  version: { person: number; business: number };
  answers: Answers;
  missing: { key: string; label: string }[];
  bills: {
    id: number;
    name: string;
    businessNumber: string;
    usageType: string;
  }[];
  sources: { id: number; name: string; type: string; connectionRole?: string | null; billId: number | null }[];
  unassigned: number[];
}
const empty = (): Answers => ({
  activity: "",
  workplace: "",
  vehicle: "",
  vehicleUse: "",
  materials: "",
  materialDetails: "",
  employees: "",
});
const RETURN_KEY = "keepintax.setup.return";
/** Browser callbacks are presentation hints only; readiness always comes from the server. */
export function connectionReturnMessage(url: string): string {
  const params = new URLSearchParams((url.split("?")[1] || "").split("#")[0]);
  const result =
    params.get("feezbackStatus") ||
    params.get("googleIntegration") ||
    params.get("outlookIntegration");
  if (result === "failure" || result === "error")
    return "החיבור לא הושלם. אפשר לנסות שוב או להמשיך בינתיים.";
  return result === "success"
    ? "חזרת מהחיבור. מצב המקורות מתעדכן לפי האימות בשרת."
    : "";
}
@Component({
  selector: "app-owner-setup",
  standalone: true,
  imports: [
    DialogModule,
    ReactiveFormsModule,
    ButtonComponent,
    InputTextComponent,
    InputSelectComponent,
    InputDateComponent,
  ],
  templateUrl: "./setup.component.html",
  styleUrls: ["./setup.component.scss"],
})
export class SetupComponent implements OnDestroy {
  private http = inject(HttpClient);
  private router = inject(Router);
  private agent = inject(MyAgentService);
  private startup = inject(StartupService);
  private integrations = inject(IntegrationsService);
  private demo = inject(OnboardingDemoConnector);
  readonly demoConnections = signal<any>(null);
  readonly mailStatus = signal<GmailSyncStatus | null>(null);
  readonly importAccount = signal<number | null>(null);
  readonly managementScope = signal<"business" | "both">("both");
  readonly importForm = new FormGroup({
    fromDate: new FormControl<Date | null>(null),
    toDate: new FormControl<Date | null>(null),
  });
  readonly C = ButtonColor;
  readonly S = ButtonSize;
  readonly visible = signal(false);
  readonly busy = signal(false);
  readonly error = signal("");
  readonly connectionFeedback = signal("");
  readonly state = signal<SetupState | null>(null);
  readonly status = signal<AgentStatus | null>(null);
  readonly step = signal(0);
  readonly accountDialog = signal(false);
  readonly warning = signal(false);
  readonly steps = [
    "העסק שלך",
    "חיבור מקורות",
    "חשבונות ואמצעים",
    "סיכום והפעלה",
  ];
  readonly yesNo = [
    { value: "yes", text: "כן" },
    { value: "no", text: "לא" },
  ];
  readonly places = [
    { value: "home", text: "מהבית" },
    { value: "office", text: "ממשרד" },
    { value: "both", text: "גם וגם" },
  ];
  readonly uses = [
    { value: "business", text: "בעיקר לעסק" },
    { value: "private", text: "בעיקר פרטי" },
    { value: "mixed", text: "עסקי ופרטי" },
  ];
  readonly form = new FormGroup(
    Object.fromEntries(
      Object.entries(empty()).map(([k, v]) => [
        k,
        new FormControl(v, { nonNullable: true }),
      ])
    )
  );
  readonly accountForm = new FormGroup({
    name: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(120)],
    }),
    usageType: new FormControl("mixed", {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.pattern(/^(business|home|mixed)$/),
      ],
    }),
  });
  readonly accountTypes = [
    { name: "פעילות עסקית", value: "business" },
    { name: "פעילות פרטית", value: "home" },
    { name: "עסקי ופרטי", value: "mixed" },
  ];
  readonly editingAccount = signal<number | null>(null);
  readonly assignmentForm = new FormGroup<Record<string, FormControl<string>>>(
    {}
  );
  readonly businessForm = new FormGroup({
    number: new FormControl("", { nonNullable: true }),
  });
  private readonly base =
    environment.apiUrl.replace(/\/?$/, "/") + "api/agent-setup";
  private owner: string | null = null;
  private generation = 0;
  private prompted = false;
  private subscriptions = new Subscription();
  private observer?: MutationObserver;
  private poll?: ReturnType<typeof setInterval>;
  private dirty = false;
  constructor() {
    this.subscriptions.add(
      this.form.valueChanges.subscribe(() => {
        this.dirty = true;
      })
    );
    this.subscriptions.add(
      this.router.events
        .pipe(filter((e) => e instanceof NavigationEnd))
        .subscribe((event) => {
          this.captureReturnFeedback(
            (event as NavigationEnd).urlAfterRedirects
          );
          void this.maybeOpen();
        })
    );
    effect(() => {
      const owner = this.agent.context();
      this.startup.ready();
      if (owner !== this.owner) this.changeOwner(owner);
      if (owner) void this.maybeOpen();
    });
  }
  private changeOwner(owner: string | null) {
    if (this.owner) this.clearReturn();
    this.owner = owner;
    ++this.generation;
    this.prompted = false;
    this.busy.set(false);
    this.error.set("");
    this.connectionFeedback.set("");
    this.warning.set(false);
    this.accountDialog.set(false);
    this.importAccount.set(null);
    this.editingAccount.set(null);
    this.visible.set(false);
    this.state.set(null);
    this.status.set(null);
    this.mailStatus.set(null);
    this.demoConnections.set(null);
    this.form.reset(empty(), { emitEvent: false });
    this.accountForm.reset({ name: "", usageType: "mixed" });
    this.dirty = false;
    this.businessForm.reset({ number: "" });
    for (const key of Object.keys(this.assignmentForm.controls))
      this.assignmentForm.removeControl(key);
    this.stopPolling();
    this.observer?.disconnect();
    try {
      this.managementScope.set(
        owner &&
          sessionStorage.getItem("keepintax.setup.scope:" + owner) ===
            "business"
          ? "business"
          : "both"
      );
    } catch {
      this.managementScope.set("both");
    }
  }
  private valid(owner: string, generation: number) {
    return (
      this.owner === owner &&
      this.agent.context() === owner &&
      generation === this.generation
    );
  }
  private allowed() {
    return (
      this.startup.ready() &&
      !/^\/(login|register|billing|referral-consent|agent\/onboarding|agent\/demo-connection)(\/|\?|$)/.test(
        this.router.url
      )
    );
  }
  async maybeOpen() {
    const owner = this.agent.context();
    if (owner) this.captureReturnFeedback(this.router.url);
    if (
      !owner ||
      !this.allowed() ||
      this.busy() ||
      this.visible() ||
      /[?&](feezbackStatus|googleIntegration|outlookIntegration)=/.test(
        this.router.url
      )
    )
      return;
    const manual = this.router.url.startsWith("/agent/setup"),
      marker = this.readReturn();
    if (this.prompted && !manual && !marker) return;
    const generation = this.generation;
    this.busy.set(true);
    try {
      await this.load(marker?.business, owner, generation);
      if (!this.valid(owner, generation)) return;
      const pending = this.status()?.businesses?.find((b) => b.missing.length);
      if (
        !marker &&
        !this.state()!.missing.length &&
        pending &&
        pending.number !== this.state()!.businessNumber
      )
        await this.load(pending.number, owner, generation);
      if (!this.valid(owner, generation)) return;
      this.prompted = true;
      if (!manual && !marker && !this.incomplete()) return;
      this.step.set(
        marker
          ? 1
          : this.state()!.missing.length
          ? 0
          : this.state()!.unassigned.length
          ? 2
          : 3
      );
      this.openWhenClear();
    } catch {
      if (this.valid(owner, generation) && manual) {
        this.error.set("לא הצלחנו לטעון את ההגדרה. נסה שוב.");
        this.visible.set(true);
      }
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }
  private captureReturnFeedback(url: string) {
    if (!this.readReturn()) return;
    const message = connectionReturnMessage(url);
    if (message) this.connectionFeedback.set(message);
  }
  private openWhenClear() {
    if (!this.owner || !this.allowed()) return;
    const blocked = Array.from(
      document.querySelectorAll(
        "ion-modal,ion-alert,.p-dialog-mask,dialog[open]"
      )
    ).some(
      (el) =>
        getComputedStyle(el).display !== "none" &&
        getComputedStyle(el).visibility !== "hidden"
    );
    if (blocked) {
      this.observer?.disconnect();
      this.observer = new MutationObserver(() => this.openWhenClear());
      this.observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["style", "class", "open"],
      });
      return;
    }
    this.observer?.disconnect();
    const marker = this.readReturn();
    if (marker?.path && marker.path !== this.router.url) {
      void this.router.navigateByUrl(marker.path, { replaceUrl: true });
      return;
    }
    this.visible.set(true);
    if (marker) {
      this.clearReturn();
      this.startPolling();
    }
  }
  private async load(
    business?: string,
    owner = this.owner,
    generation = this.generation
  ) {
    if (!owner) return;
    const state = await firstValueFrom(this.http.get<SetupState>(this.base, {
      params: business ? { businessNumber: business } : {},
    }));
    if (!this.valid(owner, generation)) return;
    const [status, mail, demoState] = await Promise.all([
      this.agent.status(),
      state.syntheticConnections ? Promise.resolve(null) : firstValueFrom(this.integrations.getGmailSyncStatus()).catch(() => null),
      state.syntheticConnections ? this.demo.current() : Promise.resolve(null),
    ]);
    if (!this.valid(owner, generation)) return;
    this.demoConnections.set(demoState);
    this.status.set(status);
    this.mailStatus.set(mail);
    if (this.dirty) return;
    this.state.set(state);
    this.form.reset(state.answers, { emitEvent: false });
    this.businessForm.setValue(
      { number: state.businessNumber },
      { emitEvent: false }
    );
    for (const key of Object.keys(this.assignmentForm.controls))
      this.assignmentForm.removeControl(key);
    for (const src of state.sources)
      this.assignmentForm.addControl(
        String(src.id),
        new FormControl(src.billId === null ? "" : String(src.billId), {
          nonNullable: true,
        })
      );
  }
  businessName() {
    return (
      this.state()?.businesses.find(
        (b) => b.number === this.state()?.businessNumber
      )?.name || ""
    );
  }
  businessType() {
    return (
      (
        {
          EXEMPT: "עוסק פטור",
          LICENSED: "עוסק מורשה",
          LIMITED_COMPANY: "חברה בע״מ",
          AUTHORIZED_PARTNERSHIP: "שותפות מורשה",
          EXEMPT_PARTNERSHIP: "שותפות פטורה",
        } as Record<string, string>
      )[
        this.state()?.businesses.find(
          (b) => b.number === this.state()?.businessNumber
        )?.type || ""
      ] || ""
    );
  }
  value(key: string) {
    return this.form.get(key)?.value || "";
  }
  choose(key: string, value: string) {
    this.form.get(key)?.setValue(value);
  }
  pickScope(value: "business" | "both") {
    this.managementScope.set(value);
    if (this.owner)
      try {
        sessionStorage.setItem("keepintax.setup.scope:" + this.owner, value);
      } catch {}
  }
  incomplete() {
    return (
      !!this.state()?.missing.length ||
      !!this.status()?.businesses?.some((b) => b.missing.length) ||
      !!this.state()?.unassigned.length ||
      !this.status()?.connected ||
      !this.status()?.enabled
    );
  }
  canEnable() {
    return (
      !!this.status()?.connected &&
      !!this.state() &&
      !this.state()!.missing.length &&
      !this.state()!.unassigned.length &&
      !this.status()?.businesses?.some((b) => b.missing.length)
    );
  }
  accountOptions() {
    return (this.state()?.bills || []).map((b) => ({
      name: b.name,
      value: String(b.id),
    }));
  }
  sourceLabel(source: SetupState["sources"][number]) {
    const type = source.type === "CREDIT_CARD" ? "כרטיס" : source.type === "BANK_ACCOUNT" ? "חשבון בנק" : "אמצעי תשלום";
    const holder = source.connectionRole === "spouse"
      ? this.state()?.spouseName || "בן/בת הזוג"
      : source.connectionRole === "primary"
      ? this.state()?.ownerName || "בעל החשבון"
      : "לא מזוהה";
    return `${type} ${source.name} · חיבור ${holder}`;
  }
  businessOptions() {
    return (this.state()?.businesses || []).map((b) => ({
      name: b.name,
      value: b.number,
    }));
  }
  async changeBusiness() {
    const requested = this.businessForm.controls.number.value,
      old = this.state()?.businessNumber,
      owner = this.owner,
      generation = this.generation;
    if (!owner || !requested || this.busy()) return;
    this.busy.set(true);
    this.error.set("");
    try {
      await this.saveProfile();
      if (this.valid(owner, generation))
        await this.load(requested, owner, generation);
    } catch {
      if (this.valid(owner, generation)) {
        this.error.set("לא ניתן לעבור לעסק. הפרטים נשארו בטופס.");
        this.businessForm.setValue({ number: old || "" });
      }
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }
  purpose(type: string) {
    return (
      (
        { business: "עסקי", home: "פרטי", mixed: "משולב" } as Record<
          string,
          string
        >
      )[type] || "טרם הוגדר שימוש"
    );
  }
  async saveProfile() {
    if (!this.dirty || !this.state()) return;
    const owner = this.owner,
      generation = this.generation,
      snapshot = this.state()!;
    const updated = await firstValueFrom(
      this.http.post<SetupState>(this.base + "/profile", {
        businessNumber: snapshot.businessNumber,
        version: snapshot.version,
        operationId: crypto.randomUUID(),
        answers: this.form.getRawValue(),
      })
    );
    if (owner && this.valid(owner, generation)) {
      this.state.set(updated);
      this.status.update((status) =>
        status
          ? {
              ...status,
              businesses: (status.businesses || []).map((b) =>
                b.number === updated.businessNumber
                  ? { ...b, missing: updated.missing }
                  : b
              ),
            }
          : null
      );
      this.dirty = false;
    }
  }
  async move(next: number) {
    if (this.busy() || !this.owner) return;
    const owner = this.owner,
      generation = this.generation;
    this.busy.set(true);
    this.error.set("");
    try {
      await this.saveProfile();
      if (this.valid(owner, generation)) this.step.set(next);
    } catch {
      if (this.valid(owner, generation))
        this.error.set(
          "השמירה לא הושלמה. הפרטים נשארו בטופס. אם הפרופיל עודכן בחלון אחר, יש לרענן."
        );
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }
  async close() {
    if (this.busy() || !this.owner) return;
    const owner = this.owner,
      generation = this.generation;
    this.busy.set(true);
    this.error.set("");
    try {
      await this.saveProfile();
      if (!this.valid(owner, generation)) return;
      if (this.incomplete()) this.warning.set(true);
      else this.dismiss();
    } catch {
      if (this.valid(owner, generation))
        this.error.set("לא הצלחנו לשמור. הפרטים נשארו בטופס.");
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }
  dismiss() {
    this.warning.set(false);
    this.visible.set(false);
    this.stopPolling();
    if (this.router.url.startsWith("/agent/setup"))
      void this.router.navigateByUrl("/ai");
  }
  async finish() {
    const owner = this.owner,
      generation = this.generation;
    if (!owner) return;
    await this.move(3);
    if (!this.valid(owner, generation) || this.error()) return;
    if (!this.canEnable()) {
      this.warning.set(true);
      return;
    }
    this.busy.set(true);
    try {
      await this.agent.consent(true);
      if (!this.valid(owner, generation)) return;
      const status = await this.agent.status();
      if (this.valid(owner, generation)) {
        this.status.set(status);
        this.dismiss();
      }
    } catch {
      if (this.valid(owner, generation))
        this.error.set(
          "האוטומציה לא הופעלה. בדוק את הפרטים וההרשאות ונסה שוב."
        );
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }
  openAccount(name = "", usageType = "mixed", id: number | null = null) {
    this.editingAccount.set(id);
    this.accountForm.setValue({ name, usageType });
    this.accountDialog.set(true);
  }
  suggestions() {
    const state = this.state();
    return state
      ? [
          { name: this.businessName(), type: "business" },
          { name: state.ownerName, type: "home" },
          { name: state.spouseName, type: "home" },
        ].filter(
          (a) =>
            a.name &&
            (a.type === "business" || this.managementScope() === "both") &&
            !state.bills.some((b) => b.name === a.name)
        )
      : [];
  }
  async createAccount() {
    if (
      !this.state() ||
      this.busy() ||
      this.accountForm.invalid ||
      !this.accountForm.controls.name.value.trim()
    )
      return;
    this.busy.set(true);
    this.error.set("");
    const owner = this.owner,
      generation = this.generation;
    try {
      await firstValueFrom(
        this.http.post(
          this.base +
            "/accounts" +
            (this.editingAccount() ? "/" + this.editingAccount() : ""),
          {
            businessNumber: this.state()!.businessNumber,
            ...this.accountForm.getRawValue(),
          }
        )
      );
      if (owner && this.valid(owner, generation)) {
        await this.load(this.state()!.businessNumber, owner, generation);
        this.accountDialog.set(false);
      }
    } catch {
      if (owner && this.valid(owner, generation)) {
        this.error.set(
          "לא ניתן לאשר יצירת חשבון. יש לרענן את הרשימה לפני ניסיון נוסף כדי למנוע כפילות."
        );
        await this.load(this.state()?.businessNumber, owner, generation).catch(
          () => {}
        );
      }
    } finally {
      if (owner && this.valid(owner, generation)) this.busy.set(false);
    }
  }
  async assign(id: number, selectedValue?: string | boolean) {
    const billId = Number(selectedValue ?? this.assignmentForm.controls[String(id)]?.value),
      owner = this.owner,
      generation = this.generation,
      selected = this.state()?.businessNumber,
      business = this.state()?.bills.find(
        (b) => b.id === billId
      )?.businessNumber;
    if (!billId || !business || !owner || this.busy()) return;
    this.busy.set(true);
    this.error.set("");
    try {
      await firstValueFrom(
        this.http.post(this.base + "/sources/" + id + "/assignment", {
          businessNumber: business,
          billId,
        })
      );
      if (this.valid(owner, generation))
        await this.load(selected, owner, generation);
    } catch {
      if (this.valid(owner, generation))
        this.error.set("השיוך לא נשמר. נסה שוב.");
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }
  rememberReturn() {
    if (!this.owner || !this.state()) return;
    try {
      sessionStorage.setItem(
        RETURN_KEY,
        JSON.stringify({
          owner: this.owner,
          business: this.state()!.businessNumber,
          path: this.router.url,
        })
      );
    } catch {
      this.error.set("לא ניתן לשמור את נקודת החזרה בדפדפן הזה.");
    }
  }
  private readReturn(): {
    owner: string;
    business: string;
    path: string;
  } | null {
    try {
      const marker = JSON.parse(sessionStorage.getItem(RETURN_KEY) || "null");
      return marker?.owner === this.owner &&
        typeof marker.business === "string" &&
        typeof marker.path === "string" &&
        /^\/(?!\/)/.test(marker.path) &&
        !/[\\\r\n]/.test(marker.path) &&
        !marker.path.startsWith("/billing")
        ? marker
        : null;
    } catch {
      return null;
    }
  }
  private clearReturn() {
    try {
      sessionStorage.removeItem(RETURN_KEY);
    } catch {}
  }
  async bank() {
    const owner = this.owner,
      generation = this.generation;
    if (!owner || this.busy()) return;
    this.busy.set(true);
    this.error.set("");
    try {
      await this.saveProfile();
      if (!this.valid(owner, generation)) return;
      this.rememberReturn();
      if (this.error()) return;
      if (this.state()?.syntheticConnections) {
        const attempt = await this.demo.begin('bank', 'onboarding', this.state()!.businessNumber);
        if (!this.valid(owner, generation)) return;
        this.visible.set(false);
        await this.router.navigateByUrl('/agent/demo-connection/' + encodeURIComponent(attempt.id));
        return;
      }
      this.visible.set(false);
      await this.router.navigateByUrl("/billing/open-banking");
    } catch {
      if (this.valid(owner, generation))
        this.error.set("לא ניתן להתחיל את החיבור. נסה שוב.");
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }
  async resumeDemo(id: string) {
    const owner = this.owner, generation = this.generation;
    if (!owner || this.busy() || !this.state()?.syntheticConnections ||
      !this.demoConnections()?.attempts?.some((attempt: any) => attempt.id === id)) return;
    this.busy.set(true);
    try {
      await this.saveProfile();
      if (!this.valid(owner, generation)) return;
      this.rememberReturn();
      if (this.error()) return;
      this.visible.set(false);
      await this.router.navigateByUrl('/agent/demo-connection/' + encodeURIComponent(id));
    } catch {
      if (this.valid(owner, generation)) this.error.set('לא ניתן לפתוח את חיבור הדמו. נסה שוב.');
    } finally { if (this.valid(owner, generation)) this.busy.set(false); }
  }
  async connectMail(provider: "GOOGLE" | "MICROSOFT") {
    if (this.busy() || !this.owner || !this.state()) return;
    const owner = this.owner,
      generation = this.generation,
      business = this.state()!.businessNumber;
    this.busy.set(true);
    this.error.set("");
    try {
      await this.saveProfile();
      if (!this.valid(owner, generation)) return;
      if (this.state()?.syntheticConnections) {
        this.rememberReturn();
        if (this.error()) return;
        const attempt = await this.demo.begin(provider === 'GOOGLE' ? 'gmail' : 'outlook', 'onboarding', business);
        if (!this.valid(owner, generation)) return;
        this.visible.set(false);
        await this.router.navigateByUrl('/agent/demo-connection/' + encodeURIComponent(attempt.id));
        return;
      }
      const result = await firstValueFrom(
        provider === "GOOGLE"
          ? this.integrations.getGoogleConnectUrl(undefined, business)
          : this.integrations.getOutlookConnectUrl(undefined, business)
      );
      if (!this.valid(owner, generation)) return;
      this.rememberReturn();
      if (!this.error()) window.location.assign(result.url);
    } catch {
      if (this.valid(owner, generation))
        this.error.set(
          "לא ניתן להתחיל את חיבור המייל. אפשר לנסות שוב או להמשיך בינתיים."
        );
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }
  private localDate(value: string | undefined): Date | null {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [y, m, d] = value.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  openImport(id: number) {
    this.importForm.setValue({
      fromDate: this.localDate(this.mailStatus()?.minFromDate),
      toDate: this.localDate(this.mailStatus()?.maxToDate),
    });
    this.importAccount.set(id);
  }
  minImportDate() {
    return this.localDate(this.mailStatus()?.minFromDate);
  }
  maxImportDate() {
    return this.localDate(this.mailStatus()?.maxToDate);
  }
  async startImport() {
    const { fromDate, toDate } = this.importForm.getRawValue(),
      min = this.localDate(this.mailStatus()?.minFromDate),
      max = this.localDate(this.mailStatus()?.maxToDate),
      id = this.importAccount();
    if (
      id === null ||
      !fromDate ||
      !toDate ||
      !min ||
      !max ||
      !Number.isFinite(fromDate.getTime()) ||
      !Number.isFinite(toDate.getTime()) ||
      fromDate < min ||
      toDate > max ||
      fromDate > toDate
    ) {
      this.error.set("בחר טווח תאריכים תקין בהתאם לטווח הזמין.");
      return;
    }
    const format = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate()
      ).padStart(2, "0")}`;
    const owner = this.owner,
      generation = this.generation;
    this.busy.set(true);
    this.error.set("");
    try {
      await firstValueFrom(
        this.integrations.startInitialGmailImport(
          id,
          format(fromDate),
          format(toDate)
        )
      );
      if (owner && this.valid(owner, generation)) {
        this.importAccount.set(null);
        await this.load(this.state()?.businessNumber, owner, generation);
        this.startPolling();
      }
    } catch {
      if (owner && this.valid(owner, generation))
        this.error.set(
          "לא ניתן לאשר את תחילת האיסוף. בדוק את מצב התיבה לפני ניסיון נוסף."
        );
    } finally {
      if (owner && this.valid(owner, generation)) this.busy.set(false);
    }
  }
  private startPolling() {
    this.stopPolling();
    let attempts = 0;
    this.poll = setInterval(() => {
      if (++attempts > 30 || !this.visible() || !this.owner) {
        this.stopPolling();
        return;
      }
      if (!this.busy() && !this.dirty)
        void this.load(this.state()?.businessNumber).catch(() => {});
    }, 4000);
  }
  private stopPolling() {
    if (this.poll) clearInterval(this.poll);
    this.poll = undefined;
  }
  ngOnDestroy() {
    ++this.generation;
    this.stopPolling();
    this.observer?.disconnect();
    this.subscriptions.unsubscribe();
  }
}
