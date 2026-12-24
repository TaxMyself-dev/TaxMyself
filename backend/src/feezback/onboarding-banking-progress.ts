import { createHash } from 'node:crypto';
import { publishBankingSources } from './banking-source-updates';
import type { DisconnectionConsent, DisconnectionTargets } from './feezback-disconnection.service';

export type BankingAttemptPhase = 'waiting' | 'processing' | 'ready' | 'failed';
type Role = 'primary' | 'spouse';
const attemptPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const compactContextPattern = /^ob1_[A-Za-z0-9_-]{43}$/;
const legacyContextPattern = /^([\w-]{1,128})_context_(.+)$/;
const attempts = new Map<string, {
  id: string; context: string; role: Role; expiry: number; baseline: Set<string>;
  phase: BankingAttemptPhase; revision: number; classificationStarted?: boolean; dataReady?: boolean;
}>();
const ownersByContext = new Map<string, string>();

export const isBankingAttempt = (value: unknown): value is string =>
  typeof value === 'string' && attemptPattern.test(value);

// Feezback echoes flow.context and limits it to 50 characters.
export function bankingAttemptContext(owner: string, id: string): string {
  const digest = createHash('sha256').update(owner).update('\0').update(id).digest('base64url');
  return 'ob1_' + digest;
}

export function isCompactBankingAttemptContext(value: string): boolean {
  return compactContextPattern.test(value);
}

export function parseBankingAttemptContext(value: unknown) {
  if (typeof value !== 'string') return null;
  if (isCompactBankingAttemptContext(value)) {
    const owner = ownersByContext.get(value);
    const attempt = owner === undefined ? undefined : attempts.get(owner);
    return owner !== undefined && attempt?.context === value && attempt.expiry > Date.now()
      ? { owner, id: attempt.id }
      : null;
  }
  const match = legacyContextPattern.exec(value);
  return match && isBankingAttempt(match[2]) ? { owner: match[1], id: match[2] } : null;
}

function current(owner: string, id?: string) {
  const attempt = attempts.get(owner);
  if (!attempt || attempt.id !== id || attempt.expiry <= Date.now()) return;
  return attempt;
}

function removeAttempt(owner: string) {
  const attempt = attempts.get(owner);
  if (attempt) ownersByContext.delete(attempt.context);
  attempts.delete(owner);
}

export function beginBankingAttempt(owner: string, id: string, role: Role, baseline: DisconnectionConsent[]) {
  removeAttempt(owner);
  const context = bankingAttemptContext(owner, id);
  attempts.set(owner, {
    id, context, role, expiry: Date.now() + 30 * 60_000, phase: 'waiting', revision: 0,
    baseline: new Set(baseline.filter(consent => consent.connectionRole === role).map(consent => consent.consentId)),
  });
  ownersByContext.set(context, owner);
  const oldest = attempts.keys().next();
  if (attempts.size > 2048 && !oldest.done) removeAttempt(oldest.value);
}

export function onboardingBankingBlocksClassification(owner: string): boolean {
  const attempt = attempts.get(owner);
  return !!attempt && attempt.expiry > Date.now() && !attempt.classificationStarted;
}

export function onboardingBankDataPending(owner: string): boolean {
  const attempt = attempts.get(owner);
  return !!attempt && attempt.expiry > Date.now() && !attempt.dataReady;
}

export function releaseOnboardingClassification(owner: string) {
  const attempt = attempts.get(owner);
  if (attempt) attempt.classificationStarted = true;
}

export function bankingAttemptPhase(owner: string, id?: string) {
  return current(owner, id)?.phase;
}

export function trackBankingAttempt(
  owner: string, id: string | undefined, source: 'webhook' | 'manual',
  options?: { role?: Role; consentId?: string; terminal?: boolean; dataReady?: boolean },
) {
  const attempt = current(owner, id);
  if (!attempt || (options?.role && options.role !== attempt.role) ||
      (attempt.phase === 'ready' && (!options?.dataReady || attempt.dataReady))) return;
  const revision = ++attempt.revision;
  function update(phase: BankingAttemptPhase) {
    if (current(owner, id) !== attempt || revision !== attempt.revision || attempt.phase === phase) return false;
    attempt.phase = phase;
    publishBankingSources(owner);
    return true;
  }
  if (source === 'webhook' && !options?.terminal && attempt.phase !== 'ready') update('processing');
  return {
    fail: () => update('failed'),
    finish(result: DisconnectionTargets) {
      if (!result.complete || options?.terminal) { update('failed'); return false; }
      const relevant = result.consents.filter(consent =>
        consent.connectionRole === attempt.role &&
        (options?.consentId ? consent.consentId === options.consentId : !attempt.baseline.has(consent.consentId)));
      const verified = result.hasOpenBanking && relevant.some(consent =>
        consent.status.toLowerCase() === 'valid' && consent.sources.some(item => item.sourceRecordId !== null));
      const failed = relevant.some(consent => /failed|invalid|reject|revok|terminat|expired/i.test(consent.status));
      if (current(owner, id) !== attempt || revision !== attempt.revision) return false;
      if (attempt.phase !== 'ready') update(verified ? 'ready' : failed ? 'failed' : 'waiting');
      if (!verified || !options?.dataReady || attempt.dataReady) return false;
      attempt.dataReady = true;
      return true;
    },
  };
}
