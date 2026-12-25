import { bankingAttemptContext, bankingAttemptPhase, beginBankingAttempt, onboardingBankingBlocksClassification, releaseOnboardingClassification, parseBankingAttemptContext, trackBankingAttempt } from './onboarding-banking-progress';
import { bankingRevision, waitForBankingSources } from './banking-source-updates';
import { FeezbackWebhookService } from './webhook/feezback-webhook.service';
import { extractFirebaseIdFromContext } from './utils/feezback-user.utils';
import type { DisconnectionTargets } from './feezback-disconnection.service';

const attempt = 'aaabcabc-aaaa-bbbb-cccc-dddddddddddd';
const ready = (consentId: string): DisconnectionTargets => ({
  complete: true, hasOpenBanking: true, errors: [],
  consents: [{ consentId, connectionRole: 'primary', status: 'valid',
    sources: [{ sourceRecordId: 7, sourceName: 'card', sourceType: 'CREDIT_CARD' }] }],
});

it('publishes processing before the matching webhook saves, then immediately publishes ready', async () => {
  const owner = 'test-bank-progress';
  beginBankingAttempt(owner, attempt, 'primary', ready('old').consents);
  let finish!: (value: DisconnectionTargets) => void;
  const discovery = new Promise<DisconnectionTargets>(resolve => { finish = resolve; });
  const bank = { refreshUserSources: jest.fn().mockReturnValue(discovery), prefetchOnboardingTransactions: jest.fn().mockResolvedValue(undefined) };
  const service = new FeezbackWebhookService(null, bank as any);
  const initial = waitForBankingSources(owner, bankingRevision(owner));
  const handling = (service as any).handleUserDataIsAvailable({
    payload: { user: owner+'_sub', context: bankingAttemptContext(owner, attempt), consent: 'new' },
  });
  await initial;
  expect(bankingAttemptPhase(owner, attempt)).toBe('processing');
  expect(bank.prefetchOnboardingTransactions).not.toHaveBeenCalled();
  const update = waitForBankingSources(owner, bankingRevision(owner));
  finish(ready('new'));
  await handling;
  await update;
  expect(bankingAttemptPhase(owner, attempt)).toBe('ready');
  expect(bank.prefetchOnboardingTransactions).toHaveBeenCalledTimes(1);
  expect(bank.prefetchOnboardingTransactions).toHaveBeenCalledWith(owner);
  await (service as any).handleUserDataIsAvailable({
    payload: { user: owner+'_sub', context: bankingAttemptContext(owner, attempt), consent: 'new' },
  });
  expect(bank.prefetchOnboardingTransactions).toHaveBeenCalledTimes(1);
  expect(onboardingBankingBlocksClassification(owner)).toBe(true);
  releaseOnboardingClassification(owner);
  expect(onboardingBankingBlocksClassification(owner)).toBe(false);
});

it('uses only a matching owner, attempt and role and does not treat old permissions as a new connection', () => {
  const owner = 'test-bank-isolation';
  beginBankingAttempt(owner, attempt, 'primary', ready('old').consents);
  expect(parseBankingAttemptContext(owner+'_context_'+attempt)).toEqual({ owner, id: attempt });
  const otherContext = bankingAttemptContext('other', attempt);
  expect(otherContext).not.toBe(bankingAttemptContext(owner, attempt));
  expect(extractFirebaseIdFromContext(otherContext)).toBeNull();
  expect(trackBankingAttempt('other', attempt, 'webhook')).toBeUndefined();
  expect(trackBankingAttempt(owner, attempt, 'webhook', { role: 'spouse' })).toBeUndefined();
  trackBankingAttempt(owner, attempt, 'manual')?.finish(ready('old'));
  expect(bankingAttemptPhase(owner, attempt)).toBe('waiting');
  expect(trackBankingAttempt(owner, attempt, 'manual')?.finish(ready('new'))).toBe(false);
  expect(bankingAttemptPhase(owner, attempt)).toBe('ready');
  expect(trackBankingAttempt(owner, attempt, 'webhook', { dataReady: true, consentId: 'new' })?.finish(ready('new'))).toBe(true);
  expect(trackBankingAttempt(owner, attempt, 'webhook', { dataReady: true, consentId: 'new' })).toBeUndefined();
});

it('keeps a failed or canceled additional attempt separate from existing permissions', () => {
  const owner = 'test-bank-failure';
  const stored = ready('old');
  beginBankingAttempt(owner, attempt, 'primary', stored.consents);
  trackBankingAttempt(owner, attempt, 'webhook', { terminal: true })?.finish(stored);
  expect(bankingAttemptPhase(owner, attempt)).toBe('failed');
  expect(stored.hasOpenBanking).toBe(true);
  expect(stored.consents).toHaveLength(1);
  const late = trackBankingAttempt(owner, attempt, 'webhook');
  const next = 'bbbbbbbb-aaaa-bbbb-cccc-dddddddddddd';
  beginBankingAttempt(owner, next, 'primary', stored.consents);
  expect(parseBankingAttemptContext(bankingAttemptContext(owner, attempt))).toBeNull();
  expect(extractFirebaseIdFromContext(bankingAttemptContext(owner, attempt))).toBeNull();
  expect(parseBankingAttemptContext(bankingAttemptContext(owner, next))).toEqual({ owner, id: next });
  late?.finish(ready('late'));
  expect(bankingAttemptPhase(owner, next)).toBe('waiting');
});
