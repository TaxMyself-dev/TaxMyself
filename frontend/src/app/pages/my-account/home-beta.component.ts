import { ContinuationComponent } from './continuation.component';
import { CommonModule } from '@angular/common';
import { InputTextComponent } from '../../components/input-text/input-text.component';
import { FormsModule } from '@angular/forms';
import { SegmentedControlComponent } from '../../components/segmented-control/segmented-control.component';
import { Calculation, HomeCalculationComponent, RuleChange } from './home-calculation.component';
import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { DialogModule } from 'primeng/dialog';
import { catchError, EMPTY, finalize, map, Subject, switchMap } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { MenuButtonComponent } from '../../components/menu-button/menu-button.component';
import { MenuButtonItem } from '../../components/menu-button/menu-button.model';
import { DocumentFilePreviewComponent } from '../../components/document-file-preview/document-file-preview.component';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { canReconnectEmail, emailRunActivityMessage, emailSyncErrorMessage } from '../../services/email-sync-messages';
import { SetupCollectionService } from '../agent-setup/setup-collection.service';
import { ONBOARDING_PATH } from '../agent-onboarding/onboarding-navigation';
import { GenericService } from '../../services/generic.service';
import { FilesService } from '../../services/files.service';
import { ClassificationOption, ClassificationChange, HomeClassificationComponent } from './home-classification.component';
import { IRowDataTable } from '../../shared/interface';

type Management = 'self' | 'external' | 'undecided' | 'represented';
type Filter = 'all' | 'business' | 'private' | 'unclassified' | 'missing' | 'linked' | 'other' | 'income' | 'annual';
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
  evidence: 'linked' | 'rejected' | 'missing' | 'unknown';
  documentIds?: number[];
  subId?: number;
  documentId: number | null;
  editable: boolean;
  billName: string;
  billId: number | null;
  sourceRecordId: number | null;
  paymentIdentifier: string;
  sourceType: string;
}
interface Evidence {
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
  state: 'processing' | 'matched' | 'unmatched' | 'attention';
  hasFile: boolean;
}
interface HomeMailRun {
  ids: string[];
  active: boolean;
  attention: boolean;
  documents: HomeMailDocument[];
}
interface Overview {
  mailRun?: HomeMailRun | null;
  calculation: Calculation | null;
  mode: Management;
  connected: boolean;
  banking: boolean;
  expenses: boolean;
  documents: Evidence[];
  rows: Payment[];
  total: number | null;
  businessCount: number;
  linked: number;
  missing: number;
  rejected: number;
  classificationOptions?: ClassificationOption[];
  exportCount: number;
  readyCount?: number;
  excludedFiles: number;
  version: string;
  lastSync: string | null;
  syncStatus: string;
}
export function periodFor(date: Date, offset = 0) {
  const start = new Date(date.getFullYear(), 2 * (Math.floor(date.getMonth() / 2) + offset), 1);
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
  const key = year + '-' + String(month + 1).padStart(2, '0');
  const end = new Date(year, month + 2, 0);
  return {
    key,
    label: names[month] + '–' + names[month + 1] + ' ' + year,
    startDate: key + '-01',
    endDate: year + '-' + String(month + 2).padStart(2, '0') + '-' + end.getDate(),
  };
}
export function filterPayments(rows: Payment[], filter: Filter) {
  if (filter === 'annual') return rows.filter(r => r.annual);
  return rows.filter(
    (r) => filter === 'all' || r.kind === filter || (r.kind === 'business' && r.evidence === filter)
  );
}

@Component({
  selector: 'app-home-beta',
  standalone: true,
  imports: [ContinuationComponent, CommonModule, HomeClassificationComponent, InputTextComponent, FormsModule, SegmentedControlComponent, HomeCalculationComponent, ButtonComponent, MenuButtonComponent, DialogModule, DocumentFilePreviewComponent],
  templateUrl: './home-beta.component.html',
  styleUrls: ['./home-beta.component.scss'],
})
export class HomeBetaComponent {
  private http = inject(HttpClient);
  private files = inject(FilesService);
  private generic = inject(GenericService);
  private router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private agent = inject(MyAgentService);
  private readonly collection = inject(SetupCollectionService);
  private base = environment.apiUrl + 'home-beta/';
  readonly connect = output<void>();
  readonly upload = output<{ businessNumber: string; businessName?: string }>();
  readonly associate = output<IRowDataTable>();
  readonly refreshKey = input(0);
  readonly owner = input.required<string>();
  readonly bankConnected = input.required<boolean>();
  readonly canConnect = input(true);
  readonly color = ButtonColor;
  readonly size = ButtonSize;
  readonly businesses = this.generic.businesses;
  readonly selected = signal('');
  readonly business = computed(
    () => this.businesses().find((b) => b.businessNumber ===
      (this.selected() || this.onboardingBusiness())) || this.businesses()[0]
  );
  readonly periods = Array.from({ length: 12 }, (_, i) => periodFor(new Date(), -i));
  readonly period = signal(this.periods[0]);
  readonly data = signal<Overview | null>(null);
  readonly showInvitation = computed(() => !!this.business()?.businessNumber &&
    (!this.bankConnected() || this.data()?.connected === false));
  readonly continuationScope = computed(() => this.canConnect() && this.bankConnected() &&
    this.agent.onboardingContext() === this.owner() && this.business()?.businessNumber
    ? [JSON.stringify([this.owner(),this.business().businessNumber])] : []);

  canStartSetup(): boolean {
    return this.canConnect() && this.showInvitation() && this.agent.onboardingContext() === this.owner();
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
    return run?.ids.slice().sort().join(',') === this.mailRunIds().join(',') ? run : null;
  });
  readonly mailImportActive = computed(() => {
    if(this.agent.onboardingContext()!==this.owner())return false;
    const jobs=this.mailJobs();
    if(jobs.length && jobs.every(job=>job.mailActivity && ['STOPPED','CANCELLED','COMPLETE'].includes(job.mailActivity.phase) && !['running','pending'].includes(job.state)))return false;
    return this.collection.awaitingMailRun() || this.collection.mailActive() || !!this.mailRun()?.active;
  });
  readonly mailDetailsOpen = signal(false);
  readonly mailBubble = signal<{ message: string } | null>(null);
  readonly mailFilePreview = signal<number | null>(null);
  readonly mailRefreshFailed = signal(false);
  readonly mailMatchedCount = computed(() => this.mailImportResults().filter(doc => doc.state === 'matched').length);

  openMailDocument(document: HomeMailDocument): void {
    if (document.id != null) this.preview.set(document.id);
    else if (document.importId) this.mailFilePreview.set(document.importId);
  }

  closeDocumentPreview(): void {
    this.preview.set(null);
    this.mailFilePreview.set(null);
  }
  private readonly dismissedMailRun = signal('');
  private readonly mailStorageKey = computed(() =>
    'keepintax.home.mail-dismissed:' + JSON.stringify([this.owner(), this.business()?.businessNumber]));
  private readonly mailIdentity = computed(() =>
    this.mailRunIds().join(',') || this.mailJobs().map(job => job.startedAt).sort().join(','));
  private readonly mailDismissed = computed(() => {
    const identity = this.mailIdentity();
    if (!identity) return false;
    const key = this.mailStorageKey();
    if (this.dismissedMailRun() === key + identity) return true;
    try { return localStorage.getItem(key) === identity; } catch { return false; }
  });
  readonly showMailBanner = computed(() => !this.mailDismissed() &&
    (!!this.mailImportStatus() || this.mailImportResults().length > 0));

  dismissMailRun(): void {
    if (!this.mailIdentity() || this.mailImportActive()) return;
    const key = this.mailStorageKey();
    this.dismissedMailRun.set(key + this.mailIdentity());
    this.mailDetailsOpen.set(false);
    this.mailBubble.set(null);
    try { localStorage.setItem(key, this.mailIdentity()); } catch {}
  }
  private readonly onboardingBusiness = toSignal(this.route.queryParamMap.pipe(
    map(params => params.get('onboarding') === 'documents' ? params.get('businessNumber') : null)
  ), { initialValue: null });
  private readonly onboardingMailArrival = toSignal(this.route.queryParamMap.pipe(
    map(params => params.get('onboarding') === 'documents')
  ), { initialValue: false });
  private readonly showMailOutcome = computed(() => this.agent.onboardingContext() === this.owner() &&
    (this.onboardingMailArrival() || this.mailJobs().length > 0 || !!this.mailRun()));
  readonly mailImportResults = computed<HomeMailDocument[]>(() => {
    if (!this.showMailOutcome()) return [];
    if (this.mailRunIds().length) return this.mailRun()?.documents ?? [];
    const startedAt = Math.min(...this.mailJobs().map(job => Date.parse(job.startedAt)).filter(Number.isFinite));
    const overview = this.data();
    if (!Number.isFinite(startedAt) || !overview) return [];

    const matchedPayments = new Map<number, Payment>();
    for (const payment of overview.rows) {
      if (payment.kind === "business" && payment.evidence === "linked" && payment.documentId != null &&
          !matchedPayments.has(payment.documentId)) matchedPayments.set(payment.documentId, payment);
    }
    return overview.documents
      .filter(document => document.source === "EMAIL" && Date.parse(document.createdAt ?? "") >= startedAt)
      .sort((left, right) => Date.parse(right.createdAt!) - Date.parse(left.createdAt!) || right.id - left.id)
      .map(document => {
        const payment = matchedPayments.get(document.id);
        return {
          key: String(document.id), id: document.id, name: document.name, hasFile: document.hasFile,
          amount: payment ? Math.abs(payment.amount) : document.amount ?? null,
          currency: payment?.currency || document.currency || 'ILS',
          state: payment ? 'matched' : 'unmatched',
        };
      });
  });
  readonly mailImportStatus = computed<{message:string;busy:boolean;reconnect?:boolean;manage?:boolean}|null>(() => {
    const jobs = this.mailJobs();
    const tracked=jobs.find(job=>job.mailActivity && !['ACTIVE','COMPLETE'].includes(job.mailActivity.phase));
    const working=jobs.some(job=>job.mailActivity?.phase==='ACTIVE' || (!job.mailActivity && job.state==='running'));
    if(tracked?.mailActivity && !working) {
      return {message:emailRunActivityMessage({activity:tracked.mailActivity,pull_state:tracked.mailPhase==='searching'?'RUNNING':'COMPLETE',processing_state:tracked.state==='running'?'RUNNING':'WAITING'}),busy:false,manage:['STOPPED','CANCELLED','STOPPING'].includes(tracked.mailActivity.phase)};
    }
    if (this.mailImportActive()) {
      if (this.mailRefreshFailed())
        return { message: "לא הצלחנו לעדכן את מצב המשיכה. ננסה שוב", busy: false };
      const running = jobs.filter(job => job.state === "running");
      if (running.some(job => job.mailPhase === "searching" || !job.mailPhase))
        return { message: "מחפשים מסמכים במייל", busy: true };
      if ((this.mailRun()?.active && !running.length) || running.some(job => job.mailPhase === "processing"))
        return { message: "מכינים את המסמכים שנמצאו במייל", busy: true };
      if (running.some(job => job.mailPhase === "retrying"))
        return { message: "החיפוש ממתין לניסיון נוסף. נמשיך לבדוק", busy: false };
      if (jobs.some(job => job.state === "pending"))
        return { message: "עדכון הסטטוס מתעכב. נמשיך לבדוק", busy: false };
      return { message: "החיפוש במייל ממתין להתחלה", busy: false };
    }
    if (!this.showMailOutcome()) return null;
    const failure = jobs.find(job => job.state === "failed");
    if ((this.mailRun()?.attention && !failure) || jobs.some(job => job.state === "partial") || (failure && jobs.some(job => job.state === "success")))
      return { message: "החיפוש הסתיים. יש פריטים שדורשים בדיקה. המסמכים שנקלטו זמינים לצפייה", busy: false, manage:true };
    if (failure?.mailError === "USER_CANCELLED")
      return { message: "משיכת המסמכים בוטלה. מסמכים שכבר נקלטו נשמרו", busy: false };
    if (failure) {
      const reconnect = canReconnectEmail(failure.mailError);
      return { message: this.collection.mailStartFailureMessage() || emailSyncErrorMessage(failure.mailError), busy: false, reconnect };
    }
    if (this.mailRun() || jobs.some(job => job.state === "success")) {
      if (this.mailRunIds().length && !this.mailRun()) return null;
      const docs = this.mailImportResults();
      return {
        message: docs.length
          ? `המשיכה הסתיימה · נקלטו ${docs.length} מסמכים · הותאמו ${docs.filter(doc => doc.state === 'matched').length}`
          : "המשיכה הסתיימה. לא נמצאו מסמכים לעסק הזה",
        busy: false,
      };
    }
    return null;
  });
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly message = signal('');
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
    {value:'tx',label:'תנועות '+(this.data()?.rows.length ?? 0)},
    {value:'docs',label:'מסמכים '+(this.data()?.documents.length ?? 0)},
  ]);
  readonly docLabels: Record<string,string> = { invoice:'חשבונית מס', receipt:'קבלה', tax_invoice_receipt:'חשבונית מס־קבלה',
    invoice_receipt_pair:'קבלה עם חשבונית משויכת' };
  readonly statusLabels: Record<string,string> = { approved:'אושר', rejected:'נדחה', pending_review:'ממתין לאישור' };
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
    ...[['pending_review','ממתינים לאישור'],['approved','אושרו'],['rejected','נדחו']].map(([value,label])=>({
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
    if(!row || row.kind!=='business' || !row.editable || !row.transactionId ||
       !['missing','linked'].includes(row.evidence))return [];
    const existing=[...this.attached(),...this.picked()];
    if(existing.length>=2)return [];
    const canAdd=(doc:Evidence)=>!existing.length || (existing[0].type==='invoice' && doc.type==='receipt') ||
      (existing[0].type==='receipt' && doc.type==='invoice');
    return (this.data()?.documents??[]).filter(d=>d.linkable && canAdd(d) &&
      this.documentFitsPayment(d, row))
      .sort((a,b)=>Math.abs(Date.parse(a.date)-Date.parse(row.date))-Math.abs(Date.parse(b.date)-Date.parse(row.date)));
  });
  possiblePayments(doc: Evidence) {
    return (this.data()?.rows??[]).filter(r=>r.editable && r.kind==='business' && r.transactionId &&
      r.evidence==='missing' && this.documentFitsPayment(doc, r));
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
  openPayment(row:Payment, doc?:Evidence) {
    this.error.set('');
    this.documentDetail.set(null);
    this.picked.set([]);
    this.movingDraft.set(false);
    this.privateDraft.set(row.kind === 'private');
    this.detail.set(row);
    this.selecting.set(!!doc);
    this.comparing.set(doc??null);
  }
  closeDetail(){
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
    return !this.attached().length && !this.picked().length && this.candidates().some(other=>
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
    this.writes.next({path:'classify',body:{...this.params(),...change,id:row.id,name:row.name,billId:row.billId,
      expectedCategory:row.category??null,expectedSubCategory:row.subCategory??null,expectedDocument:row.documentId??null},
      done:()=>{this.closeDetail();this.message.set(change.targetBusiness ? 'הסיווג נשמר בעסק שנבחר.' : change.applyToMerchant?'כלל הסיווג נשמר.':'הסיווג נשמר לתנועה הזו בלבד.');}});
  }
  readonly evidenceLabels = {
    linked: 'יש מסמך',
    rejected: 'המסמך נדחה',
    missing: 'חסר מסמך',
    unknown: 'טרם שויך',
  };
  readonly filterLabels: Record<Filter, string> = {
    all: 'הכל',
    business: 'הוצאות עסקיות',
    private: 'הוצאות פרטיות',
    unclassified: 'טרם סווגו',
    missing: 'ללא מסמך',
    linked: 'עם מסמך',
    income: 'הכנסות',
    annual: 'דוח שנתי',
    other: 'אחר',
  };
  private readonly searched = computed(() => {
    const rows = this.data()?.rows ?? [];
    const term = this.query().trim().toLowerCase().replace(/,/g, '');
    if (!term) return rows;
    return rows.filter(row => {
      const date = row.date?.slice(0, 10).split('-').reverse().join('.');
      return [row.name, row.billName, row.category, row.subCategory, date, row.amount, row.currency,
        this.filterLabels[row.kind], row.annual ? this.filterLabels.annual : '']
        .some(value => String(value ?? '').toLowerCase().replace(/,/g, '').includes(term));
    });
  });
  readonly filters = computed(() =>
    (['all', 'business', 'private', 'unclassified', 'missing', 'income', 'annual'] as const).map(value => ({
      value, label: this.filterLabels[value], count: filterPayments(this.searched(), value).length,
    }))
  );
  readonly missingTotal = computed(() => {
    const pending = filterPayments(this.data()?.rows ?? [], 'missing');
    if (!pending.length || pending.some(row => row.ils == null)) return null;
    return pending.reduce((sum, row) => sum + Math.round(Math.abs(row.ils) * 100), 0) / 100;
  });
  readonly visible = computed(() => filterPayments(this.searched(), this.filter()));
  readonly periodItems: MenuButtonItem[] = this.periods.map((p) => ({
    type: 'action',
    label: p.label,
    action: () => this.period.set(p),
  }));
  readonly businessItems = computed<MenuButtonItem[]>(() =>
    this.businesses().map((b) => ({
      type: 'action',
      label: b.businessName || b.businessNumber,
      action: () => this.selected.set(b.businessNumber),
    }))
  );
  private reads = new Subject<boolean>();
  private writes = new Subject<{ path: string; body: object; done: () => void }>();
  private downloads = new Subject<void>();
  private context = '';
  private params() {
    return { business: this.business().businessNumber, period: this.period().key };
  }

  constructor() {
    this.reads
      .pipe(
        switchMap((background) => {
          if (!this.business()?.businessNumber || !this.bankConnected()) return EMPTY;
          this.loading.set(true);
          if (!background) this.error.set('');
          const mailRuns = this.mailRunIds().join(',');
          const params = { ...this.params(), ...(mailRuns ? { mailRuns } : {}) };
          return this.http.get<Overview>(this.base + 'overview', { params }).pipe(
            catchError(() => {
              if (!background || !this.data())
                this.error.set('לא ניתן לטעון את נתוני התקופה. אפשר לנסות שוב.');
              if (background) this.mailRefreshFailed.set(true);
              return EMPTY;
            }),
            finalize(() => this.loading.set(false))
          );
        }),
        takeUntilDestroyed()
      )
      .subscribe((value) => {
        this.mailRefreshFailed.set(false);
        this.data.set(value);
      });
    this.writes
      .pipe(
        switchMap((job) => {
          const context = this.context;
          this.busy.set(true);
          this.error.set('');
          return this.http.post(this.base + job.path, job.body).pipe(
            switchMap(() => {
              if (context === this.context) {
                job.done();
                this.reload();
              }
              return EMPTY;
            }),
            catchError((e) => {
              if (context === this.context) this.error.set(e.status === 409
                ? 'הנתונים השתנו. יש לסגור את החלון ולפתוח את התנועה מחדש.'
                : e.status === 423 ? 'התנועה שייכת לתקופת דיווח נעולה.' :
                  'הפעולה לא הושלמה. יש לבדוק את פרטי התנועה והמסמך ולנסות שוב.');
              if (context === this.context && e.status === 409) this.reads.next(true);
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
          const context = this.context;
          this.busy.set(true);
          this.error.set('');
          return this.http.get(this.base + 'zip', { params, responseType: 'blob' }).pipe(
            switchMap((blob) => {
              if (context === this.context) {
                this.files.downloadFile('KeepInTax-' + params.period + '.zip', blob);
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
    effect(() => {
      const business = this.business()?.businessNumber;
      const next = JSON.stringify([this.owner(), business, this.period().key, this.bankConnected()]);
      this.refreshKey();
      this.mailRunIds();
      untracked(() => {
        const changed = this.context !== next;
        if (changed) {
          this.context = next;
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
          this.mailRefreshFailed.set(false);
          this.message.set('');
          this.query.set('');
          this.select('all');
        }
        this.reload();
      });
    });
    let wasActive = false;
    effect((onCleanup) => {
      if (!this.mailImportActive()) {
        if (wasActive) untracked(() => this.refreshMailOverview(true));
        wasActive = false;
        return;
      }
      wasActive = true;
      const timer = setInterval(() => this.refreshMailOverview(), 4000);
      onCleanup(() => clearInterval(timer));
    });

    let lastBusinessRun = '';
    let displayedStates = new Map<string, HomeMailDocument['state']>();
    let displayedFiles = new Set<string>();
    effect(() => {
      const run = this.mailStorageKey() + this.mailIdentity();
      const documents = this.mailImportResults();
      const dismissed = this.mailDismissed();
      if (!this.data() || (this.mailRunIds().length && !this.mailRun())) return;
      const sameRun = lastBusinessRun === run;
      const fileKey = (doc: HomeMailDocument) => String(doc.importId ?? doc.key);
      const matchedDocs = sameRun && !dismissed
        ? documents.filter(doc => doc.state === 'matched' && displayedStates.get(doc.key) !== 'matched') : [];
      const matchedFiles = new Set(matchedDocs.map(fileKey));
      const arrived = new Map<string, HomeMailDocument>();
      if (sameRun && !dismissed) {
        for (const doc of documents) {
          const key = fileKey(doc);
          if (doc.hasFile && !displayedFiles.has(key) && !matchedFiles.has(key)) arrived.set(key, doc);
        }
      } else {
        displayedFiles = new Set();
        displayedStates = new Map();
      }
      for (const doc of documents) {
        if (doc.hasFile) displayedFiles.add(fileKey(doc));
        displayedStates.set(doc.key, doc.state);
      }
      if (!sameRun) {
        lastBusinessRun = run;
        this.mailBubble.set(null);
        this.mailDetailsOpen.set(false);
      }
      const changed = [...matchedDocs, ...arrived.values()];
      if (!changed.length) return;
      const matched = matchedDocs.length;
      const message = changed.length === 1
        ? `${changed[0].name} · ${matched ? 'הותאם לתנועה' : 'התקבל מהמייל'}`
        : matched && matched !== changed.length
          ? `${matched} מסמכים הותאמו · ${changed.length - matched} נקלטו מהמייל`
          : `${changed.length} מסמכים ${matched ? 'הותאמו לתנועות' : 'נקלטו מהמייל'}`;
      this.mailBubble.set({ message });
    });
    effect(onCleanup => {
      if (!this.mailBubble()) return;
      const timer = setTimeout(() => this.mailBubble.set(null), 3000);
      onCleanup(() => clearTimeout(timer));
    });
  }

  private refreshMailOverview(settled = false) {
    if (this.agent.onboardingContext() === this.owner() && !this.busy() &&
        (!this.loading() || (settled && this.data()))) {
      this.reads.next(true);
    }
  }

  reload() {
    this.reads.next(false);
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
    this.filter.set(f);
    this.limit.set(20);
  }
  archive() {
    this.router.navigate(['/book-keeping/archived-documents'], {
      queryParams: { businessNumber: this.business().businessNumber },
    });
  }
  mailConnectionSettings() {
    void this.router.navigate(["/settings"], { queryParams: { section: "permissions" } });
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
    if (!file || this.busy() || !row.transactionId) return;
    if (file.size > 10 * 1024 * 1024) {
      this.error.set('אפשר להעלות קובץ עד 10MB');
      return;
    }
    const form = new FormData();
    form.append('business', this.params().business);
    form.append('period', this.params().period);
    form.append('file', file);
    this.writes.next({
      path: 'evidence/' + row.transactionId,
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
    if (!this.busy()) this.downloads.next();
  }
}
