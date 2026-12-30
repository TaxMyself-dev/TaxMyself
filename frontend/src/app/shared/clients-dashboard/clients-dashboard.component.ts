import { FormControl, FormGroup, Validators } from '@angular/forms';
import { AdminEmailAccount } from 'src/app/services/admin-panel.service';
import { inputsSize } from 'src/app/shared/enums';
import { IGenericTableAction } from 'src/app/components/generic-table/table-actions';
import { Component, OnInit, computed, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AdminPanelService, DriveSyncResult, ExtractedDocRow } from 'src/app/services/admin-panel.service';
import { AdminBillingService, AdminSubscription } from 'src/app/services/admin-billing.service';
import { FeezbackService, AdminAccountsAndCardsResponse, AdminPullSourceResult } from 'src/app/services/feezback.service';
import { AuthService } from 'src/app/services/auth.service';
import { ClientPanelService } from 'src/app/services/clients-panel.service';
import { catchError, EMPTY, finalize, forkJoin, map, of } from 'rxjs';
import { IColumnDataTable, IRowDataTable, ITableRowAction } from 'src/app/shared/interface';
import { FormTypes, ICellRenderer } from 'src/app/shared/enums';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ButtonColor, ButtonSize } from 'src/app/components/button/button.enum';

interface AdminSourceRow {
  sourceRecordId?: number;
  connectionRole?: 'primary' | 'spouse';
  type: 'bank' | 'card';
  paymentIdentifier: string;
  consentStatus: string;
  ownerName: string | null;
  product: string | null;
  consentId: string | null;
  resourceId: string | null;
}

@Component({
  selector: 'app-clients-dashboard',
  templateUrl: './clients-dashboard.component.html',
  styleUrls: ['./clients-dashboard.component.scss'],
  standalone: false
})
export class ClientsDashboardComponent implements OnInit {
  readonly inputsSize = inputsSize;
  emailClient = signal<{ firebaseId: string; name: string } | null>(null);
  emailLoading = signal(false);
  emailBusy = signal(false);
  emailError = signal('');
  emailAccounts = signal<AdminEmailAccount[]>([]);
  selectedEmailIds = signal<number[]>([]);
  emailMaxDate: Date | null = null;
  emailForm = new FormGroup({
    fromDate: new FormControl<Date | null>(null, Validators.required),
    toDate: new FormControl<Date | null>(null, Validators.required),
  });
  selectableEmailAccounts = computed(() => this.emailAccounts().filter(a => a.lastSyncStatus !== 'RUNNING'));

  selectAllEmailAccounts(): void {
    if (!this.emailBusy()) this.selectedEmailIds.set(this.selectableEmailAccounts().map(a => a.id));
  }

  clearEmailSelection(): void {
    if (!this.emailBusy()) this.selectedEmailIds.set([]);
  }

  toggleEmailAccount(account: AdminEmailAccount): void {
    if (this.emailBusy() || !account.connected || account.lastSyncStatus === 'RUNNING') return;
    this.selectedEmailIds.update(ids => ids.includes(account.id) ? ids.filter(id => id !== account.id) : [...ids, account.id]);
  }

  openEmailDialog(row: IRowDataTable): void {
    const client = { firebaseId: String(row['firebaseId']), name: String(row['fullName'] || row['email'] || '') };
    this.selectedEmailIds.set([]);
    this.emailClient.set(client); this.emailAccounts.set([]); this.emailError.set('');
    this.emailForm.reset(); this.emailMaxDate = null; this.emailLoading.set(true);
    this.adminPanelService.getEmailAccounts(client.firebaseId).subscribe({
      next: result => {
        if (this.emailClient() !== client) return;
        this.emailAccounts.set(result.accounts.filter(a => a.connected));
        this.emailMaxDate = new Date(`${result.maxToDate}T12:00:00`);
        this.emailForm.patchValue({ toDate: this.emailMaxDate });
        this.emailLoading.set(false);
      },
      error: () => { if (this.emailClient() === client) { this.emailLoading.set(false); this.emailError.set('לא ניתן לטעון את תיבות המייל. נסו שוב.'); } },
    });
  }

  pullEmailHistory(): void {
    if (this.emailBusy() || this.emailLoading() || !this.emailClient() || this.emailForm.invalid) return;
    const { fromDate, toDate } = this.emailForm.getRawValue();
    const ids = [...new Set(this.selectedEmailIds())];
    if (!ids.length || ids.some(id => !this.selectableEmailAccounts().some(a => a.id === id))) return;
    if (!(fromDate instanceof Date) || !(toDate instanceof Date) || !Number.isFinite(fromDate.getTime()) || !Number.isFinite(toDate.getTime()) || fromDate > toDate || toDate > this.emailMaxDate) {
      this.emailError.set('יש לבחור טווח תאריכים תקין שאינו בעתיד.'); return;
    }
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    this.emailBusy.set(true); this.emailError.set('');
    const client = this.emailClient();
    forkJoin(ids.map(id => this.adminPanelService.importEmailHistory(client.firebaseId, id, iso(fromDate), iso(toDate)).pipe(
      map(() => ({ id, started: true })),
      catchError(() => of({ id, started: false })),
    ))).pipe(finalize(() => this.emailBusy.set(false))).subscribe(results => {
      const started = results.filter(result => result.started);
      const failed = results.filter(result => !result.started);
      if (started.length) this.messageService.add({ severity: 'success', summary: 'משיכת מסמכים', detail: `המשיכה התחילה מ־${started.length} תיבות ותמשיך ברקע.` });
      this.selectedEmailIds.set(failed.map(result => result.id));
      if (failed.length) this.emailError.set(`לא ניתן להתחיל משיכה מ־${failed.length} תיבות. התיבות שנכשלו נשארו מסומנות לניסיון חוזר.`);
      else this.emailClient.set(null);
    });
  }

  isLoading = signal<boolean>(false);
  isClearingCache = signal<boolean>(false);
  users: any[] = [];
  filteredUsers: any[] = [];
  visibleFeezbackDialog = signal<boolean>(false);
  selectedClient = signal<{ firebaseId: string; name: string } | null>(null);
  bankingClient = signal<{ firebaseId: string; name: string } | null>(null);
  bankingBusy = signal(false);

  // Admin: live accounts/cards diagnostic dialog
  accountsDialogVisible = signal<boolean>(false);
  accountsDialogLoading = signal<boolean>(false);
  accountsDialogClientName = signal<string>('');
  accountsDialogData = signal<AdminAccountsAndCardsResponse | null>(null);
  accountsDialogClientFirebaseId = signal<string>('');
  refreshingSourcesFor = signal<string | null>(null);
  refreshingSourcesName = signal<string>('');

  // Per-source pull (admin "הצגת חשבונות" dialog): which source is in-flight,
  // and the last result keyed by `${type}_${paymentIdentifier}`.
  pullingSourceKey = signal<string | null>(null);
  pullResultByKey = signal<Record<string, AdminPullSourceResult>>({});

  // Drive OCR sync dialog state
  driveDialogVisible = signal<boolean>(false);
  driveDialogLoading = signal<boolean>(false);
  driveDialogClient = signal<{ index: number; name: string } | null>(null);
  driveDialogYear = signal<number>(new Date().getFullYear());
  driveDialogMonth = signal<number>(new Date().getMonth() + 1);
  driveDialogBusinessNumber = signal<string>('');
  driveSyncSummary = signal<DriveSyncResult | null>(null);
  driveExtractedDocs = signal<ExtractedDocRow[]>([]);

  readonly driveYearOptions = [
    new Date().getFullYear(),
    new Date().getFullYear() - 1,
  ];
  readonly driveMonthOptions = Array.from({ length: 12 }, (_, i) => i + 1);

  readonly ButtonColor = ButtonColor;
  readonly ButtonSize = ButtonSize;

  sourceKey(src: AdminSourceRow): string {
    return src.sourceRecordId ? String(src.sourceRecordId) : `${src.type}_${src.connectionRole}_${src.resourceId}_${src.paymentIdentifier}`;
  }

  /**
   * Mirror of the backend's deriveSourceName: ILS → no suffix; non-ILS gets a
   * symbol ($, €, £, ¥) or `-CODE` fallback. Keeps the displayed paymentIdentifier
   * identical to what the backend writes to source.sourceName.
   */
  private static readonly CURRENCY_SYMBOLS: Record<string, string> = {
    USD: '$', EUR: '€', GBP: '£', JPY: '¥',
  };

  private deriveSourceName(rawId: string, currency: string | null | undefined): string {
    if (!rawId) return rawId;
    const c = (currency ?? 'ILS').toUpperCase();
    if (c === 'ILS') return rawId;
    const symbol = ClientsDashboardComponent.CURRENCY_SYMBOLS[c];
    return symbol ? `${rawId}${symbol}` : `${rawId}-${c}`;
  }

  /** Compact per-source rows derived from the live Feezback response. */
  accountsDialogSources = computed<AdminSourceRow[]>(() => {
    const data = this.accountsDialogData();
    if (!data) return [];
    const rows: AdminSourceRow[] = [];
    const banks = data.accounts?.accounts ?? [];
    for (const acc of banks) {
      const iban: string | undefined = acc?.iban;
      const rawId = iban?.trim().slice(-7);
      if (!rawId) continue;
      rows.push({
        type: 'bank', sourceRecordId: acc.sourceRecordId, connectionRole: acc.connectionRole,
        paymentIdentifier: this.deriveSourceName(rawId, acc?.currency),
        consentStatus: acc?.consentStatus ?? '—',
        ownerName: acc?.ownerName ?? acc?.name ?? null,
        product: acc?.product ?? null,
        consentId: acc?.consentId ?? acc?.relatedConsents?.[0]?.resourceId ?? null,
        resourceId: acc?.resourceId ?? null,
      });
    }
    const cards = data.cards?.cards ?? [];
    for (const card of cards) {
      const maskedPan: string | undefined = card?.maskedPan;
      const rawId = typeof maskedPan === 'string' ? maskedPan.match(/(\d{4})$/)?.[1] : undefined;
      if (!rawId) continue;
      rows.push({
        type: 'card', sourceRecordId: card.sourceRecordId, connectionRole: card.connectionRole,
        paymentIdentifier: this.deriveSourceName(rawId, card?.currency),
        consentStatus: card?.consentStatus ?? '—',
        ownerName: card?.ownerName ?? card?.name ?? null,
        product: card?.product ?? null,
        consentId: card?.consentId ?? card?.relatedConsents?.[0]?.resourceId ?? null,
        resourceId: card?.resourceId ?? null,
      });
    }
    return rows;
  });

  consentStatusColor(status: string): string {
    return status === 'valid' ? 'var(--night-good, #16a34a)' : 'var(--night-red, #dc2626)';
  }

  columnsTitle: IColumnDataTable<any, any>[] = [
    { name: 'fullName', value: 'שם מלא', type: FormTypes.TEXT },
    { name: 'email', value: 'אימייל', type: FormTypes.TEXT },
    { name: 'phone', value: 'טלפון', type: FormTypes.TEXT },
    { name: 'hasOpenBanking', value: 'בנקאות פתוחה', cellRenderer: ICellRenderer.CHECKBOX },
    { name: 'payStatus', value: 'סטטוס תשלום', type: FormTypes.TEXT },
    { name: 'generalDocumentsCount', value: 'מסמכים (כללי)', type: FormTypes.NUMBER },
    { name: 'createdAt', value: 'תאריך רישום', type: FormTypes.DATE },
    { name: 'subscriptionEndDate', value: 'תאריך סיום מנוי', type: FormTypes.DATE },
  ];

  fileActions: IGenericTableAction[] = [
    {
      name: 'manageOpenBanking', desktopDisplay: 'icon', icon: 'pi pi-link',
      title: 'ניהול הרשאות וניתוק מבנקאות פתוחה',
      action: (_event: any, row: IRowDataTable) => this.bankingClient.set({
        firebaseId: row['firebaseId'] as string, name: row['fullName'] as string,
      }),
    },
    {
      name: 'enterAsUser',
      desktopDisplay: 'icon',
      icon: 'pi pi-sign-in',
      title: 'כניסה כמשתמש',
      action: (event: any, row: IRowDataTable) => {
        this.confirmEnterAsUser(row);
      }
    },
    {
      name: 'feezback',
      desktopDisplay: 'icon',
      icon: 'pi pi-cloud-download',
      title: 'טען תנועות מ-Feezback',
      action: (event: any, row: IRowDataTable) => {
        this.openFeezbackDialog(row);
      }
    },
    {
      name: 'getAccounts',
      desktopDisplay: 'icon',
      icon: 'pi pi-list',
      title: 'הצגת חשבונות וכרטיסים',
      action: (event: any, row: IRowDataTable) => {
        this.openClientAccountsDialog(row);
      }
    },
    {
      name: 'refreshSources',
      desktopDisplay: 'icon',
      icon: 'pi pi-refresh',
      title: 'רענון מקורות',
      // No isLoading getter — feedback is shown in a modal dialog (driven by
      // refreshingSourcesFor) instead of a button spinner. The dialog's mask
      // also blocks duplicate clicks.
      action: (event: any, row: IRowDataTable) => {
        this.confirmRefreshSources(row);
      }
    },
    {
      name: 'clearCache',
      desktopDisplay: 'icon',
      icon: 'pi pi-trash',
      title: 'מחק מטמון תנועות',
      isLoading: () => this.isClearingCache(),
      action: (event: any, row: IRowDataTable) => {
        this.confirmClearCache(row);
      }
    },
    {
      name: 'pullEmailDocs', desktopDisplay: 'icon', icon: 'pi pi-envelope', title: 'משוך מסמכים מהמייל',
      action: (_event: any, row: IRowDataTable) => this.openEmailDialog(row),
    },
    {
      name: 'pullDriveDocs',
      desktopDisplay: 'icon',
      icon: 'pi pi-google',
      title: 'משוך מסמכים מ-Drive',
      action: (event: any, row: IRowDataTable) => {
        this.openDriveDataDialog(row);
      }
    }
  ];

  searchTerm: string = '';

  constructor(
    private adminPanelService: AdminPanelService,
    private adminBillingService: AdminBillingService,
    private confirmationService: ConfirmationService,
    private messageService: MessageService,
    private feezbackService: FeezbackService,
    private authService: AuthService,
    private clientPanelService: ClientPanelService,
    private router: Router,
  ) {}

  ngOnInit() {
    this.loadUsers();
  }

  loadUsers() {
    this.isLoading.set(true);
    forkJoin({
      users: this.adminPanelService.getAllUsers(),
      subscriptions: this.adminBillingService.getSubscriptions(),
    })
      .pipe(
        catchError(err => {
          console.error('Error loading users:', err);
          return EMPTY;
        }),
        finalize(() => this.isLoading.set(false))
      )
      .subscribe(({ users, subscriptions }) => {
        const subscriptionByFirebaseId = new Map<string, AdminSubscription>(
          subscriptions.map(s => [s.firebaseId, s]),
        );

        this.users = users.map((user: any) => {
          const subscription = subscriptionByFirebaseId.get(user.firebaseId) ?? null;
          const mappedUser: any = {
            ...user,
            fullName: `${user.fName || ''} ${user.lName || ''}`.trim(),
            payStatus: this.getSubscriptionStatusLabel(subscription?.status),
            generalDocumentsCount:
              user.generalDocumentsCount != null ? Number(user.generalDocumentsCount) : 0,
          };

          // Ensure dates are properly formatted
          if (user.createdAt) {
            mappedUser.createdAt = new Date(user.createdAt);
          }
          const subscriptionEndDate = this.resolveSubscriptionEndDate(subscription);
          mappedUser.subscriptionEndDate = subscriptionEndDate ? new Date(subscriptionEndDate) : null;

          return mappedUser;
        });
        this.filteredUsers = [...this.users];
      });
  }

  /**
   * Maps a Subscription.status to the same Hebrew labels the dashboard's stat
   * cards filter on. A missing status means no Subscription row was found for
   * this user at all — that is NOT the same thing as "payment required" (a
   * real billing state) and must not be folded into that bucket, or the
   * dashboard's counters silently diverge from the Admin Billing subscriptions
   * table (which only ever lists users that DO have a Subscription row).
   */
  getSubscriptionStatusLabel(status: string | undefined): string {
    const statusMap: { [key: string]: string } = {
      'TRIAL': 'ניסיון',
      'ACTIVE': 'שולם',
      'TRIAL_EXPIRED': 'נדרש תשלום',
      'PAST_DUE': 'נדרש תשלום',
      'CANCELED': 'נדרש תשלום',
    };
    if (!status) return 'ללא מנוי';
    return statusMap[status] ?? status;
  }

  /** During trial, the relevant "end date" is trialEnd; otherwise the current paid period's end. */
  private resolveSubscriptionEndDate(subscription: AdminSubscription | null): string | null {
    if (!subscription) return null;
    if (subscription.status === 'TRIAL' || subscription.status === 'TRIAL_EXPIRED') {
      return subscription.trialEnd;
    }
    return subscription.currentPeriodEnd ?? subscription.nextBillingDate ?? null;
  }

  onSearch(event: any) {
    this.searchTerm = event.target.value || '';
    if (!this.searchTerm) {
      this.filteredUsers = [...this.users];
      return;
    }

    const term = this.searchTerm.toLowerCase();
    this.filteredUsers = this.users.filter(user =>
      user.fullName?.toLowerCase().includes(term) ||
      user.email?.toLowerCase().includes(term) ||
      user.phone?.includes(term)
    );
  }

  getTotalUsers(): number {
    return this.users?.length || 0;
  }

  getUsersByStatus(status: string): number {
    if (!this.users || this.users.length === 0) {
      return 0;
    }
    return this.users.filter(u => u.payStatus === status).length;
  }

  getOpenBankingUsersCount(): number {
    if (!this.users || this.users.length === 0) {
      return 0;
    }
    return this.users.filter(u => u.hasOpenBanking).length;
  }

  /**
   * Admin "enter as user": same mechanism accountants use to act on behalf of
   * clients (ClientPanelService.setSelectedClient → auth interceptor adds
   * x-client-user-id to every backend call → backend's FirebaseAuthGuard lets
   * ADMIN callers impersonate any firebaseId with no delegation record needed).
   * The top-nav banner and exit-to-admin-panel flow in app.component already
   * handle the rest once selectedClientId is set.
   */
  confirmEnterAsUser(row: IRowDataTable): void {
    const firebaseId = row['firebaseId'] as string;
    const name = (row['fullName'] as string) || `${row['fName'] || ''} ${row['lName'] || ''}`.trim();
    this.confirmationService.confirm({
      message: `להיכנס לחשבון של "${name}" ולצפות בהנהלת החשבונות והדוחות שלו?`,
      header: 'כניסה כמשתמש',
      icon: 'pi pi-sign-in',
      acceptLabel: 'כניסה',
      rejectLabel: 'ביטול',
      accept: () => this.enterAsUser(firebaseId, name),
    });
  }

  private enterAsUser(firebaseId: string, name: string): void {
    // Call before enabling x-client-user-id so the backend still sees the real
    // admin as the actor. The endpoint is conditional: completed caches are not
    // refreshed merely because an admin opened the account.
    this.adminPanelService.syncUserIfEmpty(firebaseId)
      .pipe(
        catchError(err => {
          console.error('Unable to start empty-cache sync before view-as:', err);
          this.messageService.add({
            severity: 'warn',
            summary: 'סנכרון לא הותחל',
            detail: 'נכנסים לחשבון, אך ייתכן שנתוני הבנק טרם נטענו.',
            life: 6000,
            key: 'br',
          });
          return of({ status: 'not_needed' as const });
        }),
      )
      .subscribe(({ status }) => {
        if (status === 'started' || status === 'already_running') {
          // Tell MyAccount to wait for the running/recently-finished transition
          // instead of accepting a stale terminal response during navigation.
          sessionStorage.setItem('tm.freshLoginSync', 'true');
        }

        this.clientPanelService.setSelectedClient(firebaseId, name);
        // Await the view-as user data fetch BEFORE navigating, otherwise /my-account
        // reads userData in its ngOnInit before AuthService's viewAsUserData is
        // populated and briefly renders with the admin's own data.
        this.authService.loadViewAsUserData().subscribe(() => {
          this.router.navigate(['/my-account']);
        });
      });
  }

  openFeezbackDialog(row: IRowDataTable): void {
    this.selectedClient.set({
      firebaseId: row['firebaseId'] as string,
      name: row['fullName'] as string || `${row['fName'] || ''} ${row['lName'] || ''}`.trim()
    });
    this.visibleFeezbackDialog.set(true);
  }

  confirmClearCache(row: IRowDataTable): void {
    const firebaseId = row['firebaseId'] as string;
    const name = (row['fullName'] as string) || `${row['fName'] || ''} ${row['lName'] || ''}`.trim();
    this.confirmationService.confirm({
      message: `האם אתה בטוח שברצונך למחוק את מטמון התנועות של ${name}? הסינכרון יתחיל מחדש בכניסה הבאה.`,
      header: 'מחיקת מטמון תנועות',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'כן, מחק',
      rejectLabel: 'ביטול',
      accept: () => {
        this.isClearingCache.set(true);
        this.adminPanelService.clearUserCache(firebaseId)
          .pipe(
            finalize(() => this.isClearingCache.set(false)),
            catchError(err => {
              console.error('Error clearing cache:', err);
              this.messageService.add({
                severity: 'error',
                summary: 'שגיאה',
                detail: `לא הצלחנו למחוק את המטמון של ${name}. אנא נסה שוב.`,
                life: 5000,
                key: 'br'
              });
              return EMPTY;
            })
          )
          .subscribe(() => {
            this.messageService.add({
              severity: 'success',
              summary: 'הצלחה',
              detail: `המטמון של ${name} נמחק בהצלחה. הסינכרון יתחיל מחדש בכניסה הבאה.`,
              life: 5000,
              key: 'br'
            });
          });
      },
    });
  }

  closeFeezbackDialog(event?: { visible: boolean }): void {
    if (event && !event.visible) {
      this.visibleFeezbackDialog.set(false);
      this.selectedClient.set(null);
    } else {
      this.visibleFeezbackDialog.set(false);
      this.selectedClient.set(null);
    }
  }

  openClientAccountsDialog(row: IRowDataTable): void {
    const firebaseId = row['firebaseId'] as string;
    const name = (row['fullName'] as string) || `${row['fName'] || ''} ${row['lName'] || ''}`.trim();
    this.confirmationService.confirm({
      message: `להציג את החשבונות והכרטיסים של "${name}" מ-Feezback?`,
      header: 'אישור הצגת חשבונות',
      icon: 'pi pi-list',
      acceptLabel: 'הצג',
      rejectLabel: 'ביטול',
      accept: () => this.runGetAccountsAndCards(firebaseId, name),
    });
  }

  private runGetAccountsAndCards(firebaseId: string, name: string): void {
    this.accountsDialogClientName.set(name || firebaseId);
    this.accountsDialogClientFirebaseId.set(firebaseId);
    this.accountsDialogData.set(null);
    this.pullResultByKey.set({});
    this.pullingSourceKey.set(null);
    this.accountsDialogLoading.set(true);
    this.accountsDialogVisible.set(true);
    this.feezbackService.adminGetAccountsAndCards(firebaseId).subscribe({
      next: (data) => {
        this.accountsDialogData.set(data);
        this.accountsDialogLoading.set(false);
      },
      error: (err) => {
        this.accountsDialogLoading.set(false);
        this.accountsDialogVisible.set(false);
        const detail = err?.error?.message ?? err?.message ?? 'טעינת חשבונות וכרטיסים נכשלה';
        this.messageService.add({
          severity: 'error',
          summary: 'שגיאה',
          detail,
          life: 4000,
          key: 'br',
        });
      },
    });
  }

  /**
   * Honors p-dialog's two-way visibility — fires when the user clicks X, presses
   * Esc, or clicks the modal mask. We treat any visible=false as a close request.
   */
  onAccountsDialogVisibleChange(visible: boolean): void {
    if (!visible) this.closeClientAccountsDialog();
  }

  closeClientAccountsDialog(): void {
    this.accountsDialogVisible.set(false);
    this.accountsDialogData.set(null);
    this.pullResultByKey.set({});
    this.pullingSourceKey.set(null);
  }

  /**
   * Pull transactions for one specific account/card of the client whose
   * accounts dialog is open. The permanent source ID selects the provider identity;
   * undiscovered sources can be registered using the explicit refresh action.
   */
  onPullSource(src: AdminSourceRow): void {
    const firebaseId = this.accountsDialogClientFirebaseId();
    if (!firebaseId || this.pullingSourceKey()) return;
    const key = this.sourceKey(src);
    this.pullingSourceKey.set(key);

    this.feezbackService.adminPullSource(firebaseId, src.type, src.paymentIdentifier, src.sourceRecordId)
      .pipe(
        catchError(err => {
          const error = err?.error?.message ?? err?.message ?? 'משיכת התנועות נכשלה';
          this.pullResultByKey.update(m => ({ ...m, [key]: { type: src.type, sourceId: src.paymentIdentifier, status: 'failed', transactionCount: 0, error } }));
          this.messageService.add({ severity: 'error', summary: 'שגיאה', detail: `${src.paymentIdentifier}: ${error}`, life: 5000, key: 'br' });
          return EMPTY;
        }),
        finalize(() => this.pullingSourceKey.set(null)),
      )
      .subscribe(result => {
        this.pullResultByKey.update(m => ({ ...m, [key]: result }));
        if (result.status === 'success') {
          this.messageService.add({ severity: 'success', summary: 'הצלחה', detail: `${src.paymentIdentifier}: נמשכו ${result.transactionCount} תנועות`, life: 4000, key: 'br' });
        } else if (result.status === 'skipped_direct') {
          // Direct/Debit card — intentionally not pulled (bank feed covers it).
          this.messageService.add({ severity: 'info', summary: 'כרטיס דיירקט', detail: `${src.paymentIdentifier}: יש למשוך מחדש את עסקאות כרטיס הדיירקט`, life: 6000, key: 'br' });
        } else {
          this.messageService.add({ severity: 'warn', summary: 'משיכה נכשלה', detail: `${src.paymentIdentifier}: ${result.error ?? 'שגיאה לא ידועה'}`, life: 6000, key: 'br' });
        }
      });
  }

  /**
   * Strips the heavy raw Feezback payload from a pull result so the inline
   * summary <pre> stays compact (status / count / ids). The full raw JSON gets
   * its own collapsible "הצג JSON תנועות מלא" block below it.
   */
  pullSummary(res: AdminPullSourceResult): Partial<AdminPullSourceResult> {
    const { rawTransactionsResponse, ...summary } = res;
    return summary;
  }

  /**
   * Copies any JSON value to the clipboard as pretty-printed text
   * (JSON.stringify(value, null, 2)) so an admin can paste the exact Feezback
   * response into an email or support ticket. Works for arbitrarily large
   * payloads via the async Clipboard API.
   */
  async copyJson(value: unknown): Promise<void> {
    try {
      const text = JSON.stringify(value, null, 2);
      await navigator.clipboard.writeText(text);
      this.messageService.add({ severity: 'success', summary: 'הצלחה', detail: 'JSON הועתק ללוח', life: 3000, key: 'br' });
    } catch (err) {
      console.error('Failed to copy JSON to clipboard:', err);
      this.messageService.add({ severity: 'error', summary: 'שגיאה', detail: 'העתקת ה-JSON נכשלה', life: 4000, key: 'br' });
    }
  }

  confirmRefreshSources(row: IRowDataTable): void {
    const firebaseId = row['firebaseId'] as string;
    const name = (row['fullName'] as string) || `${row['fName'] || ''} ${row['lName'] || ''}`.trim();
    this.confirmationService.confirm({
      message: `להריץ רענון מקורות (refreshUserSources) עבור "${name}"? תתבצע קריאה ל-Feezback.`,
      header: 'אישור רענון מקורות',
      icon: 'pi pi-refresh',
      acceptLabel: 'רענן',
      rejectLabel: 'ביטול',
      accept: () => this.runRefreshSources(firebaseId, name),
    });
  }

  // ------------------------------------------------------------
  // Drive OCR sync dialog
  // ------------------------------------------------------------

  openDriveDataDialog(row: IRowDataTable): void {
    const index = Number(row['index']);
    if (!Number.isFinite(index) || index <= 0) {
      this.messageService.add({
        severity: 'error',
        summary: 'שגיאה',
        detail: 'מזהה משתמש לא תקין',
        life: 4000,
        key: 'br',
      });
      return;
    }
    const name = (row['fullName'] as string) || `${row['fName'] || ''} ${row['lName'] || ''}`.trim();
    this.driveDialogClient.set({ index, name });
    this.driveDialogYear.set(new Date().getFullYear());
    this.driveDialogMonth.set(new Date().getMonth() + 1);
    this.driveDialogBusinessNumber.set('');
    this.driveSyncSummary.set(null);
    this.driveExtractedDocs.set([]);
    this.driveDialogVisible.set(true);
  }

  onDriveDialogVisibleChange(visible: boolean): void {
    if (!visible) this.closeDriveDataDialog();
  }

  closeDriveDataDialog(): void {
    this.driveDialogVisible.set(false);
    this.driveDialogClient.set(null);
    this.driveSyncSummary.set(null);
    this.driveExtractedDocs.set([]);
  }

  private formatYearMonth(year: number, month: number): string {
    return `${year}-${String(month).padStart(2, '0')}`;
  }

  onSubmitDriveSync(): void {
    const client = this.driveDialogClient();
    if (!client || this.driveDialogLoading()) return;
    const businessNumber = this.driveDialogBusinessNumber().trim();
    if (!businessNumber) {
      this.messageService.add({
        severity: 'warn', summary: 'מס׳ עוסק חסר', detail: 'יש להזין מספר עוסק', life: 4000, key: 'br',
      });
      return;
    }
    const yearMonth = this.formatYearMonth(this.driveDialogYear(), this.driveDialogMonth());

    this.driveDialogLoading.set(true);
    this.driveSyncSummary.set(null);
    this.driveExtractedDocs.set([]);

    // Run sync first, then fetch the full month list. Sync is idempotent, so
    // listing afterwards gives us "everything ever extracted for this month".
    this.adminPanelService.syncUserDriveMonth(client.index, businessNumber, yearMonth)
      .pipe(
        catchError(err => {
          const detail = err?.error?.message ?? err?.message ?? 'סינכרון נכשל';
          this.messageService.add({
            severity: 'error', summary: 'שגיאה', detail, life: 5000, key: 'br',
          });
          this.driveDialogLoading.set(false);
          return EMPTY;
        }),
      )
      .subscribe(summary => {
        this.driveSyncSummary.set(summary);
        this.adminPanelService.getUserExtractedDocs(client.index, businessNumber, yearMonth)
          .pipe(
            catchError(err => {
              const detail = err?.error?.message ?? err?.message ?? 'טעינת המסמכים נכשלה';
              this.messageService.add({
                severity: 'error', summary: 'שגיאה', detail, life: 5000, key: 'br',
              });
              return EMPTY;
            }),
            finalize(() => this.driveDialogLoading.set(false)),
          )
          .subscribe(rows => this.driveExtractedDocs.set(rows));
      });
  }

  driveStatusColor(status: string): string {
    if (status === 'processed') return 'var(--night-good, #16a34a)';
    if (status === 'error') return 'var(--night-red, #dc2626)';
    return 'var(--night-muted, #6b7280)';
  }

  driveStatusLabel(status: string): string {
    if (status === 'processed') return 'הצליח';
    if (status === 'error') return 'נכשל';
    return 'ממתין';
  }

  private runRefreshSources(firebaseId: string, name: string): void {
    if (this.refreshingSourcesFor() === firebaseId) return;
    this.refreshingSourcesFor.set(firebaseId);
    this.refreshingSourcesName.set(name);
    this.feezbackService.adminRefreshUserSources(firebaseId)
      .pipe(
        finalize(() => {
          this.refreshingSourcesFor.set(null);
          this.refreshingSourcesName.set('');
        }),
        catchError(err => {
          const detail = err?.error?.message ?? err?.message ?? `רענון המקורות של ${name} נכשל`;
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail,
            life: 4000,
            key: 'br',
          });
          return EMPTY;
        }),
      )
      .subscribe(() => {
        this.messageService.add({
          severity: 'success',
          summary: 'הצלחה',
          detail: `מקורות של ${name} רוענו בהצלחה`,
          life: 3000,
          key: 'br',
        });
      });
  }
}

