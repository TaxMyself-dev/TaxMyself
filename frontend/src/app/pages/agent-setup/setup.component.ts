import {UnderstandingPreviewComponent,UnderstandingPreview} from './understanding-preview.component';
import { Component, effect, inject, NgZone, OnDestroy, signal } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  FormsModule,
  Validators,
} from "@angular/forms";
import { NavigationEnd, Router } from "@angular/router";
import { firstValueFrom, Subscription, filter } from "rxjs";
import { TextareaModule } from 'primeng/textarea';
import { AgentVoice } from '../dev-agent/agent-voice';
import { CheckboxModule } from 'primeng/checkbox';
import { SetupCollectionService } from './setup-collection.service';
import { DialogModule } from "primeng/dialog";
import { ButtonComponent } from "../../components/button/button.component";
import { ButtonColor, ButtonSize } from "../../components/button/button.enum";
import { InputTextComponent } from "../../components/input-text/input-text.component";
import { InputSelectComponent } from "../../components/input-select/input-select.component";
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
  workplaceOther?: string;
  vehicleOther?: string;
  vehicleUseOther?: string;
  materialsOther?: string;
  employeesOther?: string;

  businessStory?: string;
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
  classificationPreviewEnabled?: boolean;
  businessNumber: string;
  businesses: { number: string; name: string; type: string; vatReportingType?: string | null }[];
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
  sources: { id: number; name: string; type: string; connectionRole?: string | null; active?: boolean; billId: number | null }[];
  unassigned: number[];
}
const empty = (): Answers => ({
  businessStory: "",
  activity: "",
  workplace: "",
  workplaceOther: "",
  vehicle: "",
  vehicleOther: "",
  vehicleUse: "",
  vehicleUseOther: "",
  materials: "",
  materialsOther: "",
  materialDetails: "",
  employees: "",
  employeesOther: "",
});
const RETURN_KEY = "keepintax.setup.return";
const REMINDER_DISMISSED_KEY = 'keepintax.setup.reminder.dismissed:';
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
    UnderstandingPreviewComponent,
    DialogModule,
    CheckboxModule,
    TextareaModule,
    FormsModule,
    ReactiveFormsModule,
    ButtonComponent,
    InputTextComponent,
    InputSelectComponent,
  ],
  templateUrl: "./setup.component.html",
  styleUrls: ["./setup.component.scss"],
})
export class SetupComponent implements OnDestroy {
  private http = inject(HttpClient);
  private zone = inject(NgZone);
  private router = inject(Router);
  private agent = inject(MyAgentService);
  private startup = inject(StartupService);
  private integrations = inject(IntegrationsService);
  private demo = inject(OnboardingDemoConnector);
  readonly voice = new AgentVoice();
  readonly reportingForm = new FormGroup({period:new FormControl('',{nonNullable:true})});
  readonly reportingOptions=[{name:'חודשי',value:'MONTHLY_REPORT'},{name:'דו־חודשי',value:'DUAL_MONTH_REPORT'}];
  needsReporting(){const type=this.state()?.businesses.find(b=>b.number===this.state()?.businessNumber)?.type;return !!type&&!['EXEMPT','EXEMPT_PARTNERSHIP'].includes(type);}
  async startVoice(){
    const owner=this.owner,generation=this.generation,business=this.state()?.businessNumber;
    if(!owner||this.busy()||this.voice.active)return;
    await this.voice.start({locale:'he',current:()=>this.valid(owner,generation)&&this.visible()&&this.state()?.businessNumber===business,
      key:async()=>{
        const session=await firstValueFrom(this.http.get<{userId:string}>(environment.apiUrl+'api/agent/fn/readAgentSession'));
        if(!this.valid(owner,generation))throw Error('Identity changed');
        return firstValueFrom(this.http.post<string>(environment.apiUrl+'api/agent/fn/createAgentChatDictationKey',{userId:session.userId}));
      },
      send:text=>{if(this.valid(owner,generation)){const previous=this.value('businessStory');this.form.controls['businessStory'].setValue(previous?previous+'\n'+text:text);}}
    });
  }
  readonly collection = inject(SetupCollectionService);
  readonly bankConsentVisible = signal(false);
  readonly bankConsentChecked = signal(false);
  requestBank() { this.bankConsentChecked.set(false); this.bankConsentVisible.set(true); }
  confirmBank() { if (!this.bankConsentChecked()) return; this.bankConsentVisible.set(false); void this.bank(); }
  readonly reminderDismissed = signal(false);
  dismissReminder() {
    if (!this.owner) return;
    this.reminderDismissed.set(true);
    try { sessionStorage.setItem(REMINDER_DISMISSED_KEY + this.owner, '1'); } catch { /* Keep dismissal in memory if storage is unavailable. */ }
  }
  showReminder() { return !this.reminderDismissed() && !!this.owner && this.allowed() && !!this.state() && !this.visible() && this.incomplete(); }
  readonly collectionFailed = (job:{state:string}) => job.state === 'failed' || job.state === 'partial';
  showCollection() { return !!this.owner && this.allowed() && !this.visible() && !!this.collection.jobs().length; }
  openSetup() { void this.router.navigateByUrl('/agent/setup'); }
  retryCollection() { if (this.owner && this.canEnable()) void this.collection.start(this.owner, !!this.state()?.syntheticConnections); }
  connectedMailboxes() {
    if (!this.state()?.syntheticConnections) return this.mailStatus()?.accounts || [];
    return (this.demoConnections()?.mailboxes || []).map((m:any) => ({id:m.id,provider:m.provider==='gmail'?'GOOGLE':'MICROSOFT',accountEmail:(m.provider==='gmail'?'Gmail':'Outlook')+' · '+(m.mailboxKey==='primary'?'תיבה ראשית':'תיבה נוספת'),connected:m.authorization==='verified'}));
  }
  hasMailbox(provider:'GOOGLE'|'MICROSOFT') { return this.connectedMailboxes().some((m:any)=>m.provider===provider&&m.connected); }
  readonly demoConnections = signal<any>(null);
  readonly mailStatus = signal<GmailSyncStatus | null>(null);
  readonly managementScope = signal<"business" | "both">("both");
  readonly C = ButtonColor;
  readonly S = ButtonSize;
  readonly visible = signal(false);
  readonly busy = signal(false);
  readonly error = signal("");
  readonly connectionFeedback = signal("");
  readonly understanding=signal<{output:UnderstandingPreview;continuation:string|null}|null>(null);
  readonly understandingBusy=signal(false);
  readonly understandingError=signal('');
  private understandingSerial=0;
  clearUnderstanding(){++this.understandingSerial;this.understanding.set(null);this.understandingError.set('');}
  otherAnswersComplete(){return ['workplace','vehicle','vehicleUse','materials','employees'].every(key => (key === 'vehicleUse' && this.value('vehicle') !== 'yes') || this.value(key) !== 'other' || !!this.value(key+'Other').trim());}
  canUnderstand(){return this.otherAnswersComplete()&&!!this.state()&&!!this.value('activity').trim()&&!!this.value('workplace')&&!!this.value('vehicle')&&(this.value('vehicle')!=='yes'||!!this.value('vehicleUse'))&&!!this.value('materials')&&(this.value('materials')!=='yes'||!!this.value('materialDetails').trim())&&!!this.value('employees')&&!this.voice.active;}
  async understand(reply?:string){
    const owner=this.owner,generation=this.generation,snapshot=this.state(),continuation=reply?this.understanding()?.continuation:undefined;
    if(!owner||!snapshot||this.busy()||this.understandingBusy()||!this.canUnderstand()||(reply&&!continuation))return;
    const serial=++this.understandingSerial,answers=this.form.getRawValue(),fingerprint=JSON.stringify(answers);
    this.understandingBusy.set(true);this.understandingError.set('');
    const current=()=>this.valid(owner,generation)&&serial===this.understandingSerial&&this.visible()&&this.state()?.businessNumber===snapshot.businessNumber&&JSON.stringify(this.state()?.version)===JSON.stringify(snapshot.version)&&JSON.stringify(this.form.getRawValue())===fingerprint;
    try{const result=await firstValueFrom(this.http.post<{output:UnderstandingPreview;continuation:string|null}>(this.base+'/understanding',{businessNumber:snapshot.businessNumber,version:snapshot.version,...(reply?{continuation,reply}:{answers})}));if(current())this.understanding.set(result);}
    catch{if(current())this.understandingError.set('לא הצלחנו לבדוק את התיאור כעת. הפרטים נשארו בטופס; אפשר לנסות שוב.');}
    finally{if(this.valid(owner,generation))this.understandingBusy.set(false);}
  }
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
    { value: "other", text: "אחר" },
  ];
  readonly places = [
    { value: "home", text: "מהבית" },
    { value: "office", text: "ממשרד" },
    { value: "both", text: "גם וגם" },
    { value: "other", text: "אחר" },
  ];
  readonly uses = [
    { value: "business", text: "בעיקר לעסק" },
    { value: "private", text: "בעיקר פרטי" },
    { value: "mixed", text: "עסקי ופרטי" },
    { value: "other", text: "אחר" },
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
  private reminderPoll?: ReturnType<typeof setInterval>;
  private readSerial = 0;
  private dirty = false;
  constructor() {
    this.subscriptions.add(this.reportingForm.valueChanges.subscribe(()=>{this.dirty=true;}));
    this.reminderPoll = this.zone.runOutsideAngular(() => setInterval(() => {
      if (this.owner && this.allowed() && this.state() && !this.visible() && !this.busy() && !this.dirty)
        void this.zone.run(() => this.load(this.state()?.businessNumber)).catch(() => {});
    }, 30000));
    this.subscriptions.add(
      this.form.valueChanges.subscribe(() => {
        this.clearUnderstanding();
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
    this.clearUnderstanding();this.understandingBusy.set(false);
    if (this.owner) this.clearReturn();
    this.owner = owner;
    try { this.reminderDismissed.set(!!owner && sessionStorage.getItem(REMINDER_DISMISSED_KEY + owner) === '1'); } catch { this.reminderDismissed.set(false); }
    ++this.generation;
    this.prompted = false;
    this.busy.set(false);
    this.error.set("");
    this.connectionFeedback.set("");
    this.voice.cancel();
    this.reportingForm.reset({period:''},{emitEvent:false});
    this.warning.set(false);
    this.bankConsentVisible.set(false);
    this.bankConsentChecked.set(false);
    this.accountDialog.set(false);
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
      !/^\/(login|register|billing|referral-consent|agent\/onboarding|agent\/classification-preview|agent\/demo-connection)(\/|\?|$)/.test(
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
    const serial = ++this.readSerial;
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
    if (serial !== this.readSerial) return;
    this.demoConnections.set(demoState);
    this.status.set(status);
    this.mailStatus.set(mail);
    if (this.dirty) return;
    if(this.state()?.businessNumber!==state.businessNumber||JSON.stringify(this.state()?.version)!==JSON.stringify(state.version))this.clearUnderstanding();
    this.state.set(state);
    const period=state.businesses.find(b=>b.number===state.businessNumber)?.vatReportingType||'';
    this.reportingForm.reset({period:['MONTHLY_REPORT','DUAL_MONTH_REPORT'].includes(period)?period:''},{emitEvent:false});
    this.form.reset({...empty(),...state.answers}, { emitEvent: false });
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
    return `${type} ${source.name}`;
  }
  activeSources() { return (this.state()?.sources || []).filter(source => source.active === true); }
  businessOptions() {
    return (this.state()?.businesses || []).map((b) => ({
      name: b.name,
      value: b.number,
    }));
  }
  async changeBusiness() {
    this.clearUnderstanding();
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
    if(this.voice.active) throw new Error('יש לסיים או לבטל את ההקלטה לפני המעבר');
    if(this.value('businessStory').length>2000) throw new Error('תיאור העסק מוגבל ל־2000 תווים');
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
        ...(this.needsReporting() && this.reportingForm.controls.period.value ? {vatReportingType:this.reportingForm.controls.period.value} : {}),
      })
    );
    if (owner && this.valid(owner, generation)) {
      this.clearUnderstanding();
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
    this.clearUnderstanding();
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
    this.clearUnderstanding();
    this.voice.cancel();
    this.warning.set(false);
    this.visible.set(false);
    this.stopPolling();
    if (this.router.url.startsWith("/agent/setup"))
      void this.router.navigateByUrl("/ai");
  }
  openClassificationPreview() {
    const state=this.state();
    if(!(state?.classificationPreviewEnabled || state?.syntheticConnections)||this.busy()||this.voice.active)return;
    if(this.dirty){this.error.set('יש לשמור את התשובות לפני מעבר לניסוי.');return;}
    this.clearUnderstanding();this.visible.set(false);this.stopPolling();
    void this.router.navigate(['/agent/classification-preview'],{queryParams:{businessNumber:state.businessNumber}});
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
        void this.collection.start(owner, !!this.state()?.syntheticConnections);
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
    this.clearUnderstanding();
    this.voice.cancel();
    if (this.reminderPoll) clearInterval(this.reminderPoll);
    ++this.generation;
    this.stopPolling();
    this.observer?.disconnect();
    this.subscriptions.unsubscribe();
  }
}
