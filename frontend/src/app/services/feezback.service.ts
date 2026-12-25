import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { OpenBankingTermsAcceptance } from './open-banking-terms';
import { environment } from 'src/environments/environment';
import { BankingSupportError } from '../components/open-banking-management/open-banking-error.component';

export interface AdminAccountsAndCardsResponse {
  accounts: any;
  cards: any;
}

export interface BankingConsent {
  consentId: string;
  connectionRole: 'primary' | 'spouse';
  status: string;
  sources: { sourceRecordId: number | null; resourceId?: string; sourceName: string; sourceType: 'BANK_ACCOUNT' | 'CREDIT_CARD' }[];
}
export interface BankingTargets {
  supportError?: BankingSupportError;
  consents: BankingConsent[];
  complete: boolean;
  hasOpenBanking: boolean;
  errors: { connectionRole: string; code: string; operation?: 'consents' | 'accounts' | 'cards'; stage?: 'authentication' | 'provider' | 'response' | 'unknown'; httpStatus?: number }[];
}
export interface BankingDisconnectRequest {
  firebaseId?: string;
  scope: 'all' | 'consent';
  consentId?: string;
  connectionRole?: 'primary' | 'spouse';
}
export interface BankingDisconnectResult {
  supportError?: BankingSupportError;
  status: 'success' | 'partial';
  remainingConsents: BankingConsent[];
  complete: boolean;
  hasOpenBanking: boolean;
  errors: { connectionRole: string; code: string; operation?: 'consents' | 'accounts' | 'cards'; stage?: 'authentication' | 'provider' | 'response' | 'unknown'; httpStatus?: number }[];
  results: { consentId: string; connectionRole: string; status: 'terminated' | 'failed' | 'pending' }[];
}

@Injectable({
  providedIn: 'root'
})
export class FeezbackService {

  constructor(private http: HttpClient) { }

  refreshPermissions(firebaseId?: string, onboardingAttempt?: string): Observable<BankingTargets> {
    return this.http.post<BankingTargets>(`${environment.apiUrl}feezback/refresh-permissions`, { ...(firebaseId ? { firebaseId } : {}), ...(onboardingAttempt ? { onboardingAttempt } : {}) });
  }

  disconnectionTargets(firebaseId?: string): Observable<BankingTargets> {
    return this.http.get<BankingTargets>(`${environment.apiUrl}feezback/disconnection-targets`, {
      params: firebaseId ? { firebaseId } : {},
    });
  }

  disconnect(request: BankingDisconnectRequest): Observable<BankingDisconnectResult> {
    return this.http.post<BankingDisconnectResult>(`${environment.apiUrl}feezback/disconnect`, request);
  }

  /**
   * Creates a consent link for Feezback open banking
   * @returns Observable with the response containing the link
   */
  connectionOptions(): Observable<{ offerSpouse: boolean }> {
    return this.http.get<{ offerSpouse: boolean }>(`${environment.apiUrl}feezback/connection-options`);
  }

  createConsentLink(spouse = false, onboardingAttempt?: string, termsAcceptance?: OpenBankingTermsAcceptance): Observable<any> {
    const url = `${environment.apiUrl}feezback/consent-link`;
    // The Authorization header is automatically added by AuthInterceptor
    return this.http.post<any>(url, { ...(spouse ? { spouse: true } : {}), ...(onboardingAttempt ? { onboardingAttempt } : {}),
      ...(termsAcceptance ? { termsAcceptance } : {}) });
  }

  /**
   * Gets user accounts data from Feezback
   * @returns Observable with user accounts data
   */
  getUserAccounts(): Observable<any> {
    const url = `${environment.apiUrl}feezback/user-accounts`;
    // The Authorization header is automatically added by AuthInterceptor
    return this.http.get<any>(url);
  }

  /**
   * Admin: fetch live accounts + cards JSON for a specific client (no DB writes),
   * along with the user's per-source sync state (status / transactionCount per source).
   */
  adminGetAccountsAndCards(firebaseId: string): Observable<AdminAccountsAndCardsResponse> {
    return this.http.get<AdminAccountsAndCardsResponse>(
      `${environment.apiUrl}feezback/admin/accounts/${firebaseId}`,
    );
  }

  /**
   * Admin: trigger refreshUserSources for a specific client.
   */
  adminRefreshUserSources(firebaseId: string): Observable<{ status: string }> {
    return this.http.post<{ status: string }>(
      `${environment.apiUrl}feezback/admin/refresh-sources/${firebaseId}`,
      {},
    );
  }

  /**
   * Admin: pull transactions for one specific source (bank account / card) of
   * a client. Returns the per-source result (status + transactionCount/error).
   */
  adminPullSource(
    firebaseId: string,
    type: 'bank' | 'card',
    sourceId: string,
    sourceRecordId?: number,
  ): Observable<AdminPullSourceResult> {
    return this.http.post<AdminPullSourceResult>(
      `${environment.apiUrl}feezback/admin/pull-source/${firebaseId}`,
      { type, sourceId, sourceRecordId },
    );
  }
}

export interface AdminPullSourceResult {
  type: 'bank' | 'card';
  sourceId: string;
  sourceRecordId?: number;
  connectionRole?: 'primary' | 'spouse';
  resourceId?: string;
  consentId?: string;
  /** 'skipped_direct' = Direct/Debit card — card feed intentionally not pulled (bank feed covers it). */
  status: 'not_synced' | 'success' | 'failed' | 'skipped_direct';
  transactionCount: number;
  error?: string;
  /**
   * Full raw JSON returned by Feezback for the transactions fetch (account/card
   * metadata, asOf, booked/pending transactions, all raw fields). Present on a
   * successful pull — shown in the collapsible "הצג JSON תנועות מלא" block so an
   * admin can copy the exact response for Feezback support.
   */
  rawTransactionsResponse?: any;
}
