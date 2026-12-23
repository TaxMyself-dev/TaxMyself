import type { PaymentProgress } from './billing-state.service';
import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

export interface OwnerPaymentAttempt {
  progress?: PaymentProgress;
  id: number; amountAgorot: number; currency: string; createdAt: string; status: string;
  lastCheckOutcome?: 'PAID' | 'DECLINED' | 'UNAVAILABLE' | 'UNCONFIRMED' | 'NOT_FOUND' | null;
  providerResponseCode?: number | null; providerDescription?: string | null;
  lastCheckedAt: string | null; stateVersion: number; active: boolean;
  canCheck: boolean; canComplete: boolean; canCancel: boolean; needsSupport: boolean; isHosted: boolean;
}
@Injectable({providedIn: 'root'})
export class OwnerPaymentAttemptsService {
  private readonly http = inject(HttpClient);
  list() {
    return firstValueFrom(this.http.get<OwnerPaymentAttempt[]>(environment.apiUrl + 'billing/payment-attempts'));
  }
  act(attempt: OwnerPaymentAttempt, action: 'CHECK' | 'COMPLETE' | 'CANCEL') {
    return firstValueFrom(this.http.post<OwnerPaymentAttempt[]>(
      environment.apiUrl + 'billing/payment-attempts/' + attempt.id + '/action',
      { action, expectedStateVersion: attempt.stateVersion,
        ...(action === 'CANCEL' && attempt.lastCheckOutcome === 'NOT_FOUND' ? {confirmNotFoundCancellation: true} : {}) }));
  }
}
