const BANK_RETURN_KEY = 'keepintax.setup.bank-return';
const setupReturnKey = 'keepintax.setup.return';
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

export function captureSetupBankReturn(owner: string, status: string, attempt: string | null) {
  try {
    const marker = JSON.parse(sessionStorage.getItem(setupReturnKey) || 'null');
    if (!attempt || marker?.owner !== owner || marker.bankAttempt !== attempt || marker.step !== 1) return;
    const previous = readSetupBankReturn(owner);
    if (previous?.attempt === attempt) return;
    saveSetupBankReturn({
      owner, business: marker.business, attempt, returnedAt: Date.now(),
      phase: status === 'failure' ? 'failed' : 'waiting',
      sources: marker.bankSources || [], connected: marker.bankConnected === true,
    });
  } catch { /* The normal connection flow remains available without storage. */ }
}

export function readSetupBankReturn(owner: string): SetupBankReturn | null {
  try {
    const flow = JSON.parse(sessionStorage.getItem(BANK_RETURN_KEY) || 'null');
    return flow?.owner === owner && typeof flow.business === 'string' &&
      typeof flow.attempt === 'string' && Array.isArray(flow.sources) &&
      ['waiting','processing','delayed','failed','ready'].includes(flow.phase) &&
      Number.isFinite(flow.returnedAt) && Date.now()-flow.returnedAt < 30*60_000 ? flow : null;
  } catch { return null; }
}

export function saveSetupBankReturn(flow: SetupBankReturn) {
  try { sessionStorage.setItem(BANK_RETURN_KEY, JSON.stringify(flow)); } catch {}
}

export function clearSetupBankReturn(owner: string) {
  if (!readSetupBankReturn(owner)) return;
  try { sessionStorage.removeItem(BANK_RETURN_KEY); } catch {}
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
    const marker = JSON.parse(sessionStorage.getItem('keepintax.setup.return') || 'null');
    return marker?.owner === owner && (!marker.bankAttempt || marker.bankAttempt === attempt) && typeof marker.business === 'string' &&
      typeof marker.path === 'string' && /^\/(?!\/)/.test(marker.path) &&
      !/[\\\r\n]/.test(marker.path) && !marker.path.startsWith('/billing');
  } catch { return false; }
}
