import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { DialogModule } from 'primeng/dialog';
import { catchError, EMPTY, finalize, of, Subject, switchMap } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { MenuButtonComponent } from '../../components/menu-button/menu-button.component';
import { MenuButtonItem } from '../../components/menu-button/menu-button.model';
import { DocumentFilePreviewComponent } from '../../components/document-file-preview/document-file-preview.component';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { ONBOARDING_PATH } from '../agent-onboarding/onboarding-navigation';
import { AccessService } from '../../services/access.service';
import { ModuleName } from '../../shared/access-control';
import { GenericService } from '../../services/generic.service';
import { FilesService } from '../../services/files.service';
import { IRowDataTable } from '../../shared/interface';

type Management = 'self' | 'external' | 'undecided' | 'represented';
type Filter = 'all' | 'business' | 'private' | 'unclassified' | 'missing' | 'linked' | 'other' | 'income';
interface Payment {
  id: string;
  transactionId: number | null;
  name: string;
  date: string;
  category: string;
  subCategory: string;
  amount: number;
  currency: string;
  kind: Filter;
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
}
interface Overview {
  vat: { amount: number | null; count: number } | null;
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
  return rows.filter(
    (r) => filter === 'all' || r.kind === filter || (r.kind === 'business' && r.evidence === filter)
  );
}

@Component({
  selector: 'app-home-beta',
  standalone: true,
  imports: [CommonModule, ButtonComponent, MenuButtonComponent, DialogModule, DocumentFilePreviewComponent],
  templateUrl: './home-beta.component.html',
  styleUrls: ['./home-beta.component.scss'],
})
export class HomeBetaComponent {
  private http = inject(HttpClient);
  private files = inject(FilesService);
  private generic = inject(GenericService);
  private router = inject(Router);
  private agent = inject(MyAgentService);
  private access = inject(AccessService);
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
    () => this.businesses().find((b) => b.businessNumber === this.selected()) || this.businesses()[0]
  );
  readonly periods = Array.from({ length: 12 }, (_, i) => periodFor(new Date(), -i));
  readonly period = signal(this.periods[0]);
  readonly data = signal<Overview | null>(null);
  readonly invitationOnly = computed(() => this.canConnect() && !this.bankConnected() &&
    !this.access.canAccessModule(ModuleName.EXPENSES));
  readonly showInvitation = computed(() => !!this.business()?.businessNumber &&
    !(this.data()?.connected ?? this.bankConnected()));
  canStartSetup(): boolean {
    return this.canConnect() && this.showInvitation() && this.agent.onboardingContext() === this.owner();
  }

  startSetup(): void {
    if (!this.canStartSetup()) return;
    void this.router.navigate([ONBOARDING_PATH], {
      queryParams: { from: 'home-beta', businessNumber: this.business().businessNumber },
    });
  }

  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly filter = signal<Filter>('all');
  readonly limit = signal(20);
  readonly detail = signal<Payment | null>(null);
  readonly preview = signal<number | null>(null);
  readonly management = signal(false);
  readonly delivery = signal(false);
  readonly downloadVersion = signal('');
  readonly chosen = signal<Management | null>(null);
  readonly labels: Record<Management, string> = {
    self: 'ניהול עצמי',
    external: 'רואה חשבון חיצוני',
    undecided: 'בחירת אופן ניהול ההוצאות',
    represented: 'רואה חשבון במערכת',
  };
  readonly evidenceLabels = {
    linked: 'יש מסמך',
    paper: 'מסמך פיזי',
    missing: 'חסר מסמך',
    unknown: 'טרם שויך',
  };
  readonly filterLabels: Record<Filter, string> = {
    all: 'הכול',
    business: 'עסקיות',
    private: 'פרטיות',
    unclassified: 'טרם סווגו',
    missing: 'חסר מסמך',
    linked: 'עם מסמך',
    income: 'הכנסות',
    other: 'אחר',
  };
  readonly filters = computed(() =>
    Object.entries(this.filterLabels)
      .map(([key, label]) => ({
        key: key as Filter,
        label,
        count: filterPayments(this.data()?.rows ?? [], key as Filter).length,
      }))
      .filter((f) => f.count || f.key === 'all' || f.key === this.filter())
  );
  readonly visible = computed(() => filterPayments(this.data()?.rows ?? [], this.filter()));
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
  private reads = new Subject<void>();
  private enrolled = '';
  private writes = new Subject<{ path: string; body: object; done: () => void }>();
  private downloads = new Subject<void>();
  private context = '';
  private params() {
    return { business: this.business().businessNumber, period: this.period().key };
  }

  constructor() {
    this.reads
      .pipe(
        switchMap(() => {
          if (!this.business() || this.invitationOnly()) return EMPTY;
          const enrollment = JSON.stringify([this.owner(), this.business().businessNumber]);
          this.loading.set(true);
          this.error.set('');
          const params = this.params();
          return (this.enrolled !== enrollment ? this.http.post(this.base + 'enter', params) : of(null)).pipe(
            switchMap(() => {
              this.enrolled = enrollment;
              return this.http.get<Overview>(this.base + 'overview', { params });
            }),
            catchError(() => {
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
              if (context === this.context) this.error.set('הפעולה לא הושלמה. יש לרענן ולבדוק את הנתונים.');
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
                  : 'לא ניתן להוריד את החומר. יש לרענן את הנתונים ולנסות שוב.'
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
      const next = JSON.stringify([this.owner(), business, this.period().key, this.bankConnected(), this.invitationOnly()]);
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
          this.management.set(false);
          this.message.set('');
          this.downloadVersion.set('');
          this.select('all');
        }
        this.reads.next();
      });
    });
  }

  reload() {
    this.reads.next();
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
  review() {
    const { startDate, endDate } = this.period();
    this.router.navigate(['/report-review'], {
      queryParams: {
        businessNumber: this.business().businessNumber,
        startDate,
        endDate,
        returnTo: 'my-account',
      },
    });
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
  match() {
    this.writes.next({
      path: 'match',
      body: this.params(),
      done: () => {
        this.message.set('בדיקת ההתאמות הושלמה. התנועות עודכנו.');
      },
    });
  }
  manage() {
    this.chosen.set(null);
    this.management.set(true);
  }
  saveMode() {
    if (!this.chosen() || this.busy()) return;
    this.writes.next({
      path: 'management',
      body: { ...this.params(), mode: this.chosen() },
      done: () => this.management.set(false),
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
