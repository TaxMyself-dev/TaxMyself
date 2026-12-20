import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { environment } from 'src/environments/environment';
import { LoadingController } from '@ionic/angular';
import { Observable } from 'rxjs';


@Injectable({
  providedIn: 'root'
})
export class AdminPanelService {

  token: string;

  constructor(private http: HttpClient, private loader: LoadingController) { 
    this.token = localStorage.getItem('token');
  }

  getEmailAccounts(firebaseId: string): Observable<AdminEmailAccounts> {
    return this.http.get<AdminEmailAccounts>(`${environment.apiUrl}integrations/admin/users/${encodeURIComponent(firebaseId)}/email-accounts`);
  }

  importEmailHistory(firebaseId: string, integrationId: number, fromDate: string, toDate: string): Observable<{ started: boolean }> {
    return this.http.post<{ started: boolean }>(`${environment.apiUrl}integrations/admin/users/${encodeURIComponent(firebaseId)}/email-import`, { integrationId, fromDate, toDate });
  }

  getAllUsers(): Observable<any> {
    const url = `${environment.apiUrl}auth/all-users`;
    return this.http.get<any>(url);
  }

  /**
   * Admin-only planning reads for a represented client.  The explicit header
   * keeps the admin panel in its own identity context instead of switching the
   * whole application into "view as client" mode.
   */
  getUserBusinesses(firebaseId: string): Observable<AdminTaxBusiness[]> {
    return this.http.get<AdminTaxBusiness[]>(
      `${environment.apiUrl}business/get-businesses`,
      { headers: this.clientHeaders(firebaseId) },
    );
  }

  getUserPnl(
    firebaseId: string,
    businessNumber: string,
    startDate: string,
    endDate: string,
  ): Observable<AdminTaxPnl> {
    const params = new HttpParams()
      .set('startDate', startDate)
      .set('endDate', endDate)
      .set('businessNumber', businessNumber);

    return this.http.get<AdminTaxPnl>(
      `${environment.apiUrl}reports/pnl-report-journal`,
      { headers: this.clientHeaders(firebaseId), params },
    );
  }

  getUserAdvanceTaxReport(
    firebaseId: string,
    businessNumber: string,
    startDate: string,
    endDate: string,
  ): Observable<AdminTaxAdvanceReport> {
    const params = new HttpParams()
      .set('startDate', startDate)
      .set('endDate', endDate)
      .set('businessNumber', businessNumber);

    return this.http.get<AdminTaxAdvanceReport>(
      `${environment.apiUrl}reports/advance-income-tax-report`,
      { headers: this.clientHeaders(firebaseId), params },
    );
  }

  private clientHeaders(firebaseId: string): HttpHeaders {
    return new HttpHeaders({
      'x-client-user-id': firebaseId,
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache',
    });
  }

  fetchFeezbackTransactions(
    firebaseId: string,
    startDate: string,
    endDate: string,
    selectedSources: AdminFeezbackSourceSelection[],
    persistTransactions = true,
  ): Observable<AdminFeezbackDateRangePullResult> {
    const url = `${environment.apiUrl}feezback/admin-user-transactions`;
    return this.http.post<AdminFeezbackDateRangePullResult>(url, {
      firebaseId,
      dateFrom: startDate,
      dateTo: endDate,
      bookingStatus: 'booked',
      selectedSources,
      persistTransactions,
    });
  }

  getFeezbackSources(firebaseId: string): Observable<AdminFeezbackSourcesResponse> {
    return this.http.get<AdminFeezbackSourcesResponse>(
      `${environment.apiUrl}feezback/admin/accounts/${firebaseId}`,
    );
  }

  clearUserCache(firebaseId: string): Observable<any> {
    const url = `${environment.apiUrl}transactions/admin/clear-cache/${firebaseId}`;
    return this.http.delete<any>(url);
  }

  syncUserIfEmpty(firebaseId: string): Observable<{
    status: 'started' | 'already_running' | 'not_needed';
  }> {
    const url = `${environment.apiUrl}transactions/admin/sync-if-empty/${firebaseId}`;
    return this.http.post<{ status: 'started' | 'already_running' | 'not_needed' }>(url, {});
  }

  // ----- Drive OCR sync (admin) -----

  syncUserDriveMonth(userIndex: number, businessNumber: string, yearMonth: string): Observable<DriveSyncResult> {
    const url = `${environment.apiUrl}documents/sync/${userIndex}/${businessNumber}/${yearMonth}`;
    return this.http.post<DriveSyncResult>(url, {});
  }

  getUserExtractedDocs(userIndex: number, businessNumber: string, yearMonth: string): Observable<ExtractedDocRow[]> {
    const url = `${environment.apiUrl}documents/${userIndex}/${businessNumber}/${yearMonth}`;
    return this.http.get<ExtractedDocRow[]>(url);
  }

  // ----- Demo data -----

  listDemoProfiles(): Observable<DemoProfileListItem[]> {
    return this.http.get<DemoProfileListItem[]>(`${environment.apiUrl}demo-data/profiles`);
  }

  seedDemoProfile(id: string): Observable<DemoSeedResult> {
    return this.http.post<DemoSeedResult>(
      `${environment.apiUrl}demo-data/profiles/${id}/seed`,
      {},
    );
  }

  openOnboardingDemo(id: string): Observable<{ token: string }> {
    return this.http.post<{ token: string }>(
      environment.apiUrl + 'demo-data/profiles/' + encodeURIComponent(id) + '/onboarding-login',
      {},
    );
  }

  resetDemoProfile(id: string): Observable<DemoResetResult> {
    return this.http.post<DemoResetResult>(
      `${environment.apiUrl}demo-data/profiles/${id}/reset`,
      {},
    );
  }

  /**
   * Admin-only. Puts a demo profile into the pre-Direct-card-fix state: the
   * card isn't recognised as Direct, its feed was imported, and the scenario
   * purchases show up twice on the Transactions page. Seeds the demo user
   * first if needed. Rebuilds the demo user's transaction cache.
   *
   * Only offered for profiles with `supportsDirectCardScenario === true`;
   * the backend 404s anything else.
   */
  seedDemoLegacyDuplicates(id: string): Observable<DemoScenarioResult> {
    return this.http.post<DemoScenarioResult>(
      `${environment.apiUrl}demo-data/profiles/${id}/legacy-duplicate-state`,
      {},
    );
  }

  /**
   * Admin-only. Applies the Direct-card behaviour to a demo profile (card
   * flagged Direct + `skipped_direct`) and re-syncs its cache from the bank
   * feed only, so the card-feed duplicates disappear. Rebuilds the demo
   * user's transaction cache.
   */
  applyDemoDirectCardFix(id: string): Observable<DemoScenarioResult> {
    return this.http.post<DemoScenarioResult>(
      `${environment.apiUrl}demo-data/profiles/${id}/apply-direct-card-fix`,
      {},
    );
  }

  applyDemoBillingScenario(
    id: string,
    state: BillingQaScenarioState,
  ): Observable<DemoBillingQaScenarioResult> {
    return this.http.post<DemoBillingQaScenarioResult>(
      `${environment.apiUrl}demo-data/profiles/${id}/billing-scenario/${state}`,
      {},
    );
  }

  /**
   * In-app reset for the signed-in demo user. Backs the "אפס נתוני בדיקה"
   * button on the dashboard — wipes Drive files + OCR/expense/transaction
   * derived rows and re-uploads the canned sample PDFs in one shot. The
   * backend gates this on the profile's explicit self-reset capability;
   * the frontend mirrors that with `userData.canSelfResetDemoData`.
   */
  resetDemoTestData(): Observable<DemoTestResetResult> {
    return this.http.post<DemoTestResetResult>(
      `${environment.apiUrl}demo-data/test-reset`,
      {},
    );
  }
}

export interface AdminTaxBusiness {
  id?: number;
  businessName: string | null;
  businessNumber: string | null;
  businessType: string | null;
  nationalInsRequired: boolean | null;
  advanceTaxPercent: number | null;
}

export interface AdminTaxPnl {
  businessOwnerName?: string;
  businessName?: string;
  businessNumber?: string;
  income: number;
  expenses: Array<{ sectionName: string; total: number }>;
  netProfitBeforeTax: number;
}

export interface AdminTaxAdvanceReport {
  businessType: string;
  totalIncome: number;
  advanceTaxPercent: number;
  totalAdvanceTax: number;
  taxWithholdingAtSource: number;
  totalToPay: number;
}

export interface AdminFeezbackDateRangePullResult {
  diagnosticId: string;
  persistenceMode: 'persist' | 'diagnostic';
  status: 'success' | 'partial' | 'failed';
  request: {
    sentAt: string;
    provider: 'Feezback';
    sub: string;
    userIdentifier: string;
    bookingStatus: string;
    dateFrom: string;
    dateTo: string;
    httpCalls: Array<{
      sentAt: string;
      receivedAt?: string;
      durationMs?: number;
      status?: number;
      method: 'GET' | 'POST';
      url: string;
      attempt: number;
      maxAttempts: number;
      curl: string;
    }>;
    requests: Array<{
      method: 'GET';
      apiVersion: 'v2';
      operation: 'bank-transactions' | 'card-transactions';
      scope: string;
      query: { bookingStatus: string; dateFrom: string; dateTo: string };
    }>;
  };
  response: {
    receivedAt: string;
    durationMs: number;
    bank: any | null;
    card: any | null;
    errors: Array<Record<string, unknown>>;
  };
  sourceResults: AdminFeezbackSourcePullResult[];
  totalTransactions: number;
  normalizedTransactions: AdminFeezbackNormalizedTransaction[];
  suspectedDuplicates: AdminFeezbackSuspectedDuplicate[];
  databaseSaveResult: { saved: number; skipped: number } | null;
  databaseSaveError?: string;
}

export interface AdminFeezbackSourceSelection {
  type: 'bank' | 'card';
  resourceId: string;
}

export interface AdminFeezbackSourcePullResult extends AdminFeezbackSourceSelection {
  sub: string;
  sourceId: string;
  displayName: string;
  consentId: string | null;
  status: 'success' | 'failed' | 'skipped_direct';
  apiVersion: 'v2';
  transactionCount: number;
  httpCalls: AdminFeezbackDateRangePullResult['request']['httpCalls'];
  extractedTransactions: unknown[];
  normalizedTransactions: AdminFeezbackNormalizedTransaction[];
  response: unknown;
  error: unknown;
}

export interface AdminFeezbackNormalizedTransaction {
  externalTransactionId: string;
  merchantName: string;
  amount: number;
  currency: string | null;
  transactionDate: string;
  paymentDate: string | null;
  paymentIdentifier: string | null;
  billId: number | null;
  billName: string | null;
  businessNumber: string | null;
  note: string | null;
}

export interface AdminFeezbackSuspectedDuplicate {
  fingerprint: string;
  sourceType: 'bank' | 'card';
  sourceId: string;
  resourceId: string;
  transactionDate: string;
  merchantName: string;
  amount: number;
  currency: string;
  noteHash: string;
  externalTransactionIds: string[];
}

export interface AdminFeezbackSourcesResponse {
  accounts: { accounts?: any[] } | null;
  cards: { cards?: any[] } | null;
}

export interface DemoSubUser {
  firebaseId?: string;
  email: string;
  password: string;
  label: string;
}

export interface DemoProfileListItem {
  onboardingOwnerLogin?: boolean;
  id: string;
  label: string;
  description: string;
  email: string;
  password: string;
  exists: boolean;
  /** firebaseId of the primary demo user (when `exists === true`). */
  firebaseId?: string;
  /** Delegated clients (for accountant profiles). Empty/undefined for solo profiles. */
  clients?: DemoSubUser[];
  /** True when this profile exposes the two Direct-card scenario actions. */
  supportsDirectCardScenario?: boolean;
  /** True only for the dedicated provider-free billing QA profile. */
  supportsBillingQaScenario?: boolean;
  cardcomQaUnavailableReason?: string | null;
  canResetBillingQaTrial?: boolean;
}

export type BillingQaScenarioState =
  | 'RESET_TRIAL'
  | 'PUBLIC_TRIAL_SUCCESS'
  | 'PUBLIC_TRIAL_DECLINE'
  | 'PUBLIC_TRIAL_ABANDON'
  | 'REFERRAL_TRIAL_SUCCESS'
  | 'REFERRAL_TRIAL_DECLINE'
  | 'REFERRAL_TRIAL_ABANDON'
  | 'ACTIVE_OVERDUE'
  | 'PAST_DUE'
  | 'DECLINED';

export interface DemoBillingQaScenarioResult {
  state: BillingQaScenarioState;
  checkoutPlan?: { name: string; amountAgorot: number | null };
  firebaseId: string;
  seededUser: boolean;
  subscriptionId: number;
  obligationId: number | null;
  attemptId: number | null;
  providerCalled: false;
}

/** Result of the two Direct-card scenario actions. */
export interface DemoScenarioResult {
  state: 'legacy-duplicates' | 'direct-card-fixed';
  firebaseId: string;
  /** True when the action had to seed the demo user first. */
  seededUser: boolean;
  bankRows: number;
  cardRows: number;
  cardIsDirect: boolean | null;
  cardStatus: string;
}

export interface DemoSeedResult {
  firebaseId: string;
  email: string;
  password: string;
  clients?: DemoSubUser[];
}

export interface DemoResetResult {
  existed: boolean;
  deletedRows: Record<string, number>;
}

export interface DemoTestResetResult {
  restartOnboarding?: boolean;
  filesDeleted: number;
  dbRowsReset: Record<string, number>;
  filesUploaded: number;
  /** Inbox-folder metadata for profiles that opted into Drive sample
   *  uploads via `seedDriveFiles`. `needsManualUpload` is true when the
   *  Drive service-account hit its quota wall — in that case the toast
   *  should prompt the admin to drag the sample PDFs into `inboxFolderUrl`
   *  themselves. */
  driveInbox?: {
    inboxFolderId: string;
    inboxFolderUrl: string;
    filesUploaded: number;
    needsManualUpload: boolean;
  };
}

export interface DriveSyncResult {
  processed: number;
  failed: number;
  skipped: number;
  total: number;
  monthFolderId: string;
}

export interface ExtractedDocRow {
  id: number;
  userId: number;
  driveFileId: string;
  driveFileName: string;
  month: string;
  supplier: string | null;
  supplierId: string | null;
  date: string | null;
  invoiceNumber: string | null;
  amount: string | null;
  vat: string | null;
  amountBeforeVat: string | null;
  category: string | null;
  description: string | null;
  status: 'pending' | 'processed' | 'error';
  rawResponse: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminEmailAccount {
  id: number; accountEmail: string | null; provider: string;
  connected: boolean; lastSyncStatus: string | null;
}
export interface AdminEmailAccounts { maxToDate: string; accounts: AdminEmailAccount[]; }
