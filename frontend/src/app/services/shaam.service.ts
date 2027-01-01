import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { environment } from 'src/environments/environment';

export const SHAAM_TSANDBOX_BUSINESS_NOT_ALLOWED =
  'SHAAM_TSANDBOX_BUSINESS_NOT_ALLOWED';

export type ShaamOAuthOrigin = 'document' | 'settings' | 'uniform-file';
export const SHAAM_OAUTH_ORIGIN_STORAGE_KEY = 'shaam_oauth_origin';

export interface RecipientCorrection {
  rejectedRequestId: string;
  recipientId: string;
  recipientName?: string;
  confirmed: true;
}

export interface AllocationSummary {
  canCorrectRecipient?: boolean;
  state: string;
  code?: string | null;
  field?: string | null;
  localAmountMismatch?: boolean;
  providerValidation?: boolean;
  submittedAt?: string | null;
  requestId: string | null;
}

export interface AllocationDraft {
  draftId: number;
  version: number;
  businessNumber: string;
  docType: string;
  recipientName?: string;
  amount: number;
  docDate: string;
  editable: boolean;
  allocation: AllocationSummary;
  manual?: Record<string, any>;
}

export const incompleteNotice = 'המסמך טרם הופק. יש להשלים את ההפקה. המסמך אינו כלול בדוחות העסק.';
export const receiptNotice = 'גם הקבלה טרם הופקה. אם התקבל תשלום, יש לתעד אותו במועד הנדרש.';

export interface ShaamAllocationStatus extends AllocationSummary {
  history?: AllocationSummary[];
  canRequest: boolean;
  canFinalizeLocally: boolean;
  requiresAdminResolution: boolean;
  updatedAt: string | null;
}

export interface ShaamUnknownAllocationAttempt {
  attemptId: number;
  requestId: string;
  issuerBusinessNumber: string;
  docNumber: string;
  docType: string;
  state: string;
  environment: string;
  submittedAt: string;
  unknownSince: string | null;
  httpStatus: number | null;
  failureCategory: string | null;
  providerErrorCode: string | null;
}

export type UniformFileSubmissionState =
  | 'GENERATED'
  | 'AUTH_REQUIRED'
  | 'LINKS_RESERVED'
  | 'INI_UPLOADED'
  | 'PAIR_UPLOADED'
  | 'PROCESSING'
  | 'APPROVED'
  | 'REJECTED'
  | 'RETRYABLE_FAILURE'
  | 'UNKNOWN_OUTCOME';

export type UniformFileRemoteStatus = 'UPLOADED' | 'APPROVED' | 'REJECTED';

export interface UniformFileSubmission {
  id: number;
  state: UniformFileSubmissionState;
  periodStart: string;
  periodEnd: string;
  iniStatus: UniformFileRemoteStatus | null;
  bkmStatus: UniformFileRemoteStatus | null;
  errorCategory: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  generatedAt: string;
  uploadedAt: string | null;
  lastPolledAt: string | null;
  completedAt: string | null;
}

@Injectable({
  providedIn: 'root'
})
export class ShaamService {

  constructor(private http: HttpClient) {}

  /**
   * Gets the SHAAM OAuth authorization URL
   * @returns Observable with { url, state }
   */
  getAuthorizeUrl(businessNumber: string, product = 'INVOICE_ALLOCATION'): Observable<{ url: string }> {
    const url = `${environment.apiUrl}shaam/oauth/authorize`;
    return this.http.post<{ url: string }>(url, { businessNumber, product });
  }

  /**
   * Initiates SHAAM OAuth flow by redirecting to authorization URL
   * This method redirects the browser to the SHAAM login page
   * @param businessNumber - Optional business number to associate tokens with
   */
  initiateOAuthFlow(
    businessNumber?: string,
    onError?: (error: unknown) => void,
    origin: ShaamOAuthOrigin = 'document',
    product = 'INVOICE_ALLOCATION',
  ): void {
    if (!businessNumber) throw new Error('businessNumber is required');
    this.getAuthorizeUrl(businessNumber, product).subscribe({
      next: ({ url }) => {
        sessionStorage.setItem(SHAAM_OAUTH_ORIGIN_STORAGE_KEY, origin);
        window.location.assign(url);
      },
      error: (error) => {
        if (onError) {
          onError(error);
          return;
        }
        console.error('SHAAM OAuth initiation failed');
      },
    });
  }

  /**
   * Gets a valid access token for a business
   * Checks if token exists and is valid, refreshes if expired
   * @param businessNumber - Business number
   * @returns Observable with access token and expiresIn, or null if no connection exists
   */
  getConnectionStatus(businessNumber: string, product = 'INVOICE_ALLOCATION'): Observable<{
    connected: boolean;
    expiresAt: string | null;
    requiresReauthorization: boolean;
  }> {
    const url = `${environment.apiUrl}shaam/connection-status?businessNumber=${encodeURIComponent(businessNumber)}&product=${encodeURIComponent(product)}`;
    return this.http.get<{
      connected: boolean;
      expiresAt: string | null;
      requiresReauthorization: boolean;
    }>(url);
  }

  createUniformFileSubmission(
    businessNumber: string,
    startDate: string,
    endDate: string,
    representorCompanyId?: string,
  ): Observable<UniformFileSubmission> {
    const url = `${environment.apiUrl}shaam/uniform-file/submissions?businessNumber=${encodeURIComponent(businessNumber)}`;
    return this.http.post<UniformFileSubmission>(url, {
      startDate,
      endDate,
      ...(representorCompanyId ? { representorCompanyId } : {}),
    });
  }

  getUniformFileSubmission(
    businessNumber: string,
    submissionId: number,
  ): Observable<UniformFileSubmission> {
    const url = `${environment.apiUrl}shaam/uniform-file/submissions/${submissionId}?businessNumber=${encodeURIComponent(businessNumber)}`;
    return this.http.get<UniformFileSubmission>(url);
  }

  pollUniformFileSubmission(
    businessNumber: string,
    submissionId: number,
  ): Observable<UniformFileSubmission> {
    const url = `${environment.apiUrl}shaam/uniform-file/submissions/${submissionId}/poll?businessNumber=${encodeURIComponent(businessNumber)}`;
    return this.http.post<UniformFileSubmission>(url, {});
  }

  /** Request allocation for an already-persisted invoice. The backend builds
   * every fiscal field from the stored record and finalizes that same record. */
  allocationDrafts(businessNumber: string) {
    return this.http.get<AllocationDraft[]>(environment.apiUrl + 'shaam/invoices/drafts', {params: {businessNumber}});
  }

  handleDraft(row: AllocationDraft, action: 'request' | 'approved' | 'manual' | 'without', allocationNumber?: string) {
    return this.http.post<any>(environment.apiUrl + 'shaam/invoices/drafts',
      {draftId: row.draftId, version: row.version, action, allocationNumber},
      {params: {businessNumber: row.businessNumber}});
  }

  requestInvoiceAllocation(
    businessNumber: string,
    docNumber: string,
    docType: string,
    correction?: RecipientCorrection,
  ): Observable<any> {
    const url = `${environment.apiUrl}shaam/invoices/allocation?businessNumber=${encodeURIComponent(businessNumber)}`;
    return this.http.post(url, { docNumber, docType, ...(correction ? { correction } : {}) });
  }

  getInvoiceAllocationStatus(
    businessNumber: string,
    docNumber: string,
    docType: string,
  ): Observable<ShaamAllocationStatus> {
    const url = `${environment.apiUrl}shaam/invoices/allocation/status?businessNumber=${encodeURIComponent(businessNumber)}&docNumber=${encodeURIComponent(docNumber)}&docType=${encodeURIComponent(docType)}`;
    return this.http.get<ShaamAllocationStatus>(url);
  }

  listUnknownAllocationAttempts(): Observable<ShaamUnknownAllocationAttempt[]> {
    return this.http.get<ShaamUnknownAllocationAttempt[]>(`${environment.apiUrl}shaam/admin/invoices/allocation/unknown`);
  }

  resolveUnknownAllocationAttempt(
    attemptId: number,
    action: 'CONFIRMED_NOT_ACCEPTED' | 'CONFIRMED_APPROVED',
    evidenceReference: string,
    allocationNumber?: string,
  ): Observable<{ state: string }> {
    return this.http.post<{ state: string }>(
      `${environment.apiUrl}shaam/admin/invoices/allocation/${attemptId}/resolve`,
      { action, evidenceReference, allocationNumber },
    );
  }

  /**
   * Disabled compatibility shim for the retired free-form approval dialog.
   * Arbitrary browser-supplied fiscal data must never reach SHAAM.
   */
  submitInvoiceApproval(_approvalData: unknown, _businessNumber: string): Observable<never> {
    return throwError(() => new Error('Direct invoice approval is disabled; persist the invoice first'));
  }
}


