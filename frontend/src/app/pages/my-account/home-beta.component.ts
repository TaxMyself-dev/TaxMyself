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
  currency: string;
  kind: Filter;
  annual: boolean;
  evidence: 'linked' | 'paper' | 'missing' | 'unknown';
  documentId: number | null;
  editable: boolean;
  billName: string;
  billId: number | null;
  sourceRecordId: number | null;
  paymentIdentifier: string;
  sourceType: string;
}
interface Evidence {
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
  paper: number;
  exportCount: number;
  excludedFiles: number;
  delivered: boolean;
  previousDelivery: string | null;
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
  imports: [ContinuationComponent, CommonModule, InputTextComponent, FormsModule, SegmentedControlComponent, HomeCalculationComponent, ButtonComponent, MenuButtonComponent, DialogModule, DocumentFilePreviewComponent],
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
  readonly classify = output<IRowDataTable>();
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
  readonly delivery = signal(false);
  readonly downloadVersion = signal('');
  readonly evidenceLabels = {
    linked: 'יש מסמך',
    paper: 'מסמך פיזי',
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
  readonly visible = computed(() => filterPayments(this.searched(), this.filter()));
  readonly pending = computed(
    () => this.data()?.documents.filter((d) => d.status === 'pending_review').length ?? 0
  );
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
            catchError(() => {
              if (context === this.context) this.error.set('הפעולה לא הושלמה. אפשר לנסות שוב.');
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
                this.downloadVersion.set(params.version);
                this.message.set(
                  this.data()?.mode === 'external'
                    ? 'הקובץ הורד. לאחר המסירה אפשר לאשר שהחומר הועבר.'
                    : 'הקובץ הורד.'
                );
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
          this.detail.set(null);
          this.preview.set(null);
          this.delivery.set(false);
          this.message.set('');
          this.downloadVersion.set('');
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
    this.detail.set(null);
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
    else this.classify.emit(record);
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
        this.detail.set(null);
        this.message.set('המסמך התקבל לעיבוד. השיוך יוצג לאחר סיום הבדיקה.');
      },
    });
  }
  saveRule({ rule, done }: RuleChange) {
    if (this.busy() || this.loading()) return;
    this.writes.next({ path: 'classification-rule', body: { ...this.params(), ...rule }, done });
  }
  match() {
    this.writes.next({
      path: 'match',
      body: this.params(),
      done: () => {
        this.message.set('בדיקת ההתאמות הושלמה. התנועות עודכנו.');
      },
    });
  }
  download() {
    if (!this.busy()) this.downloads.next();
  }
  confirmDelivery() {
    if (this.busy() || this.downloadVersion() !== this.data()?.version) return;
    this.writes.next({
      path: 'delivered',
      body: { ...this.params(), confirmed: true, version: this.downloadVersion() },
      done: () => {
        this.delivery.set(false);
        this.message.set('העברת החומר נרשמה.');
      },
    });
  }
}
