import { OnboardingAiStackComponent, OnboardingStackState } from './onboarding-ai-stack.component';
import { paymentProviderLabel } from '../../shared/payment-identity';
import { isWebinarOwner } from '../onboarding-demo-provider/onboarding-demo-connector.service';
import { HomeCacheService } from '../../services/home-cache.service';
import { AutomationActivityService } from '../../services/automation-activity.service';
import { WorkActivityComponent } from '../../components/work-activity/work-activity.component';
import { ContinuationComponent } from './continuation.component';
import { ConnectedPosition } from '@angular/cdk/overlay';
import { CommonModule } from '@angular/common';
import { InputTextComponent } from '../../components/input-text/input-text.component';
import { FormControl, FormGroup, FormsModule, Validators } from '@angular/forms';
import { InputSelectComponent } from '../../components/input-select/input-select.component';
import { SegmentedControlComponent } from '../../components/segmented-control/segmented-control.component';
import { Calculation, HomeCalculationComponent, RuleChange } from './home-calculation.component';
import { HttpClient } from '@angular/common/http';
import { afterNextRender, Component, computed, effect, ElementRef, inject, Injector, input, linkedSignal, output, signal, untracked, viewChild } from '@angular/core';
import { isExemptBusinessType } from '../../shared/enums';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { DialogModule } from 'primeng/dialog';
import { catchError, EMPTY, finalize, map, retry, Subject, switchMap, takeUntil, throwError, timer } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { MenuButtonComponent } from '../../components/menu-button/menu-button.component';
import { MenuButtonItem } from '../../components/menu-button/menu-button.model';
import { DocumentFilePreviewComponent } from '../../components/document-file-preview/document-file-preview.component';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { SetupCollectionService } from '../agent-setup/setup-collection.service';
import { ONBOARDING_PATH } from '../agent-onboarding/onboarding-navigation';
import { GenericService } from '../../services/generic.service';
import { FilesService } from '../../services/files.service';
import { ClassificationOption, ClassificationChange, HomeClassificationComponent } from './home-classification.component';
import { IRowDataTable } from '../../shared/interface';

type Management = 'self' | 'external' | 'undecided' | 'represented';
interface HomeWriteResult {
  paired: number;
  documentId?: number;
  undoToken?: string;
  undoSeconds?: number;
}
interface Recommendation {
  invoiceId?: number;
  documentId: number;
  supplier: string;
  amount: number;
  currency: string;
  date: string;
  days: number;
  reason: string;
  token: string;
  hasFile?: boolean;
}
type EvidenceFilter = Payment['evidence'] | 'recommended';
type Filter = EvidenceFilter | 'all-recommendations' | 'all' | 'business' | 'private' | 'unclassified' | 'other' | 'income' | 'annual';
export interface Payment {
  id: string;
  transactionId: number | null;
  name: string;
  date: string;
  category: string;
  subCategory: string;
  amount: number;
  ils?: number | null;
  originalAmount?: number | null;
  originalCurrency?: string | null;
  cardFxFee?: boolean;
  currency: string;
  kind: Filter;
  annual: boolean;
  technical?: boolean;
  evidence: 'linked' | 'rejected' | 'missing' | 'not-required';
  canAttachDocument?: boolean;
  canUnlink?: boolean;
  sharedFromTransactionId?: number;
  recommendations?: Recommendation[];
  matchStatus?: string;
  purchaseDate?: string;
  installmentCount?: number;
  webinarReceipt?: boolean;
  statementName?: string;
  readOnlyReason?: 'reported' | 'locked' | 'approved' | null;
  taxPercent?: number | null;
  vatPercent?: number | null;
  documentIds?: number[];
  subId?: number;
  documentId: number | null;
  editable: boolean;
  billName: string;
  account?: { id: number; name: string; usage: 'business' | 'mixed' | 'home' | 'unknown' } | null;
  providerCode?: string | null;
  lastFour?: string;
  billId: number | null;
  sourceRecordId: number | null;
  paymentIdentifier: string;
  sourceType: string;
}
type ListPayment = Payment & { standalone?: Evidence; method?: string };
interface Evidence {
  standaloneExpense?: boolean;
  ilsAmount?: number | null;
  type?: string;
  transactionId?: number | null;
  pairedId?: number | null;
  linkable?: boolean;
  rejectionReason?: string | null;
  category?: string;
  subCategory?: string;
  id: number;
  name: string;
  date: string;
  amount: number | null;
  currency: string;
  status: string;
  hasFile: boolean;
  source?: string;
  createdAt?: string;
}
interface HomeMailDocument {
  key: string;
  importId?: number;
  stage?: 'queued' | 'analyzing' | 'saving' | 'matching';
  id: number | null;
  name: string;
  amount: number | null;
  currency: string;
  state: 'processing' | 'matched' | 'unmatched' | 'attention' | 'suggested';
  hasFile: boolean;
}
interface HomeIntroduction {
  key: string;
  business: string;
  startDate: string;
  endDate: string;
  state: 'setup' | 'running' | 'completed' | 'failed';
  saving: boolean;
  savingFailed?: boolean;
  acknowledged: boolean;
}
interface HomeMailRun {
  scanning?: boolean;
  delayed?: boolean;
  ids: string[];
  active: boolean;
  attention: boolean;
  documents: HomeMailDocument[];
}
interface Overview {
  onboarding?: HomeIntroduction;
  onboardingBusiness?: string;
  initialMonth?: string;
  mailRun?: HomeMailRun | null;
  calculation: Calculation | null;
  mode: Management;
  connected: boolean;
  banking: boolean;
  expenses: boolean;
  documents: Evidence[];
  rows: Payment[];
  hideUnassigned?: boolean;
  total: number | null;
  businessCount: number;
  linked: number;
  missing: number;
  rejected: number;
  notRequired?: number;
  classificationOptions?: ClassificationOption[];
  incomeClassificationOptions?: ClassificationOption[];
  exportCount: number;
  readyCount?: number;
  excludedFiles: number;
  version: string;
  lastSync: string | null;
  syncStatus: string;
}
export function periodFor(date: Date, offset = 0, monthly = false) {
  const step = monthly ? 1 : 2;
  const start = new Date(date.getFullYear(), step * (Math.floor(date.getMonth() / step) + offset), 1);
  const month = start.getMonth(),
    year = start.getFullYear();
  const names = [
    'ינואר',
    'פברואר',
    'מרץ',
    'אפריל',
    'מאי',
    'יוני',
    'יולי',
    'אוגוסט',
    'ספטמבר',
    'אוקטובר',
    'נובמבר',
    'דצמבר',
  ];
  const yearMonth = year + '-' + String(month + 1).padStart(2, '0');
  const end = new Date(year, month + step, 0);
  return {
    key: monthly ? yearMonth.replace('-', 'M') : yearMonth,
    label: (monthly ? names[month] : names[month] + '–' + names[month + 1]) + ' ' + year,
    startDate: yearMonth + '-01',
    endDate: year + '-' + String(month + step).padStart(2, '0') + '-' + end.getDate(),
  };
}
export function webinarPeriod(runMonth: string, monthly: boolean) {
  const [year, month] = runMonth.split('-').map(Number);
  return periodFor(new Date(year, month - 2, 1), 0, monthly);
}
function hasRecommendation(row: Payment): boolean {
  return !!row.id && row.sourceType !== 'DOCUMENT' && row.evidence !== 'linked' && row.evidence !== 'rejected' &&
    !row.documentId && !row.documentIds?.length && !!row.recommendations?.length;
}

export function filterPayments<T extends Payment>(rows: T[], filter: Filter) {
  if (filter === 'all-recommendations') return rows.filter(hasRecommendation);
  // Only the business expense card partitions the required business evidence.
  if (filter === 'recommended') return rows.filter(row => row.kind === 'business' &&
    row.evidence === 'missing' && hasRecommendation(row));
  if (filter === 'linked') return rows.filter(row => row.kind === 'business' &&
    row.evidence === 'linked' && row.sourceType !== 'DOCUMENT');
  if (filter === 'missing') return rows.filter(row => row.kind === 'business' &&
    row.evidence === 'missing' && !hasRecommendation(row));
  if (filter === 'annual') return rows.filter(r => r.annual);
  return rows.filter(
    (r) => filter === 'all' || r.kind === filter || (r.kind === 'business' && r.evidence === filter)
  );
}

@Component({
  selector: 'app-home-beta',
  standalone: true,
  imports: [OnboardingAiStackComponent, WorkActivityComponent, ContinuationComponent, CommonModule, HomeClassificationComponent, InputTextComponent, InputSelectComponent, FormsModule, SegmentedControlComponent, HomeCalculationComponent, ButtonComponent, MenuButtonComponent, DialogModule, DocumentFilePreviewComponent],
  templateUrl: './home-beta.component.html',
  styleUrls: ['./home-beta.component.scss', './home-beta-responsive.scss', './home-beta-recommendations.scss'],
})
export class HomeBetaComponent {
  private http = inject(HttpClient);
  private files = inject(FilesService);
  private generic = inject(GenericService);
  private router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private agent = inject(MyAgentService);
  private readonly collection = inject(SetupCollectionService);
  readonly activity = inject(AutomationActivityService);
  readonly questionsPanel = viewChild(ContinuationComponent);
  readonly activityNotice = computed(() => {
    if (this.webinar() || this.agent.setupOwnerContext() !== this.owner()) return null;
    const business = this.business()?.businessNumber;
    if (!business) return null;
    if (this.introActive() || this.intro()?.state === "setup" || this.onboardingCard()?.busy || this.savingOnArrival()) return null;
    const { events } = this.activity.current();
    if (!events.some(e => e.business === business)) return null;
    const mail = this.data()?.expenses && this.mailImportStatus();
    const notice = this.activity.notice(business, mail?.busy ? mail.message : '');
    // A dismissed floating notice must not suppress Home's own mailbox status.
    return notice && notice.key !== this.activity.dismissed() ? notice : null;
  });
  private readonly requestedQuestions = toSignal(this.route.queryParamMap.pipe(map(p => p.get('activityQuestions'))));
  private base = environment.apiUrl + 'home-beta/';
  readonly connect = output<void>();
  readonly associate = output<IRowDataTable>();
  readonly refreshKey = input(0);
  readonly owner = input.required<string>();
  readonly bankConnected = input.required<boolean>();
  readonly canReadOverview = input(true);
  readonly canConnect = input(true);
  readonly addExpenseMenuPositions: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 8 },
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 8 },
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -8 },
  ];

  readonly expenseItems = input<MenuButtonItem[]>([]);
  readonly mobile = input(false);
  readonly searchOpen = signal(false);
  readonly mobileWarning = output<void>();
  readonly color = ButtonColor;
  readonly size = ButtonSize;
  readonly businesses = computed(() => {
    const businesses = this.generic.businesses();
    if (!isWebinarOwner(this.owner())) return businesses;
    return businesses.map(b => ({
      ...b, businessName: b.businessName?.replace(/\s*\(הדגמה\)$/, ''),
    }));
  });
  readonly selected = signal('');
  readonly business = computed(
    () => this.businesses().find((b) => b.businessNumber ===
      (this.selected() || this.requestedQuestions() || this.onboardingBusiness())) || this.businesses()[0]
  );
  private readonly monthly = computed(() => isExemptBusinessType(this.business()?.businessType));
  readonly periods = computed(() => {
    const monthly = this.monthly();
    const now = new Date();
    return Array.from({ length: monthly ? 24 : 12 }, (_, i) => periodFor(now, -i, monthly));
  });
  private readonly periodScope = computed(() => JSON.stringify([this.owner(), this.business()?.businessNumber, this.monthly()]));
  private readonly webinarStart = linkedSignal(() => {
    this.periodScope();
    return isWebinarOwner(this.owner());
  });
  readonly period = linkedSignal(() => {
    this.periodScope();
    if (!isWebinarOwner(this.owner())) return this.periods()[0];
    const month = new Date().toLocaleDateString('sv-SE', {timeZone:'Asia/Jerusalem'}).slice(0, 7);
    return webinarPeriod(month, this.monthly());
  });
  readonly data = signal<Overview | null>(null);
  private readonly introScope = linkedSignal(() => {
    this.periodScope();
    return null as HomeIntroduction | null;
  });
  readonly intro = computed(() => this.canReadOverview() && this.agent.onboardingContext() === this.owner() &&
    this.introScope()?.business === this.business()?.businessNumber ? this.introScope() : null);
  readonly introPeriod = computed(() => {
    const session = this.intro();
    if (!session) return null;
    const label = (day: string) => day.split('-').reverse().join('.');
    return {key: 'intro', label: 'תקופת ההיכרות · ‎' + label(session.startDate) + '–' + label(session.endDate),
      startDate: session.startDate, endDate: session.endDate};
  });
  private readonly manualPeriod = linkedSignal(() => { this.periodScope(); return false; });
  // Acknowledgement affects future visits. Keep the current panel open across data refreshes.
  private readonly panelIdentity = computed(() => JSON.stringify([this.intro()?.key, this.intro()?.state]));
  private readonly panelClosed = linkedSignal(() => {
    this.panelIdentity();
    return untracked(() => !!this.intro()?.acknowledged);
  });
  readonly retrying = signal(false);
  readonly summaryAnchor = viewChild<ElementRef<HTMLElement>>('summaryAnchor');
  readonly introActive = computed(() => !!this.intro() &&
    ((this.intro()?.state === 'running' && !this.demoInterrupted()) || this.savingOnArrival()));
  private readonly demoLaunching = computed(() => !this.intro() && this.webinar() &&
    this.canReadOverview() && this.onboardingMailArrival() &&
    this.onboardingBusiness() === this.business()?.businessNumber && this.collection.mailActive());
  readonly introVisible = computed(() => this.demoLaunching() || (this.intro() && this.intro()?.state !== 'setup' &&
    this.period().key === 'intro' && (this.introActive() || !this.panelClosed())));
  readonly introDocs = computed(() => {
    const docs = this.data()?.mailRun?.documents;
    if (!docs) return null;
    // One receipt can be suggested for several payments. Count only this run's
    // documents, independently of the current transaction filter or pagination.
    const suggested = new Set(this.pendingRows().flatMap(row => row.recommendations.map(doc => doc.documentId)));
    const unique = new Map<string, HomeMailDocument>();
    for (const doc of docs) {
      const key = doc.id != null ? 'doc:' + doc.id : doc.key ?? 'file:' + unique.size;
      unique.set(key, doc.state === 'unmatched' && suggested.has(doc.id) ? {...doc, state: 'suggested'} : doc);
    }
    return Array.from(unique.values());
  });
  readonly stackState = computed<OnboardingStackState>(() => {
    const session = this.intro();
    if (session?.state === 'failed' || this.demoInterrupted()) return 'failed';
    // A restored session can arrive one GET before its pinned-period rows.
    if (session?.state === 'completed' && this.webinar() && !this.introDocs()) return 'running';
    if (session?.state === 'completed') return 'complete';
    return this.data()?.mailRun?.delayed ? 'paused' : 'running';
  });
  readonly introMessage = computed(() => this.stackState() === 'paused'
    ? 'החיפוש מתעכב. ההתקדמות נשמרה וננסה שוב באופן אוטומטי.'
    : this.stackState() === 'failed' ? 'לא הצלחנו להשלים את החיפוש במייל. מה שכבר נקלט נשמר ואפשר להמשיך לעבוד.' : null);
  readonly freshMatches = signal(new Set<number>());
  hasRunMatch(row: Payment) {
    const ids = this.freshMatches();
    return !!(row.documentId && ids.has(row.documentId)) || !!row.documentIds?.some(id => ids.has(id));
  }
  private readIntro(value: Overview): boolean {
    if (this.agent.onboardingContext() !== this.owner()) return false;
    if (!this.selected() && !this.requestedQuestions() && value.onboardingBusiness &&
        value.onboardingBusiness !== this.business()?.businessNumber &&
        this.businesses().some(b => b.businessNumber === value.onboardingBusiness)) {
      this.selected.set(value.onboardingBusiness);
      return true;
    }
    const s = value.onboarding;
    if (!s || s.business !== this.business()?.businessNumber) {
      if (this.introScope()) this.introScope.set(null);
      return false;
    }
    if (this.introScope()?.key !== s.key) this.manualPeriod.set(false);
    if (s.state === 'running') this.acknowledgedKey = '';
    if (this.webinar() && !s.acknowledged) this.webinarStart.set(false);
    this.introScope.set(s);
    const period = this.introPeriod();
    if (period && !this.manualPeriod() && this.period().key !== period.key &&
        (!s.acknowledged || s.state === 'running' || s.saving)) {
      this.period.set(period);
      return true;
    }
    return false;
  }
  private acknowledgedKey = '';
  private acknowledge() {
    const s = this.intro();
    if (!s || this.demoInterrupted() || s.acknowledged || this.acknowledgedKey === s.key || this.introActive() || s.state === 'setup') return;
    this.acknowledgedKey = s.key;
    this.http.post(this.base+'onboarding/acknowledge',{business:s.business,key:s.key})
      .subscribe({error:()=>{this.acknowledgedKey='';if(this.intro()?.key===s.key)this.error.set('לא ניתן לשמור את סגירת הסיכום. הוא עשוי להופיע שוב.')}});
  }
  dismissSummary() {
    if (this.introActive()) return;
    this.acknowledge();
    this.panelClosed.set(true);
  }
  ngOnDestroy() {
    // On navigation the finished panel may already be above the viewport.
    if (!document.hidden && this.introVisible() && this.stackState() === 'complete' &&
        this.data()?.onboarding?.key === this.intro()?.key) this.acknowledge();
  }
  async retryIntro() {
    const key=this.intro()?.key;
    if(!key || this.retrying() || this.stackState()!=='failed')return;
    this.retrying.set(true);
    try {
      await this.collection.retryHomeMail(this.owner());
      if (this.intro()?.key === key) this.reload();
    } catch {
      if(this.intro()?.key===key)this.error.set('לא הצלחנו לחדש את הסריקה. יש לבדוק את חיבור המייל בהגדרות.');
    } finally { this.retrying.set(false); }
  }
  readonly showExport = computed(() => {
    const view = this.data();
    return !!view && view.mode !== 'represented' &&
      (view.exportCount > 0 || (view.expenses && isWebinarOwner(this.owner())));
  });
  readonly showInvitation = computed(() => !!this.business()?.businessNumber &&
    (!this.bankConnected() || this.data()?.connected === false));
  readonly continuationScope = computed(() => this.canConnect() && this.bankConnected() &&
    this.agent.context() === this.owner() && this.business()?.businessNumber
    ? [JSON.stringify([this.owner(), this.business().businessNumber, this.period().startDate, this.period().endDate])] : []);

  canStartSetup(): boolean {
    return this.canConnect() && this.showInvitation() && this.agent.setupOwnerContext() === this.owner();
  }

  startSetup(): void {
    if (!this.canStartSetup()) return;
    void this.router.navigate([ONBOARDING_PATH], {
      queryParams: { from: 'home-beta', businessNumber: this.business().businessNumber },
    });
  }

  private readonly mailJobs = computed(() => this.collection.jobs().filter(job => job.kind === 'mail'));
  private readonly mailRunIds = computed(() => {
    if (this.agent.onboardingContext() !== this.owner()) return [];
    const jobs = this.mailJobs();
    if (jobs.length) return [...new Set(jobs.flatMap(job => job.runId ? [job.runId] : []))].sort();
    return this.collection.mailActive() ? [] : [...this.collection.retainedMailRunIds()].sort();
  }, { equal: (left, right) => left.join(',') === right.join(',') });
  private readonly mailRun = computed(() => {
    const run = this.data()?.mailRun;
    if (this.intro()) return run ?? null;
    return run?.ids.slice().sort().join(',') === this.mailRunIds().join(',') ? run : null;
  });
  readonly mailImportActive = computed(() => {
    if(this.agent.onboardingContext()!==this.owner())return false;
    if (this.intro()) return this.introActive();
    const jobs=this.mailJobs();
    if(jobs.length && jobs.every(job=>job.mailActivity && ['STOPPED','CANCELLED','COMPLETE'].includes(job.mailActivity.phase) && !['running','pending'].includes(job.state)))return false;
    return this.collection.awaitingMailRun() || this.collection.mailActive() || !!this.mailRun()?.active;
  });
  closeDocumentPreview(): void {
    this.preview.set(null);
  }

  private readonly onboardingBusiness = toSignal(this.route.queryParamMap.pipe(
    map(params => params.get('onboarding') === 'documents' ? params.get('businessNumber') : null)
  ), { initialValue: null });
  private readonly onboardingMailArrival = toSignal(this.route.queryParamMap.pipe(
    map(params => params.get('onboarding') === 'documents')
  ), { initialValue: false });
  private readonly showMailOutcome = computed(() => this.agent.onboardingContext() === this.owner() &&
    (this.onboardingMailArrival() || this.mailJobs().length > 0 || !!this.mailRun()));
  readonly webinar = computed(() => isWebinarOwner(this.owner()) && this.agent.onboardingContext() === this.owner());
  readonly demoMail = computed(() => this.webinar() ? this.mailJobs().find(j => !!j.demoAttemptId && j.state === 'running')
    ?? this.mailJobs().find(j => !!j.demoAttemptId) : undefined);
  private readonly demoInterrupted = computed(() => this.intro()?.state === 'running' &&
    this.demoMail()?.demoAttemptId === this.intro()?.key && this.demoMail()?.state === 'failed');
  readonly mailImportStatus = computed(() => {
    if (this.agent.onboardingContext() !== this.owner()) return null;
    if (this.intro() || this.demoLaunching()) return null;
    if (!this.showMailOutcome() && !this.mailImportActive()) return null;
    if (this.webinar()) {
      const job = this.demoMail();
      if (this.mailJobs().some(j => j.state === 'failed')) return {message:'האיסוף נעצר. אפשר לנסות שוב בהגדרות.', busy:false};
      if (job?.progress) {
        const {completed,total,matched,review} = job.progress;
        return {
          message: 'נקלטו ' + completed + ' מתוך ' + total + ' מסמכים · ' + matched + ' שויכו · ' + review + ' לבדיקה',
          busy: this.mailImportActive(),
        };
      }
    }

    const jobs = this.mailJobs();
    if (this.collection.awaitingMailRun() && !jobs.some(job => job.runId && ['running','pending'].includes(job.state)))
      return { message: 'בודקים את מצב המשיכה מהמייל', busy: true };
    if (this.mailImportActive() || jobs.some(job =>
      job.mailActivity && ['ACTIVE', 'WAITING', 'DELAYED', 'STOPPING'].includes(job.mailActivity.phase)
    )) {
      const processing = jobs.some(job => job.mailPhase === 'processing') ||
        (!!this.mailRun()?.active && !jobs.length);
      return {
        message: processing ? 'מכינים את המסמכים שנמצאו במייל' : 'מחפשים מסמכים במייל',
        busy: true,
      };
    }

    if (jobs.some(job => job.state === 'failed' ||
      job.mailActivity?.phase === 'STOPPED' || job.mailActivity?.phase === 'CANCELLED')) {
      return { message: 'החיפוש נעצר. נא לפנות לתמיכה.', busy: false };
    }
    if (this.mailRun() || jobs.some(job => job.state === 'success' || job.state === 'partial')) {
      if (jobs.some(job => job.state === 'partial' && !job.reviewOnly))
        return { message: 'החיפוש הסתיים חלקית. כדאי לבדוק את מצב המשיכה בהגדרות המייל.', busy: false };
      // A completed job is authoritative even before Overview catches up.
      if (this.mailRunIds().length && !this.mailRun() && jobs.some(job => job.state === 'success'))
        return { message: 'החיפוש במייל הסתיים בהצלחה.', busy: false };
      return { message: 'החיפוש הסתיים בהצלחה. ניתן לצפות במסמכים בארכיון.', busy: false };
    }
    return null;
  });
  readonly onboardingArrival = computed(() => this.onboardingMailArrival() && !this.webinar() &&
    this.canReadOverview() && this.agent.onboardingContext() === this.owner() &&
    !!this.onboardingBusiness() && this.onboardingBusiness() === this.business()?.businessNumber);
  // Only a local save transition needs an extra read. When the backend
  // announces that a save finished, its overview already has the new rows.
  readonly savingOnArrival = computed(() =>
    this.intro() && !this.webinar() ? !!this.intro()?.saving : this.localSave());
  private readonly localSave = computed(() => {
    if (!this.onboardingArrival() && !(this.webinar() && (this.intro() || this.onboardingMailArrival()))) return false;
    const scope = this.collection.savingForHome();
    return scope?.owner === this.owner() && scope.business === (this.intro()?.business ?? this.onboardingBusiness());
  });
  readonly holdSummary = this.savingOnArrival;
  readonly onboardingCard = computed(() => {
    if (this.intro() || !this.onboardingArrival()) return null;
    const status = this.mailImportStatus();
    if (!status && !this.savingOnArrival()) return null;
    const jobs = this.mailJobs();
    const stopped = jobs.some(j => j.state === 'failed' || j.mailActivity?.phase === 'STOPPED' ||
      j.mailActivity?.phase === 'CANCELLED');
    const incomplete = jobs.some(j => j.state === 'partial' && !j.reviewOnly);
    const run = this.mailRun();
    const docs = run ? this.introDocs() ?? [] : [];
    const matched = docs.filter(d => d.state === 'matched').length;
    const suggested = docs.filter(d => d.state === 'suggested').length;
    const unmatched = docs.filter(d => d.state === 'unmatched').length;
    const ready = matched + suggested + unmatched;
    const review = docs.filter(d => d.state === 'attention').length;
    const processing = docs.filter(d => d.state === 'processing').length;
    const busy = !!status?.busy;
    const phases = jobs.map(j => j.mailActivity?.phase);
    let title = status?.message ?? 'מכינים את סיכום התנועות';
    let note = '';
    if (busy) {
      if (phases.includes('STOPPING')) title = 'עוצרים את החיפוש במייל';
      else if (phases.includes('DELAYED') || jobs.some(j => j.mailPhase === 'retrying'))
        title = 'החיפוש במייל מתעכב';
      else if (phases.includes('WAITING')) title = 'ממתינים להמשך החיפוש במייל';
      else if (jobs.some(j => j.state === 'running' && j.mailPhase === 'searching'))
        title = 'מחפשים חשבוניות וקבלות במייל';
      note = 'אפשר להמשיך לעבוד במערכת. התוצאות יתעדכנו כאן.';
    } else if (status && !stopped && !incomplete) {
      title = 'הסריקה הסתיימה בהצלחה';
      note = review || run?.attention || jobs.some(j => j.reviewOnly)
        ? 'יש מסמכים שדורשים טיפול. אפשר לבדוק אותם בארכיון.'
        : ready ? 'אפשר לצפות במסמכים בארכיון.' : '';
    }
    return {title, note, busy, ready, matched, suggested, unmatched, processing, review, stopped: stopped || incomplete};
  });
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly hasRecommendation = hasRecommendation;
  readonly pendingRows = computed(() => filterPayments(this.data()?.rows ?? [], 'all-recommendations'));
  readonly pendingCount = computed(() => filterPayments(this.pendingRows(), 'recommended').length);
  readonly missingCount = computed(() => Math.max(0, (this.data()?.missing ?? 0) - this.pendingCount()));
  readonly evidenceSegments = computed(() => {
    const d = this.data();
    if (!d?.expenses || !d.businessCount) return [];
    const counts: Record<EvidenceFilter, number> = {
      linked: d.linked, rejected: d.rejected || 0, missing: this.missingCount(),
      recommended: this.pendingCount(), 'not-required': d.notRequired || 0,
    };
    const labels = { ...this.filterLabels, recommended: 'לאישור שיוך',
      missing: this.introActive() ? 'עדיין בחיפוש' : 'חסר מסמך' };
    return (Object.keys(counts) as EvidenceFilter[]).filter(key => counts[key] > 0)
      .map(key => ({key, text: counts[key] + ' ' + labels[key], percent: 100 * counts[key] / d.businessCount}));
  });
  readonly standardFilter = computed(() => this.filters().some(o => o.value === this.filter()) ? this.filter() : null);
  showEvidence(key: EvidenceFilter | 'all-recommendations') {
    // The card covers the full period, independent of search and account selection.
    this.tab.set('tx');
    this.accountId.set(null);
    this.search('');
    this.select(key);
    afterNextRender(() => this.transactionFilters()?.nativeElement.scrollIntoView({block:'start'}), {injector:this.injector});
  }
  private readonly backgroundRead = signal(false);
  readonly recommendationBusy = computed(() => this.busy() || (this.loading() && !this.backgroundRead()));
  private readonly review = signal<{ id: string; transactionId: number | null; token: string; period: string; business: string; owner: string } | null>(null);
  readonly reviewing = computed(() => {
    const selection = this.review();
    const view = this.data();
    if (!selection || !view?.expenses || selection.period !== this.period().key ||
        selection.business !== this.business()?.businessNumber || selection.owner !== this.owner()) return null;
    const row = view.rows.find(item => item.id === selection.id && item.transactionId === selection.transactionId);
    const doc = row?.recommendations?.find(candidate => candidate.token === selection.token);
    return doc && hasRecommendation(row) ? { row, doc } : null;
  });
  openRecommendation(row: Payment, doc = row.recommendations?.[0]) {
    if (!hasRecommendation(row) || !doc || this.recommendationBusy()) return;
    this.error.set('');
    this.cancelDismiss();
    this.review.set({ id: row.id, transactionId: row.transactionId, token: doc.token,
      period: this.period().key, business: this.business().businessNumber, owner: this.owner() });
  }
  closeRecommendation() {
    this.cancelDismiss();
    this.review.set(null);
  }
  searchInstead() {
    const current = this.reviewing();
    if (!current || this.recommendationBusy()) return;
    this.closeRecommendation();
    this.openPayment(current.row);
    this.startComparison();
  }
  readonly dismissing = signal(false);
  readonly dismissSubmitted = signal(false);
  readonly dismissForm = new FormGroup({
    reason: new FormControl<string | null>(null, Validators.required),
    note: new FormControl('', {nonNullable:true, validators:Validators.maxLength(500)}),
  });
  cancelDismiss() {
    this.dismissing.set(false);
    this.dismissSubmitted.set(false);
    this.dismissForm.reset();
  }
  decide(decision: 'accept' | 'dismiss') {
    const current = this.reviewing();
    if (!current || this.recommendationBusy()) return;
    const { row, doc } = current;
    const {reason, note} = this.dismissForm.getRawValue();
    if (decision === 'dismiss') {
      if (!this.dismissing()) {
        this.error.set('');
        this.dismissing.set(true);
        return;
      }
      this.dismissSubmitted.set(true);
      if (this.dismissForm.invalid || !this.unlinkReasons.some(item => item.value === reason)) return;
    } else if (this.dismissing()) return;
    this.writes.next({
      path: 'recommendation',
      body: { businessNumber: this.business().businessNumber,
        ...(row.transactionId ? {transactionId: row.transactionId} : {externalTransactionId: row.id}),
        documentId: doc.documentId, token: doc.token, decision,
        ...(decision === 'dismiss' ? {reason, ...(note.trim() ? {note:note.trim()} : {})} : {}) },
      done: () => {
        this.closeRecommendation();
        this.message.set(decision === 'accept' ? 'המסמך שויך לתנועה.' : 'המסמך הזה לא יוצע שוב לתנועה הזו.');
      },
    });
  }
  readonly filter = signal<Filter>('all');
  readonly query = signal('');
  readonly limit = signal(20);
  readonly detail = signal<Payment | null>(null);
  readonly preview = signal<number | null>(null);
  readonly tab = signal<'tx'|'docs'>('tx');
  readonly documentQuery = signal('');
  readonly documentStatus = signal('all');
  readonly documentLink = signal('all');
  readonly picked = signal<Evidence[]>([]);
  readonly comparing = signal<Evidence | null>(null);
  readonly selecting = signal(false);
  readonly privateDraft = signal(false);
  readonly movingDraft = signal(false);
  readonly docLimit = signal(20);
  readonly documentDetail = signal<Evidence | null>(null);
  readonly tabs = computed(() => [
    {value:'tx',label:'תנועות '+this.searched().length},
    {value:'docs',label:'מסמכים '+(this.data()?.documents.length ?? 0)},
  ]);
  readonly docLabels: Record<string,string> = { invoice:'חשבונית מס', receipt:'קבלה', tax_invoice_receipt:'חשבונית מס־קבלה',
    invoice_receipt_pair:'קבלה עם חשבונית משויכת' };
  readonly statusLabels: Record<string,string> = { approved:'אושר', rejected:'נדחה', pending_review:'ממתין לאישור', attached:'שויך לתנועה' };
  private readonly searchedDocuments = computed(() => {
    const documents = this.data()?.documents ?? [];
    const term = this.documentQuery().trim().toLowerCase().replace(/,/g, '');
    if (!term) return documents;
    return documents.filter(doc => {
      const date = doc.date?.slice(0, 10).split('-').reverse().join('.');
      return [doc.name, this.docLabels[doc.type] || 'מסמך', date, doc.amount, doc.currency]
        .some(value => String(value ?? '').toLowerCase().replace(/,/g, '').includes(term));
    });
  });
  readonly visibleDocs = computed(() => this.searchedDocuments().filter(d =>
    (this.documentStatus()==='all' || this.data()?.mode!=='represented' || d.status===this.documentStatus()) &&
    (this.documentLink()==='all' || !!d.transactionId===(this.documentLink()==='linked'))));
  readonly statuses = computed(()=>[
    {value:'all',label:'הכול',count:this.searchedDocuments().length},
    ...[['pending_review','ממתינים לאישור'],['approved','אושרו'],['rejected','נדחו'],['attached','שויכו לתנועה']].map(([value,label])=>({
      value,label,count:this.searchedDocuments().filter(d=>d.status===value).length,
    })),
  ]);
  readonly linkFilters = computed(()=>[
    {value:'all',label:'כל המסמכים'},
    {value:'linked',label:'עם תנועה',count:this.searchedDocuments().filter(d=>!!d.transactionId).length},
    {value:'solo',label:'ללא תנועה',count:this.searchedDocuments().filter(d=>!d.transactionId).length},
  ]);
  readonly attached = computed(()=>this.data()?.documents.filter(d=>this.detail()?.documentIds?.includes(d.id))??[]);
  readonly exception = computed(()=>{
    const line=this.data()?.calculation?.categories.flatMap(g=>g.lines).find(l=>l.id===this.detail()?.id);
    return line?.custom?line.rates:null;
  });
  readonly candidates = computed(()=>{
    const row=this.detail();
    if(!row || !this.canLinkEvidence(row))return [];
    const existing = [
      ...this.attached().filter(d => row.editable && d.status === 'pending_review' &&
        d.id === row.documentId && !d.pairedId && ['invoice', 'receipt'].includes(d.type)),
      ...this.picked(),
    ];
    if(existing.length>=2)return [];
    const canAdd=(doc:Evidence)=>!existing.length || (existing[0].type==='invoice' && doc.type==='receipt') ||
      (existing[0].type==='receipt' && doc.type==='invoice');
    return (this.data()?.documents??[]).filter(d=>d.linkable && canAdd(d) &&
      this.documentFitsPayment(d, row))
      .sort((a,b)=>Math.abs(Date.parse(a.date)-Date.parse(row.date))-Math.abs(Date.parse(b.date)-Date.parse(row.date)));
  });
  canLinkEvidence(row: Payment) {
    return row.canAttachDocument ?? (!!row.transactionId && row.kind === 'business');
  }
  possiblePayments(doc: Evidence) {
    return (this.data()?.rows??[]).filter(r=>this.canLinkEvidence(r) &&
      (!r.documentId || !r.editable) && this.documentFitsPayment(doc, r));
  }
  private documentFitsPayment(doc: Evidence, row: Payment): boolean {
    if (doc.amount == null || (row.cardFxFee && doc.currency !== 'ILS')) return false;
    const cents = (amount: number) => Math.round(Math.abs(amount) * 100);
    if (row.originalCurrency === doc.currency && row.originalAmount != null) {
      return cents(doc.amount) === cents(row.originalAmount);
    }
    if (row.currency === doc.currency) return cents(doc.amount) === cents(row.amount);
    const docIls = doc.currency === 'ILS' ? doc.amount : doc.ilsAmount;
    return docIls != null && row.ils != null && Math.abs(cents(docIls) - cents(row.ils)) <= 100;
  }
  classificationLabel(row: Payment) {
    const category = row.category?.trim();
    const subCategory = row.subCategory?.trim();
    return category && subCategory && category !== subCategory
      ? category + ' · ' + subCategory : subCategory || category;
  }

  paymentCurrency(row: Payment): string {
    return row.originalAmount != null && row.originalCurrency && row.originalCurrency !== 'ILS'
      ? row.originalCurrency : row.currency;
  }
  paymentAmount(row: Payment): number {
    return this.paymentCurrency(row) === row.originalCurrency && row.originalAmount != null && row.originalCurrency !== 'ILS'
      ? Math.sign(row.amount) * Math.abs(row.originalAmount) : row.amount;
  }
  paymentIls(row: Payment): number | null {
    return this.paymentCurrency(row) !== 'ILS' && row.ils != null
      ? Math.sign(row.amount) * Math.abs(row.ils) : null;
  }
  readonly unlinkReasons = [
    {value:'supplier', name:'בית העסק אינו תואם'},
    {value:'amount', name:'הסכום אינו תואם'},
    {value:'date', name:'התאריך אינו תואם'},
    {value:'installment', name:'זה תשלום אחר לאותו ספק'},
    {value:'duplicate', name:'המסמך כפול'},
    {value:'other', name:'סיבה אחרת'},
  ];
  readonly unlinkForm = new FormGroup({
    unlinkReason: new FormControl<string | null>(null, Validators.required),
    unlinkNote: new FormControl('', {nonNullable:true, validators:Validators.maxLength(500)}),
  });
  readonly unlinkStage = signal<'confirm' | 'done' | null>(null);
  readonly undo = signal<{token:string; expires:number} | null>(null);
  readonly currentPayment = computed(() => {
    const row = this.detail();
    return row?.transactionId && this.data()?.rows.find(r => r.transactionId === row.transactionId && r.id === row.id);
  });
  readonly unlinkDocument = computed(() => {
    const row = this.currentPayment();
    if (!this.data()?.expenses || !row?.canUnlink || !row.editable || row.sharedFromTransactionId ||
        row.evidence !== 'linked' || !row.documentId || row.documentId !== this.detail()?.documentId) return null;
    return this.attached().find(d => d.id === row.documentId && d.status === 'pending_review');
  });
  readonly unlinkSubmitted = signal(false);
  startUnlink() {
    if (!this.unlinkDocument() || this.busy() || this.loading()) return;
    this.error.set('');
    this.message.set('');
    this.unlinkForm.reset();
    this.unlinkSubmitted.set(false);
    this.unlinkStage.set('confirm');
  }
  submitUnlink() {
    if (this.unlinkStage() !== 'confirm' || this.busy() || this.loading() || !this.unlinkDocument()) return;
    this.unlinkSubmitted.set(true);
    const {unlinkReason:reason, unlinkNote} = this.unlinkForm.getRawValue();
    if (!this.unlinkReasons.some(item => item.value === reason) || this.unlinkForm.invalid) return;
    const note = unlinkNote.trim();
    const {transactionId, documentId} = this.detail();
    this.writes.next({
      path:'unlink',
      body:{businessNumber:this.business().businessNumber, transactionId, documentId, reason, ...(note ? {note} : {})},
      done:({undoToken, undoSeconds}) => {
        this.unlinkForm.reset();
        this.unlinkStage.set('done');
        if (undoToken && undoSeconds > 0)
          this.undo.set({token:undoToken, expires:Date.now() + Math.min(10, undoSeconds) * 1000});
      },
    });
  }
  undoUnlink() {
    const undo = this.undo();
    if (!undo || this.busy() || this.unlinkStage() !== 'done' || Date.now() >= undo.expires) return;
    const {transactionId,documentId} = this.detail();
    this.writes.next({
      path:'undo-unlink',
      body:{businessNumber:this.business().businessNumber,transactionId,documentId,undoToken:undo.token},
      done:()=>{this.closeDetail(); this.message.set('השיוך המקורי שוחזר.');},
    });
  }
  searchAfterUnlink() {
    const row = this.currentPayment();
    if (this.unlinkStage() !== 'done' || !row || this.busy() || this.loading() ||
        row.documentId || !this.canLinkEvidence(row)) return;
    if (hasRecommendation(row)) {
      this.closeDetail();
      this.openRecommendation(row);
      return;
    }
    this.openPayment(row);
    this.startComparison();
  }
  openPayment(row:Payment, doc?:Evidence) {
    this.unlinkStage.set(null);
    this.undo.set(null);
    this.completing.set(false);
    this.sample.set(false);
    this.error.set('');
    this.documentDetail.set(null);
    this.picked.set([]);
    this.movingDraft.set(false);
    this.privateDraft.set(false);
    this.detail.set(row);
    this.selecting.set(!!doc);
    this.comparing.set(doc??null);
  }
  closeDetail(){
    this.unlinkStage.set(null);
    this.undo.set(null);
    this.unlinkForm.reset();
    this.sample.set(false);
    this.detail.set(null);
    this.picked.set([]);
    this.comparing.set(null);
    this.selecting.set(false);
  }
  compareNext() {
    if (this.comparing()) this.picked.set([this.comparing()]);
    this.comparing.set(this.candidates()[0]??null);
  }
  startComparison() {
    this.selecting.set(true);
    this.picked.set([]);
    this.comparing.set(this.candidates()[0]??null);
  }
  hasComplement(doc:Evidence){
    const row = this.detail();
    return !!row?.editable && !row.documentId && !this.picked().length && this.candidates().some(other=>
      (doc.type==='invoice' && other.type==='receipt') || (doc.type==='receipt' && other.type==='invoice'));
  }
  linkDocuments(row:Payment){
    const doc=this.comparing();
    if(!doc || !this.candidates().some(d=>d.id===doc.id) || this.busy())return;
    this.writes.next({path:'link',body:{...this.params(),id:row.id,documentIds:[...this.picked(),doc].map(d=>d.id)},
      done:()=>{this.closeDetail();this.message.set('השיוך נשמר.');}});
  }
  saveClassification(row:Payment, change:ClassificationChange){
    if(!row.editable || this.busy() || this.loading())return;
    this.writes.next({path:'classify',body:{...this.params(),...change,id:row.id,name:row.statementName ?? row.name,billId:row.billId,
      expectedCategory:row.category??null,expectedSubCategory:row.subCategory??null,expectedDocument:row.documentId??null},
      done:()=>{this.closeDetail();this.message.set(change.targetBusiness ? 'הסיווג נשמר בעסק שנבחר.' : change.applyToMerchant?'כלל הסיווג נשמר.':'הסיווג נשמר לתנועה הזו בלבד.');}});
  }
  readonly readOnlyLabels = {
    reported: 'התנועה כבר דווחה',
    approved: 'התנועה כבר אושרה',
    locked: 'התנועה נעולה',
  };
  readonly filterLabels: Record<Filter, string> = {
    all: 'הכל',
    business: 'הוצאות עסקיות',
    private: 'הוצאות פרטיות',
    unclassified: 'טרם סווגו',
    missing: 'ללא מסמך',
    rejected: 'נדחו',
    'not-required': 'לא נדרש מסמך',
    recommended: 'הוצאות עסקיות לאישור שיוך',
    'all-recommendations': 'ממתינות לאישור שיוך',
    linked: 'עם מסמך',
    income: 'הכנסות',
    annual: 'דוח שנתי',
    other: 'אחר',
  };
  readonly accounts = computed(() => {
    const bills = new Map<number, Payment['account']>();
    for (const row of this.data()?.rows ?? []) {
      if (row.account) bills.set(row.account.id, row.account);
    }
    return [...bills.values()].sort((a, b) => a.name.localeCompare(b.name, 'he'));
  });
  readonly accountId = linkedSignal<Payment['account'][], number | null>({
    source: this.accounts,
    computation: (accounts, previous): number | null =>
      accounts.length > 1 && accounts.some(a => a.id === previous?.value) ? previous.value : null,
  });
  readonly accountLabel = computed(() => this.accounts().find(a => a.id === this.accountId())?.name ?? 'כל החשבונות');
  readonly accountMenu = computed<MenuButtonItem[]>(() => {
    const usage = { business: 'בעיקר לעסק', mixed: 'גם וגם', home: 'בעיקר לפרטי', unknown: '' };
    return [null, ...this.accounts()].map(account => {
      const id = account?.id ?? null;
      const hint = account && usage[account.usage];
      return {
        type: 'action', id: String(id), label: account ? account.name + (hint ? ' · ' + hint : '') : 'כל החשבונות',
        icon: id === this.accountId() ? 'pi pi-check' : undefined,
        action: () => this.chooseAccount(id),
      };
    });
  });
  chooseAccount(id: number | null) {
    this.accountId.set(id);
    this.select(this.filter());
  }

  // Keep the original overview and document collection intact for totals, matching and export.
  private readonly listRows = computed<ListPayment[]>(() => {
    const view = this.data();
    if (!view) return [];
    const linked = new Set<number>();
    const rows: ListPayment[] = [];
    for (const row of view.rows) {
      if (row.documentId) linked.add(row.documentId);
      row.documentIds?.forEach(id => linked.add(id));
      if (view.hideUnassigned && !row.account) continue;
      const label = paymentProviderLabel(row.providerCode) ||
        (row.sourceType === 'CREDIT_CARD' ? 'כרטיס אשראי' : row.sourceType === 'BANK_ACCOUNT' ? 'חשבון בנק' : '');
      const suffix = /^\d{4}$/.test(row.lastFour) ? ' \u2066••' + row.lastFour + '\u2069' : '';
      rows.push({ ...row, method: label ? label + suffix : '' });
    }
    if (!view.expenses || !view.documents?.length) return rows;
    const paymentCount = rows.length;
    for (const doc of view.documents) {
      if (!doc.standaloneExpense || doc.transactionId || linked.has(doc.id) || linked.has(doc.pairedId)) continue;
      linked.add(doc.id);
      rows.push({
        id: 'document-' + doc.id, transactionId: null, standalone: doc, method: 'מסמך',
        name: doc.name, date: doc.date, category: doc.category, subCategory: doc.subCategory,
        amount: doc.amount == null ? null : -Math.abs(doc.amount), currency: doc.currency, ils: doc.ilsAmount,
        kind: 'business', annual: false, evidence: 'linked', documentId: doc.id, editable: false,
        billId: null, billName: '', sourceRecordId: null, paymentIdentifier: '', sourceType: 'DOCUMENT',
      });
    }
    return rows.length === paymentCount ? rows : rows.sort((a,b) => (b.date ?? '').localeCompare(a.date ?? ''));
  });
  openListRow(row: ListPayment) {
    if (row.standalone) this.documentDetail.set(row.standalone);
    else this.openPayment(row);
  }
  private readonly searched = computed(() => {
    const account = this.accountId();
    const rows = this.listRows().filter(row => account == null || row.account?.id === account);
    const term = this.query().trim().toLowerCase().replace(/,/g, '');
    if (!term) return rows;
    return rows.filter(row => {
      const date = row.date?.slice(0, 10).split('-').reverse().join('.');
      return [row.name, row.method, row.account?.name ?? row.billName, row.category, row.subCategory, date, row.amount, row.currency,
        this.filterLabels[row.kind], row.annual ? this.filterLabels.annual : row.technical ? 'תנועה טכנית' : '']
        .some(value => String(value ?? '').toLowerCase().replace(/,/g, '').includes(term));
    });
  });
  readonly filters = computed(() =>
    (['all', 'business', 'private', 'unclassified', 'missing', 'income', 'annual'] as const).map(value => ({
      value, label: this.filterLabels[value], count: filterPayments(this.searched(), value).length,
    }))
  );
  private filterMenu<T extends string>(
    options: { value: T; label: string; count?: number }[],
    selected: string, choose: (value: T) => void
  ): MenuButtonItem[] {
    return options.map(({ value, label, count }) => ({
      type: 'action', label: count == null ? label : label + ' (' + count + ')',
      icon: value === selected ? 'pi pi-check' : undefined,
      action: () => choose(value),
    }));
  }

  readonly transactionMenu = computed(() => this.filterMenu(this.filters(),
    this.filter(), value => this.select(value)));
  readonly transactionLabel = computed(() =>
    this.filter() === 'all' ? 'כל התנועות' : this.filterLabels[this.filter()]);
  readonly linkMenu = computed(() => this.filterMenu(this.linkFilters(), this.documentLink(),
    value => { this.documentLink.set(value); this.docLimit.set(20); }));
  readonly linkLabel = computed(() => this.linkFilters().find(item => item.value === this.documentLink())?.label);
  readonly approvalMenu = computed(() => this.filterMenu(this.statuses(), this.documentStatus(),
    value => { this.documentStatus.set(value); this.docLimit.set(20); }));
  readonly approvalLabel = computed(() => this.statuses().find(item => item.value === this.documentStatus())?.label);

  readonly missingTotal = computed(() => {
    const pending = filterPayments(this.data()?.rows ?? [], 'missing');
    if (!pending.length || pending.some(row => row.ils == null)) return null;
    return pending.reduce((sum, row) => sum + Math.round(Math.abs(row.ils) * 100), 0) / 100;
  });
  private readonly estimatesOnly = signal(false);
  readonly visible = computed(() => {
    const rows = filterPayments(this.searched(), this.filter());
    if (this.mobile() || !this.estimatesOnly()) return rows;
    const ids = new Set(this.data()?.calculation?.estimateIds);
    return rows.filter(row => ids.has(row.id));
  });

  private readonly injector = inject(Injector);
  private readonly transactionFilters = viewChild<ElementRef<HTMLElement>>('transactionFilters');
  readonly webinarOwner = computed(() => isWebinarOwner(this.owner()));
  readonly completing = signal(false);
  readonly sample = signal(false);
  readonly missingRows = computed(() => filterPayments(this.data()?.rows ?? [], 'missing'));

  chooseMissing(row: Payment) {
    this.openPayment(row);
    if (row.webinarReceipt) this.sample.set(true);
    else this.startComparison();
  }

  confirmSample(row: Payment) {
    const view = this.data();
    if (!this.webinarOwner() || !this.sample() || this.detail() !== row || !view?.expenses ||
        view.mode === 'represented' || this.busy() || this.loading() ||
        !this.missingRows().some(r => r.id === row.id && r.transactionId === row.transactionId && r.webinarReceipt)) return;
    this.writes.next({
      path: 'webinar-evidence',
      body: {...this.params(), id: row.id, version: view.version},
      done: ({documentId}) => {
        this.closeDetail();
        this.message.set('המסמך צורף להוצאה של ' + row.name + ' ומוכן להעברה לרואה החשבון.');
        if (documentId) this.preview.set(documentId);
      },
    });
  }

  showMissing() {
    if (this.webinarOwner() && this.data()?.expenses && this.data()?.mode !== 'represented' && this.missingRows().length) {
      this.completing.set(true);
      return;
    }
    this.tab.set('tx');
    this.accountId.set(null);
    this.search('');
    this.select('missing');
  }

  showEstimated() {
    this.showMissing();
    if (this.completing()) return;
    if (!this.mobile()) {
      this.estimatesOnly.set(true);
      return;
    }
    // Switching from documents creates the filter row on the next render.
    afterNextRender(() => {
      this.transactionFilters()?.nativeElement.scrollIntoView({ block: 'start' });
    }, { injector: this.injector });
  }
  readonly periodItems = computed<MenuButtonItem[]>(() => {
    const periods = this.periods();
    const annual = [...new Set(periods.map(p => p.key.slice(0, 4)))].map(year => ({
      key: year,
      label: 'שנתי ' + year,
      startDate: year + '-01-01',
      endDate: year + '-12-31',
    }));
    const intro = this.introPeriod();
    return [...(intro ? [intro] : []), ...annual, ...periods].map(p => ({
      type: 'action',
      label: p.label,
      action: () => {
        this.webinarStart.set(false);
        this.manualPeriod.set(true);
        this.period.set(p);
      },
    }));
  });
  readonly businessItems = computed<MenuButtonItem[]>(() =>
    this.businesses().map((b) => ({
      type: 'action',
      label: b.businessName || b.businessNumber,
      action: () => this.selected.set(b.businessNumber),
    }))
  );
  private readonly cache = inject(HomeCacheService);
  private reads = new Subject<'entry' | 'refresh' | 'load' | 'conflict' | 'poll'>();
  private lastFullRead = 0;
  private lastMailProgress = '';
  private readonly mailProgress = computed(() => {
    const jobs = this.mailJobs().filter(job => job.state === 'running' || job.state === 'pending');
    if (!jobs.length || jobs.some(job => !job.runId || !job.mailActivity?.lastProgressAt)) return '';
    return JSON.stringify(jobs.map(job => [job.runId, job.mailPhase, job.mailActivity.phase, job.mailActivity.lastProgressAt]));
  });
  private readonly activityRevision = computed(() => JSON.stringify(
    this.activity.current().events.filter(e => e.business === this.business()?.businessNumber)
      .map(e => [e.id, e.state, e.completed])
  ));
  private writes = new Subject<{
    path: string;
    body: object;
    done: (response: HomeWriteResult) => void;
    failureMessage?: string;
  }>();
  private downloads = new Subject<void>();
  private context = '';
  private params() {
    return { business: this.business().businessNumber, period: this.period().key };
  }

  constructor() {
    effect(onCleanup => {
      const state = this.undo();
      if (!state) return;
      const timer = setTimeout(() => this.undo.set(null), Math.max(0, state.expires - Date.now()));
      onCleanup(() => clearTimeout(timer));
    });
    this.reads
      .pipe(
        switchMap((mode) => {
          const background = mode !== 'load' && mode !== 'entry';
          if (!this.canReadOverview() || !this.business()?.businessNumber || !this.bankConnected()) return EMPTY;
          this.backgroundRead.set((mode === 'refresh' || mode === 'poll') && !!this.data());
          this.loading.set(true);
          if (!background) this.error.set('');
          const mailRuns = this.mailRunIds().join(',');
          const params = { ...this.params(), ...(mailRuns ? { mailRuns } : {}),
            ...(this.webinarStart() ? { webinarStart: '1' } : {}) };
          const owner = this.owner();
          const key = JSON.stringify(['overview', owner, params, this.activityRevision()]);
          const active = this.activity.current().events.some(event =>
            event.business === params.business && event.state === 'running');
          const eligible = !active && this.canConnect() && this.agent.setupOwnerContext() === owner &&
            !this.webinar() && !this.onboardingMailArrival() && !this.mailImportActive() &&
            !this.savingOnArrival() && params.period !== 'intro';
          const progressAtStart = this.mailProgress();
          const full = () => this.http.get<Overview>(this.base + 'overview', { params }).pipe(
            map(value => {
              this.lastMailProgress = progressAtStart;
              return value;
            })
          );
          const read = eligible
            ? this.cache.read(key, full, mode !== 'entry', 30_000, true, value =>
                !value.mailRun?.active && !value.onboardingBusiness &&
                (!value.onboarding || (value.onboarding.acknowledged && value.onboarding.state !== 'running')))
            : full();
          return read.pipe(
            // A terminal activity event can disappear before the next poll.
            // Retry one transient background failure; never retry a rejected operation.
            retry({count: 1, delay: err => {
              const transient = err.status === 0 || err.status >= 500;
              return transient && (mode === 'poll' || mode === 'refresh' || (mode === 'entry' && this.data()))
                ? timer(1500) : throwError(() => err);
            }}),
            takeUntil(this.cache.sessionEnded),
            catchError(err => {
              if (err.status === 401 || err.status === 403) {
                this.cache.clear();
                this.data.set(null);
                this.introScope.set(null);
                this.documentDetail.set(null);
                this.closeDocumentPreview();
                this.closeDetail();
                this.closeRecommendation();
              }
              if (!background || !this.data())
                this.error.set('לא ניתן לטעון את נתוני התקופה. אפשר לנסות שוב.');
              return EMPTY;
            }),
            // A pre-write snapshot must never overwrite a decision or its conflict refresh.
            takeUntil(this.writes),
            finalize(() => {
              this.loading.set(false);
              this.backgroundRead.set(false);
            })
          );
        }),
        takeUntilDestroyed()
      )
      .subscribe((value) => {
        this.lastFullRead = Date.now();
        if (this.readIntro(value)) return;
        if (this.webinarStart()) {
          this.webinarStart.set(false);
          if (value.initialMonth && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value.initialMonth)) {
            const target = webinarPeriod(value.initialMonth, this.monthly());
            if (target.key !== this.period().key && this.periods().some(p => p.key === target.key)) {
              this.period.set(target);
              return;
            }
          }
        }
        if (this.mobile() && value.banking && value.syncStatus !== this.data()?.syncStatus &&
            (value.syncStatus === 'failed' || value.syncStatus === 'partial_success')) {
          this.mobileWarning.emit();
        }
        const previous = this.data();
        this.data.set(value);
        if (previous?.mailRun && value.mailRun && previous.onboarding?.key === value.onboarding?.key) {
          const old = new Set(previous.mailRun.documents.filter(d => d.state==='matched').map(d => d.id));
          const added = value.mailRun.documents.flatMap(d => d.state==='matched' && d.id && !old.has(d.id) ? [d.id] : []);
          if (added.length) this.freshMatches.set(new Set(added));
        }
        if (this.review() && !this.reviewing()) {
          this.closeRecommendation();
          this.error.set('ההתאמה השתנתה. יש לבדוק את ההצעות המעודכנות.');
        }
      });
    this.writes
      .pipe(
        switchMap((job) => {
          const context = this.context;
          this.busy.set(true);
          this.cache.clear();
          this.error.set('');
          return this.http.post<HomeWriteResult>(this.base + job.path, job.body).pipe(
            switchMap((response) => {
              if (context === this.context) {
                job.done(response);
                this.reload();
              }
              return EMPTY;
            }),
            catchError((e) => {
              if (context === this.context) this.error.set(job.failureMessage ?? (e.status === 409
                ? 'הנתונים השתנו. יש לסגור את החלון ולפתוח את התנועה מחדש.'
                : e.status === 423 ? 'התנועה שייכת לתקופת דיווח נעולה.' :
                  'הפעולה לא הושלמה. יש לבדוק את פרטי התנועה והמסמך ולנסות שוב.'));
              if (context === this.context && e.status === 409) {
                if (job.path === 'unlink' || job.path === 'undo-unlink') {
                  this.closeDetail();
                  this.error.set('לא ניתן לשנות את השיוך. רשימת התנועות מתעדכנת.');
                }
                if (job.path === 'recommendation') {
                  this.closeRecommendation();
                  this.error.set('ההתאמה השתנתה. רשימת התנועות מתעדכנת.');
                }
                this.reads.next('conflict');
              }
              return EMPTY;
            }),
            finalize(() => this.busy.set(false))
          );
        }),
        takeUntilDestroyed()
      )
      .subscribe();
    this.downloads
      .pipe(
        switchMap(() => {
          const params = { ...this.params(), version: this.data().version };
          const filename = 'מסמכים ' + (params.period.length === 4 ? params.period : this.period().label) + '.zip';
          const context = this.context;
          this.busy.set(true);
          this.error.set('');
          return this.http.get(this.base + 'zip', { params, responseType: 'blob' }).pipe(
            switchMap((blob) => {
              if (context === this.context) {
                this.files.downloadFile(filename, blob);
                this.message.set('הקובץ הורד.');
              }
              return EMPTY;
            }),
            catchError((e) => {
              this.error.set(
                e.status === 413
                  ? 'הקובץ גדול מדי להורדה אחת.'
                  : 'לא ניתן להוריד את החומר. יש לטעון מחדש את הדף ולנסות שוב.'
              );
              return EMPTY;
            }),
            finalize(() => this.busy.set(false))
          );
        }),
        takeUntilDestroyed()
      )
      .subscribe();
    effect(onCleanup => {
      if (!this.freshMatches().size) return;
      const timer = setTimeout(() => this.freshMatches.set(new Set()), 3000);
      onCleanup(() => clearTimeout(timer));
    });
    // Only acknowledge a visible, terminal summary. Closing the tab during
    // processing must leave the result available on the next device.
    effect(onCleanup => {
      if (!this.introVisible() || this.introActive() || this.stackState() !== 'complete') return;
      const el = this.summaryAnchor()?.nativeElement;
      if (!el || typeof IntersectionObserver === 'undefined') return;
      const observer = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting) && !document.hidden) this.acknowledge();
      });
      observer.observe(el);
      const visible = () => { if (!document.hidden) { observer.disconnect(); observer.observe(el); } };
      document.addEventListener('visibilitychange',visible);
      onCleanup(() => {observer.disconnect(); document.removeEventListener('visibilitychange',visible);});
    });
    let wasSaving = false;
    effect(() => {
      const business = this.business()?.businessNumber;
      const next = JSON.stringify([this.owner(), business, this.period().key, this.bankConnected(),
        this.canReadOverview(), this.canConnect(), this.agent.setupOwnerContext()]);
      this.refreshKey();
      this.mailRunIds();
      this.localSave();
      untracked(() => {
        const saving = this.localSave();
        if (wasSaving && !saving && !this.intro()) this.data.set(null);
        wasSaving = saving;
        const first = !this.context;
        const changed = this.context !== next;
        if (changed) {
          this.context = next;
          this.freshMatches.set(new Set());
          this.completing.set(false);
          this.data.set(null);
          this.error.set('');
          this.closeDetail();
          this.documentDetail.set(null);
          this.tab.set('tx');
          this.docLimit.set(20);
          this.documentQuery.set('');
          this.documentLink.set('all');
          this.documentStatus.set('all');
          this.closeDocumentPreview();
          this.closeRecommendation();
          this.message.set('');
          this.searchOpen.set(false);
          this.accountId.set(null);
          this.query.set('');
          this.select('all');
        }
        if (!this.canReadOverview() || !this.bankConnected()) this.cache.clear();
        this.reads.next(first ? 'entry' : 'load');
      });
    });
    effect(() => {
      const panel = this.questionsPanel();
      const requested = this.requestedQuestions();
      if (requested && panel && panel.business() === requested && panel.status()?.count && !panel.busy()) {
        untracked(() => {
          void this.router.navigate([], {relativeTo:this.route, queryParams:{activityQuestions:null}, queryParamsHandling:'merge', replaceUrl:true});
          this.selected.set(requested);
          void panel.open();
        });
      }
    });
    let previousResult: string | undefined;
    effect(() => {
      const key = this.activityRevision();
      if (previousResult === undefined) previousResult = key;
      if (key === previousResult || !this.data() || this.busy() || this.loading()) return;
      previousResult = key;
      if (key !== '[]') untracked(() => {
        this.cache.clearOverview();
        this.reads.next('refresh');
      });
    });
    // Synthetic mail is committed in small batches. Refresh on the batch boundary
    // as well as the ordinary poll so the active stack sees intermediate matches.
    let lastBatch = '';
    effect(() => {
      const job = this.demoMail();
      const batch = job?.demoAttemptId && job.progress
        ? [job.demoAttemptId, job.progress.completed, job.state].join(':') : '';
      if (batch && batch !== lastBatch) untracked(() => this.refreshMailOverview());
      lastBatch = batch;
    });
    let wasActive = false;
    effect((onCleanup) => {
      if (!this.mailImportActive()) {
        // A terminal server snapshot is authoritative. A local job settling first
        // still needs its final read (including during an earlier background poll).
        const finalIntro = this.data()?.onboarding;
        if (wasActive && !(finalIntro && !finalIntro.saving &&
          ['completed', 'failed'].includes(finalIntro.state) && !this.data()?.mailRun?.active)) {
          untracked(() => this.refreshMailOverview(true));
        }
        wasActive = false;
        return;
      }
      wasActive = true;
      const poll = () => {
        if (document.hidden || this.busy() || this.loading()) return;
        // Reuse SetupCollection's existing 4s status checks. Never wait for a
        // local signal on a resumed server-only session or a final save.
        const progress = this.mailProgress();
        if (progress && progress === this.lastMailProgress && !this.savingOnArrival() &&
            !this.intro()?.saving && Date.now() - this.lastFullRead < 12_000) return;
        this.reads.next('poll');
      };
      const timer = setInterval(poll, 4000);
      document.addEventListener('visibilitychange', poll);
      onCleanup(() => {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', poll);
      });
    });

  }

  private refreshMailOverview(settled = false) {
    if (this.agent.onboardingContext() === this.owner() && !this.busy() &&
        (!this.loading() || (settled && this.backgroundRead()))) {
      this.reads.next('refresh');
    }
  }

  rematch() {
    const overview = this.data();
    const business = this.business()?.businessNumber;
    if (!this.canConnect() || !this.canReadOverview() || !overview?.banking || !overview.expenses ||
        !business || this.busy() || this.loading()) return;

    this.message.set('');
    this.writes.next({
      path: 'rematch',
      body: { business },
      done: ({ paired }) => this.message.set(paired === 0
        ? 'לא נמצאו התאמות חדשות.'
        : paired === 1 ? 'נמצאה התאמה חדשה אחת.' : 'נמצאו ' + paired + ' התאמות חדשות.'),
      failureMessage: 'בדיקת ההתאמות לא הושלמה. אפשר לנסות שוב.',
    });
  }

  reload() {
    this.reads.next('load');
  }
  toggleSearch() {
    if (this.searchOpen()) {
      if (this.tab() === 'docs') this.searchDocuments('');
      else this.search('');
    }
    this.searchOpen.update(open => !open);
  }
  search(value: string) {
    this.query.set(value);
    this.limit.set(20);
  }
  searchDocuments(value: string) {
    this.documentQuery.set(value);
    this.docLimit.set(20);
  }
  select(f: Filter) {
    this.estimatesOnly.set(false);
    this.filter.set(f);
    this.limit.set(20);
  }
  archive() {
    this.router.navigate(['/book-keeping/archived-documents'], {
      queryParams: { businessNumber: this.business().businessNumber },
    });
  }
  settings() {
    this.router.navigate(['/settings']);
  }
  edit(row: Payment) {
    this.closeDetail();
    const record: IRowDataTable = {
      name: row.name,
      externalTransactionId: row.id,
      billName: row.billName,
      billId: row.billId,
      sourceRecordId: row.sourceRecordId,
      paymentIdentifier: row.paymentIdentifier,
      sourceType: row.sourceType,
      category: row.category,
      subCategory: row.subCategory,
      sum: String(row.amount),
      __sumNumeric: row.amount,
      __businessNumberRaw: this.business().businessNumber,
      businessNumber: this.business().businessName,
    };
    if (row.billId == null) this.associate.emit(record);
    else this.openPayment(row);
  }
  attach(input: HTMLInputElement, row: Payment) {
    const file = input.files?.[0];
    input.value = '';
    if (this.webinarOwner() || !file || this.busy() || !row.id || !this.canLinkEvidence(row)) return;
    if (file.size > 10 * 1024 * 1024) {
      this.error.set('אפשר להעלות קובץ עד 10MB');
      return;
    }
    const form = new FormData();
    form.append('business', this.params().business);
    form.append('period', this.params().period);
    if (!row.transactionId) form.append('externalTransactionId', row.id);
    form.append('file', file);
    this.writes.next({
      path: 'evidence/' + (row.transactionId ?? 0),
      body: form,
      done: () => {
        this.closeDetail();
        this.message.set('המסמך התקבל לעיבוד. השיוך יוצג לאחר סיום הבדיקה.');
      },
    });
  }
  saveRule({ rule, done }: RuleChange) {
    if (this.busy() || this.loading()) return;
    this.writes.next({ path: 'classification-rule', body: { ...this.params(), ...rule }, done });
  }
  download() {
    if (this.showExport() && this.data()?.exportCount && !this.loading() && !this.busy()) this.downloads.next();
  }
}
