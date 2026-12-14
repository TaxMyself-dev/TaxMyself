import { publishBankingSources } from './banking-source-updates';
import type { DisconnectionConsent, DisconnectionTargets } from './feezback-disconnection.service';

export type BankingAttemptPhase = 'waiting' | 'processing' | 'ready' | 'failed';
type Role = 'primary' | 'spouse';
const attemptPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const contextPattern = /^([\w-]{1,128})_context_(.+)$/;
const attempts = new Map<string, {
  id: string; role: Role; expiry: number; baseline: Set<string>;
  phase: BankingAttemptPhase; revision: number;
}>();

export const isBankingAttempt = (value: unknown): value is string =>
  typeof value === 'string' && attemptPattern.test(value);

export function parseBankingAttemptContext(value: unknown) {
  const match = typeof value === 'string' ? contextPattern.exec(value) : null;
  return match && isBankingAttempt(match[2]) ? { owner: match[1], id: match[2] } : null;
}

function current(owner: string, id?: string) {
  const attempt = attempts.get(owner);
  if (!attempt || attempt.id !== id || attempt.expiry <= Date.now()) return;
  return attempt;
}

export function beginBankingAttempt(owner: string, id: string, role: Role, baseline: DisconnectionConsent[]) {
  attempts.delete(owner);
  attempts.set(owner, {
    id, role, expiry: Date.now() + 30 * 60_000, phase: 'waiting', revision: 0,
    baseline: new Set(baseline.filter(consent => consent.connectionRole === role).map(consent => consent.consentId)),
  });
  if (attempts.size > 2048) attempts.delete(attempts.keys().next().value);
}

export function bankingAttemptPhase(owner: string, id?: string) {
  return current(owner, id)?.phase;
}

export function trackBankingAttempt(
  owner: string, id: string | undefined, source: 'webhook' | 'manual',
  options?: { role?: Role; consentId?: string; terminal?: boolean },
) {
  const attempt = current(owner, id);
  if (!attempt || attempt.phase === 'ready' || (options?.role && options.role !== attempt.role)) return;
  const revision = ++attempt.revision;
  function update(phase: BankingAttemptPhase) {
    if (current(owner, id) !== attempt || revision !== attempt.revision || attempt.phase === phase) return;
    attempt.phase = phase;
    publishBankingSources(owner);
  }
  if (source === 'webhook' && !options?.terminal) update('processing');
  return {
    fail: () => update('failed'),
    finish(result: DisconnectionTargets) {
      if (!result.complete || options?.terminal) { update('failed'); return; }
      const relevant = result.consents.filter(consent =>
        consent.connectionRole === attempt.role &&
        (options?.consentId ? consent.consentId === options.consentId : !attempt.baseline.has(consent.consentId)));
      const verified = result.hasOpenBanking && relevant.some(consent =>
        consent.status.toLowerCase() === 'valid' && consent.sources.some(item => item.sourceRecordId !== null));
      const failed = relevant.some(consent => /failed|invalid|reject|revok|terminat|expired/i.test(consent.status));
      update(verified ? 'ready' : failed ? 'failed' : 'waiting');
    },
  };
}
