import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from 'src/environments/environment';

@Injectable({providedIn:'root'})
export class OnboardingDemoConnector {
  constructor(private readonly http:HttpClient) {}
  begin(provider:'bank'|'gmail'|'outlook',origin:'onboarding'|'settings',businessNumber:string,requestId=crypto.randomUUID()) {
    return firstValueFrom(this.http.post<{id:string;returnTarget:string}>(`${environment.apiUrl}demo-data/onboarding/connections`,{provider,origin,businessNumber,requestId}));
  }
  /** Server policy is authoritative; a demo/admin label is never eligibility. */
  current() { return firstValueFrom(this.http.get(`${environment.apiUrl}demo-data/onboarding/connections`)); }
}
