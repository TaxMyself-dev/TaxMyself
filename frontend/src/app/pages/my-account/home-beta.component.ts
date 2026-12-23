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
interface Overview {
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

  readonly mailImportActive = computed(() =>
    this.agent.onboardingContext() === this.owner() && this.collection.mailActive()
  );
  private readonly showMailResult = signal(false);
  private readonly onboardingBusiness = toSignal(this.route.queryParamMap.pipe(
    map(params => params.get('onboarding') === 'documents' ? params.get('businessNumber') : null)
  ), { initialValue: null });
  private readonly onboardingMailArrival = toSignal(this.route.queryParamMap.pipe(
    map(params => params.get('onboarding') === 'documents')
  ), { initialValue: false });
  private readonly showMailOutcome = computed(() => this.agent.onboardingContext() === this.owner() &&
    (this.onboardingMailArrival() || this.showMailResult()));
  readonly mailImportResult = computed(() => {
    if (!this.showMailOutcome()) return null;
    const jobs = this.collection.jobs().filter(job => job.kind === 'mail');
    const startedAt = Math.max(...jobs.map(job => Date.parse(job.startedAt)));
    const overview = this.data();
    if (!Number.isFinite(startedAt) || !overview) return null;

    const document = overview.documents.reduce<Evidence | null>((latest, item) => {
      const createdAt = Date.parse(item.createdAt ?? '');
      if (item.source !== 'EMAIL' || !(createdAt >= startedAt)) return latest;
      return !latest || createdAt > Date.parse(latest.createdAt!) ||
        (createdAt === Date.parse(latest.createdAt!) && item.id > latest.id) ? item : latest;
    }, null);
    if (!document) return null;
    const payment = overview.rows.find(row => row.kind === 'business' &&
      row.evidence === 'linked' && row.documentId === document.id);
    return { document, payment, amount: payment ? Math.abs(payment.amount) : null };
  });
  readonly mailImportFailureMessage = this.collection.mailStartFailureMessage;
  readonly mailImportIncomplete = computed(() => this.showMailOutcome() &&
    this.collection.jobs().some(job =>
      job.kind === 'mail' && (job.state === 'failed' || job.state === 'partial' || job.state === 'pending')
    ));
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
  readonly visibleDocs = computed(() => (this.data()?.documents ?? []).filter(d =>
    (this.documentStatus()==='all' || this.data()?.mode!=='represented' || d.status===this.documentStatus()) &&
    (this.documentLink()==='all' || !!d.transactionId===(this.documentLink()==='linked'))));
  readonly statuses = computed(()=>[
    {value:'all',label:'הכול',count:this.data()?.documents.length??0},
    ...[['pending_review','ממתינים לאישור'],['approved','אושרו'],['rejected','נדחו']].map(([value,label])=>({
      value,label,count:this.data()?.documents.filter(d=>d.status===value).length??0,
    })),
  ]);
  readonly linkFilters = computed(()=>[
    {value:'all',label:'כל המסמכים'},
    {value:'linked',label:'עם תנועה',count:this.data()?.documents.filter(d=>!!d.transactionId).length??0},
    {value:'solo',label:'ללא תנועה',count:this.data()?.documents.filter(d=>!d.transactionId).length??0},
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
      d.currency===row.currency && d.amount!=null && Math.round(Number(d.amount)*100)===Math.round(Math.abs(row.amount)*100))
      .sort((a,b)=>Math.abs(Date.parse(a.date)-Date.parse(row.date))-Math.abs(Date.parse(b.date)-Date.parse(row.date)));
  });
  possiblePayments(doc: Evidence) {
    return (this.data()?.rows??[]).filter(r=>r.editable && r.kind==='business' && r.transactionId &&
      r.evidence==='missing' && r.currency===doc.currency && Math.round(Math.abs(r.amount)*100)===Math.round(Number(doc.amount)*100));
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
          const params = this.params();
          return this.http.get<Overview>(this.base + 'overview', { params }).pipe(
            catchError(() => {
              if (!background || !this.data())
                this.error.set('לא ניתן לטעון את נתוני התקופה. אפשר לנסות שוב.');
              return EMPTY;
            }),
            finalize(() => this.loading.set(false))
          );
        }),
        takeUntilDestroyed()
      )
      .subscribe((value) => this.data.set(value));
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
          this.documentLink.set('all');
          this.documentStatus.set('all');
          this.preview.set(null);
          this.message.set('');
          this.query.set('');
          this.select('all');
        }
        this.reload();
      });
    });
    effect((onCleanup) => {
      if (!this.mailImportActive()) {
        if (untracked(this.showMailResult)) untracked(() => this.refreshMailOverview(true));
        return;
      }
      this.showMailResult.set(true);
      const timer = setInterval(() => this.refreshMailOverview(), 5000);
      onCleanup(() => clearInterval(timer));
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
  select(f: Filter) {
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
