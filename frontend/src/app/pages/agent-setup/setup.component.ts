import { chartColors, SetupCategoryIconComponent } from './setup-category-icon.component';
import { BankingConsentNavigation } from 'src/app/services/open-banking-terms';
import { returnScreens, welcomeBenefits } from './setup-welcome';
import { ONBOARDING_RESUME_NAV_SOURCE } from '../agent-onboarding/onboarding-navigation';
import { SetupReminderService } from './setup-reminder.service';
import { ScreenLoaderComponent } from 'src/app/components/screen-loader/screen-loader.component';
import { SetupDocumentChannelsComponent } from "./setup-document-channels.component";
import { SetupBankConsentComponent } from "./setup-bank-consent.component";
import { SetupResultProgressComponent } from './setup-result-progress.component';
import { SetupDictationComponent } from './setup-dictation.component';
import { FeezbackService } from '../../services/feezback.service';
import { BankReturnPhase, SetupBankReturn, clearSetupBankReturn, readSetupBankReturn, rememberPendingSetupBankReturn, saveSetupBankReturn, setupBankReturnCaptured$ } from '../../services/owner-setup-return';
import { PaymentIdentityComponent, PaymentListDirective } from '../../shared/payment-identity';
import { SetupConnectionUpdates } from './setup-connection-updates.service';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { TransactionCacheService } from '../../services/transaction-cache.service';
import { TransactionsService } from '../transactions/transactions.page.service';
import {
  UnderstandingPreviewComponent,
  UnderstandingPreview,
} from "./understanding-preview.component";
import {
  afterRender,
  Component,
  computed,
  ElementRef,
  effect,
  inject,
  NgZone,
  OnDestroy,
  signal,
  untracked,
} from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { DatePipe, NgTemplateOutlet } from "@angular/common";
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  FormsModule,
  Validators,
} from "@angular/forms";
import { NavigationEnd, Router } from "@angular/router";
import { catchError, exhaustMap, firstValueFrom, Subscription, filter, of, takeWhile, timeout, timer } from "rxjs";
import { AgentVoice } from "../dev-agent/agent-voice";
import { SetupCollectionService } from "./setup-collection.service";
import { DialogModule } from "primeng/dialog";
import { ButtonComponent } from "../../components/button/button.component";
import { ButtonColor, ButtonSize } from "../../components/button/button.enum";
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
import { OnboardingDemoConnector, isWebinarOwner } from "../onboarding-demo-provider/onboarding-demo-connector.service";
import { additionalQuestions } from "./setup-questions";
interface Answers {
  paidPremises?: string; paidPremisesOther?:string;
  businessTravelAbroad?:string; businessTravelAbroadOther?:string;
  subcontractors?:string; subcontractorsOther?:string;
  imports?:string; importsOther?:string;
  deductedExpenses?:string; deductedExpensesOther?:string;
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
type ClassificationTimingMilestone = 'clicked' | 'saved_counter_rendered' | 'first_expense_row_rendered' | 'first_model_label_rendered' | 'completed_rendered';
interface SetupClassificationResult {
  id: number;
  label?: 'business' | 'private' | 'annual' | 'technical' | 'clarification';
  clarificationGroupId?: string;
  merchantName: string;
  amount: number | string;
  currency: string | null;
  ilsAmount?: number | string | null;
  taxPercent?: number | string | null;
  vatPercent?: number | string | null;
  transactionDate?: string;
  activityAt?: string;
  recognized?: boolean;
  paymentSource?: string;
  saving?: boolean;
  category?: string;
  categoryId?: number;
  subCategory?: string;
}
const finalCardLimit = 5;
const feedIntervalMs = 1000;
// Match the 70% exit and 90% fade-out in setup-result-card.scss.
const flightStartMs = feedIntervalMs * 0.7;
const flightDurationMs = feedIntervalMs * 0.2;

const businessDisplayNames = new Map([
  ['תוכנות', 'תוכנות ומנויים'],
  ['ספקים', 'ספקים ויועצים חיצוניים'],
  ['ייעוץ מקצועי', 'ספקים ויועצים חיצוניים'],
  ['הנהלת חשבונות', 'הנהלת חשבונות וראיית חשבון'],
  ['רואה חשבון', 'הנהלת חשבונות וראיית חשבון'],
  ['עמלות ודמי כרטיס', 'עמלות ודמי ניהול'],
  ['שליחויות', 'הוצאות משרד'],
]);

function expenseGroupName(row: SetupClassificationResult) {
  const category = row.category?.trim();
  const subCategory = row.subCategory?.trim();
  if (!subCategory) return category;
  const bankFee = category === 'בנק, אשראי ותנועות' && subCategory === 'עמלות ודמי כרטיס';
  if (category !== 'עסק' && !bankFee) return category;
  return businessDisplayNames.get(subCategory) ?? subCategory;
}

const amountFormatters = new Map<string, Intl.NumberFormat>();
function formatAmount(amount: number, currency: string) {
  let formatter = amountFormatters.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat('he-IL', { style: 'currency', currency, minimumFractionDigits: 0 });
    amountFormatters.set(currency, formatter);
  }
  return formatter.format(amount);
}
function formatTotals(
  rows: SetupClassificationResult[],
  estimate: (row: SetupClassificationResult, gross: number) => number = (_row, gross) => gross,
) {
  const cents = new Map<string, number>();
  for (const row of rows) {
    const currency = row.ilsAmount != null ? 'ILS' : row.currency || 'ILS';
    const amount = Math.abs(Number(row.ilsAmount ?? row.amount));
    const value = estimate(row, amount);
    if (Number.isFinite(value))
      cents.set(currency, (cents.get(currency) ?? 0) + Math.round(value * 100));
  }
  return [...cents].map(([currency, amount]) => formatAmount(amount / 100, currency)).join(' + ');
}
interface SetupState {
  setupDeferred?: boolean;
  setupResume?: { businessNumber: string; step: number; section: number };
  businessUnderstood?: boolean;
  syntheticConnections?: boolean;
  devExperiment?: boolean;
  classificationPreviewEnabled?: boolean;
  businessNumber: string;
  businesses: {
    number: string;
    name: string;
    type: string;
    introductionReady?: boolean;
    vatReportingType?: string | null;
  }[];
  ownerName: string;
  spouseName: string;
  version: { person: number; business: number };
  answers: Answers;
  missing: { key: string; label: string }[];
  accountsNeedSetup?: boolean;
  bills: {
    id: number;
    name: string;
    businessNumber: string;
    usageType: string;
  }[];
  sources: {
    id: number;
    name: string;
    type: string;
    connectionRole?: string | null;
    active?: boolean;
    isDirect?: boolean | null;
    aspspCode?: string | null;
    billId: number | null;
  }[];
  unassigned: number[];
}
const empty = (): Answers => ({
  ...Object.fromEntries(additionalQuestions.flatMap(({key})=>[[key,""],[key+"Other",""]])),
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
const RESULTS_REFRESH_ERROR = "לא הצלחנו לעדכן את התוצאות כרגע";
const RETURN_KEY = "keepintax.setup.return";

/** Browser callbacks are presentation hints only; readiness always comes from the server. */
export function connectionReturnMessage(url: string): string {
  const params = new URLSearchParams((url.split("?")[1] || "").split("#")[0]);
  const result =
    params.get("feezbackStatus") ||
    params.get("googleIntegration") ||
    params.get("outlookIntegration");
  if (result === "error" && !params.has("feezbackStatus") && params.get("reason") === "account_conflict") {
    return "לא ניתן לחבר את התיבה. ייתכן שהיא מחוברת למשתמש אחר, שנבחרה תיבה אחרת או שמתבצע סנכרון. אפשר לנסות שוב או לבחור ספק אחר.";
  }
  if (result === "failure" || result === "error")
    return "החיבור לא הושלם. אפשר לנסות שוב או לבחור ספק אחר.";
  return result === "success"
    ? "חזרת מהחיבור. מצב המקורות מתעדכן לפי האימות בשרת."
    : "";
}
@Component({
  selector: "app-owner-setup",
  standalone: true,
  imports: [
    SetupCategoryIconComponent,
    ScreenLoaderComponent,
    NgTemplateOutlet,
    SetupDictationComponent,
    SetupResultProgressComponent,
    DatePipe,
    PaymentIdentityComponent,
    PaymentListDirective,
    UnderstandingPreviewComponent,
    DialogModule,
    FormsModule,
    ProgressSpinnerModule,
    ReactiveFormsModule,
    ButtonComponent,
    SetupBankConsentComponent,
    SetupDocumentChannelsComponent,
    InputSelectComponent,
  ],
  templateUrl: "./setup.component.html",
  styleUrls: ["./setup.component.scss", "./setup-payment-purposes.scss", "./setup-page.scss", "./setup-result-card.scss"],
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
  readonly reportingForm = new FormGroup({
    period: new FormControl("", { nonNullable: true }),
  });
  readonly reportingOptions = [
    { name: "חודשי", value: "MONTHLY_REPORT" },
    { name: "דו־חודשי", value: "DUAL_MONTH_REPORT" },
  ];
  needsReporting() {
    const type = this.state()?.businesses.find(
      (b) => b.number === this.state()?.businessNumber
    )?.type;
    return !!type && type !== "EXEMPT" && type !== "EXEMPT_PARTNERSHIP";
  }
  exemptPartnership() {
    return this.state()?.businesses.find(b => b.number === this.state()?.businessNumber)?.type === "EXEMPT_PARTNERSHIP";
  }
  readonly voiceField = signal<"activity" | "businessStory" | null>(null);
  async startVoice(field: "activity" | "businessStory" = "businessStory") {
    const owner = this.owner,
      generation = this.generation,
      business = this.state()?.businessNumber;
    if (!owner || this.busy() || this.voice.active) return;
    this.voiceField.set(field);
    await this.voice.start({
      locale: "he",
      meter: true,
      current: () =>
        this.valid(owner, generation) &&
        this.visible() &&
        this.state()?.businessNumber === business,
      key: async () => {
        const session = await firstValueFrom(
          this.http.get<{ userId: string }>(
            environment.apiUrl + "api/agent/fn/readAgentSession"
          )
        );
        if (!this.valid(owner, generation)) throw Error("Identity changed");
        if (typeof session?.userId !== "string") throw Error("Voice session unavailable");
        const key = await firstValueFrom(
          this.http.post<string>(
            environment.apiUrl + "api/agent/fn/createAgentChatDictationKey",
            { userId: session.userId }
          )
        );
        if (typeof key !== "string" || !key) throw Error("Dictation key unavailable");
        return key;
      },
      send: (text) => {
        if (this.valid(owner, generation)) {
          const previous = this.value(field);
          this.form.controls[field].setValue(
            field === "activity" ? [previous, text].filter(Boolean).join(" ") : [previous, text].filter(Boolean).join("\n")
          );
        }
      },
    });
  }
  readonly collection = inject(SetupCollectionService);
  readonly bankConsentVisible = signal(false);
  readonly bankConsentChecked = signal(false);
  readonly bankConnecting = signal(false);
  readonly bankConsentError = signal('');
  private reconnectCheck = false;

  async reconnectSource(id: number) {
    const owner = this.owner, generation = this.generation, business = this.state()?.businessNumber;
    if (!owner || !business || this.reconnectCheck || this.busy()) return;
    this.reconnectCheck = true;
    try {
      const current = await firstValueFrom(this.http.get<SetupState>(this.base, { params: { businessNumber: business } }).pipe(timeout(12000)));
      if (!this.valid(owner, generation) || !this.visible() || this.step() !== 1 || this.state()?.businessNumber !== business) return;
      const recovered = current.sources.find(source => source.id === id && source.active);
      if (recovered) {
        this.status.update(status => status && { ...status, connected: true });
        this.state.update(state => state && {
          ...state,
          sources: state.sources.map(source => source.id === id ? recovered : source),
          unassigned: recovered.billId == null
            ? [...new Set([...state.unassigned, id])]
            : state.unassigned.filter(sourceId => sourceId !== id),
        });
      } else {
        this.requestBank();
      }
    } catch {
      if (this.valid(owner, generation) && this.visible() && this.step() === 1)
        this.error.set('לא הצלחנו לבדוק את החיבור. אפשר לנסות שוב.');
    } finally {
      this.reconnectCheck = false;
    }
  }

  requestBank() {
    if (this.bankConnecting()) return;
    this.bankConsentError.set('');
    if (this.pendingIntroduction()) {
      void this.move(1);
      return;
    }
    this.bankConsentChecked.set(false);
    this.bankConsentVisible.set(true);
  }
  async confirmBank() {
    if (!this.owner || !this.bankConsentVisible() || !this.bankConsentChecked() || this.bankConnecting() || this.busy()) return;
    if (this.pendingIntroduction()) {
      this.bankConsentVisible.set(false);
      await this.move(1);
      return;
    }
    const owner = this.owner;
    const generation = this.generation;
    this.bankConnecting.set(true);
    this.bankConsentError.set('');
    try {
      await this.bank(new BankingConsentNavigation(owner));
      if (this.valid(owner, generation)) {
        if (this.error()) this.bankConsentError.set(this.error());
        else this.bankConsentVisible.set(false);
      }
    } catch {
      if (this.valid(owner, generation)) this.bankConsentError.set('המעבר לבנקאות פתוחה לא הושלם. אפשר לנסות שוב.');
    } finally {
      if (this.valid(owner, generation)) this.bankConnecting.set(false);
    }
  }
  readonly welcome = signal(false);
  readonly resolvingEntry = signal(false);
  readonly welcomeBenefits = welcomeBenefits;
  readonly benefitIcons = ['pi-briefcase', 'pi-credit-card', 'pi-search'];
  readonly returnScreen = computed(() => {
    const profile = this.state();
    if (!this.welcome() || !profile) return null;
    const started = !!profile.setupResume || !!profile.setupDeferred || this.step() !== 0 || profile.businessUnderstood ||
      profile.businesses.some(b => b.introductionReady) ||
      Object.values(profile.answers).some(value => value?.trim());
    return started ? returnScreens[this.stepIndex()] : null;
  });

  private async saveEntry(action: "later" | "resume", owner: string, generation: number) {
    const businessNumber = this.state()?.businessNumber;
    if (!businessNumber || !this.valid(owner, generation)) return;
    const savedPosition = this.state()?.setupResume;
    const unavailableStep = !this.hasAiAccess() && !!savedPosition?.step;
    const position = action === "later"
      ? unavailableStep ? savedPosition : {businessNumber, step: this.step(), section: this.introductionSection()}
      : undefined;
    const result = await firstValueFrom(this.http.post<{setupDeferred:boolean}>(
      this.base + "/entry", {
        businessNumber, action, ...position,
      }
    ));
    if (result.setupDeferred !== (action === "later")) throw new Error("Entry preference not saved");
    if (this.valid(owner, generation))
      this.state.update(state => state && {...state, setupDeferred:result.setupDeferred, setupResume:position});
  }

  async beginSetup() {
    const owner = this.owner, generation = this.generation;
    if (!owner || !this.welcome() || this.busy()) return;
    this.error.set("");
    if (this.state()?.setupDeferred && (this.hasAiAccess() || !this.state()?.setupResume?.step)) {
      this.busy.set(true);
      try {
        await this.saveEntry("resume", owner, generation);
      } catch {
        if (this.valid(owner, generation)) this.error.set("לא הצלחנו להמשיך כרגע. נסו שוב.");
        return;
      } finally {
        if (this.valid(owner, generation)) this.busy.set(false);
      }
      if (!this.valid(owner, generation)) return;
    }
    this.welcome.set(false);
    this.focusStep();
  }

  private focusStep() {
    requestAnimationFrame(() => {
      const body = this.setupHost.nativeElement.querySelector(".setup-content") as HTMLElement | null;
      body?.scrollTo({ top: 0 });
      body?.focus({ preventScroll: true });
    });
  }

  readonly collectionFailed = (job: { state: string }) =>
    job.state === "failed" || job.state === "partial";
  showCollection() { return false; }
  retryEntry() {
    if (this.busy() || this.state()) return;
    this.visible.set(false);
    this.error.set("");
    void this.maybeOpen();
  }
  retryCollection() {
    if (this.owner && this.canEnable())
      void this.collection.start(
        this.owner,
        !!this.state()?.syntheticConnections
      );
  }
  connectedMailboxes() {
    if (!this.state()?.syntheticConnections)
      return this.mailStatus()?.accounts || [];
    return (this.demoConnections()?.mailboxes || []).map((m: any) => ({
      id: m.id,
      provider: m.provider === "gmail" ? "GOOGLE" : "MICROSOFT",
      accountEmail:
        (m.provider === "gmail" ? "Gmail" : "Outlook") +
        " · " +
        (m.mailboxKey === "primary" ? "תיבה ראשית" : "תיבה נוספת"),
      connected: m.authorization === "verified",
    }));
  }
  hasMailbox(provider: "GOOGLE" | "MICROSOFT") {
    return this.connectedMailboxes().some(
      (m: any) => (m.provider ?? "GOOGLE") === provider && m.connected === true && !m.remoteDisconnectPending
    );
  }
  hasConnectedMail() {
    return this.hasMailbox("GOOGLE") || this.hasMailbox("MICROSOFT");
  }
  private async readMail(synthetic: boolean) {
    if (synthetic) return { demo: await this.demo.current().catch(() => null), mail: null };
    const mail = await firstValueFrom(this.integrations.getGmailSyncStatus().pipe(timeout(15000))).catch(() => null);
    return { demo: null, mail };
  }
  readonly demoConnections = signal<any>(null);
  readonly mailStatus = signal<GmailSyncStatus | null>(null);
  readonly managementScope = signal<"business" | "both">("both");
  readonly C = ButtonColor;
  readonly S = ButtonSize;
  readonly visible = signal(false);
  readonly busy = signal(false);
  readonly deferringSetup = signal(false);
  readonly findingDocuments = signal(false);
  readonly mailConnecting = signal<"GOOGLE" | "MICROSOFT" | null>(null);
  readonly error = signal("");
  readonly connectionFeedback = signal("");
  readonly mailConnectionFeedback = signal("");
  readonly understanding = signal<{
    output: UnderstandingPreview;
    pendingNotes?: string[];
    continuation: string | null;
  } | null>(null);
  readonly understandingBusy = signal(false);
  readonly understandingDialog = signal(false);
  private readonly transactionCache = inject(TransactionCacheService);
  private readonly transactions = inject(TransactionsService);
  private resultSignature: string | null = null;
  classificationActive() {
    if (this.results()?.otherActive) return true;
    const analysis = this.analysis();
    if (analysis?.status) return analysis.status === 'running' || analysis.saving ||
      (analysis.status === 'complete' && this.requestedAnalysis() === analysis.runId &&
        this.step() === 3 && this.renderedAnalysis() !== analysis.runId);
    return this.awaitingAnalysis() || this.fallbackClassificationActive();
  }
  classificationInProgress() {
    const analysis = this.analysis();
    if (!analysis?.progress && this.results()?.otherClassifying) return true;
    if (analysis) return analysis.status === 'running';
    const result = this.results();
    return this.fallbackClassificationActive(result?.byBusiness?.get(this.state()?.businessNumber) ?? result);
  }
  private hasPendingClassification(result: {pending?: number} | null) {
    return Number(result?.pending || 0) > 0 && (this.classificationRequested() || !!this.status()?.classificationStarted);
  }
  private fallbackClassificationActive(result = this.results()) {
    if (this.results()?.experiment?.run?.pullStatus === 'failed') return this.processing();
    return this.processing() || this.collection.jobs().some(j => j.kind === 'bank' && j.state === 'running') ||
      this.hasPendingClassification(result) ||
      (this.classificationRequested() && !this.results());
  }
  readonly results = signal<any>(null);
  readonly demoBank = computed(() => {
    if (!this.state()?.syntheticConnections) return undefined;
    const banks = this.collection.jobs().filter(job => job.kind === 'bank');
    return banks.find(job => job.state === 'running') ?? banks.find(job => job.state === 'failed') ?? banks[0];
  });
  readonly classificationSaving = computed(() => {
    const result = this.results();
    return !!(this.analysis()?.saving ||
      [...(result?.byBusiness?.values() ?? [])].some(part => part.analysis?.saving));
  });
  private awaitingAnalysis() {
    return !!this.requestedAnalysis() && this.results()?.experiment?.run?.pullStatus !== 'failed';
  }
  readonly showResultSaving = computed(() =>
    this.classificationSaving() &&
    !this.classificationInProgress() &&
    !this.results()?.otherClassifying &&
    (!!this.analysis()?.status || !this.awaitingAnalysis())
  );
  readonly showResultProgress = computed(() => {
    const analysis = this.analysis();
    const running = analysis?.status
      ? analysis.status === 'running' || (analysis.status === 'complete' && analysis.saving)
      : this.awaitingAnalysis() || this.fallbackClassificationActive();
    return running || !!this.results()?.otherActive ||
      (!this.results() && !this.error());
  });
  readonly resultProgress = computed(() => {
    const bank = this.demoBank();
    if (bank?.state === 'running' && bank.progress?.total > 0) {
      const {total, completed} = bank.progress;
      return {total, completed, percent: Math.floor(1000 * completed / total) / 10};
    }
    const data = this.results();
    const analysis = this.analysis();
    if (analysis?.progress) {
      const { total, completed } = analysis.progress;
      return total > 0 ? { total, completed, percent: Math.floor(1000 * completed / total) / 10 } : null;
    }
    if (this.requestedAnalysis()) return null;
    const total = Number(data?.classificationOutgoingCount ?? data?.importedOutgoingCount ?? 0);
    if ((analysis?.status === 'complete' || (!analysis && this.classificationSaving())) &&
        !analysis?.incomplete && !data?.otherIncomplete && !this.classificationInProgress()) {
      const completedTotal = total || 1;
      return {total: completedTotal, completed: completedTotal, percent: 100};
    }
    const received = data?.respondedOutgoingCount;
    if (total <= 0 || received == null) return null;
    const completed = Math.min(total, Math.max(0, Number(received)));
    return { total, completed, percent: Math.floor(completed / total * 1000) / 10 };
  });
  readonly resultProgressFinished = computed(() => {
    const result = this.results();
    if (!result || this.showResultProgress() || result.experiment?.run?.pullStatus === 'failed') return false;
    const analysis = this.analysis();
    if (analysis?.progress) return analysis.status === 'complete' && !analysis.saving;
    const percent = this.resultProgress()?.percent;
    if (percent === 100 && (analysis?.incomplete || result.otherIncomplete)) return false;
    if (analysis) return analysis.status === 'complete';
    return percent === 100 ||
      (this.classificationRequested() && !this.error() && Number(result.pending ?? 0) === 0);
  });
  private readonly requestedAnalysis = signal<string | null>(null);
  readonly renderedAnalysis = signal<string | null>(null);
  readonly analysis = computed<{runId: string; status: 'running' | 'complete' | 'failed'; saving: boolean; lastRowId?: number; incomplete?: boolean; progress?: { total: number; completed: number }} | null>(() => {
    const analysis = this.results()?.analysis;
    if (!analysis || (this.requestedAnalysis() && analysis.runId !== this.requestedAnalysis())) return null;
    return analysis;
  });
  readonly resultLimits = signal<Record<string, number>>({});
  private deduction(type: string, result: any, rows: SetupClassificationResult[]) {
    const exempt = type === 'EXEMPT' || type === 'EXEMPT_PARTNERSHIP';
    const total = formatTotals(rows, (row, gross) => {
      const share = Number(exempt ? row.taxPercent : row.vatPercent) / 100;
      if (!(share > 0 && share <= 1)) return 0;
      if (exempt) return gross * share;
      const year = row.transactionDate?.slice(0, 4) ?? '';
      const rate = Number(result?.vatRatesByYear?.[year]);
      return rate > 0 ? gross * rate / (1 + rate) * share : 0;
    });
    return { exempt, total: total || formatAmount(0, 'ILS') };
  }
  readonly classificationLabels = { business: 'עסקית', private: 'פרטית', annual: 'לדוח השנתי בלבד', technical: 'תנועה טכנית', clarification: 'נדרשת הבהרה' };
  readonly resultSummary = computed(() => this.summarize(this.results(), !!this.analysis()));
  readonly businessResults = computed(() => {
    const data = this.results();
    const businesses = this.state()?.businesses ?? [];
    const pending = this.awaitingLanding();
    return businesses.map(business => {
      const result = businesses.length > 1 ? data?.byBusiness?.get(business.number) : data;
      const summary = businesses.length > 1
        ? this.summarize(result, !!result?.analysis)
        : this.resultSummary();
      const rows = pending.size ? summary.recognizedRows.filter(row => !pending.has(row.id)) : summary.recognizedRows;
      const totals = rows.length === summary.count ? summary : {
        ...summary, count: rows.length, total: formatTotals(rows) || formatAmount(0, 'ILS'),
      };
      return { ...business, summary: totals, chart: this.chart(this.displayGroups(summary.groups)),
        deduction: this.deduction(business.type, result, rows) };
    });
  });
  private summarize(result: any, analysis: boolean) {
    const recognized = new Map<number, SetupClassificationResult>();
    const decisions = new Map<number, SetupClassificationResult>();
    for (const row of result?.decisions ?? [])
      if (row.label) decisions.set(row.id, row);

    if (analysis) {
      for (const row of decisions.values())
        if (row.recognized && !row.saving) recognized.set(row.id, row);
    }
    // The server returns saved recognized expenses for the whole period, even during another analysis.
    for (const row of result?.rows ?? [])
      recognized.set(row.id, {
        ...decisions.get(row.id), ...row, label: 'business', saving: false, recognized: true,
        taxPercent: row.taxPercent, vatPercent: row.vatPercent,
      });

    const showDecision = (row: SetupClassificationResult) =>
      !row.saving || (result?.analysis?.status === 'complete' && result.analysis.saving);
    const categories = new Map<string, SetupClassificationResult[]>();
    for (const row of recognized.values()) decisions.set(row.id, row);
    for (const row of decisions.values()) {
      if (row.label !== 'business' || !showDecision(row)) continue;
      const name = expenseGroupName(row) || (recognized.has(row.id) ? 'הוצאות מוכרות' : 'הוצאות עסקיות אחרות');
      if (!categories.has(name)) categories.set(name, []);
      categories.get(name)!.push(row);
    }

    const groups = [...categories].map(([name, rows]) => ({
      key: 'category:' + name,
      name: name === businessDisplayNames.get('הנהלת חשבונות') &&
        rows.every(row => row.category?.trim() === 'עסק' && row.subCategory?.trim() === 'הנהלת חשבונות')
          ? 'הנהלת חשבונות' : name,
      rows, categoryId: rows[0]?.categoryId, total: formatTotals(rows),
    }));
    const additionalGroups: typeof groups = [];
    for (const [label, name] of [['private', 'הוצאות פרטיות'], ['annual', 'לדוח השנתי בלבד'], ['technical', 'תנועות טכניות'], ['clarification', 'נבדוק בהמשך']] as const) {
      const rows = [...decisions.values()].filter(row => row.label === label && showDecision(row) && !recognized.has(row.id));
      if (rows.length) additionalGroups.push({
        key: label, name, rows, categoryId: undefined, total: label === 'private' ? formatTotals(rows) : '',
      });
    }
    for (const group of [...groups, ...additionalGroups]) {
      group.rows.sort((a, b) => (a.activityAt ?? '').localeCompare(b.activityAt ?? '') || a.id - b.id);
    }
    const byId = [...decisions.values()].sort((a, b) => b.id - a.id);
    const recognizedRows = [...recognized.values()];
    return { recognizedRows, classified: byId.filter(row => row.label && showDecision(row))
      .sort((a, b) => (b.activityAt ?? '').localeCompare(a.activityAt ?? '') || b.id - a.id), groups, additionalGroups, count: recognizedRows.length, total: formatTotals(recognizedRows) || formatAmount(0, 'ILS') };
  }

  readonly cardDuration = feedIntervalMs;
  private snapshotResultIds = new Set<number>();
  private resultFeedKey: string | null = null;
  private resultFeedLive = false;
  private finishedFeedRun: string | null = null;
  private feedDeadline = Infinity;
  private readonly cardQueue = signal<number[]>([]);
  private readonly landed = signal(false);
  private nextResultTimer?: ReturnType<typeof setTimeout>;
  private flightTimer?: ReturnType<typeof setTimeout>;
  private landingTimer?: ReturnType<typeof setTimeout>;
  readonly currentCard = computed(() => {
    const id = this.cardQueue()[0];
    return id == null ? null : this.resultSummary().classified.find(row => row.id === id);
  });
  private readonly awaitingLanding = computed(() => new Set(this.cardQueue().slice(this.landed() ? 1 : 0)));
  readonly currentCardColor = computed(() => {
    for (const business of this.businessResults()) {
      const target = business.chart.groups.find(group => group.target);
      if (target) return target.color;
    }
    return undefined;
  });
  readonly additionalResults = computed(() =>
    this.displayGroups(this.resultSummary().additionalGroups).filter(group => group.rows.length).map(group => {
      const cases = new Map<string, SetupClassificationResult[]>();
      if (group.key === 'clarification') {
        for (const row of group.rows) {
          const key = row.clarificationGroupId ? 'question:' + row.clarificationGroupId : 'transaction:' + row.id;
          const rows = cases.get(key) ?? [];
          rows.push(row);
          cases.set(key, rows);
        }
      }
      return { ...group, clarificationCases: Array.from(cases, ([key, rows]) => ({ key, rows })) };
    }));

  // Keep classification progress independent of the card animation.
  // The breakdown and displayed totals reveal results as their cards land.
  private displayGroups(groups: ReturnType<SetupComponent['summarize']>['groups']) {
    const pending = this.awaitingLanding();
    const id = this.cardQueue()[0];
    return groups.map(group => {
      const rows = pending.size ? group.rows.filter(row => !pending.has(row.id)) : group.rows;
      return {
        ...group, rows, target: id != null && group.rows.some(row => row.id === id),
        total: rows.length === group.rows.length || !group.total ? group.total : formatTotals(rows),
      };
    });
  }

  private syncResultFeed(key: string | null, ids: number[], live: boolean) {
    const reset = !key || key !== this.resultFeedKey;
    const current = new Set(ids);
    const previous = this.cardQueue();
    const queue = reset ? [] : previous.filter(id => current.has(id));
    // Reopening saved results must not replay history. A fresh running analysis
    // can already contain decisions on its first poll.
    const requested = this.requestedAnalysis();
    const currentRun = requested && this.analysis()?.runId === requested && this.renderedAnalysis() !== requested;
    // Only the transition to completion may contribute a final batch. Polls
    // during persistence update the breakdown without refilling the queue.
    const run = this.analysis()?.runId;
    const frozen = !!run && this.finishedFeedRun === run;
    const accepting = !frozen && (live || currentRun || (!reset && this.resultFeedLive));
    if (key && accepting) {
      const arrivals = ids.filter(id => !this.snapshotResultIds.has(id)).reverse();
      queue.push(...arrivals);
    }
    this.snapshotResultIds = current;
    this.resultFeedKey = key;
    this.resultFeedLive = !!key && live && !frozen;
    if (this.resultFeedLive) this.feedDeadline = Infinity;
    if (key && !live && accepting) {
      this.finishedFeedRun = run ?? null;
      this.feedDeadline = Date.now() + finalCardLimit * feedIntervalMs;
    }
    // Preserve the in-flight card and bound the tail after large final batches.
    if (!live && queue.length > finalCardLimit)
      queue.splice(queue[0] === previous[0] ? 1 : 0, queue.length - finalCardLimit);
    if (reset || previous[0] !== queue[0]) this.startCard(queue);
    else if (previous.length !== queue.length || previous.some((id, i) => id !== queue[i]))
      this.cardQueue.set(queue);
  }

  private clearCardTimers() {
    clearTimeout(this.nextResultTimer);
    clearTimeout(this.flightTimer);
    clearTimeout(this.landingTimer);
  }

  private startCard(queue: number[]) {
    this.clearCardTimers();
    this.cardQueue.set(queue);
    this.landed.set(false);
    if (!queue.length) return;
    this.flightTimer = setTimeout(() => this.flyToGroup(), flightStartMs);
    this.landingTimer = setTimeout(() => this.landed.set(true), flightStartMs + flightDurationMs);
    const remaining = this.feedDeadline - Date.now();
    this.nextResultTimer = setTimeout(() => {
      this.startCard(Date.now() >= this.feedDeadline ? [] : this.cardQueue().slice(1));
    }, Math.min(feedIntervalMs, remaining));
  }

  private flyToGroup() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const host: HTMLElement = this.setupHost.nativeElement;
    const token = host.querySelector<HTMLElement>('.result-flight');
    const details = host.querySelector<HTMLDetailsElement>('.classification-details');
    const groupTarget = details?.open ? details.querySelector<HTMLElement>('.card-target > summary') : null;
    const target = groupTarget ?? details?.querySelector<HTMLElement>(':scope > summary');
    if (!token || !target || !target.getClientRects().length) return;
    const from = token.getBoundingClientRect();
    const to = (target.querySelector('.group-amount') ?? target).getBoundingClientRect();
    const x = to.left + to.width / 2 - from.left - from.width / 2;
    const y = to.top + to.height / 2 - from.top - from.height / 2;
    token.animate([
      { opacity: 0, transform: 'translate(0,0) scale(.85)' },
      { opacity: 1, offset: .16 },
      { opacity: 1, offset: .82 },
      { opacity: 0, transform: `translate(${x}px,${y}px) scale(.72)` },
    ], { duration: flightDurationMs, easing: 'ease-in-out' });
    target.animate([{ backgroundColor: '#ccf6e3' }, { backgroundColor: 'transparent' }],
      { delay: flightDurationMs, duration: 490 });
  }

  private chart(categories: ReturnType<SetupComponent['displayGroups']>) {
    const colors = chartColors(categories);
    const values = categories.map(group => group.rows.reduce((sum, row) => {
      if (row.ilsAmount == null && row.currency && row.currency !== 'ILS') return sum;
      const amount = Number(row.ilsAmount ?? row.amount);
      return Number.isFinite(amount) ? sum + Math.round(Math.abs(amount) * 100) : sum;
    }, 0));
    const total = values.reduce((sum, value) => sum + value, 0);
    let offset = 0;
    const groups = categories.map((group, index) => {
      const percentage = total ? values[index] / total * 100 : 0;
      const start = offset;
      offset += percentage;
      return { ...group, percentage, start, end: offset, color: colors.get(group.name)! };
    });
    const stops = groups.filter(group => group.percentage > 0)
      .map(group => `${group.color} ${group.start}% ${group.end}%`);
    return { groups, background: stops.length ? `conic-gradient(${stops.join(', ')})` : '' };
  }

  bankVisibleSources(sources: SetupState['sources'], view: string) {
    return view === 'connected' || view === 'partial' ? sources : sources.filter(source => !source.active);
  }

  bankView() {
    if (this.bankWaiting() && (!this.activeSources().length ||
        (this.bankPullStatus() !== 'ready' && this.bankPullStatus() !== 'partial'))) return 'waiting';
    const flow = this.bankReturn();
    const failed = flow?.business === this.state()?.businessNumber &&
      (flow?.phase === 'failed' || flow?.phase === 'delayed' || this.bankWaiting());
    const connected = this.status()?.connected && this.state()?.sources.some(source => source.active);
    if (failed) return connected ? 'partial' : 'failed';
    return connected ? 'connected' : 'invite';
  }

  resultAmount(row: SetupClassificationResult) {
    return formatAmount(Math.abs(Number(row.amount)), row.currency || 'ILS');
  }

  showMoreResults(key: string) {
    this.resultLimits.update(limits => ({ ...limits, [key]: (limits[key] ?? 5) + 20 }));
  }

  duration(ms: number | null | undefined) { return ms == null ? 'טרם הסתיים' : (ms/1000).toFixed(1)+' שניות'; }
  readonly classificationRequested = signal(false);
  private readonly setupHost = inject(ElementRef<HTMLElement>);
  private classificationTiming?: {
    id: string;
    business: string;
    started: number;
    baselineKnown: boolean;
    savedBefore: number;
    rowsBefore: Map<string, number>;
    savedLogged: boolean;
    rowLogged: boolean;
    labelLogged?: boolean;
    dispatched?: boolean;
    resultAfterDispatch?: boolean;
    completedLogged?: boolean;
    beforeAck?: { milestone: 'saved_counter_rendered' | 'first_expense_row_rendered'; elapsedMs: number }[];
  };
  private readonly bankReadiness = signal<"waiting" | "ready" | "partial" | "empty" | "failed">('waiting');
  readonly needsBankReadiness = computed(() => {
    const state = this.state();
    return !!state && !state.syntheticConnections && !state.devExperiment;
  });
  readonly failedBankSourceIds = signal<number[]>([]);
  readonly bankConnectionPending = signal(false);
  private readonly bankReadinessStalled = signal(false);
  private readonly bankReadinessError = signal(false);
  private readonly retriedBankAttempt = signal<string | undefined>(undefined);
  readonly bankPullStatus = computed(() => {
    const status = this.bankReadiness();
    if (status !== 'waiting') return status;
    const bank = this.bankReturn();
    if (this.bankReadinessError()) return 'unavailable';
    if (bank?.phase === 'failed' && bank.attempt !== this.retriedBankAttempt()) return 'failed';
    return this.bankReadinessStalled() ? 'stalled' : status;
  });
  private readonly retryingBankPull = signal(false);

  async retryBankPull() {
    const owner = this.owner, generation = this.generation;
    if (!owner || !this.valid(owner, generation) || !this.visible() || this.step() !== 1 ||
        !this.needsBankReadiness() || !this.status()?.connected || this.bankWaiting() ||
        this.busy() || this.processing() || this.retryingBankPull() ||
        !['failed', 'empty', 'stalled', 'unavailable', 'partial'].includes(this.bankPullStatus())) return;
    this.retryingBankPull.set(true);
    this.retriedBankAttempt.set(this.bankReturn()?.attempt);
    this.bankReadinessError.set(false);
    this.bankReadinessStalled.set(false);
    this.bankReadiness.set('waiting');
    try {
      // Only fresh server polling can unlock classification.
      const result = await firstValueFrom(this.http.post<{ status: ReturnType<typeof this.bankReadiness> }>(
        environment.apiUrl + 'api/agent-automation/onboarding/bank-retry', {},
      ).pipe(timeout(30000)));
      if (this.valid(owner, generation) && result?.status === 'failed') this.bankReadinessError.set(true);
    } catch {
      // A timed-out claim may still have succeeded. Reconcile via the same poll.
      if (this.valid(owner, generation)) this.bankReadinessError.set(true);
    } finally {
      if (this.valid(owner, generation)) this.retryingBankPull.set(false);
    }
  }
  readonly processing = signal(false);
  readonly incompleteBankImportFor = signal<string | null>(null);
  private bankCollectionStarted = false;
  private awaitingBankReturn = false;
  readonly bankReturn = signal<SetupBankReturn | null>(null);
  readonly checkingBank = signal(false);
  private bankDeadline?: ReturnType<typeof setTimeout>;
  private bankServerReady = false;

  bankWaiting() {
    const bank = this.bankReturn();
    if (!bank || (this.state() && bank.business !== this.state()?.businessNumber)) return false;
    const phase = bank.phase;
    return phase === 'waiting' || phase === 'processing' || this.checkingBank();
  }
  bankMessage() {
    const bank = this.bankReturn();
    const business = this.state()?.businessNumber;
    if (business && bank?.business !== business) return '';
    switch (bank?.phase) {
      case 'waiting': return 'חזרת מתהליך החיבור. ממתינים לאימות ולעדכון החשבונות והכרטיסים שלך…';
      case 'processing': return 'האימות התקבל. מעדכנים את אמצעי התשלום…';
      case 'delayed': return 'העדכון מהבנק עדיין לא התקבל';
      case 'failed': return 'העדכון לא הושלם. מוצגים אמצעי התשלום שהיו מחוברים קודם.';
      case 'ready': return 'אמצעי התשלום עודכנו.';
      default: return '';
    }
  }
  private mailCollectionStarted = false;
  readonly understandingError = signal("");
  private understandingSerial = 0;
  clearUnderstanding() {
    ++this.understandingSerial;
    this.understanding.set(null);
    this.understandingError.set("");
    this.understandingDialog.set(false);
  }
  otherAnswersComplete() {
    return [
      "workplace",
      "vehicle",
      "vehicleUse",
      "materials",
      "employees",
    ].every(
      (key) =>
        (key === "vehicleUse" && this.value("vehicle") !== "yes") ||
        this.value(key) !== "other" ||
        !!this.value(key + "Other").trim()
    );
  }
  canUnderstand() {
    return (
      this.additionalQuestions.every(({key})=>!!this.value(key) && (this.value(key)!=="other" || !!this.value(key+"Other").trim())) &&
      this.otherAnswersComplete() &&
      !!this.state() &&
      !!this.value("activity").trim() &&
      !!this.value("workplace") &&
      !!this.value("vehicle") &&
      (this.value("vehicle") !== "yes" || !!this.value("vehicleUse")) &&
      !!this.value("materials") &&
      (this.value("materials") !== "yes" ||
        !!this.value("materialDetails").trim()) &&
      !!this.value("employees") &&
      !this.voice.active
    );
  }
  async understand(reply?: string) {
    const owner = this.owner,
      generation = this.generation,
      snapshot = this.state(),
      continuation = reply ? this.understanding()?.continuation : undefined;
    if (
      !owner ||
      !snapshot ||
      this.busy() ||
      this.understandingBusy() ||
      !this.canUnderstand() ||
      (reply && !continuation)
    )
      return;
    const serial = ++this.understandingSerial,
      answers = this.form.getRawValue(),
      fingerprint = JSON.stringify(answers);
    this.understandingBusy.set(true);
    this.understandingError.set("");
    const current = () =>
      this.valid(owner, generation) &&
      serial === this.understandingSerial &&
      this.visible() &&
      this.state()?.businessNumber === snapshot.businessNumber &&
      JSON.stringify(this.state()?.version) ===
        JSON.stringify(snapshot.version) &&
      JSON.stringify(this.form.getRawValue()) === fingerprint;
    try {
      const result = await firstValueFrom(
        this.http.post<{
          correctedAnswers?: Record<string, string>;
          output: UnderstandingPreview;
          pendingNotes?: string[];
          continuation: string | null;
        }>(this.base + "/understanding", {
          businessNumber: snapshot.businessNumber,
          version: snapshot.version,
          ...(reply ? { continuation, reply } : { answers }),
        })
      );
      if (current()) {
        // Reflect the signed preview without invalidating its continuation or saving early.
        if (result.correctedAnswers) {
          this.form.patchValue(result.correctedAnswers, { emitEvent: false });
          this.dirty = true;
        }
        this.understanding.set(result);
      }
    } catch (error) {
      const response = error as { status?: number; error?: { message?: unknown } };
      const message = response.error?.message;
      if (current())
        this.understandingError.set(
          response.status === 400 && typeof message === 'string' && /[א-ת]/.test(message)
            ? message
            : "לא הצלחנו לבדוק את התיאור כעת. הפרטים נשארו בטופס ואפשר לנסות שוב."
        );
    } finally {
      if (this.valid(owner, generation)) this.understandingBusy.set(false);
    }
  }
  readonly introductionSection = signal(0);
  toggleIntroduction(section: number) {
    if (!this.voice.active) this.introductionSection.update(current => current === section ? -1 : section);
  }
  readonly introductionErrors = signal(false);

  missingIntroduction(section: number) {
    const keys = [
      ['activity', 'workplace', 'vehicle', ...(this.value('vehicle') === 'yes' ? ['vehicleUse'] : [])],
      ['materials', 'employees', ...this.additionalQuestions.map(({key}) => key),
        ...(this.value('materials') === 'yes' ? ['materialDetails'] : [])],
      [],
    ][section] ?? [];
    const missing = keys.filter(key =>
      !this.value(key).trim() || (this.value(key) === 'other' && !this.value(key + 'Other').trim()));
    if (section === 2 && this.needsReporting() && !this.reportingForm.controls.period.value) missing.push('period');
    return missing;
  }

  invalidIntroduction(...keys: string[]) {
    return this.introductionErrors() &&
      this.missingIntroduction(this.introductionSection()).some(key => keys.includes(key));
  }

  async backFromSetup() {
    if (this.understandingDialog()) {
      this.understandingDialog.set(false);
      return;
    }
    const index = this.stepIndex();
    if (index > 0) await this.move(this.stepOrder[index - 1]);

  }

  hasAiAccess(): boolean {
    return !!this.owner && this.agent.context() === this.owner;
  }

  readonly upgradeVisible = signal(false);
  async showPlans() {
    const owner = this.owner, generation = this.generation;
    if (!owner || this.busy() || !this.upgradeVisible()) return;
    this.busy.set(true);
    try {
      await this.saveEntry("later", owner, generation);
      if (!this.valid(owner, generation)) return;
      if (!await this.router.navigateByUrl("/billing/plans")) throw Error();
      if (this.valid(owner, generation)) this.dismiss();
    } catch {
      if (this.valid(owner, generation)) {
        this.upgradeVisible.set(false);
        this.error.set("לא הצלחנו לעבור לתוכניות המנוי. נסו שוב.");
      }
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }

  async next() {
    if (this.busy() || (this.step() !== 0 && !this.hasAiAccess())) return;
    if (this.step() === 2) {
      await this.finish();
      return;
    }
    if (this.step() === 3) {
      await this.move(2);
      return;
    }
    if (this.step() === 1) {
      if (this.busy() || this.processing() || !this.canEnable()) return;
      const state = this.state()!;
      const owner = this.owner, generation = this.generation;
      if (!owner) return;
      let dispatch = !this.classificationRequested() && !this.processing();
      if (!state.devExperiment && !state.syntheticConnections && !this.processing() &&
          (this.status()?.classificationStarted || this.classificationRequested())) {
        // Step 1 does not poll results. Recheck before reusing a previous run.
        this.busy.set(true);
        try {
          await this.readResults();
        } finally {
          if (this.valid(owner, generation)) this.busy.set(false);
        }
        if (!this.valid(owner, generation) || this.state()?.businessNumber !== state.businessNumber ||
            this.step() !== 1 || !this.canEnable() || this.error() === RESULTS_REFRESH_ERROR) return;
        const result = this.results();
        const running = result?.analysis?.status === 'running' || result?.analysis?.saving;
        dispatch = !running && (result?.pending !== 0 || !result?.importedOutgoingCount);
      }
      if (dispatch && this.needsBankReadiness()) {
        if (!(await this.collectAndClassify()) || !this.valid(owner, generation) ||
            !this.visible() || this.step() !== 1) return;
      } else if (dispatch) void this.collectAndClassify();
      await this.move(3);
      return;
    }
    if (this.voice.active) return;
    this.introductionErrors.set(true);
    const firstIncomplete = [0, 1, 2].find(index => this.missingIntroduction(index).length);
    if (firstIncomplete !== undefined) {
      this.introductionSection.set(firstIncomplete);
      return;
    }
    if (!this.canUnderstand()) return;

    const owner = this.owner,
      generation = this.generation;
    this.busy.set(true);
    try {
      await this.saveProfile();
    } catch {
      this.error.set("לא הצלחנו לשמור את הפרטים");
      return;
    } finally {
      this.busy.set(false);
    }
    if (!owner || !this.valid(owner, generation)) return;
    if (!this.hasAiAccess()) {
      this.upgradeVisible.set(true);
      return;
    }
    if (this.state()?.businessUnderstood === true) { await this.move(1); return; }
    this.understandingDialog.set(true);
    await this.understand();
  }
  async acceptUnderstanding() {
    const owner = this.owner,
      generation = this.generation,
      state = this.state(),
      continuation = this.understanding()?.continuation;
    if (
      !owner ||
      !state ||
      !continuation ||
      this.understanding()?.output.status !== "ready" ||
      this.busy()
    )
      return;
    this.busy.set(true);
    this.error.set("");
    let accepted = false;
    try {
      await firstValueFrom(
        this.http.post(this.base + "/understanding/accept", {
          businessNumber: state.businessNumber,
          continuation,
        })
      );
      accepted = true;
      if (!this.valid(owner, generation)) return;
      this.dirty = false;
      if (!(await this.load(state.businessNumber, owner, generation))) return;
      if (this.valid(owner, generation)) {
        this.understandingDialog.set(false);
        if (!(await this.redirectToPendingIntroduction(owner, generation, true)) && this.valid(owner, generation)) {
          await this.ensureAccounts();
          if (this.valid(owner, generation)) this.step.set(1);
        }
      }
    } catch (error) {
      if (this.valid(owner, generation)) {
        if (accepted && !this.understandingDialog()) this.error.set(this.accountError(error));
        else if (accepted) this.error.set('אישור ההיכרות נשמר. לא הצלחנו לטעון את השלב הבא. אפשר לנסות להמשיך שוב.');
        else this.understandingError.set("האישור לא נשמר. יש לבדוק שוב או לרענן.");
      }
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }
  async ensureAccounts(businessNumber = this.state()?.businessNumber) {
    const state = this.state(),
      owner = this.owner,
      generation = this.generation;
    if (!state || !owner || !businessNumber) return;
    const updated = await firstValueFrom(
      this.http.post<SetupState>(this.base + "/accounts/defaults", {
        businessNumber,
      })
    );
    if (this.valid(owner, generation)) {
      const byId = new Map(updated.sources.map(source => [source.id, source.billId]));
      const flow = this.bankReturn();
      if (flow && flow.phase !== 'ready') {
        const restored = { ...flow, sources: flow.sources.map(source =>
          byId.has(source.id) ? { ...source, billId: byId.get(source.id)! } : source) };
        this.bankReturn.set(restored);
        saveSetupBankReturn(restored);
      }
      this.state.update(current => {
        if (!current) return current;
        // Keep the active introduction and the bank callback's visibility fence.
        const sources = current.sources.map(source => byId.has(source.id)
          ? { ...source, billId: byId.get(source.id)! } : source);
        return { ...current, bills: updated.bills, accountsNeedSetup: updated.accountsNeedSetup, sources,
          unassigned: sources.filter(source => source.active && source.billId == null).map(source => source.id) };
      });
    }
  }
  async scheduleClassification(findDocuments = false) {
    const s = this.state();
    if (!s?.businessUnderstood) throw Error("BUSINESS_UNDERSTANDING_REQUIRED");
    await firstValueFrom(
      this.http.post(
        environment.apiUrl + "api/agent-automation/onboarding/authorize",
        { businessNumber: s.businessNumber, ...(findDocuments ? { findDocuments } : {}) }
      )
    );
  }
  async collectAndClassify(): Promise<boolean> {
    const owner = this.owner,
      generation = this.generation,
      s = this.state();
    if (
      !owner ||
      !s ||
      !s.businessUnderstood ||
      !this.canEnable() ||
      this.processing()
    )
      return false;
    const rowsBefore = new Map<string, number>();
    for (const row of this.results()?.rows ?? []) {
      const key = JSON.stringify(row);
      rowsBefore.set(key, (rowsBefore.get(key) ?? 0) + 1);
    }
    this.classificationTiming = {
      id: crypto.randomUUID(),
      business: s.businessNumber,
      started: performance.now(),
      baselineKnown: !!this.results(),
      savedBefore: this.resultCount(['classified']),
      rowsBefore,
      savedLogged: false,
      rowLogged: false,
    };
    if (!s.devExperiment && !s.syntheticConnections) this.requestedAnalysis.set(this.classificationTiming.id);
    this.renderedAnalysis.set(null);
    this.logClassificationTiming('clicked');
    this.processing.set(true);
    this.error.set("");
    try {
      let shouldCollect = !this.bankCollectionStarted;
      if (s.devExperiment) {
        const experiment:any = await firstValueFrom(this.http.post(environment.apiUrl+'api/agent-setup/experiment/start',{businessNumber:s.businessNumber}));
        shouldCollect = !experiment.run?.pullStatus;
      }
      const ordinaryBanking = !s.devExperiment && !s.syntheticConnections;
      await this.scheduleClassification();
      if (!this.valid(owner, generation)) return false;
      this.classificationRequested.set(true);
      this.startPolling();
      if (!ordinaryBanking && shouldCollect) {
        this.bankCollectionStarted = true;
        await this.collection.startBankForClassification(owner, !!s.syntheticConnections);
        if (!this.valid(owner, generation)) return false;
        if (s.syntheticConnections && this.demoBank()?.state !== 'success') {
          this.bankCollectionStarted = false;
          this.classificationRequested.set(false);
          throw Error('DEMO_COLLECTION_FAILED');
        }
      }
      if (!this.valid(owner, generation)) return false;
      const timing = this.classificationTiming;
      if (!timing) return false;
      const dispatch = await firstValueFrom(this.http.post<{
        bankImportIncomplete: boolean; classificationRunId?: string;
      }>(
        environment.apiUrl + 'api/agent-automation/onboarding/start',
        { businessNumber: s.businessNumber, classificationRunId: timing.id }));
      if (!this.valid(owner, generation)) return false;
      if (ordinaryBanking && dispatch.classificationRunId) this.requestedAnalysis.set(dispatch.classificationRunId);
      if (timing === this.classificationTiming && dispatch.classificationRunId === timing.id) {
        timing.dispatched = true;
        this.sendClassificationTiming('clicked', 0);
        for (const event of timing.beforeAck ?? [])
          this.sendClassificationTiming(event.milestone, event.elapsedMs);
        timing.beforeAck = undefined;
      }
      this.incompleteBankImportFor.set(dispatch.bankImportIncomplete ? s.businessNumber : null);
      if (!ordinaryBanking) await this.readResults();
      return true;
    } catch {
      if (this.valid(owner, generation)) {
        this.classificationTiming = undefined;
        this.requestedAnalysis.set(null);
        this.classificationRequested.set(false);
        this.error.set("האיסוף או הפעלת הסיווג לא הושלמו. אפשר לנסות שוב.");
      }
    } finally {
      if (this.valid(owner, generation)) this.processing.set(false);
    }
    return false;
  }
  private resultRead?: { key: string; promise: Promise<void> };
  private sendClassificationTiming(
    milestone: ClassificationTimingMilestone,
    elapsedMs: number,
  ) {
    const timing = this.classificationTiming;
    if (!timing?.dispatched || elapsedMs > 3_600_000) return;
    this.http.post(environment.apiUrl + 'api/agent-automation/onboarding/timing', {
      runId: timing.id, milestone, elapsedMs, baselineKnown: timing.baselineKnown,
    }).subscribe({ error: () => undefined });
  }
  private logClassificationTiming(milestone: ClassificationTimingMilestone) {
    const timing = this.classificationTiming;
    if (!timing) return;
    const elapsedMs = Math.round(performance.now() - timing.started);
    console.info('ONBOARDING_CLASSIFICATION_TIMING', {
      runId: timing.id, milestone,
      elapsedMs,
      observedAt: new Date().toISOString(),
      baselineKnown: timing.baselineKnown,
    });
    if (milestone !== 'clicked') {
      if (timing.dispatched) this.sendClassificationTiming(milestone, elapsedMs);
      else if (milestone === 'saved_counter_rendered' || milestone === 'first_expense_row_rendered')
        (timing.beforeAck ??= []).push({ milestone, elapsedMs });
    }
  }
  private observeRenderedClassification() {
    const analysis = this.analysis();
    const host: HTMLElement = this.setupHost.nativeElement;
    const resultsVisible = this.step() === 3 && this.visible() && document.visibilityState !== 'hidden';
    if (analysis?.status === 'complete' && resultsVisible && this.renderedAnalysis() !== analysis.runId &&
        host.querySelector('.classification-card')?.getClientRects().length &&
        (analysis.lastRowId == null || this.snapshotResultIds.has(analysis.lastRowId)) &&
        !this.cardQueue().length)
      this.renderedAnalysis.set(analysis.runId);
    const timing = this.classificationTiming;
    if (!timing || timing.business !== this.state()?.businessNumber ||
        !this.visible() || document.visibilityState === 'hidden' || !this.results()) return;
    const shown = (selector: string) =>
      !!this.setupHost.nativeElement.querySelector(selector)?.getClientRects().length;
    if (analysis?.runId === timing.id && resultsVisible && !timing.labelLogged &&
        this.results()?.decisions?.some(row => row.label && shown('[data-analysis-label="' + row.id + '"]'))) {
      timing.labelLogged = true;
      this.logClassificationTiming('first_model_label_rendered');
    }
    if (!timing.savedLogged && this.resultCount(['classified']) > timing.savedBefore &&
        resultsVisible && shown('[data-result-progress]')) {
      timing.savedLogged = true;
      this.logClassificationTiming('saved_counter_rendered');
    }
    if (!timing.rowLogged && this.step() === 3) {
      const remaining = new Map(timing.rowsBefore);
      const renderedRows = this.setupHost.nativeElement.querySelectorAll('[data-saved-expense]');
      const hasNewRenderedRow = this.results().rows.some((row: { id?: number }, index: number) => {
        const key = JSON.stringify(row);
        const previous = remaining.get(key) ?? 0;
        if (previous > 0) {
          remaining.set(key, previous - 1);
          return false;
        }
        const element = row.id == null ? renderedRows[index] :
          this.setupHost.nativeElement.querySelector('[data-saved-expense="' + Number(row.id) + '"]');
        return !!element?.getClientRects().length;
      });
      if (hasNewRenderedRow) {
        timing.rowLogged = true;
        this.logClassificationTiming('first_expense_row_rendered');
      }
    }
    if (timing.resultAfterDispatch && !timing.completedLogged && this.resultProgressFinished() &&
        resultsVisible && shown('[data-analysis-complete]')) {
      timing.completedLogged = true;
      this.logClassificationTiming('completed_rendered');
    }
    if (timing.savedLogged && timing.rowLogged && timing.completedLogged)
      this.classificationTiming = undefined;
  }
  resultCount(states: string[]) {
    return (this.results()?.counts || []).reduce((sum: number, row: any) => {
      const count = Number(row.count);
      return sum + (states.includes(row.state) && Number.isFinite(count) && count > 0 ? count : 0);
    }, 0);
  }
  async readResults() {
    const s = this.state(),
      owner = this.owner,
      generation = this.generation;
    if (!s || !owner) return;
    const numbers = s.businesses.map(b => b.number);
    const scopeKey = (state: SetupState | null) => JSON.stringify([owner, generation, state?.businessNumber, state?.businesses.map(b => b.number)]);
    const key = scopeKey(s);
    if (this.resultRead?.key === key) return this.resultRead.promise;
    const timing = this.classificationTiming?.dispatched ? this.classificationTiming : undefined;
    const promise = (async () => {
    try {
      const requests = numbers.map(businessNumber => firstValueFrom(
        this.http.get<any>(environment.apiUrl + "api/agent-automation/onboarding/result", { params: { businessNumber } })
      ));
      const parts = requests.length === 1 ? [await requests[0]] : await Promise.all(requests);
      if (this.valid(owner, generation) && key === scopeKey(this.state())) {
        const previous = this.results();
        const requested = this.requestedAnalysis();
        for (const [i, number] of numbers.entries()) {
          const before = (previous?.byBusiness?.get(number) ??
            (number === s.businessNumber ? previous : null))?.analysis;
          const part = parts[i];
          const update = part.analysis;
          if (!before || (update?.runId && update.runId !== before.runId) ||
              (number === s.businessNumber && requested && before.runId !== requested)) continue;
          // A result poll can reach a server instance without the worker's run metadata.
          const progress = update?.progress;
          parts[i] = { ...part, analysis: {
            ...(update ?? before), runId: before.runId,
            status: update?.status ?? before.status,
            saving: update?.saving ?? before.saving,
            progress: progress?.total > 0 && Number.isFinite(progress.completed)
              ? progress : before.progress,
          } };
        }
        const byBusiness = new Map(numbers.map((number, i) => [number, parts[i]]));
        const selected = byBusiness.get(s.businessNumber);
        const otherResults = parts.filter(part => part !== selected);
        const sum = (field: string) => parts.reduce((n, part) => n + Number(part[field] ?? 0), 0);
        const result = parts.length === 1 ? selected : {
          ...selected, byBusiness,
          rows: parts.flatMap(part => part.rows ?? []),
          decisions: parts.flatMap(part => part.decisions ?? []),
          counts: parts.flatMap(part => part.counts ?? []),
          importedOutgoingCount: sum('importedOutgoingCount'),
          classificationOutgoingCount: sum('classificationOutgoingCount'),
          respondedOutgoingCount: sum('respondedOutgoingCount'),
          pending: sum('pending'),
          otherActive: otherResults.some(part => part.analysis?.status === 'running' ||
            part.analysis?.saving || this.hasPendingClassification(part)),
          otherClassifying: otherResults.some(part => part.analysis
            ? part.analysis.status === 'running' : this.hasPendingClassification(part)),
          otherIncomplete: otherResults.some(part => part.analysis?.status === 'failed' || part.analysis?.incomplete),
        };
        const signature = JSON.stringify(parts.map((part, i) => [numbers[i], part.counts, part.rows]));
        if (timing && this.classificationTiming === timing && timing.business === s.businessNumber)
          timing.resultAfterDispatch = true;
        this.results.set(result);
        const saving = this.collection.savingForHome();
        if (saving?.owner === owner && saving.business === s.businessNumber && !this.classificationSaving())
          this.collection.savingForHome.set(null);
        if (this.error() === RESULTS_REFRESH_ERROR) this.error.set("");
        if (signature !== this.resultSignature) {
          this.resultSignature = signature;
          for (const number of numbers) this.transactionCache.invalidate(JSON.stringify([owner,null,number]));
          this.transactions.notifyClassificationChanged(owner);
        }
      }
    } catch {
      if (this.valid(owner, generation) && key === scopeKey(this.state()))
        this.error.set(RESULTS_REFRESH_ERROR);
    }
    })();
    this.resultRead = { key, promise };
    try { await promise; }
    finally { if (this.resultRead?.promise === promise) this.resultRead = undefined; }
  }
  readonly state = signal<SetupState | null>(null);
  readonly status = signal<AgentStatus | null>(null);
  readonly step = signal(0);
  readonly accountDialog = signal(false);
  readonly warning = signal(false);
  readonly stepOrder = [0, 1, 3, 2];
  readonly stepIndex = computed(() => this.stepOrder.indexOf(this.step()));
  readonly steps = [
    "העסק שלך",
    "בנקאות פתוחה",
    "חיבור לאימייל",
    "תוצאות וחיסכון",
  ];
  readonly additionalQuestions = additionalQuestions;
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
  readonly mailBusinessForm = new FormGroup({
    number: new FormControl('', { nonNullable: true }),
  });
  mailBusiness() {
    const state = this.state();
    if (!state || state.businesses.length < 2) return state?.businessNumber;
    return state.businesses.find(b => b.number === this.mailBusinessForm.controls.number.value)?.number;
  }
  readonly introductionNotice = signal('');
  readonly choosingSourceBusiness = signal<number | null>(null);
  readonly sourceBusinessForm = new FormGroup({
    number: new FormControl('', { nonNullable: true }),
  });
  private readonly base =
    environment.apiUrl.replace(/\/?$/, "/") + "api/agent-setup";
  private owner: string | null = null;
  private generation = 0;
  private prompted = false;
  private subscriptions = new Subscription();
  private observer?: MutationObserver;
  private readonly connectionUpdates = inject(SetupConnectionUpdates);
  private readonly feezback = inject(FeezbackService);
  private connectionSubscription?: Subscription;
  private connectionRead: number | null = null;
  private poll?: ReturnType<typeof setInterval>;
  private resultPoll?: ReturnType<typeof setInterval>;
  private pollGeneration = 0;
  private readonly reminder = inject(SetupReminderService);
  private reminderPoll?: ReturnType<typeof setInterval>;
  private readSerial = 0;
  private dirty = false;
  constructor() {
    afterRender({ read: () => this.observeRenderedClassification() });
    this.subscriptions.add(
      this.reportingForm.valueChanges.subscribe(() => {
        this.dirty = true;
      })
    );
    effect(() => {
      const owner = this.agent.setupOwnerContext();
      const state = this.state();
      const unfinished = state && owner && owner === this.owner &&
        !this.resolvingEntry() && !this.visible() && (state.setupResume || this.incomplete());
      this.reminder.unfinishedOwner.set(unfinished ? owner : null);
      this.reminder.owner.set(unfinished && state?.setupDeferred ? owner : null);
    });
    this.reminderPoll = this.zone.runOutsideAngular(() =>
      setInterval(() => {
        if (
          this.owner &&
          this.allowed() &&
          this.state()?.setupDeferred &&
          !this.visible() &&
          !this.busy() &&
          !this.dirty
        )
          void this.zone
            .run(() => this.load(this.state()?.businessNumber))
            .catch(() => {});
      }, 30000)
    );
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
    this.subscriptions.add(
      setupBankReturnCaptured$.subscribe(flow => {
        if (!this.valid(flow.owner, this.generation)) return;
        this.bankReadiness.set('waiting');
        this.bankReturn.set(flow);
        this.bankServerReady = false;
        this.checkingBank.set(false);
        if (this.visible() && this.state()?.businessNumber === flow.business && !this.pendingIntroduction()) {
          this.welcome.set(false);
          this.step.set(1);
          this.startPolling();
        } else if (this.busy() && !this.state() && this.bankWaiting()) {
          this.step.set(1);
          this.openWhenClear();
        }
      })
    );
    effect(onCleanup => {
      const owner = this.agent.setupOwnerContext();
      const active = this.visible() && this.step() === 1 && this.hasAiAccess() &&
        this.needsBankReadiness() && (!!this.status()?.connected || !!this.bankReturn());
      if (!owner || owner !== this.owner || !active || this.retryingBankPull()) return;
      // A new provider attempt starts a new read even when the owner stays the same.
      const attempt = this.bankReturn()?.attempt;
      const generation = this.generation;
      this.bankReadiness.set('waiting');
      this.bankReadinessStalled.set(false);
      this.failedBankSourceIds.set([]);
      this.bankConnectionPending.set(false);
      let waitingSince = Date.now();
      const poll = this.zone.runOutsideAngular(() => timer(0, 500).pipe(
        exhaustMap(() => this.http.get<{ status: ReturnType<typeof this.bankReadiness>; failedSourceIds?: number[]; connectionPending?: boolean }>(
          environment.apiUrl + 'api/agent-automation/onboarding/bank-readiness',
        ).pipe(timeout(10000), catchError(() => of({ status: 'waiting' as const, error: true })))),
      ).subscribe(result => {
        const { status } = result;
        if (!this.retryingBankPull() && this.valid(owner, generation) && this.visible() && this.step() === 1 &&
            this.bankReturn()?.attempt === attempt) this.zone.run(() => {
          if (status !== 'waiting') waitingSince = Date.now();
          this.bankReadinessError.set('error' in result);
          this.bankReadinessStalled.set(status === 'waiting' && Date.now() - waitingSince >= 60_000);
          this.failedBankSourceIds.set('failedSourceIds' in result ? result.failedSourceIds ?? [] : []);
          this.bankConnectionPending.set('connectionPending' in result && result.connectionPending === true);
          this.bankReadiness.set(status);
        });
      }));
      onCleanup(() => poll.unsubscribe());
    });
    effect(() => {
      const summary = this.resultSummary();
      const result = this.results();
      const key = result && this.visible() && this.step() === 3
        ? 'business:' + (this.state()?.businessNumber ?? '')
        : null;
      const ids = summary.classified.map(row => row.id).filter(Number.isFinite);
      const live = this.classificationInProgress();
      untracked(() => this.syncResultFeed(key, ids, live));
    });
    effect(() => {
      const owner = this.agent.setupOwnerContext();
      this.startup.ready();
      if (owner !== this.owner) this.changeOwner(owner);
      if (owner) void this.maybeOpen();
    });
  }
  private changeOwner(owner: string | null) {
    this.upgradeVisible.set(false);
    this.clearUnderstanding();
    this.understandingBusy.set(false);
    if (this.owner) { this.clearReturn(); clearSetupBankReturn(this.owner); }
    this.bankReturn.set(null); this.bankServerReady = false; this.checkingBank.set(false);
    this.bankReadinessError.set(false);
    this.retriedBankAttempt.set(undefined);
    this.owner = owner;
    this.finishedFeedRun = null;
    this.results.set(null);
    this.resultLimits.set({});
    this.resultSignature = null;
    this.classificationRequested.set(false);
    this.processing.set(false);
    this.classificationTiming = undefined;
    this.requestedAnalysis.set(null);
    this.renderedAnalysis.set(null);
    this.incompleteBankImportFor.set(null);
    this.bankCollectionStarted = false;
    this.awaitingBankReturn = false;
    this.mailCollectionStarted = false;
    ++this.generation;
    this.retryingBankPull.set(false);
    this.prompted = false;
    this.welcome.set(false);
    this.resolvingEntry.set(false);
    this.busy.set(false);
    this.deferringSetup.set(false);
    this.findingDocuments.set(false);
    this.error.set("");
    this.connectionFeedback.set("");
    this.mailConnectionFeedback.set("");
    this.voice.cancel();
    this.reportingForm.reset({ period: "" }, { emitEvent: false });
    this.warning.set(false);
    this.bankConsentVisible.set(false);
    this.bankConsentChecked.set(false);
    this.bankConnecting.set(false);
    this.bankConsentError.set('');
    this.accountDialog.set(false);
    this.sourceAssignmentQueue = undefined;
    this.savingSourcePurpose.set(new Map());
    this.editingAccount.set(null);
    this.visible.set(false);
    this.state.set(null);
    this.status.set(null);
    this.mailStatus.set(null);
    this.demoConnections.set(null);
    this.mailConnecting.set(null);
    this.form.reset(empty(), { emitEvent: false });
    this.accountForm.reset({ name: "", usageType: "mixed" });
    this.dirty = false;
    this.mailBusinessForm.reset();
    this.introductionNotice.set('');
    this.choosingSourceBusiness.set(null);
    this.sourceBusinessForm.reset({ number: '' });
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
      this.agent.setupOwnerContext() === owner &&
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
  private classificationSaved() {
    const result = this.results();
    if (!result || this.error() === RESULTS_REFRESH_ERROR || this.processing() ||
        this.collection.jobs().some(job => job.kind === 'bank' && job.state === 'running')) return false;
    const parts = result.byBusiness ? [...result.byBusiness.values()] : [result];
    return result.importedOutgoingCount > 0 && parts.every(part =>
      part.pending === 0 && !part.analysis?.saving && !part.analysis?.incomplete &&
      (!part.analysis || part.analysis.status === 'complete') &&
      !part.decisions?.some((row: {saving?: boolean}) => row.saving) &&
      !part.counts?.some((row: {state: string; count: number}) =>
        ['pending','retry','failed','running'].includes(row.state) && Number(row.count) > 0) &&
      (part.analysis?.progress
        ? part.analysis.progress.completed === part.analysis.progress.total
        : part.classificationOutgoingCount != null &&
          part.respondedOutgoingCount === part.classificationOutgoingCount));
  }

  async maybeOpen() {
    const owner = this.agent.setupOwnerContext();
    if (owner) this.captureReturnFeedback(this.router.url);
    const manual = this.router.url.startsWith("/agent/setup");
    const marker = this.readReturn();
    if (
      !owner ||
      !this.allowed() ||
      this.busy() ||
      this.visible() ||
      /[?&]feezbackStatus=/.test(this.router.url) ||
      (/[?&](googleIntegration|outlookIntegration)=/.test(this.router.url) &&
        !(manual && marker?.step === 2))
    )
      return;
    const storedBankReturn = readSetupBankReturn(owner);
    // A completed return can remain in the tab after the owner moves on to mail.
    const bankReturn = storedBankReturn?.phase === "ready" ? null : storedBankReturn;
    if (this.prompted && !manual && !marker) return;
    this.bankReturn.set(bankReturn);
    // A provider return must always resume its original owner-bound step.
    const entry = manual && !marker && !bankReturn ? this.router.parseUrl(this.router.url).queryParamMap : null;
    const homeBusiness = entry?.get("from") === "home-beta" ? entry.get("businessNumber")?.trim() : undefined;
    const generation = this.generation;
    this.busy.set(true);
    this.resolvingEntry.set(true);
    if (!this.state() && this.bankWaiting()) {
      this.step.set(1);
      this.openWhenClear();
    }
    try {
      const access = this.agent.loadSetupAccess();
      if (access) await access;
      if (!this.valid(owner, generation)) return;
      await this.load(marker?.business ?? bankReturn?.business ?? homeBusiness, owner, generation);
      if (!this.valid(owner, generation)) return;
      this.mailBusinessForm.reset();
      this.introductionNotice.set('');
      // The provider callback can be captured while an earlier setup load is in flight.
      const callbackBusiness = this.bankReturn()?.business;
      if (callbackBusiness && this.state()?.businessNumber !== callbackBusiness) {
        await this.load(callbackBusiness, owner, generation);
        if (!this.valid(owner, generation)) return;
      }
      const currentBankReturn = this.bankReturn();
      this.prompted = true;
      if (!manual && !marker && !currentBankReturn &&
          (!this.incomplete() || this.state()?.setupDeferred)) return;
      const deferred = this.state()?.setupDeferred;
      // Home selects the initial business, not the step. A saved position belongs
      // to the owner and can point to another owned business.
      const resume = deferred && !marker && !currentBankReturn
        ? this.state()?.setupResume : undefined;
      if (resume && resume.businessNumber !== this.state()?.businessNumber) {
        if (!await this.load(resume.businessNumber, owner, generation) || !this.valid(owner, generation)) return;
      }
      const entryState = this.state();
      if (entryState?.businessNumber && !entryState.syntheticConnections && !entryState.devExperiment &&
          this.hasAiAccess() && !isWebinarOwner(owner)) {
        const session = await this.agent.beginSetup(entryState.businessNumber);
        if (!this.valid(owner, generation)) return;
        if (session.state !== 'setup') {
          this.dismiss();
          await this.router.navigate(['/my-account'], {
            queryParams: { onboarding: 'documents', businessNumber: session.business }, replaceUrl: true,
          });
          return;
        }
      }
      const navResume = entry?.get("from") === ONBOARDING_RESUME_NAV_SOURCE && !!resume;
      const showWelcome = !navResume && !marker && !currentBankReturn && (!!resume || this.incomplete());
      const resumeRequiresAi = !this.hasAiAccess() && !!resume?.step;
      if (deferred && !showWelcome && !resumeRequiresAi) {
        await this.saveEntry("resume", owner, generation);
        if (!this.valid(owner, generation)) return;
      }
      const resolveStep = () =>
        !this.hasAiAccess() ? 0 : currentBankReturn && currentBankReturn.phase !== 'ready' ? 1 : marker
          ? (marker.step === 3 ? 1 : marker.step ?? 1)
          : resume?.step === 0 ? 0
          : this.state()!.businessUnderstood === false ||
            this.state()!.missing.length
          ? 0
          : (resume?.step === 2 || (navResume && resume?.step === 3)) &&
            !this.needsSourceAssignment() && this.status()?.connected
          ? resume.step
          : 1;
      this.step.set(resolveStep());
      const pending = this.pendingIntroduction();
      if (resume?.step !== 0 && pending && (this.step() !== 0 || pending.number !== this.state()?.businessNumber)) {
        await this.redirectToPendingIntroduction(owner, generation);
        if (!this.valid(owner, generation)) return;
      }
      if (this.step() > 0 && this.state()?.accountsNeedSetup) {
        try {
          await this.ensureAccounts();
          if (!this.valid(owner, generation)) return;
          // Consolidation may have replaced stale bill IDs used to choose the entry step.
          this.step.set(resolveStep());
        } catch (error) {
          if (!this.valid(owner, generation)) return;
          this.step.set(1);
          this.error.set(this.accountError(error));
        }
        if (!this.valid(owner, generation)) return;
      }
      // Re-evaluate ordinary returns against persisted results, even after a server restart.
      const checkResults = !marker && !currentBankReturn && this.needsBankReadiness() &&
        (this.step() === 1 || this.step() === 3) && this.status()?.classificationStarted &&
        this.status()?.connected && this.state()?.businessUnderstood && !this.state()?.accountsNeedSetup &&
        !this.needsSourceAssignment() && !this.status()?.businesses?.some(b => b.missing.length) &&
        !this.error();
      if (checkResults) {
        const ready = await firstValueFrom(this.http.get<{status:string}>(
          environment.apiUrl + 'api/agent-automation/onboarding/bank-readiness',
        ).pipe(timeout(10000), catchError(() => of({status:'waiting'}))));
        if (!this.valid(owner, generation)) return;
        if (ready.status === 'ready') {
          await this.readResults();
          if (!this.valid(owner, generation)) return;
          if (!this.bankReturn() && this.hasAiAccess() && this.classificationSaved()) this.step.set(2);
        }
      }
      this.welcome.set(showWelcome);
      if (this.step() === 0 && (showWelcome || resume?.step === 0)) {
        const savedSection = resume?.step === 0 ? resume.section : undefined;
        this.introductionSection.set(savedSection ??
          [0, 1, 2].find(i => this.missingIntroduction(i).length) ?? 0);
      }
      if (this.step() === 3 && this.state()?.businessUnderstood === true && !checkResults) void this.readResults();
      if (this.visible()) this.startPolling();
      else this.openWhenClear();
      this.awaitingBankReturn = !!this.state()?.syntheticConnections && !!marker && (marker.step ?? 1) === 1;
      if (this.awaitingBankReturn && !this.connectionFeedback())
        this.connectionFeedback.set(this.status()?.connected
          ? "החיבור אומת. אמצעי התשלום המחוברים מעודכנים ברשימה."
          : "חזרת מתהליך החיבור. ממתינים לאימות ולעדכון אמצעי התשלום מהבנק.");
    } catch {
      if (this.valid(owner, generation) && manual) {
        this.error.set("לא הצלחנו לטעון את ההגדרה. נסה שוב.");
        this.visible.set(true);
      }
    } finally {
      if (this.valid(owner, generation)) {
        this.resolvingEntry.set(false);
        this.busy.set(false);
      }
    }
  }
  private captureReturnFeedback(url: string) {
    const marker = this.readReturn();
    if (!marker) return;
    const message = connectionReturnMessage(url);
    if (!message) return;
    if (marker.step === 2) this.mailConnectionFeedback.set(message);
    else this.connectionFeedback.set(message);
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
    this.focusStep();
    if (marker) this.clearReturn();
    if (this.state()) this.startPolling();
    else this.startBankDeadline();
  }
  private async load(
    business?: string,
    owner = this.owner,
    generation = this.generation,
    connectionsOnly = false,
    revealBankSources = false,
  ) {
    if (!owner) return false;
    const serial = ++this.readSerial;
    const revealAttempt = revealBankSources ? this.bankReturn()?.attempt : undefined;
    // A provider callback uses the original ordering so the just-persisted sources
    // and its connection status are read at the same point in the return flow.
    let state: SetupState;
    let status: Awaited<ReturnType<MyAgentService['status']>> | null;
    let mail: Awaited<ReturnType<SetupComponent["readMail"]>>;
    const requestState = () => firstValueFrom(this.http.get<SetupState>(this.base, {
      params: business ? { businessNumber: business } : {},
    }));
    const requestStatus = () => this.hasAiAccess() ? this.agent.status() : Promise.resolve(null);
    const requestMail = (current: SetupState) => {
      if (isWebinarOwner(owner) && !current.syntheticConnections) throw Error('DEMO_SESSION_UNAVAILABLE');
      return this.hasAiAccess()
        ? this.readMail(!!current.syntheticConnections)
        : Promise.resolve({ demo: null, mail: null });
    };
    if (revealBankSources) {
      // Use the live status after the source read for this callback.
      state = await requestState();
      if (!this.valid(owner, generation)) return false;
      [status, mail] = await Promise.all([requestStatus(), requestMail(state)]);
    } else {
      const setup = requestState();
      [state, status, mail] = await Promise.all([setup, requestStatus(), setup.then(requestMail)]);
    }
    if (!this.valid(owner, generation)) return false;
    if (serial !== this.readSerial || (revealBankSources &&
        (!this.visible() || this.step() !== 1 || this.bankReturn()?.attempt !== revealAttempt))) return false;
    this.demoConnections.set(mail.demo);
    const banking = this.bankReturn();
    const preserveSources = !revealBankSources && banking?.business === state.businessNumber && banking.phase !== 'ready';
    if (preserveSources) {
      const prior = new Map(banking.sources.map(source => [source.id, source]));
      const sources = state.sources.filter(source => prior.has(source.id)).map(source => ({
        ...source, ...prior.get(source.id),
      }));
      state = { ...state, sources, unassigned: sources.filter(row=>row.active && row.billId == null).map(row=>row.id) };
    }
    this.status.set(preserveSources && status ? { ...status, connected: banking.connected } : status);
    this.mailStatus.set(mail.mail);
    if (this.dirty || connectionsOnly) {
      // Keep unsaved answers while accepting server-owned connection metadata.
      this.state.update(current => current?.businessNumber === state.businessNumber
        ? { ...current, businesses: state.businesses, bills: state.bills, sources: state.sources, unassigned: state.unassigned, accountsNeedSetup: state.accountsNeedSetup }
        : current);
      for (const src of state.sources) {
        if (!this.assignmentForm.controls[String(src.id)])
          this.assignmentForm.addControl(String(src.id), new FormControl(
            src.billId === null ? "" : String(src.billId), {nonNullable:true}));
      }
      return this.state()?.businessNumber === state.businessNumber;
    }
    if (
      this.state()?.businessNumber !== state.businessNumber ||
      JSON.stringify(this.state()?.version) !== JSON.stringify(state.version)
    )
      this.clearUnderstanding();
    const prior = this.state();
    if (prior?.businessNumber !== state.businessNumber ||
        JSON.stringify(prior.businesses.map(b => b.number)) !== JSON.stringify(state.businesses.map(b => b.number))) {
      this.introductionSection.set(0);
      this.introductionErrors.set(false);
      this.introductionNotice.set('');
      this.results.set(null);
      this.resultLimits.set({});
      this.requestedAnalysis.set(null);
      this.renderedAnalysis.set(null);
      this.resultSignature = null;
    }
    this.state.set(state);
    const period =
      state.businesses.find((b) => b.number === state.businessNumber)
        ?.vatReportingType || "";
    this.reportingForm.reset(
      {
        period: ["MONTHLY_REPORT", "DUAL_MONTH_REPORT"].includes(period)
          ? period
          : "",
      },
      { emitEvent: false }
    );
    this.form.reset({ ...empty(), ...state.answers }, { emitEvent: false });
    for (const key of Object.keys(this.assignmentForm.controls))
      this.assignmentForm.removeControl(key);
    for (const src of state.sources)
      this.assignmentForm.addControl(
        String(src.id),
        new FormControl(src.billId === null ? "" : String(src.billId), {
          nonNullable: true,
        })
      );
    return true;
  }
  businessName(number = this.state()?.businessNumber) {
    const name = (
      this.state()?.businesses.find(
        (b) => b.number === number
      )?.name || ""
    );
    return this.state()?.syntheticConnections ? name.replace(/ \(הדגמה\)$/, "") : name;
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
  private accountError(error: any) {
    return error?.status === 409 && typeof error.error?.message === 'string'
      ? error.error.message
      : 'לא הצלחנו להכין את קבוצות השיוך לחשבונות ולכרטיסים. אפשר לחזור לשלב הקודם ולהיכנס שוב.';
  }
  private needsSourceAssignment() {
    const state = this.state();
    if (!state || state.unassigned.length) return true;
    return state.sources.some(source => this.sourceNeedsAssignment(source));
  }
  sourceNeedsAssignment(source: SetupState['sources'][number]) {
    const state = this.state();
    if (!state || !source.active) return false;
    if (source.billId == null) return true;
    const purpose = this.sourcePurpose(source);
    if (!purpose) return true;
    return purpose !== 'home' && !state.businesses.some(b => b.number === this.sourceBusinessNumber(source));
  }
  incomplete() {
    if (!this.hasAiAccess()) {
      return !this.state()?.businessUnderstood || !!this.state()?.missing.length || !!this.pendingIntroduction();
    }
    return (
      !!this.pendingIntroduction() ||
      this.state()?.businessUnderstood === false ||
      !!this.state()?.missing.length ||
      !!this.status()?.businesses?.some((b) => b.missing.length) ||
      this.needsSourceAssignment() ||
      !this.status()?.connected ||
      !this.status()?.classificationStarted ||
      !this.hasConnectedMail()
    );
  }
  assignmentBlocker(): string {
    const state = this.state();
    if (!state) return 'טוענים את פרטי ההגדרה.';
    if (!this.status()?.connected) return 'כדי להתחיל סיווג, צריך לחבר חשבון בנק או כרטיס.';
    if (state.accountsNeedSetup) return 'יש להשלים את הגדרת החשבונות לפני הסיווג.';
    if (this.pendingIntroduction() || state.businessUnderstood === false || state.missing.length ||
        this.status()?.businesses?.some(business => business.missing.length))
      return 'יש לחזור לשלב ״העסק שלך״ ולהשלים את הפרטים החסרים.';
    if (this.choosingSourceBusiness() !== null) return 'יש לבחור עסק לאמצעי התשלום.';
    if (this.savingSourcePurpose().size) return 'שומרים את השיוך שבחרת.';
    if (this.needsSourceAssignment()) return 'יש להשלים שיוך לכל אמצעי תשלום מחובר שמסומן ברשימה.';
    return '';
  }
  canEnable() {
    if (this.assignmentBlocker()) return false;
    if (this.needsBankReadiness() && this.step() === 1)
      return this.bankPullStatus() === 'ready' || this.bankPullStatus() === 'partial';
    return !this.bankWaiting();
  }
  readonly savingSourcePurpose = signal(new Map<number, 'business' | 'home' | 'mixed'>());
  private sourceAssignmentQueue?: Promise<void>;

  savingSource(id: number) { return this.savingSourcePurpose().has(id); }
  sourcePurpose(source: SetupState["sources"][number]): 'business' | 'home' | 'mixed' | null {
    const pending = this.savingSourcePurpose().get(source.id);
    if (pending) return pending;
    const purpose = this.state()?.bills.find(bill => bill.id === source.billId)?.usageType;
    return purpose === 'business' || purpose === 'home' || purpose === 'mixed' ? purpose : null;
  }
  sourceBusinessNumber(source: SetupState['sources'][number]) {
    return this.state()?.bills.find(bill => bill.id === source.billId)?.businessNumber;
  }
  sourceBusinessName(source: SetupState['sources'][number]) {
    const number = this.sourceBusinessNumber(source);
    return this.state()?.businesses.find(business => business.number === number)?.name;
  }
  readonly sourcePurposeOptions = [
    { value: 'business', label: 'בעיקר לעסק' },
    { value: 'mixed', label: 'גם וגם' },
    { value: 'home', label: 'בעיקר לפרטי' },
  ] as const;

  displayedSourcePurpose(source: SetupState["sources"][number]) {
    return this.choosingSourceBusiness() === source.id && !this.savingSource(source.id)
      ? this.sourceBusinessPurpose() : this.sourcePurpose(source);
  }

  readonly sourceBusinessPurpose = signal<'business' | 'mixed'>('business');
  chooseSourceBusiness(source: SetupState['sources'][number], purpose: 'business' | 'mixed' = 'business') {
    if (this.busy() || this.savingSource(source.id) || !source.active) return;
    if (this.choosingSourceBusiness() === source.id) {
      this.sourceBusinessPurpose.set(purpose);
      return;
    }
    if ((this.state()?.businesses.length ?? 0) < 2) {
      void this.setSourcePurpose(source.id, purpose);
      return;
    }
    this.sourceBusinessForm.reset({ number: '' }, { emitEvent: false });
    this.sourceBusinessPurpose.set(purpose);
    this.choosingSourceBusiness.set(source.id);
  }
  async assignSelectedSourceBusiness(id: number, business: string | boolean) {
    if (typeof business === 'string' && business && this.choosingSourceBusiness() === id)
      await this.setSourcePurpose(id, this.sourceBusinessPurpose(), business);
  }
  async setSourcePurpose(id:number, purpose:'business'|'home'|'mixed', selectedBusiness?: string) {
    const owner=this.owner, generation=this.generation, state=this.state();
    const source=state?.sources.find(item=>item.id===id);
    if (!owner || !state || !source?.active || this.busy() || this.savingSource(id) || !['business','home','mixed'].includes(purpose)) return;
    const business = purpose === 'home' ? state.businessNumber : selectedBusiness ?? state.businessNumber;
    if (!state.businesses.some(item => item.number === business) ||
        (purpose !== 'home' && state.businesses.length > 1 && !selectedBusiness)) return;
    const priorPurpose = this.sourcePurpose(source);
    const priorBusiness = this.sourceBusinessNumber(source);
    if (!state.accountsNeedSetup && priorPurpose === purpose && (purpose === 'home' || priorBusiness === business)) {
      if (this.choosingSourceBusiness() === id) this.choosingSourceBusiness.set(null);
      return;
    }
    this.error.set('');
    this.savingSourcePurpose.update(pending => new Map(pending).set(id, purpose));
    if (this.choosingSourceBusiness() === id) this.choosingSourceBusiness.set(null);
    // Serialize account creation and state reloads, while accepting choices on other rows.
    const persist = async () => {
      if (!this.valid(owner,generation)) return;
      try {
        const target = () => this.state()?.bills.find(item => item.usageType === purpose &&
          (purpose === 'home' ? state.businesses.some(b => b.number === item.businessNumber) : item.businessNumber === business));
        let bill = target();
        if (!bill || this.state()?.accountsNeedSetup) {
          await this.ensureAccounts(business);
          if (!this.valid(owner,generation)) return;
          bill = target();
        }
        if (!bill) throw Error('DEFAULT_ACCOUNT_UNAVAILABLE');
        await firstValueFrom(this.http.post(this.base+'/sources/'+id+'/assignment', {businessNumber:bill.businessNumber,billId:bill.id}));
        if (this.valid(owner,generation)) {
          const flow = this.bankReturn();
          if (flow?.business === state.businessNumber && flow.phase !== 'ready') {
            const updated = { ...flow, sources: flow.sources.map(source =>
              source.id === id ? { ...source, billId: bill.id } : source) };
            this.bankReturn.set(updated);
            saveSetupBankReturn(updated);
          }
          this.state.update(current => current && {
            ...current,
            sources: current.sources.map(item => item.id === id ? { ...item, billId: bill.id } : item),
            unassigned: current.unassigned.filter(sourceId => sourceId !== id),
          });
          this.assignmentForm.controls[String(id)]?.setValue(String(bill.id), { emitEvent: false });
        }
      } catch (error) {
        if (this.valid(owner,generation)) {
          this.error.set(this.state()?.accountsNeedSetup ? this.accountError(error) : 'לא הצלחנו לאשר את שמירת השימוש באמצעי התשלום. אפשר לנסות שוב.');
        }
      } finally {
        if (this.valid(owner,generation)) {
          this.savingSourcePurpose.update(pending => {
            const remaining = new Map(pending);
            remaining.delete(id);
            return remaining;
          });
        }
      }
    };
    const save = this.sourceAssignmentQueue?.then(persist) ?? persist();
    this.sourceAssignmentQueue = save;
    try { await save; } finally {
      if (this.sourceAssignmentQueue === save) this.sourceAssignmentQueue = undefined;
    }
  }
  accountOptions() {
    return (this.state()?.bills || []).map((b) => ({
      name: b.name,
      value: String(b.id),
    }));
  }
  sourceLabel(source: SetupState["sources"][number]) {
    const type =
      source.type === "CREDIT_CARD"
        ? "כרטיס"
        : source.type === "BANK_ACCOUNT"
        ? "חשבון בנק"
        : "אמצעי תשלום";
    return `${type} ${source.name.match(/(\d{4})(?!.*\d)/)?.[1] ?? ""}`.trim();
  }
  activeSources() {
    return (this.state()?.sources || []).filter(
      (source) => source.active === true
    );
  }
  businessOptions() {
    return (this.state()?.businesses || []).map((b) => ({
      name: b.name,
      value: b.number,
    }));
  }
  private pendingIntroduction() {
    const current = this.state();
    if (!current || current.businesses.length < 2) return undefined;
    return current.businesses.find(business => business.number === current.businessNumber
      ? !current.businessUnderstood || current.missing.length > 0
      : business.introductionReady !== true ||
        !!this.status()?.businesses?.some(b => b.number === business.number && b.missing.length));
  }
  private async redirectToPendingIntroduction(owner: string, generation: number, advance = false) {
    const current = this.state();
    if (!current || current.businesses.length < 2) return false;
    // A previous approval permits reuse of the answers, not skipping the next review.
    const index = current.businesses.findIndex(b => b.number === current.businessNumber);
    const next = (advance && index >= 0 && current.businessUnderstood && !current.missing.length
      ? current.businesses[index + 1] : undefined) ?? this.pendingIntroduction();
    if (!next) return false;
    this.step.set(0);
    if (next.number === current.businessNumber) {
      this.error.set('כדי להמשיך לחיבור הבנק, צריך להשלים ולאשר את ההיכרות עם כל העסקים.');
      return true;
    }
    const previousName = this.businessName();
    if (await this.load(next.number, owner, generation) && this.valid(owner, generation)) {
      this.introductionNotice.set(current.businessUnderstood && !current.missing.length
        ? `מעולה, סיימנו את ההיכרות עם ״${previousName}״. עכשיו נכיר את ״${next.name}״.`
        : '');
      this.setupHost.nativeElement.querySelector('.owner-setup-page .body')?.scrollTo({ top: 0 });
    }
    return true;
  }
  private async startIntroduction(owner: string, generation: number) {
    const state = this.state();
    if (!state || state.businesses.length < 2) return;
    const first = state.businesses[0];
    if (state.businessNumber !== first.number && !await this.load(first.number, owner, generation))
      throw Error('INTRODUCTION_LOAD_FAILED');
    this.introductionNotice.set('');
    this.introductionSection.set(0);
    this.introductionErrors.set(false);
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
    if (this.voice.active)
      throw new Error("יש לסיים או לבטל את ההקלטה לפני המעבר");
    if (this.value("businessStory").length > 2000)
      throw new Error("תיאור העסק מוגבל ל־2000 תווים");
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
        ...(this.needsReporting() && this.reportingForm.controls.period.value
          ? { vatReportingType: this.reportingForm.controls.period.value }
          : {}),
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
    if (next > 0 && !this.hasAiAccess()) return;
    this.clearUnderstanding();
    if (this.busy() || !this.owner) return;
    const owner = this.owner,
      generation = this.generation;
    this.busy.set(true);
    this.error.set("");
    let failureMessage = "השמירה לא הושלמה. הפרטים נשארו בטופס. אם הפרופיל עודכן בחלון אחר, יש לרענן.";
    const stepFailure = "לא הצלחנו לפתוח את השלב הבא. אפשר לנסות שוב.";
    try {
      await this.saveProfile();
      failureMessage = stepFailure;
      if (this.valid(owner, generation)) {
        if (next === 0) await this.startIntroduction(owner, generation);
        if (next > 0 && (this.state()?.businesses.length ?? 0) > 1 &&
            await this.redirectToPendingIntroduction(owner, generation, this.step() === 0)) return;
        if (!this.valid(owner, generation)) return;
        if (next === 2) this.mailBusinessForm.reset();
        this.step.set(next);
        this.focusStep();
        if (next !== 1) this.stopBankWatch();
        if (next === 1) {
          if (!this.state()?.syntheticConnections || this.state()?.accountsNeedSetup) {
            try { await this.ensureAccounts(); }
            catch (error) { failureMessage = this.accountError(error); throw error; }
            failureMessage = stepFailure;
          }
          this.startPolling();
        }
        if (next === 3 && this.state()?.businessUnderstood === true)
          void this.readResults();
      }
    } catch {
      if (this.valid(owner, generation)) this.error.set(failureMessage);
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }
  async close() {
    if (this.busy() || !this.owner) return;
    const owner = this.owner,
      generation = this.generation;
    this.busy.set(true);
    this.deferringSetup.set(true);
    this.error.set("");
    try {
      await this.saveProfile();
      if (!this.valid(owner, generation)) return;
      // A verified mailbox can satisfy the last prerequisite before the user presses Finish.
      if (this.state()) {
        await this.saveEntry("later", owner, generation);
        if (!this.valid(owner, generation)) return;
      }
      this.dismiss();
    } catch {
      if (this.valid(owner, generation))
        this.error.set("לא הצלחנו לשמור. הפרטים נשארו בטופס.");
    } finally {
      if (this.valid(owner, generation)) {
        this.deferringSetup.set(false);
        this.busy.set(false);
      }
    }
  }
  dismiss(completed = false) {
    this.upgradeVisible.set(false);
    this.clearUnderstanding();
    this.voice.cancel();
    this.warning.set(false);
    this.visible.set(false);
    this.welcome.set(false);
    this.stopBankWatch();
    if (!this.classificationActive()) this.stopPolling();
    if (completed) {
      const business = this.state()?.businessNumber;
      this.collection.savingForHome.set(this.owner && business && this.classificationSaving()
        ? { owner: this.owner, business } : null);
      void this.router.navigate(["/my-account"], {
        queryParams: { onboarding: "documents", businessNumber: this.state()?.businessNumber },
      });
    } else if (this.router.url.startsWith("/agent/setup")) {
      void this.router.navigateByUrl("/my-account", { replaceUrl: true });
    }
  }
  openClassificationPreview() {
    const state = this.state();
    if (
      isWebinarOwner(this.owner) || !(state?.classificationPreviewEnabled || state?.syntheticConnections) ||
      this.busy() ||
      this.voice.active
    )
      return;
    if (this.dirty) {
      this.error.set("יש לשמור את התשובות לפני מעבר לניסוי.");
      return;
    }
    this.clearUnderstanding();
    this.visible.set(false);
    this.stopPolling();
    void this.router.navigate(["/agent/classification-preview"], {
      queryParams: { businessNumber: state.businessNumber },
    });
  }
  async finish() {
    const owner = this.owner,
      generation = this.generation;
    if (!owner || this.busy()) return;
    this.error.set("");
    if (!this.canEnable()) {
      this.warning.set(true);
      return;
    }
    this.busy.set(true);
    this.findingDocuments.set(true);
    try {
      const verified = await this.readMail(!!this.state()?.syntheticConnections);
      if (!this.valid(owner, generation)) return;
      this.demoConnections.set(verified.demo);
      this.mailStatus.set(verified.mail);
      if (!this.hasConnectedMail()) {
        this.step.set(2);
        this.error.set("כדי לסיים את ההיכרות צריך לחבר תיבת Gmail או Outlook פעילה.");
        return;
      }
      if (this.mailCollectionStarted && !this.collection.mailRetryable()) {
        this.dismiss(true);
        return;
      }
      await this.saveProfile();
      if (!this.valid(owner, generation)) return;
      await this.scheduleClassification(!this.state()?.syntheticConnections);
      if (!this.valid(owner, generation)) return;
      const status = await this.agent.status();
      if (this.valid(owner, generation)) {
        this.status.set(status);
        this.mailCollectionStarted = true;
        const synthetic = !!this.state()?.syntheticConnections;
        const mailOnly = !synthetic && !this.state()?.devExperiment;
        void this.collection.start(owner, synthetic, false, mailOnly);
        this.busy.set(false);
        this.dismiss(true);
      }
    } catch {
      if (this.valid(owner, generation))
        this.error.set(
          "לא הצלחנו להשלים את ההגדרה. אפשר לנסות שוב."
        );
    } finally {
      if (this.valid(owner, generation)) {
        this.findingDocuments.set(false);
        this.busy.set(false);
      }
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
    const billId = Number(
        selectedValue ?? this.assignmentForm.controls[String(id)]?.value
      ),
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
      if (this.valid(owner, generation)) {
        this.busy.set(false);
      }
    }
  }
  rememberReturn(bankAttempt?: string, returnBusiness = this.state()?.businessNumber) {
    if (!this.owner || !this.state()) return;
    try {
      const origin = {
        owner: this.owner,
        business: returnBusiness,
        path: this.router.url,
        step: this.step(),
      };
      if (!bankAttempt) {
        sessionStorage.setItem(RETURN_KEY, JSON.stringify(origin));
        return;
      }
      const bankReturn = {
        ...origin, bankAttempt, startedAt: Date.now(),
        bankConnected: !!this.status()?.connected,
        bankSources: this.state()!.sources.map(({ id, billId, active }) => ({ id, billId, active })),
      };
      sessionStorage.setItem(RETURN_KEY, JSON.stringify(bankReturn));
      rememberPendingSetupBankReturn(bankReturn);
    } catch {
      this.error.set("לא ניתן לשמור את נקודת החזרה בדפדפן הזה.");
    }
  }
  private readReturn(): {
    owner: string;
    business: string;
    path: string;
    step?: number;
  } | null {
    try {
      const marker = JSON.parse(sessionStorage.getItem(RETURN_KEY) || "null");
      return marker?.owner === this.owner &&
        (marker.step === undefined || [0, 1, 2, 3].includes(marker.step)) &&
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
  async bank(consent?: BankingConsentNavigation) {
    const owner = this.owner,
      generation = this.generation;
    if (!owner || this.busy() || this.pendingIntroduction()) return;
    this.busy.set(true);
    this.error.set("");
    try {
      await this.saveProfile();
      if (!this.valid(owner, generation)) return;
      const synthetic = this.state()?.syntheticConnections;
      if (isWebinarOwner(owner) && !synthetic) throw Error('DEMO_SESSION_UNAVAILABLE');
      const attempt = synthetic ? undefined : crypto.randomUUID();
      if (attempt) {
        clearSetupBankReturn(owner);
        this.bankReturn.set(null);
        this.bankServerReady = false;
      }
      this.rememberReturn(attempt);
      if (this.error()) return;
      if (synthetic) {
        const attempt = await this.demo.begin(
          "bank",
          "onboarding",
          this.state()!.businessNumber
        );
        if (!this.valid(owner, generation)) return;
        this.bankCollectionStarted = false;
        this.classificationRequested.set(false);
        this.visible.set(false);
        await this.router.navigateByUrl(
          "/agent/demo-connection/" + encodeURIComponent(attempt.id)
        );
        return;
      }
      this.visible.set(false);
      const url = "/billing/open-banking?onboardingAttempt=" + encodeURIComponent(attempt!);
      if (consent) await this.router.navigateByUrl(url, { info: consent });
      else await this.router.navigateByUrl(url);
    } catch {
      if (this.valid(owner, generation))
        this.error.set("לא ניתן להתחיל את החיבור. נסה שוב.");
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }
  async resumeDemo(id: string) {
    const owner = this.owner,
      generation = this.generation;
    if (
      !owner ||
      this.busy() ||
      !this.state()?.syntheticConnections ||
      !this.demoConnections()?.attempts?.some(
        (attempt: any) => attempt.id === id
      )
    )
      return;
    this.busy.set(true);
    try {
      await this.saveProfile();
      if (!this.valid(owner, generation)) return;
      this.rememberReturn();
      if (this.error()) return;
      this.visible.set(false);
      await this.router.navigateByUrl(
        "/agent/demo-connection/" + encodeURIComponent(id)
      );
    } catch {
      if (this.valid(owner, generation))
        this.error.set("לא ניתן להתחיל את החיבור. נסה שוב.");
    } finally {
      if (this.valid(owner, generation)) this.busy.set(false);
    }
  }
  async connectMail(provider: "GOOGLE" | "MICROSOFT") {
    if (this.state()?.syntheticConnections && provider !== "GOOGLE") return;
    if (this.busy() || !this.owner || !this.state()) return;
    const owner = this.owner,
      generation = this.generation,
      business = this.mailBusiness();
    if (!business || this.pendingIntroduction()) return;
    this.busy.set(true);
    this.mailConnecting.set(provider);
    this.error.set("");
    this.mailConnectionFeedback.set("");
    try {
      await this.saveProfile();
      if (!this.valid(owner, generation)) return;
      if (this.state()?.syntheticConnections) {
        this.rememberReturn(undefined, business);
        if (this.error()) return;
        const attempt = await this.demo.begin(
          "gmail",
          "onboarding",
          business
        );
        if (!this.valid(owner, generation)) return;
        this.visible.set(false);
        await this.router.navigateByUrl(
          "/agent/demo-connection/" + encodeURIComponent(attempt.id)
        );
        return;
      }
      if (isWebinarOwner(owner)) throw Error('DEMO_SESSION_UNAVAILABLE');
      const result = await firstValueFrom(
        provider === "GOOGLE"
          ? this.integrations.getGoogleConnectUrl(undefined, business)
          : this.integrations.getOutlookConnectUrl(undefined, business)
      );
      if (!this.valid(owner, generation)) return;
      this.rememberReturn(undefined, business);
      if (!this.error()) window.location.assign(result.url);
    } catch {
      if (this.valid(owner, generation))
        this.error.set(
          "לא ניתן להתחיל את חיבור המייל. אפשר לנסות שוב או לבחור ספק אחר."
        );
    } finally {
      if (this.valid(owner, generation)) {
        this.busy.set(false);
        this.mailConnecting.set(null);
      }
    }
  }
  private setBankPhase(phase: BankReturnPhase) {
    const bank = this.bankReturn();
    if (!bank || bank.phase === phase) return;
    const next = { ...bank, phase, ...(phase === 'processing' && !bank.processingAt ? { processingAt: Date.now() } : {}) };
    if (phase !== 'waiting' && phase !== 'processing') clearTimeout(this.bankDeadline);
    this.bankReturn.set(next);
    saveSetupBankReturn(next);
  }

  private startBankDeadline() {
    clearTimeout(this.bankDeadline);
    const bank = this.bankReturn();
    if (!bank || !['waiting','processing'].includes(bank.phase)) return;
    const remaining = (bank.phase === 'processing' ? bank.processingAt ?? bank.returnedAt : bank.returnedAt) + 60_000 - Date.now();
    const expire = () => {
      if (this.bankReturn()?.attempt === bank.attempt &&
          ['waiting','processing'].includes(this.bankReturn()!.phase)) {
        this.setBankPhase('delayed');
        this.stopBankWatch();
      }
    };
    if (remaining <= 0) expire();
    else this.bankDeadline = this.zone.runOutsideAngular(
      () => setTimeout(() => this.zone.run(expire), remaining),
    );
  }

  async checkBankConnection() {
    const bank = this.bankReturn(), owner = this.owner, generation = this.generation;
    if (!bank || !owner || bank.owner !== owner || this.checkingBank()) return;
    const checked = { ...bank, checkedManually: true };
    this.bankReturn.set(checked);
    saveSetupBankReturn(checked);
    this.checkingBank.set(true);
    try {
      const result = await firstValueFrom(this.feezback.refreshPermissions(undefined, bank.attempt).pipe(timeout(30_000)));
      if (!this.valid(owner, generation) || this.bankReturn()?.attempt !== bank.attempt) return;
      if (!result.complete) {
        this.setBankPhase('failed');
        this.stopBankWatch();
      } else if (this.visible() && this.step() === 1) {
        const retry = { ...checked, phase: 'waiting' as const, returnedAt: Date.now(), processingAt: undefined };
        this.bankReturn.set(retry);
        saveSetupBankReturn(retry);
        this.startPolling();
      }
    } catch {
      if (this.valid(owner, generation) && this.bankReturn()?.attempt === bank.attempt) this.setBankPhase('failed');
    } finally {
      if (this.valid(owner, generation) && this.bankReturn()?.attempt === bank.attempt) this.checkingBank.set(false);
    }
  }

  private async refreshConnectionUpdate(owner: string, generation: number) {
    const bank = this.bankReturn();
    if (!this.valid(owner, generation) || !this.visible() || this.step() !== 1 ||
        !bank || !this.bankServerReady || this.connectionRead === generation) return;
    this.connectionRead = generation;
    try {
      const loaded = await this.load(bank.business, owner, generation, true, true);
      if (this.valid(owner, generation) && this.visible() && this.step() === 1 &&
          this.bankReturn()?.attempt === bank.attempt) {
        this.setBankPhase(loaded ? 'ready' : 'delayed');
        this.bankServerReady = false;
        this.stopBankWatch();
      }
    } catch {
      if (this.valid(owner, generation) && this.visible() && this.step() === 1 &&
          this.bankReturn()?.attempt === bank.attempt) {
        this.setBankPhase('delayed');
        this.stopBankWatch();
      }
    } finally {
      if (this.connectionRead === generation) this.connectionRead = null;
    }
  }

  private startBankWatch() {
    const bank = this.bankReturn(), owner = this.owner, generation = this.generation;
    if (!owner || !bank || bank.owner !== owner || !this.visible() || this.step() !== 1 ||
        this.state()?.syntheticConnections || !['waiting', 'processing'].includes(bank.phase)) return;
    this.startBankDeadline();
    if (!this.bankWaiting()) return;
    this.zone.runOutsideAngular(() => {
      this.connectionSubscription = this.connectionUpdates.watch(bank.attempt).pipe(
        takeWhile(update => update.phase !== 'ready' && update.phase !== 'failed', true),
      ).subscribe(update => {
        if (!this.valid(owner, generation) || !this.visible() || this.step() !== 1 ||
            this.bankReturn()?.attempt !== bank.attempt) return;
        void this.zone.run(() => {
          if (update.phase === 'processing' && this.bankReturn()?.phase === 'waiting') {
            this.setBankPhase('processing');
            this.startBankDeadline();
          }
          if (update.phase === 'failed') {
            this.bankServerReady = false;
            this.setBankPhase('failed');
            this.stopBankWatch();
          }
          if (update.phase === 'ready') {
            this.bankServerReady = true;
            void this.refreshConnectionUpdate(owner, generation);
          }
        });
      });
    });
  }

  private startPolling() {
    this.stopPolling();
    if (!this.hasAiAccess()) return;
    this.startBankWatch();
    let reading = false;
    const pollGeneration = this.pollGeneration;
    const current = () => pollGeneration === this.pollGeneration;
    const read = async (resultsOnly: boolean) => {
      if (!current()) return;
      if (!this.owner || (!this.visible() && !this.classificationActive())) { this.stopPolling(); return; }
      const active = this.classificationActive();
      if (reading || resultsOnly !== active) return;
      reading = true;
      try {
        if (this.state()?.businessUnderstood && this.step() !== 1 &&
            (active || this.step() === 3)) await this.readResults();
      } catch { /* Retry on the next eligible tick; retain readable saved results. */ }
      finally { reading = false; }
    };
    this.zone.runOutsideAngular(() => {
      this.resultPoll = setInterval(() => { void this.zone.run(() => read(true)); }, 1000);
      this.poll = setInterval(() => { void this.zone.run(() => read(false)); }, 4000);
    });
  }

  private stopBankWatch() {
    clearTimeout(this.bankDeadline);
    this.connectionSubscription?.unsubscribe();
    this.connectionSubscription = undefined;
  }

  private stopPolling() {
    ++this.pollGeneration;
    this.stopBankWatch();
    if (this.poll) clearInterval(this.poll);
    if (this.resultPoll) clearInterval(this.resultPoll);
    this.poll = undefined;
    this.resultPoll = undefined;
  }
  ngOnDestroy() {
    this.clearCardTimers();
    this.clearUnderstanding();
    this.voice.cancel();
    this.reminder.owner.set(null);
    this.reminder.unfinishedOwner.set(null);
    if (this.reminderPoll) clearInterval(this.reminderPoll);
    ++this.generation;
    this.stopPolling();
    this.observer?.disconnect();
    this.subscriptions.unsubscribe();
  }
}
