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

// Routing hint only. The server verifies identity, role, session and ownership.
export function isWebinarOwner(uid: string | null | undefined): boolean {
  return uid === 'onboarding-demo-exempt-v1' || uid === 'onboarding-demo-licensed-v1';
}

export interface DemoProgress {
  completed: number;
  total: number;
  matched: number;
  review: number;
}

export interface DemoAttempt {
  id: string;
  authorization: string;
  origin: 'onboarding' | 'settings';
  provider: 'bank' | 'gmail' | 'outlook';
  mailboxKey?: string;
  selection?: string[];
  imported: 'not_started' | 'running' | 'failed' | 'empty' | 'completed';
  progress?: DemoProgress;
}

export interface DemoConnections {
  synthetic: true;
  businessNumber: string;
  attempts: DemoAttempt[];
  mailboxes: DemoAttempt[];
}
