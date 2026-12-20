import { Subject } from 'rxjs';

const BANK_RETURN_KEY = 'keepintax.setup.bank-return';
const setupReturnKey = 'keepintax.setup.return';
const pendingBankReturnPrefix = 'keepintax.setup.pending-bank-return:';
const bankReturnLifetime = 30 * 60_000;
export type BankReturnPhase = 'waiting' | 'processing' | 'delayed' | 'failed' | 'ready';
export interface SetupBankReturn {
  owner: string;
  business: string;
  attempt: string;
  phase: BankReturnPhase;
  returnedAt: number;
  processingAt?: number;
  sources: { id: number; billId: number | null; active: boolean }[];
  connected: boolean;
  checkedManually?: boolean;
}

const capturedBankReturns = new Subject<SetupBankReturn>();
export const setupBankReturnCaptured$ = capturedBankReturns.asObservable();

interface PendingBankReturn {
  owner: string;
  business: string;
  path: string;
  step: number;
  bankAttempt: string;
  bankSources: SetupBankReturn['sources'];
  bankConnected: boolean;
  startedAt?: number;
}

/** Feezback can return in a separate tab after the enrollment page is gone. */
export function rememberPendingSetupBankReturn(marker: PendingBankReturn) {
  try {
    localStorage.setItem(pendingBankReturnPrefix + marker.owner, JSON.stringify({
      ...marker, startedAt: Date.now(),
    }));
  } catch { /* Keep the same-tab return available when local storage is blocked. */ }
}

function readPendingBankReturn(owner: string): PendingBankReturn | null {
  try {
    const key = pendingBankReturnPrefix + owner;
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    if (!value) return null;
    if (!Number.isFinite(value.startedAt) || Date.now() - value.startedAt >= bankReturnLifetime) {
      localStorage.removeItem(key);
      return null;
    }
    return value;
  } catch { return null; }
}

export function captureSetupBankReturn(owner: string, status: 'success' | 'failure', attempt: string): boolean {
  try {
    const sessionMarker = JSON.parse(sessionStorage.getItem(setupReturnKey) || 'null');
    const marker = readPendingBankReturn(owner) ?? sessionMarker;
    if (!attempt || !isSafeSetupReturn(marker, owner, attempt) || marker.bankAttempt !== attempt || marker.step !== 1) {
      return false;
    }
    if (marker.startedAt !== undefined && Date.now() - marker.startedAt >= bankReturnLifetime) return false;
    const previous = readSetupBankReturn(owner);
    let captured: SetupBankReturn | undefined;
    if (previous?.attempt !== attempt) {
      captured = {
        owner, business: marker.business, attempt, returnedAt: Date.now(),
        phase: status === 'failure' ? 'failed' : 'waiting',
        sources: Array.isArray(marker.bankSources) ? marker.bankSources : [],
        connected: marker.bankConnected === true,
      };
      sessionStorage.setItem(BANK_RETURN_KEY, JSON.stringify(captured));
    }
    if (sessionMarker?.owner === owner && sessionMarker.bankAttempt === attempt)
      sessionStorage.removeItem(setupReturnKey);
    if (captured) capturedBankReturns.next(captured);
    return true;
  } catch { return false; }
}

export function readSetupBankReturn(owner: string): SetupBankReturn | null {
  try {
    const flow = JSON.parse(sessionStorage.getItem(BANK_RETURN_KEY) || 'null');
    return flow?.owner === owner && typeof flow.business === 'string' &&
      typeof flow.attempt === 'string' && Array.isArray(flow.sources) &&
      ['waiting','processing','delayed','failed','ready'].includes(flow.phase) &&
      Number.isFinite(flow.returnedAt) && Date.now()-flow.returnedAt < bankReturnLifetime ? flow : null;
  } catch { return null; }
}

export function saveSetupBankReturn(flow: SetupBankReturn) {
  try { sessionStorage.setItem(BANK_RETURN_KEY, JSON.stringify(flow)); } catch {}
}

export function clearSetupBankReturn(owner: string) {
  if (!readSetupBankReturn(owner)) return;
  try { sessionStorage.removeItem(BANK_RETURN_KEY); } catch {}
}

export function clearOwnerSetupReturn(owner: string) {
  try {
    const marker = JSON.parse(sessionStorage.getItem(setupReturnKey) || 'null');
    if (marker?.owner === owner) sessionStorage.removeItem(setupReturnKey);
  } catch { /* Storage can be unavailable. */ }
  try { localStorage.removeItem(pendingBankReturnPrefix + owner); } catch {}
  clearSetupBankReturn(owner);
}

export function pendingSetupBankAttempt(owner: string | undefined): string | undefined {
  try {
    const marker = JSON.parse(sessionStorage.getItem(setupReturnKey) || 'null');
    if (owner && marker?.owner === owner && marker.step === 1 &&
        typeof marker.bankAttempt === 'string' && ownerSetupReturn(owner, marker.bankAttempt))
      return marker.bankAttempt;
  } catch {}
  return undefined;
}

/** Presentation context only. Server ownership and connection proof remain authoritative. */
export function ownerSetupReturn(owner: string | null | undefined, attempt?: string | null): boolean {
  if (!owner) return false;
  try {
    const marker = JSON.parse(sessionStorage.getItem(setupReturnKey) || 'null');
    return isSafeSetupReturn(marker, owner, attempt);
  } catch { return false; }
}

export function ownerSetupMailReturn(owner: string | undefined): boolean {
  if (!owner) return false;
  try {
    const marker = JSON.parse(sessionStorage.getItem(setupReturnKey) || 'null');
    return isSafeSetupReturn(marker, owner) && marker.step === 2;
  } catch { return false; }
}

function isSafeSetupReturn(marker: PendingBankReturn | null, owner: string, attempt?: string | null): marker is PendingBankReturn {
  return marker?.owner === owner && (!marker.bankAttempt || marker.bankAttempt === attempt) &&
    typeof marker.business === 'string' && typeof marker.path === 'string' && /^\/(?!\/)/.test(marker.path) &&
    !/[\\\r\n]/.test(marker.path) && !marker.path.startsWith('/billing');
}
