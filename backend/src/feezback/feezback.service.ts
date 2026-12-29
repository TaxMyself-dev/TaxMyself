import { onboardingIsolated, readOnboarding } from '../shared/onboarding-isolation';
import { isRetryableFeezbackError } from './core/feezback-retry.utils';
import { notifyTransactionImport } from './transaction-imports';
import { fullSyncCoverage } from '../shared/full-sync-coverage';
import { onboardingWindow, transactionWithinWindow } from '../shared/onboarding-window';
import { onboardingBankingBlocksClassification } from './onboarding-banking-progress';
import { normalizeAspspCode, sourceIdentities } from './source-identity';
import { publishBankingSources } from './banking-source-updates';
import { devExperimentEnabled, experimentWindow, experimentRun, changeExperiment, experimentDateSql, experimentIncludes, experimentClassificationReady, experimentSample, experimentReport } from '../shared/dev-onboarding-experiment';
import { bankingFlowTrace } from './core/banking-flow-trace';
import { feezbackDiagnosticContext } from './core/feezback-diagnostic-context';
import { DirectCardReadiness, canClassifyDirectCard } from './consent/direct-card-readiness';
import { connectionOperation } from './consent/connection-operation';
import { BankingBatchError, BankingIssue, bankingIssue, issueFromReason } from './core/open-banking-issue';
import type { DisconnectionTargets } from './feezback-disconnection.service';
import { usesSyntheticOpenBanking } from '../demo-data/profiles';
import { BadRequestException, BadGatewayException, ConflictException, forwardRef, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { readBusinessIntroductions } from '../agent-onboarding/business-introductions';
import { OpenBankingEnrollmentService } from '../billing/services/open-banking-enrollment.service';
import { validConnectedSources, connectedSourcesWithCurrentConsent, providerSourceDeleted } from './consent/open-banking-connection';
import { AsyncLocalStorage } from 'node:async_hooks';
import { isCardFxFee } from '../transactions/utils/card-fx-fee';
import { feezbackSub, subForSource, SPOUSE_TRANSACTION_SUFFIX } from './utils/feezback-identity';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { FeezbackJwtService } from './feezback-jwt.service';
import { FeezbackAuthService } from './core/feezback-auth.service';
import { FeezbackApiService } from './api/feezback-api.service';
import type { FeezbackDebugHttpCall } from './core/feezback-http.client';
import { FeezbackConsentApiService } from './consent/feezback-consent-api.service';
import { TransactionProcessingService } from '../transactions/transaction-processing.service';
import { UserSyncStateService } from '../transactions/user-sync-state.service';
import { UserSyncState, SourceResult } from '../transactions/user-sync-state.entity';
import { NormalizedTransaction } from '../transactions/interfaces/normalized-transaction.interface';
import { User } from '../users/user.entity';
import { Source, ConnectionRole } from '../transactions/source.entity';
import { ModuleName, SourceType } from '../enum';
import { BillingService } from '../billing/services/billing.service';
import { MailService } from '../mail/mail.service';
import {
  dedupeProviderTransactions,
  ProviderTransactionDuplicateGroup,
} from '../transactions/utils/provider-transaction-dedup.util';
import * as fs from 'fs';
import * as path from 'path';
import { parseCardInstallment } from './card-installment';
import { createHash, randomUUID } from 'crypto';

export interface AdminFeezbackSuspectedDuplicate {
  fingerprint: string;
  sourceType: 'bank' | 'card';
  sourceId: string;
  resourceId: string;
  transactionDate: string;
  merchantName: string;
  amount: number;
  currency: string;
  noteHash: string;
  externalTransactionIds: string[];
}

export interface AdminFeezbackDateRangePullResult {
  diagnosticId: string;
  persistenceMode: 'persist' | 'diagnostic';
  status: 'success' | 'partial' | 'failed';
  request: {
    sentAt: string;
    provider: 'Feezback';
    sub: string;
    subs?: string[];
    userIdentifier: string;
    bookingStatus: string;
    dateFrom: string;
    dateTo: string;
    httpCalls: FeezbackDebugHttpCall[];
    requests: Array<{
      method: 'GET';
      apiVersion: 'v2';
      operation: 'bank-transactions' | 'card-transactions';
      scope: string;
      query: { bookingStatus: string; dateFrom: string; dateTo: string };
    }>;
  };
  response: {
    receivedAt: string;
    durationMs: number;
    bank: any | null;
    card: any | null;
    errors: Array<Record<string, unknown>>;
  };
  sourceResults: Array<{
    type: 'bank' | 'card';
    sub: string;
    sourceId: string;
    displayName: string;
    resourceId: string;
    consentId: string | null;
    status: 'success' | 'failed' | 'skipped_direct';
    apiVersion: 'v2';
    transactionCount: number;
    httpCalls: FeezbackDebugHttpCall[];
    extractedTransactions: unknown[];
    normalizedTransactions: NormalizedTransaction[];
    response: unknown;
    error: unknown;
  }>;
  totalTransactions: number;
  normalizedTransactions: NormalizedTransaction[];
  suspectedDuplicates: AdminFeezbackSuspectedDuplicate[];
  databaseSaveResult: { saved: number; skipped: number } | null;
  databaseSaveError?: string;
}

@Injectable()
export class FeezbackService {
  private readonly logger = new Logger(FeezbackService.name);
  private readonly tppId: string;

  // Async-local identity keeps concurrent users and bank/card pulls isolated.
  // It scopes existing source/transaction normalization without changing primary IDs.
  private readonly identityScope = new AsyncLocalStorage<string>();
  private readonly pullRunScope = new AsyncLocalStorage<string | undefined>();
  private readonly onboardingPullWindow = new AsyncLocalStorage<ReturnType<typeof onboardingWindow>>();

  private get connectionRole(): ConnectionRole {
    return this.identityScope.getStore()?.endsWith('_sub_spouse') ? 'spouse' : 'primary';
  }

  private async attachSourceRecords(userId: string, sub: string, type: 'bank' | 'card', response: any): Promise<any> {
    const role: ConnectionRole = sub.endsWith('_sub_spouse') ? 'spouse' : 'primary';
    const sources = await this.sourceRepository.find({ where: { userId, connectionRole: role,
      sourceType: type === 'bank' ? SourceType.BANK_ACCOUNT : SourceType.CREDIT_CARD } });
    const byName = new Map(sources.map(source => [source.sourceName, source.id]));
    for (const tx of response.normalizedTransactions ?? []) {
      const id = byName.get(tx.paymentIdentifier);
      // Missing mappings are reported and counted at the persistence boundary;
      // do not discard every other instrument in this identity's response.
      tx.sourceRecordId = id;
    }
    for (const result of response.sourceResults ?? []) {
      result.sourceRecordId = byName.get(result.sourceId);
      result.connectionRole = role;
    }
    return response;
  }

  private async findSyncSource(firebaseId: string, type: 'bank' | 'card', sourceId: string, sourceRecordId?: number) {
    const rows = await this.userSyncStateService.getSourceResults(firebaseId);
    const matches = rows.filter(row => row.type === type &&
      (sourceRecordId ? row.sourceRecordId === sourceRecordId : row.sourceId === sourceId));
    if (matches.length !== 1) throw new BadRequestException('Select a unique sourceRecordId belonging to this user');
    return matches[0];
  }

  private identityId(id: string): string {
    return this.identityScope.getStore()?.endsWith("_sub_spouse") ? `${id}${SPOUSE_TRANSACTION_SUFFIX}` : id;
  }

  async getConnectionOptions(firebaseId: string) {
    const user = await this.userRepository.findOne({ where: { firebaseId } });
    if (!user) throw new BadRequestException("User not found");
    return { offerSpouse: !!(user.hasOpenBanking || user.hasSpouseFeezbackIdentity) };
  }

  private async userSubs(firebaseId: string): Promise<string[]> {
    const user = await this.userRepository.findOne({ where: { firebaseId } });
    const verifiedSpouse = !user?.hasSpouseFeezbackIdentity &&
      (await this.userSyncStateService.getSourceResults(firebaseId)).some(source=>
        source.connectionRole === 'spouse' && !!source.consentId && !!source.resourceId);
    return user?.hasSpouseFeezbackIdentity || verifiedSpouse
      ? [feezbackSub(firebaseId), feezbackSub(firebaseId, true)] : [feezbackSub(firebaseId)];
  }

  /** Only the authenticated data-ready webhook calls this method. Never from browser return/discovery. */
  async verifySpouseWebhookConnection(firebaseId: string, sub: string): Promise<boolean> {
    return connectionOperation(firebaseId, () => this.verifySpouseWebhookConnectionUnlocked(firebaseId, sub));
  }

  private async verifySpouseWebhookConnectionUnlocked(firebaseId: string, sub: string): Promise<boolean> {
    if (sub !== feezbackSub(firebaseId, true)) return false;
    const user = await this.userRepository.findOne({ where: { firebaseId } });
    if (!user) return false;
    const consents = await this.feezbackApiService.getUserConsents(sub);
    const results = await Promise.allSettled([
      this.feezbackApiService.getUserAccounts(sub, { preventUpdate: true, withInvalid: false }),
      this.feezbackApiService.getUserCards(sub, { preventUpdate: true, withInvalid: false, withBalances: true }),
    ]);
    const sources = results.flatMap((result, i) => result.status === "fulfilled"
      ? (i === 0 ? result.value?.accounts ?? [] : result.value?.cards ?? []) : []);
    if (!validConnectedSources(consents.consents, sources).length) {
      if (results.some(result => result.status === 'rejected')) throw new BankingBatchError([
        bankingIssue(this.logger, 'consent_check', firebaseId, 'spouse_verification_incomplete')]);
      return false;
    }
    await this.userRepository.update({ firebaseId }, { hasSpouseFeezbackIdentity: true });
    return true;
  }

  /** Currency-symbol map for human-readable sourceName suffixes. Unknown codes fall back to `-CODE`. */
  private static readonly CURRENCY_SYMBOLS: Record<string, string> = {
    USD: '$', EUR: '€', GBP: '£', JPY: '¥',
  };

  /**
   * Derive the canonical sourceName / paymentIdentifier from a raw IBAN-last-7
   * or PAN-last-4 plus the source's currency. ILS keeps the raw id unchanged;
   * non-ILS gets a currency-symbol suffix (or `-CODE` fallback). This is the
   * single source of truth — every site that names a Source must route through here.
   */
  private deriveSourceName(rawId: string, currency: string | null | undefined): string {
    if (!rawId) return rawId;
    const c = (currency ?? 'ILS').toUpperCase();
    if (c === 'ILS') return rawId;
    const symbol = FeezbackService.CURRENCY_SYMBOLS[c];
    return symbol ? `${rawId}${symbol}` : `${rawId}-${c}`;
  }

  constructor(
    private readonly feezbackJwtService: FeezbackJwtService,
    private readonly authService: FeezbackAuthService,
    private readonly feezbackApiService: FeezbackApiService,
    private readonly feezbackConsentApiService: FeezbackConsentApiService,
    private readonly processingService: TransactionProcessingService,
    private readonly userSyncStateService: UserSyncStateService,
    @InjectRepository(User) private readonly userRepository: Repository<User>,
    @InjectRepository(Source) private readonly sourceRepository: Repository<Source>,
    @Inject(forwardRef(() => BillingService))
    private readonly billingService: BillingService,
    private readonly mailService: MailService,
    @Optional() private readonly openBankingEnrollment?: OpenBankingEnrollmentService,
  ) {
    this.tppId = this.authService.getTppId();
  }

  async getSourceIdentities(firebaseId: string) {
    const owner = await this.userRepository.findOne({ where: { firebaseId }, select: { email: true } });
    if (!owner || usesSyntheticOpenBanking(owner.email)) return [];
    const stored = await this.userSyncStateService.getSourceResults(firebaseId);
    const groups = await Promise.all((['primary', 'spouse'] as const).map(async role => {
      const rows = stored.filter(r => r.connectionRole === role && r.resourceId && r.consentId);
      if (!rows.length) return [];
      const sub = feezbackSub(firebaseId, role === 'spouse');
      const options = { preventUpdate: true, withInvalid: false };
      // A card-only consent may refuse /accounts and vice versa.
      const [accounts, cards] = await Promise.allSettled([
        rows.some(r => r.type === 'bank') ? this.feezbackApiService.getUserAccounts(sub, options) : null,
        rows.some(r => r.type === 'card') ? this.feezbackApiService.getUserCards(sub, options) : null,
      ]);
      return sourceIdentities(rows,
        accounts.status === 'fulfilled' && Array.isArray(accounts.value?.accounts) ? accounts.value.accounts : [],
        cards.status === 'fulfilled' && Array.isArray(cards.value?.cards) ? cards.value.cards : []);
    }));
    return groups.flat();
  }

  /**
   * Admin diagnostic: fetch live accounts + cards from Feezback for a target user.
   * No DB writes. Uses the same options as the internal sync paths so the response
   * matches what the sync would actually see (only valid consents).
   */
  async adminGetAccountsAndCards(
    firebaseId: string,
  ): Promise<{ accounts: any; cards: any }> {
    const [subs, storedSources] = await Promise.all([
      this.userSubs(firebaseId), this.userSyncStateService.getSourceResults(firebaseId),
    ]);
    const reads = await Promise.all(subs.map(async sub => {
      const role: ConnectionRole = sub.endsWith('_sub_spouse') ? 'spouse' : 'primary';
      const [accounts, cards] = await Promise.all([
        this.feezbackApiService.getUserAccounts(sub, { preventUpdate: true, withInvalid: false }),
        this.feezbackApiService.getUserCards(sub, { withBalances: true, withInvalid: false, preventUpdate: true }),
      ]);
      const metadata = (item: any, type: 'bank' | 'card') => ({
        ...item, connectionRole: role,
        sourceRecordId: storedSources.find(source => source.type === type && source.connectionRole === role &&
          source.resourceId === item.resourceId)?.sourceRecordId,
      });
      return { accounts: { ...accounts, accounts: (accounts?.accounts ?? []).map(item => metadata(item, 'bank')) },
        cards: { ...cards, cards: (cards?.cards ?? []).map(item => metadata(item, 'card')) } };
    }));
    return reads.length === 1 ? reads[0] : {
      accounts: { accounts: reads.flatMap(read => read.accounts.accounts) },
      cards: { cards: reads.flatMap(read => read.cards.cards) },
    };
  }

  /**
   * Admin diagnostic pull for an explicit date range. Unlike the regular
   * background sync, this waits for Feezback so the admin UI can display the
   * request metadata, raw provider responses, timestamps and errors.
   * Authentication headers and tokens are deliberately never included.
   */
  async adminPullTransactionsForDateRange(
    firebaseId: string,
    dateFrom: string,
    dateTo: string,
    bookingStatus: string = 'booked',
    selectedSources: Array<{ type: 'bank' | 'card'; resourceId: string }> = [],
    persistTransactions = true,
    identitySub?: string,
  ): Promise<AdminFeezbackDateRangePullResult> {
    if (!identitySub) {
      const subs = await this.userSubs(firebaseId);
      if (subs.length > 1) {
        const storedSources = await this.userSyncStateService.getSourceResults(firebaseId);
        // Discovery records the owner via the stable source suffix. Do not send
        // a spouse resourceId to the primary identity (or persist a false failure).
        const pulls = await Promise.all(subs.map(sub => {
          const owned = selectedSources.filter(selected => {
            const owners = storedSources.filter(row => row.type === selected.type && row.resourceId === selected.resourceId);
            return owners.length ? owners.some(row => subForSource(firebaseId, row.connectionRole) === sub)
              : sub === feezbackSub(firebaseId);
          });
          return this.adminPullTransactionsForDateRange(firebaseId, dateFrom, dateTo, bookingStatus, owned, false, sub);
        }));
        const result = pulls[0];
        result.persistenceMode = persistTransactions ? 'persist' : 'diagnostic';
        result.request.httpCalls = pulls.flatMap(p => p.request.httpCalls);
        result.request.subs = subs;
        result.sourceResults = pulls.flatMap(p => p.sourceResults);
        result.normalizedTransactions = pulls.flatMap(p => p.normalizedTransactions);
        result.totalTransactions = result.normalizedTransactions.length;
        result.suspectedDuplicates = pulls.flatMap(p => p.suspectedDuplicates);
        const errors = pulls.flatMap(p => p.response.errors);
        result.response = { ...result.response, bank: pulls.map(p => p.response.bank), card: pulls.map(p => p.response.card), errors };
        result.status = errors.length ? (result.totalTransactions ? 'partial' : 'failed') : 'success';
        if (persistTransactions) {
          try {
            const persisted = await this.persistNormalizedTransactions(firebaseId, result.normalizedTransactions);
            result.databaseSaveResult = { saved: persisted?.newlySavedToCache ?? 0, skipped: persisted?.alreadyExistingInCache ?? 0 };
            if (persisted?.supportIssue) {
              result.status = 'partial';
              result.databaseSaveError = `${persisted.supportIssue.code}|${persisted.supportIssue.errorId}`;
              result.response.errors.push({operation:'database-save',message:result.databaseSaveError,notSaved:persisted.excludedCount});
            }
            await this.userSyncStateService.updateSourceResults(firebaseId, result.sourceResults.map(source => ({
              ...source, adminRange: true, error: source.error == null ? undefined : (typeof source.error === 'string' ? source.error : JSON.stringify(source.error)).slice(0, 255),
            })));
            if (result.normalizedTransactions.length) await this.markConnectedCacheReady(firebaseId,
              result.response.errors.length ? 'partial_success' : 'success', persisted?.newlySavedToCache ?? 0, result.databaseSaveError);
          } catch (error: any) { result.databaseSaveError = error?.message ?? 'Persistence failed'; result.status = 'failed'; }
        }
        return result;
      }
    }
    const sub = identitySub ?? feezbackSub(firebaseId);
    const diagnosticId = randomUUID();
    const sentAt = new Date();
    const query = { bookingStatus, dateFrom, dateTo };
    const request: AdminFeezbackDateRangePullResult['request'] = {
      sentAt: sentAt.toISOString(),
      provider: 'Feezback',
      sub,
      userIdentifier: `${sub}@${this.tppId}`,
      bookingStatus,
      dateFrom,
      dateTo,
      httpCalls: [],
      // The user-level pull fans out to one Feezback transaction request per
      // valid source. These entries describe the filters shared by that fan-out.
      requests: selectedSources.map(source => ({
        method: 'GET' as const,
        apiVersion: 'v2' as const,
        operation: source.type === 'bank' ? 'bank-transactions' as const : 'card-transactions' as const,
        scope: source.resourceId,
        query,
      })),
    };

    const bankResourceIds = selectedSources
      .filter(source => source.type === 'bank')
      .map(source => source.resourceId);
    const cardResourceIds = selectedSources
      .filter(source => source.type === 'card')
      .map(source => source.resourceId);

    const traced = await this.feezbackApiService.withDebugTrace(() => Promise.allSettled([
      bankResourceIds.length > 0
        ? this.getAndSaveBankTransactions(firebaseId, sub, bookingStatus, dateFrom, dateTo, bankResourceIds)
        : Promise.resolve({ normalizedTransactions: [], sourceResults: [], bankErrors: [] }),
      cardResourceIds.length > 0
        ? this.getAndSaveUserCardTransactions(firebaseId, sub, bookingStatus, dateFrom, dateTo, cardResourceIds)
        : Promise.resolve({ normalizedTransactions: [], sourceResults: [], cardErrors: [] }),
    ]));
    request.httpCalls = traced.httpCalls;
    const [bankResult, cardResult] = traced.result;

    const bank = bankResult.status === 'fulfilled' ? bankResult.value : null;
    const card = cardResult.status === 'fulfilled' ? cardResult.value : null;
    const errors: Array<Record<string, unknown>> = [];

    if (bankResult.status === 'rejected') {
      errors.push({ operation: 'bank-transactions', ...this.serializeAdminPullError(bankResult.reason) });
    } else {
      for (const error of bank?.bankErrors ?? []) {
        errors.push({ operation: 'bank-transactions', ...error });
      }
      if (bank?.processingError) {
        errors.push({ operation: 'bank-normalization', message: bank.processingError });
      }
      if (bank?.error) {
        errors.push({ operation: 'bank-transactions', code: bank.error, message: bank.message ?? bank.error });
      }
    }

    if (cardResult.status === 'rejected') {
      errors.push({ operation: 'card-transactions', ...this.serializeAdminPullError(cardResult.reason) });
    } else {
      for (const error of card?.cardErrors ?? []) {
        errors.push({ operation: 'card-transactions', ...error });
      }
      if (card?.processingError) {
        errors.push({ operation: 'card-normalization', message: card.processingError });
      }
    }

    const normalizedTransactions: NormalizedTransaction[] = [
      ...(bank?.normalizedTransactions ?? []),
      ...(card?.normalizedTransactions ?? []),
    ];

    let databaseSaveResult: AdminFeezbackDateRangePullResult['databaseSaveResult'] = null;
    let databaseSaveError: string | undefined;
    if (persistTransactions) {
      try {
        const persisted = await this.persistNormalizedTransactions(firebaseId, normalizedTransactions);
        databaseSaveResult = {
          saved: persisted?.newlySavedToCache ?? 0,
          skipped: persisted?.alreadyExistingInCache ?? 0,
        };
        if (persisted?.supportIssue) {
          databaseSaveError = `${persisted.supportIssue.code}|${persisted.supportIssue.errorId}`;
          errors.push({operation:'database-save',message:databaseSaveError,notSaved:persisted.excludedCount});
        }
      } catch (error: any) {
        databaseSaveError = error?.message ?? String(error);
        errors.push({ operation: 'database-save', message: databaseSaveError });
      }
    }

    const sourceResults = [
      ...(bank?.sourceResults ?? []),
      ...(card?.sourceResults ?? []),
    ].map((source: any) => ({
      ...source,
      sub,
      apiVersion: 'v2' as const,
      extractedTransactions: source.extractedTransactions ?? [],
      normalizedTransactions: source.normalizedTransactions ?? [],
      httpCalls: traced.httpCalls.filter(call =>
        call.url.includes(`/${source.type === 'bank' ? 'accounts' : 'cards'}/${source.resourceId}/transactions`),
      ),
    }));
    const returnedSourceKeys = new Set(
      sourceResults.map(source => `${source.type}:${source.resourceId}`),
    );
    let storedOutcomeSources: SourceResult[] | undefined;
    for (const selected of selectedSources) {
      if (returnedSourceKeys.has(`${selected.type}:${selected.resourceId}`)) continue;
      const error = {
        code: 'SOURCE_NOT_RETURNED',
        message: `The selected ${selected.type} source was not returned by Feezback`,
      };
      errors.push({ operation: `${selected.type}-transactions`, resourceId: selected.resourceId, ...error });
      // A source-wide provider failure has no fetch metadata. Recover the owned
      // permanent ID from stored resource pointers, scoped to this exact identity.
      storedOutcomeSources ??= await this.userSyncStateService.getSourceResults(firebaseId);
      const matchingSources = storedOutcomeSources.filter(source => source.type === selected.type &&
        source.resourceId === selected.resourceId && subForSource(firebaseId, source.connectionRole) === sub);
      const stored = matchingSources.length === 1 ? matchingSources[0] : undefined;
      sourceResults.push({
        type: selected.type,
        sub,
        sourceId: stored?.sourceId ?? selected.resourceId,
        sourceRecordId: stored?.sourceRecordId,
        connectionRole: stored?.connectionRole,
        displayName: selected.resourceId,
        resourceId: selected.resourceId,
        consentId: stored?.consentId ?? null,
        status: 'failed',
        apiVersion: 'v2',
        transactionCount: 0,
        httpCalls: traced.httpCalls.filter(call =>
          call.url.includes(selected.type === 'bank' ? '/accounts' : '/cards'),
        ),
        extractedTransactions: [],
        normalizedTransactions: [],
        response: null,
        error,
      });
    }

    // Keep the user-facing per-source status in sync with this admin pull.
    // Without this write, a discovered source stays `not_synced` even after a
    // real provider request failed, which makes the UI incorrectly offer a
    // new consent flow instead of a per-source retry.
    const persistedSourceResults: SourceResult[] = sourceResults.map(source => {
      const errorText = source.error == null
        ? undefined
        : typeof source.error === 'string'
          ? source.error
          : JSON.stringify(source.error);
      return {
        adminRange: true,
        type: source.type,
        sourceId: source.sourceId,
        sourceRecordId: source.sourceRecordId,
        connectionRole: source.connectionRole,
        resourceId: source.resourceId,
        consentId: source.consentId ?? undefined,
        status: source.status,
        transactionCount: source.transactionCount,
        error: errorText?.slice(0, 255),
      };
    });
    if (persistTransactions) {
      try {
        await this.userSyncStateService.updateSourceResults(firebaseId, persistedSourceResults);
      } catch (error: any) {
        errors.push({
          operation: 'source-status-save',
          message: error?.message ?? String(error),
        });
      }
    }

    const receivedAt = new Date();
    const suspectedDuplicates = this.findAdminSuspectedDuplicates(sourceResults);
    if (!persistTransactions) {
      const { duplicateGroups } = dedupeProviderTransactions(normalizedTransactions);
      await this.notifyProviderDuplicates(
        firebaseId,
        'admin diagnostic date-range pull',
        duplicateGroups,
      );
    }
    const providerFailedCompletely = sourceResults.every(source => source.status === 'failed');
    const status: AdminFeezbackDateRangePullResult['status'] = providerFailedCompletely
      ? 'failed'
      : errors.length > 0
        ? 'partial'
        : 'success';

    const result: AdminFeezbackDateRangePullResult = {
      diagnosticId,
      persistenceMode: persistTransactions ? 'persist' : 'diagnostic',
      status,
      request,
      response: {
        receivedAt: receivedAt.toISOString(),
        durationMs: receivedAt.getTime() - sentAt.getTime(),
        bank: this.sanitizeAdminProviderResult(bank),
        card: this.sanitizeAdminProviderResult(card),
        errors,
      },
      sourceResults,
      totalTransactions: normalizedTransactions.length,
      normalizedTransactions,
      suspectedDuplicates,
      databaseSaveResult,
      ...(databaseSaveError ? { databaseSaveError } : {}),
    };

    if (persistTransactions && !databaseSaveError && normalizedTransactions.length > 0 && status !== 'failed') {
      const failureReason = errors.length > 0
        ? errors
          .map(error => `${error.operation}: ${error.message ?? error.code ?? 'unknown'}`)
          .join(', ')
        : undefined;
      await this.markConnectedCacheReady(
        firebaseId,
        status === 'partial' ? 'partial_success' : 'success',
        databaseSaveResult?.saved ?? 0,
        failureReason,
      );
    }

    this.logAdminPullSummary(result);
    return result;
  }

  private logAdminPullSummary(result: AdminFeezbackDateRangePullResult): void {
    const sourceLines = result.sourceResults.map(source => {
      const type = source.type === 'bank' ? 'Bank account' : 'Credit card';
      const identifier = '***' + (source.sourceId || '').replace(/\D/g,'').slice(-4);
      return `  - ${type} ${identifier} | ${source.status} | transactions=${source.transactionCount}`;
    });
    this.logger.log([
      `[Feezback pull summary] status=${result.status} | mode=${result.persistenceMode} | diagnosticId=${result.diagnosticId}`,
      ...(sourceLines.length > 0 ? sourceLines : ['  - No payment sources were returned']),
    ].join('\n'));
  }

  private findAdminSuspectedDuplicates(
    sourceResults: AdminFeezbackDateRangePullResult['sourceResults'],
  ): AdminFeezbackSuspectedDuplicate[] {
    const groups = new Map<string, {
      source: AdminFeezbackDateRangePullResult['sourceResults'][number];
      transaction: NormalizedTransaction;
      noteHash: string;
      ids: Set<string>;
    }>();

    for (const source of sourceResults) {
      for (const transaction of source.normalizedTransactions) {
        const date = transaction.transactionDate instanceof Date
          ? transaction.transactionDate.toISOString().slice(0, 10)
          : new Date(transaction.transactionDate).toISOString().slice(0, 10);
        const merchant = transaction.merchantName.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
        const noteHash = createHash('sha256').update(transaction.note ?? '').digest('hex');
        const fingerprintInput = [
          source.type,
          source.resourceId,
          transaction.paymentIdentifier ?? '',
          date,
          merchant,
          Number(transaction.amount).toFixed(2),
          (transaction.currency ?? 'ILS').toUpperCase(),
          noteHash,
        ].join('|');
        const fingerprint = createHash('sha256').update(fingerprintInput).digest('hex');
        const group = groups.get(fingerprint) ?? {
          source,
          transaction,
          noteHash,
          ids: new Set<string>(),
        };
        group.ids.add(transaction.externalTransactionId);
        groups.set(fingerprint, group);
      }
    }

    return [...groups.entries()]
      .filter(([, group]) => group.ids.size > 1)
      .map(([fingerprint, group]) => ({
        fingerprint,
        sourceType: group.source.type,
        sourceId: group.source.sourceId,
        resourceId: group.source.resourceId,
        transactionDate: group.transaction.transactionDate instanceof Date
          ? group.transaction.transactionDate.toISOString().slice(0, 10)
          : new Date(group.transaction.transactionDate).toISOString().slice(0, 10),
        merchantName: group.transaction.merchantName,
        amount: Number(group.transaction.amount),
        currency: group.transaction.currency ?? 'ILS',
        noteHash: group.noteHash,
        externalTransactionIds: [...group.ids].sort(),
      }));
  }

  private serializeAdminPullError(error: any): Record<string, unknown> {
    return {
      name: error?.name ?? 'Error',
      message: error?.message ?? String(error),
      status: error?.status ?? error?.response?.status,
      code: error?.code,
      method: error?.method,
      url: error?.url,
      responseBody: error?.responseBody ?? error?.response?.data,
    };
  }

  /** Remove processing internals and server file paths from the admin trace. */
  private sanitizeAdminProviderResult(result: any | null): any | null {
    if (result === null) return null;
    const {
      normalizedTransactions: _normalizedTransactions,
      savedFiles: _savedFiles,
      databaseSaveResult: _databaseSaveResult,
      __durationMs: _durationMs,
      ...providerResult
    } = result;
    return providerResult;
  }

  /**
   * Direct/Debit-card detection per Feezback's Open Banking guarantee:
   * credit cards ALWAYS return balances, direct/debit cards NEVER do.
   *
   * MUST only be called with a card object taken from a SUCCESSFUL
   * `getUserCards(..., { withBalances: true })` response. When the cards
   * fetch fails, nothing may be inferred — callers must abort that card's
   * sync and write no isDirect value (never guess).
   */
  private determineIsDirect(card: any): boolean {
    return !(Array.isArray(card?.balances) && card.balances.length > 0);
  }

  /**
   * True when a per-source sync status makes the source eligible for the
   * login-time retry pass. Legacy skipped_direct rows are retryable so old
   * Direct cards join ordinary card-feed imports after this upgrade.
   */
  static isRetryablePendingStatus(status: string): boolean {
    return status === 'failed' || status === 'not_synced' || status === 'skipped_direct';
  }

  private static hasStoredConsent(source: { consentId?: string | null }): boolean {
    return typeof source.consentId === 'string' && source.consentId.trim().length > 0;
  }

  private withoutConsentResult(source: SourceResult): SourceResult {
    // No provider call or outcome write: retained historical sources are not pending work.
    return { type: source.type, sourceId: source.sourceId, sourceRecordId: source.sourceRecordId,
      connectionRole: source.connectionRole, status: 'not_synced', transactionCount: 0 };
  }

  /**
   * Upsert Source rows using the (userId, sourceName) unique index.
   * Race-safe and idempotent. Falsy sourceName entries are skipped.
   * The `bill` FK column is omitted so an existing linkage isn't clobbered.
   * `resourceId` is preserved on update via COALESCE — never overwritten with NULL.
   *
   * `isDirect` handling (card feed only):
   *   - Bank upserts never pass isDirect → the parameter is NULL → the
   *     COALESCE keeps whatever is stored. Bank rows themselves stay NULL.
   *   - Card upserts pass true/false ONLY when determined from a successful
   *     balances fetch; a null/undefined incoming value never overwrites a
   *     stored non-null value (COALESCE(VALUES(isDirect), isDirect)).
   */
  private async markDeletedProviderSources(
    owner: string,
    deleted: Array<{ type: SourceType; name: string; item: { resourceId?: string; aspspCode?: string } }>,
    active: Array<{ type: SourceType; name: string; resourceId?: string }>,
    observedAt: Date,
  ) {
    const activeIds = new Set(active.map(source => source.resourceId));
    const activeNames = new Set(active.map(source => `${source.type}:${source.name}`));
    for (const { type, name, item } of deleted) {
      if (!item.resourceId || activeIds.has(item.resourceId)) continue;
      // Existing resource IDs are authoritative. The guarded name fallback also
      // handles already-unlinked rows with the same verified institution.
      await this.sourceRepository.query(
        `UPDATE source s LEFT JOIN user_source_sync_state a ON a.userId=s.userId AND a.sourceRecordId=s.id
         SET s.providerDeletedAt=?
         WHERE s.userId=? AND s.connectionRole=? AND s.sourceType=?
           AND (s.metadataVerifiedAt IS NULL OR s.metadataVerifiedAt<=?)
           AND (s.providerDeletedAt IS NULL OR s.providerDeletedAt<=?)
           AND (a.consentVerifiedAt IS NULL OR a.consentVerifiedAt<=?)
           AND (a.resourceId=? OR (NULLIF(a.resourceId,'') IS NULL AND s.sourceName=? AND s.aspspCode=?))`,
        [observedAt, owner, this.connectionRole, type, observedAt, observedAt, observedAt,
          item.resourceId, name && !activeNames.has(`${type}:${name}`) ? name : null,
          normalizeAspspCode(item.aspspCode) ?? null],
      );
    }
  }

  private async upsertSources(
    userId: string,
    sourceType: SourceType,
    items: Array<{ sourceName: string; resourceId: string | null; isDirect?: boolean | null; aspspCode?: string }>,
    verifiedAt = new Date(),
    verifiedConnection = false,
  ): Promise<void> {
    const failures = [];
    // resourceId is intentionally not persisted here — the Feezback resourceId
    // lives in user_source_sync_state (used by pullOneSource/retrySource). The
    // `source` table only maps an account/card to a Bill for bookkeeping.
    for (const { sourceName, isDirect, aspspCode } of items) {
      if (!sourceName) continue;
      try {
      // Defense in depth: only card upserts may carry a non-null isDirect.
      const isDirectParam =
        sourceType === SourceType.CREDIT_CARD && typeof isDirect === 'boolean' ? isDirect : null;
      await this.sourceRepository.query(
        `INSERT INTO source (\`userId\`, \`sourceName\`, \`sourceType\`, \`isDirect\`, \`connectionRole\`, \`metadataVerifiedAt\`, \`aspspCode\`)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           \`sourceType\` = VALUES(\`sourceType\`),
           \`isDirect\` = IF(\`metadataVerifiedAt\` IS NULL OR \`metadataVerifiedAt\` <= VALUES(\`metadataVerifiedAt\`), COALESCE(VALUES(\`isDirect\`), \`isDirect\`), \`isDirect\`),
           \`aspspCode\` = IF(\`metadataVerifiedAt\` IS NULL OR \`metadataVerifiedAt\` <= VALUES(\`metadataVerifiedAt\`), COALESCE(VALUES(\`aspspCode\`), \`aspspCode\`), \`aspspCode\`),
           \`providerDeletedAt\` = IF(? AND \`providerDeletedAt\` < VALUES(\`metadataVerifiedAt\`), NULL, \`providerDeletedAt\`),
           \`metadataVerifiedAt\` = GREATEST(COALESCE(\`metadataVerifiedAt\`, VALUES(\`metadataVerifiedAt\`)), VALUES(\`metadataVerifiedAt\`))`,
        [userId, sourceName, sourceType, isDirectParam, this.connectionRole, verifiedAt, aspspCode ?? null, verifiedConnection],
      );
      } catch (error) {
        failures.push(bankingIssue(this.logger, 'connection_save', userId, 'permanent_source_write_failed', error,
          { sourceId: sourceName, connectionRole: this.connectionRole }));
      }
    }
    if (failures.length) throw new BankingBatchError(failures, items.length - failures.length);
  }

  /**
   * Refresh `Source` rows from the live Feezback API (accounts + cards),
   * ensure the user has OPEN_BANKING module access, and pre-populate
   * `user_source_sync_state` with status='not_synced' for every discovered source.
   *
   * Idempotent — safe to call from the webhook handler AND from the
   * /transactions/post-consent-sync endpoint. Does NOT trigger transaction sync.
   */
  async refreshUserSources(firebaseId: string, eventLabel: string, readiness?: DirectCardReadiness): Promise<DisconnectionTargets> {
    const result = await connectionOperation(firebaseId, () => this.refreshUserSourcesUnlocked(firebaseId, eventLabel, readiness));
    publishBankingSources(firebaseId);
    return result;
  }

  private async refreshUserSourcesUnlocked(firebaseId: string, eventLabel: string, readiness?: DirectCardReadiness): Promise<DisconnectionTargets> {
    const observedAt = new Date();
    bankingFlowTrace(this.logger, 'discovery_started', firebaseId, {lastSourcesRefreshAttemptAt:observedAt});
    const owner = await this.userRepository.findOne({ where: { firebaseId } });
    if (!owner) throw new BadRequestException('User not found');
    if (usesSyntheticOpenBanking(owner.email)) throw new BadRequestException({ code: 'SYNTHETIC_OPEN_BANKING', message: 'Synthetic connection' });
    const manual = eventLabel === 'permissions-refresh';
    const subs = [feezbackSub(firebaseId), feezbackSub(firebaseId, true)];
    const results = await Promise.allSettled(subs.map(sub =>
      this.identityScope.run(sub, () => this.refreshIdentitySources(firebaseId, eventLabel, sub, observedAt, readiness))));
    const connected = results.some(r => r.status === 'fulfilled' && r.value.connected);
    const complete = results.every(r => r.status === 'fulfilled' && r.value.complete);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    let issue = complete ? undefined : rejected[0]?.reason instanceof BankingBatchError ? rejected[0].reason.issues[0]
      : results.flatMap(r => r.status === 'fulfilled' ? r.value.issues : [])[0]
        ?? bankingIssue(this.logger, 'consent_check', firebaseId, 'partial_source_discovery');
    let saved: boolean;
    let reconciled = complete;
    try {
      const fullyDisconnected = complete && !connected && results.every(result=>result.status==='fulfilled' && result.value.permissions?.length===0 && result.value.reconciliation);
      if (complete) for (const [index,result] of results.entries()) {
        if (result.status === 'fulfilled' && result.value.reconciliation) {
          const scope = result.value.reconciliation;
          if (fullyDisconnected && index===results.length-1)
            await this.userSyncStateService.reconcileSourceConsents(firebaseId,scope.role,scope.verified,observedAt,scope.protectedIds,true);
          else await this.userSyncStateService.reconcileSourceConsents(firebaseId,scope.role,scope.verified,observedAt,scope.protectedIds);
        }
      }
    } catch (error) {
      reconciled = false;
      issue = bankingIssue(this.logger,'connection_save',firebaseId,'consent_cleanup_failed',error);
    }
    try {
      saved = await this.userSyncStateService.recordSourcesRefreshResult(firebaseId, observedAt, {
        connected, complete:reconciled, failureReason:issue ? `${issue.code}|${issue.errorId}` : undefined,
      });
    } catch(error) {
      throw new BankingBatchError([bankingIssue(this.logger,'connection_save',firebaseId,'refresh_result_not_saved',error)]);
    }
    bankingFlowTrace(this.logger, 'discovery_result', firebaseId, {lastSourcesRefreshAttemptAt:observedAt,
      ...(reconciled && saved !== false ? {lastSourcesRefreshAt:observedAt} : {}),
      sourcesRefreshFailureReason:issue ? issue.code : null},
      saved === false ? 'stale_result_rejected' : reconciled ? 'complete' : 'incomplete');
    if (saved === false) throw new BankingBatchError([bankingIssue(this.logger, 'connection_save', firebaseId, 'stale_sources_refresh')]);
    // Only an explicitly approved trial enrollment may react to connection verification.
    if (connected && !manual) {
      await this.openBankingEnrollment?.connectionVerified(firebaseId);
    }
    if (rejected.length) throw rejected[0].reason;
    if (!reconciled) throw new BankingBatchError([issue!]);
    return {consents:results.flatMap(result=>result.status==='fulfilled' ? result.value.permissions : []),
      complete:true,hasOpenBanking:connected,errors:[]};
  }

  private async refreshIdentitySources(firebaseId: string, eventLabel: string, sub: string, verifiedAt = new Date(), readiness?: DirectCardReadiness): Promise<{ connected: boolean; complete: boolean; permissions: any[]; issues: BankingIssue[]; reconciliation?: {role:ConnectionRole;verified:Array<{type:'bank'|'card';sources:string[]}>;verifiedAt:Date;protectedIds:string[]} }> {
    const issues: BankingIssue[] = [];
    const masked = firebaseId?.length >= 8 ? firebaseId.substring(0, 8) + '...' : (firebaseId ?? '?');
    const prefix = `[FeezbackSourceSync][${eventLabel}]`;

    // No pre-mark: triggerFullSync (when called by post-consent / login) will
    // atomically acquire the DB lock and set status='running' itself. Calling
    // markSyncRunning here would acquire that very lock and starve the
    // subsequent triggerFullSync of it. The frontend doesn't poll during this
    // refresh anyway — the post-consent endpoint awaits it before returning 200.

    let user: User | null = null;
    try {
      user = await this.userRepository.findOne({ where: { firebaseId } });
      if (!user) this.logger.warn(`${prefix} Internal user NOT found firebaseId=${masked}`);
    } catch (error: any) {
      this.logger.error(`${prefix} Failed to resolve user firebaseId=${masked}: ${error?.message}`, error?.stack);
    }
    const userName = user ? [user.fName, user.lName].filter(Boolean).join(' ') : masked;

    // Called from provider webhooks, admin discovery, enrollment resume and
    // daily pending-enrollment recovery. OPEN_BANKING
    // *permission* is governed entirely by the subscription plan (see
    // BillingService.hasModuleAccess) — this method does not grant access.
    // It only flips User.hasOpenBanking, which records that the user
    // currently has a verified valid consent linked to a source, independent of
    // whether their plan currently includes the module. If a caller does
    // reach here without a real Feezback consent, the API calls below 404
    // and the BadGatewayException prevents the user from being updated.

    let bankError: string | null = null;
    let cardError: string | null = null;

    // Consent-list failure cannot prove absence. Validate before applying any source changes.
    let consents: any[];
    try {
      const response = await this.feezbackApiService.getUserConsents(sub, true);
      if (!Array.isArray(response?.consents) || response.consents.some(c => !c?.resourceId)) throw new Error('Malformed consents');
      consents = response.consents;
    } catch (error) {
      throw new BankingBatchError([bankingIssue(this.logger, 'consent_check', firebaseId, 'consent_read_failed', error,
        { connectionRole: this.connectionRole })]);
    }

    let accounts: any[] = [];
    try {
      const accountsResponse = consents.length ? await this.feezbackApiService.getUserAccounts(sub, { preventUpdate: true, withInvalid: true }) : { accounts: [] };
      if (!Array.isArray(accountsResponse?.accounts) || accountsResponse.accounts.some(a => !a?.resourceId || !a?.iban)) throw new Error('Malformed sources');
      accounts = accountsResponse?.accounts ?? [];
      const bankItems = validConnectedSources(consents, accounts)
        .map((acc: any) => {
          const rawId = acc?.iban?.trim().slice(-7);
          if (!rawId) return null;
          return {
            sourceName: this.deriveSourceName(rawId, acc?.currency),
            resourceId: acc?.resourceId ?? null,
            aspspCode: normalizeAspspCode(acc.aspspCode),
          };
        })
        .filter((x): x is { sourceName: string; resourceId: string | null; aspspCode: string | undefined } => x !== null);
      await this.upsertSources(firebaseId, SourceType.BANK_ACCOUNT, bankItems, verifiedAt, true);
    } catch (error: any) {
      const failures = error instanceof BankingBatchError ? error.issues : [bankingIssue(this.logger, 'consent_check', firebaseId, 'accounts_read_failed', error, {connectionRole:this.connectionRole})];
      issues.push(...failures);
      bankError = failures.map(issue=>`${issue.code}|${issue.errorId}`).join(',');
    }

    let cards: any[] = [];
    try {
      // withBalances=true — balances are the Direct/Debit-card signal (credit
      // cards always return balances, direct cards never do), so discovery
      // determines isDirect and persists it on the Source row BEFORE any
      // transaction pull can happen.
      const cardsResponse = consents.length ? await this.feezbackApiService.getUserCards(sub, { withBalances: true, withInvalid: true, strictResponse: true }) : { cards: [] };
      if (!Array.isArray(cardsResponse?.cards) || cardsResponse.cards.some(c => !c?.resourceId || !c?.maskedPan)) throw new Error('Malformed sources');
      cards = (cardsResponse?.cards ?? []).map(card => {
        const ready = canClassifyDirectCard(card, sub, readiness);
        const validShape = card.balances == null || Array.isArray(card.balances);
        const classification = ready && validShape ? this.determineIsDirect(card) : null;
        this.logger.log('[OpenBankingCardKind] ' + JSON.stringify({userId:firebaseId,event:eventLabel,
          connectionRole:this.connectionRole,consentId:card.consentId,
          source:'***'+String(card.maskedPan).slice(-4),ready,
          balancesPresent:Object.prototype.hasOwnProperty.call(card,'balances'),
          balanceCount:Array.isArray(card.balances)?card.balances.length:undefined,
          validShape,decision:classification===null?'preserve':classification?'direct':'credit'}));
        return {...card,__directClassification:classification};
      });
      const activeCardIds = new Set(validConnectedSources(consents,cards).map(c=>c.resourceId));
      const cardItems = validConnectedSources(consents, cards)
        .map((card: any) => {
          const rawId = card?.maskedPan?.match(/(\d{4})$/)?.[1];
          if (!rawId) return null;
          return {
            sourceName: this.deriveSourceName(rawId, card?.currency),
            resourceId: card?.resourceId ?? null,
            aspspCode: normalizeAspspCode(card.aspspCode),
            isDirect: activeCardIds.has(card.resourceId) ? card.__directClassification : null,
          };
        })
        .filter((x): x is { sourceName: string; resourceId: string | null; isDirect: boolean | null; aspspCode: string | undefined } => x !== null);
      await this.upsertSources(firebaseId, SourceType.CREDIT_CARD, cardItems, verifiedAt, true);
    } catch (error: any) {
      const failures = error instanceof BankingBatchError ? error.issues : [bankingIssue(this.logger, 'consent_check', firebaseId, 'cards_read_failed', error, {connectionRole:this.connectionRole})];
      issues.push(...failures);
      cardError = failures.map(issue=>`${issue.code}|${issue.errorId}`).join(',');
    }

    // If BOTH bank and card fetches failed, Feezback is fully unavailable for
    // this user — abort early so the post-consent endpoint can return a 502
    // and the dialog can show a clear "service unavailable" message instead of
    // running a transaction sync against an empty/stale source list.
    if (bankError && cardError) {
      throw new BankingBatchError(issues);
    }

    // A successful HTTP response (including an empty list) is not proof of onboarding.
    const connected = validConnectedSources(consents, [...accounts, ...cards]).length > 0;


    console.log(`\n════════════════════════════════════`);
    if (eventLabel === 'UserDataIsAvailable') {
      console.log(`  DATA AVAILABLE WEBHOOK ARRIVED`);
      console.log(`  Arrived at: ${new Date().toISOString()}`);
    }
    console.log(`  SOURCE DISCOVERY  (${eventLabel})`);
    console.log(`  User: ${userName}`);
    console.log(`  (verified active sources below; provider history is excluded)`);
    console.log(`════════════════════════════════════`);
    if (bankError) {
      console.log(`  ✗ Bank — ERROR: ${bankError}`);
    } else {
      const seenBank = new Set<string>();
      const activeAccounts = validConnectedSources(consents, accounts);
      console.log(`  Bank provider rows: received=${accounts.length}, verifiedActive=${activeAccounts.length}, inactiveOrUnverified=${accounts.length-activeAccounts.length}`);
      const uniqueAccounts = activeAccounts.filter((acc: any) => {
        const rawId = acc?.iban?.trim().slice(-7);
        const sn = rawId ? this.deriveSourceName(rawId, acc?.currency) : null;
        if (!sn || seenBank.has(sn)) return false;
        seenBank.add(sn);
        return true;
      });
      console.log(`  Bank (${uniqueAccounts.length}):`);
      for (const acc of uniqueAccounts) {
        const rawId = acc?.iban?.trim().slice(-7);
        const sn = this.deriveSourceName(rawId, acc?.currency);
        console.log(`    •  ***${sn.replace(/\D/g,'').slice(-4)}   verifiedConsent=true`);
      }
    }
    if (cardError) {
      console.log(`  ✗ Cards — ERROR: ${cardError}`);
    } else {
      const seenCard = new Set<string>();
      const activeCards = validConnectedSources(consents, cards);
      console.log(`  Card provider rows: received=${cards.length}, verifiedActive=${activeCards.length}, inactiveOrUnverified=${cards.length-activeCards.length}`);
      const uniqueCards = activeCards.filter((card: any) => {
        const rawId = card?.maskedPan?.match(/(\d{4})$/)?.[1];
        const sn = rawId ? this.deriveSourceName(rawId, card?.currency) : null;
        if (!sn || seenCard.has(sn)) return false;
        seenCard.add(sn);
        return true;
      });
      console.log(`  Cards (${uniqueCards.length}):`);
      for (const card of uniqueCards) {
        const rawId = card?.maskedPan?.match(/(\d{4})$/)?.[1];
        const sn = this.deriveSourceName(rawId, card?.currency);
        const directMark = card.__directClassification === true ? '   [DIRECT]' : '';
        console.log(`    •  ***${sn.replace(/\D/g,'').slice(-4)}   verifiedConsent=true${directMark}`);
      }
    }
    console.log(`════════════════════════════════════\n`);

    // Awaited (not fire-and-forget): callers that await refreshUserSources —
    // notably the admin pull-source self-heal — read user_source_sync_state
    // immediately after. If this stayed `void`, refreshUserSources would
    // resolve before resourceId/consentId are written, and the follow-up
    // retrySource would wrongly see "resourceId not found in DB" (a race).
    // Persistence failures propagate; discovery must not claim full success.
    await this.markDeletedProviderSources(firebaseId, [
      ...accounts.filter(providerSourceDeleted).map(a => ({
        type: SourceType.BANK_ACCOUNT, name: this.deriveSourceName(a.iban?.trim().slice(-7), a.currency), item: a,
      })),
      ...cards.filter(providerSourceDeleted).map(c => ({
        type: SourceType.CREDIT_CARD, name: this.deriveSourceName(c.maskedPan?.trim().slice(-4), c.currency), item: c,
      })),
    ], [
      ...validConnectedSources(consents, accounts).map(a => ({
        type: SourceType.BANK_ACCOUNT, name: this.deriveSourceName(a.iban?.trim().slice(-7), a.currency), resourceId: a.resourceId,
      })),
      ...validConnectedSources(consents, cards).map(c => ({
        type: SourceType.CREDIT_CARD, name: this.deriveSourceName(c.maskedPan?.trim().slice(-4), c.currency), resourceId: c.resourceId,
      })),
    ], verifiedAt);
    await this.prePopulateSourceResults(firebaseId, connectedSourcesWithCurrentConsent(consents, accounts), connectedSourcesWithCurrentConsent(consents, cards), verifiedAt);
    const verified: Array<{type:'bank'|'card';sources:string[]}> = [
      ...(!bankError ? [{ type: 'bank' as const, sources: connectedSourcesWithCurrentConsent(consents, accounts).map(a => this.deriveSourceName(a.iban.trim().slice(-7), a.currency)) }] : []),
      ...(!cardError ? [{ type: 'card' as const, sources: connectedSourcesWithCurrentConsent(consents, cards).map(c => this.deriveSourceName(c.maskedPan.slice(-4), c.currency)) }] : []),
    ];
    const knownStatuses = ['valid', 'expired', 'rejected', 'revoked', 'invalid', 'revokedbypsu', 'terminatedbytpp', 'noanswer', 'suspendedbyaspsp', 'suspendedbytpp', 'received', 'partiallyauthorised', 'waitingforinitialfetch', 'initialfetchfailed'];
    const protectedIds = consents.filter(c => !knownStatuses.includes(String(c.consentStatus).toLowerCase())).map(c => c.resourceId);
    const unknownSourceState = [...accounts,...cards].some(source=>source.consentStatus && !knownStatuses.includes(String(source.consentStatus).toLowerCase()));
    const unresolved = consents.some(c=>['received','partiallyauthorised','waitingforinitialfetch','initialfetchfailed'].includes(String(c.consentStatus).toLowerCase()));

    // The aggregate caller stamps freshness only after complete persistence.
    const stored = await this.sourceRepository.find({ where: { userId: firebaseId, connectionRole: this.connectionRole } });
    const permissions = consents.filter(c => !['terminatedbytpp', 'revokedbypsu', 'expired', 'rejected', 'noanswer'].includes(String(c.consentStatus).toLowerCase())).map(c => ({
      consentId: c.resourceId, connectionRole: this.connectionRole, status: c.consentStatus ?? 'unknown',
      sources: [...accounts.map(a => ({ ...a, sourceType: SourceType.BANK_ACCOUNT })), ...cards.map(a => ({ ...a, sourceType: SourceType.CREDIT_CARD }))]
        .filter(s => !providerSourceDeleted(s) && (s.consentId === c.resourceId || s.relatedConsents?.some(r => r.resourceId === c.resourceId)))
        .map(s => {
          const name = s.sourceType === SourceType.BANK_ACCOUNT ? this.deriveSourceName(s.iban.trim().slice(-7), s.currency)
            : this.deriveSourceName(s.maskedPan.slice(-4), s.currency);
          return { sourceRecordId: stored.find(row => row.sourceType === s.sourceType && row.sourceName === name)?.id ?? null,
            sourceName: name, sourceType: s.sourceType, resourceId: s.resourceId };
        }),
    }));
    return { connected, complete: !bankError && !cardError && protectedIds.length === 0 && !unknownSourceState, permissions, issues,
      reconciliation: unresolved ? undefined : {role:this.connectionRole,verified,verifiedAt,protectedIds} };
  }


  /**
   * Write per-source debug files for inspection. For each bank account or card,
   * emits two files in src/feezback/transactions-data:
   *   - <type>-full-<paymentIdentifier>-<timestamp>.json   (raw Feezback transactions)
   *   - <type>-simple-<paymentIdentifier>-<timestamp>.json (normalized rows we persist)
   *
   * Best-effort — errors are swallowed since this is a dev/debug aid.
   */
  private saveSourceTransactionsToFile(
    type: 'bank' | 'card',
    paymentIdentifier: string,
    firebaseId: string,
    rawTransactions: any[],
    normalizedTransactions: NormalizedTransaction[],
    timestamp: string,
  ): { paymentIdentifier: string; full: string | null; simple: string | null } {
    const result = { paymentIdentifier, full: null as string | null, simple: null as string | null };
    if (!paymentIdentifier) return result;

    try {
      const baseDir = process.cwd();
      const outputDir = path.join(baseDir, 'src', 'feezback', 'transactions-data');
      if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
      }

      const metadata = {
        type,
        paymentIdentifier,
        firebaseId,
        dateGenerated: new Date().toISOString(),
        rawTransactionCount: rawTransactions.length,
        normalizedTransactionCount: normalizedTransactions.length,
      };

      const fullFilePath = path.join(outputDir, `${type}-full-${paymentIdentifier}-${timestamp}.json`);
      fs.writeFileSync(fullFilePath, JSON.stringify({ metadata, transactions: rawTransactions }, null, 2), 'utf8');
      if (fs.existsSync(fullFilePath)) result.full = fullFilePath;

      const simpleFilePath = path.join(outputDir, `${type}-simple-${paymentIdentifier}-${timestamp}.json`);
      fs.writeFileSync(simpleFilePath, JSON.stringify({ metadata, transactions: normalizedTransactions }, null, 2), 'utf8');
      if (fs.existsSync(simpleFilePath)) result.simple = simpleFilePath;
    } catch {
      /* best-effort debug aid; ignore failures */
    }

    return result;
  }

  getTppId(): string {
    return this.tppId;
  }

  getTppApiUrl(): string {
    return this.authService.getTppApiUrl();
  }

  async assertOnboardingIntroductions(firebaseId: string) {
    const manager = this.userRepository.manager;
    const intros = await readBusinessIntroductions(manager.query.bind(manager), firebaseId);
    if (intros.size > 1 && [...intros.values()].some(ready => !ready))
      throw new ConflictException('צריך להשלים את ההיכרות עם כל העסקים לפני חיבור הבנק.');
  }

  async createConsentLink(firebaseId: string, spouse = false, attempt?: string) {
    if (spouse && !(await this.getConnectionOptions(firebaseId)).offerSpouse) {
      throw new BadRequestException('Spouse connection requires an existing connection');
    }
    if (attempt) return this.feezbackApiService.createConsentLink(firebaseId, spouse, attempt);
    return spouse ? this.feezbackApiService.createConsentLink(firebaseId, true)
      : this.feezbackApiService.createConsentLink(firebaseId);
  }

  @Cron('45 2 * * *', { name: 'openBankingEnrollmentRecovery', timeZone: 'Asia/Jerusalem' })
  async recoverPendingEnrollments(): Promise<void> {
    if (!this.openBankingEnrollment) return;
    const pending = await this.openBankingEnrollment.pendingConnectionChecks();
    for (const firebaseId of pending) {
      try { await this.refreshUserSources(firebaseId, 'EnrollmentRecovery'); }
      catch { this.logger.warn('Pending open banking enrollment could not yet be verified'); }
    }
  }

  async getUserConsents(sub: string): Promise<{ consents: any[] }> {
    return this.feezbackApiService.getUserConsents(sub);
  }

  async getUserCards(sub: string, consentId: string): Promise<{ cards: any[] }> {
    return this.feezbackConsentApiService.getUserCards(sub, consentId);
  }

  async getCardBalances(sub: string, consentId: string, cardResourceId: string): Promise<any> {
    return this.feezbackConsentApiService.getCardBalances(sub, consentId, cardResourceId);
  }

  async getCardTransactions(
    sub: string,
    consentId: string,
    cardResourceId: string,
    bookingStatus: string = 'booked',
    dateFrom?: string,
    dateTo?: string,
  ): Promise<any> {
    return this.feezbackConsentApiService.getCardTransactions(
      sub,
      consentId,
      cardResourceId,
      bookingStatus,
      dateFrom,
      dateTo,
    );
  }

  async getAccessToken(sub: string): Promise<string> {
    try {
      const token = await this.authService.getAccessToken(sub);
      return token;
    } catch (error: any) {
      // this.logger.error(
      //   `Error getting access token: ${error?.message}`,
      //   error?.stack,
      // );

      if (error?.response?.data) {
        // this.logger.error(
        //   `Feezback error response: ${JSON.stringify(error.response.data)}`,
        // );
      }

      throw error;
    }
  }

  async getUserAccounts(sub: string): Promise<any> {
    const firebaseId = sub.endsWith('_sub') ? sub.slice(0, -4) : null;
    const subs = firebaseId ? await this.userSubs(firebaseId) : [sub];
    const reads = await Promise.allSettled(subs.map(identity => this.feezbackApiService.getUserAccounts(identity,
      { preventUpdate: true, withInvalid: false, withBalances: true })));
    const successful = reads.filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled');
    if (!successful.length) throw (reads[0] as PromiseRejectedResult).reason;
    const accounts = successful.flatMap(r => r.value?.accounts ?? []).filter(account => !providerSourceDeleted(account));
    return reads.length === 1 ? { ...successful[0].value, accounts } : {
      accounts, partial: successful.length !== reads.length,
    };
  }

  /**
   * Gets transactions for a specific account
   * @param sub - User identifier (e.g., "AxFm5xBcYlMTV5kb5OAnde5Rbh62_sub")
   * @param transactionsLink - Full URL to the transactions endpoint
   * @param bookingStatus - Booking status filter (default: "booked")
   * @param dateFrom - Start date for transactions (format: YYYY-MM-DD)
   * @param dateTo - End date for transactions (format: YYYY-MM-DD)
   * @returns Transactions data
   */
  async getAccountTransactions(
    sub: string,
    transactionsLink: string,
    bookingStatus: string = 'booked',
    dateFrom?: string,
    dateTo?: string,
  ): Promise<any> {
    if (sub.endsWith('_sub') && this.billingService?.importWindow) {
      const { from, to, trial } = await this.billingService.importWindow(sub.slice(0, -4));
      if (!dateFrom || !/^\d{4}-\d{2}-\d{2}$/.test(dateFrom) || dateFrom < from ||
          !dateTo || !/^\d{4}-\d{2}-\d{2}$/.test(dateTo) || dateTo > to || dateTo < dateFrom) {
        throw new BadRequestException(trial ? 'בתקופת הניסיון אפשר למשוך תנועות מהחודש הנוכחי ומשני החודשים הקודמים.'
          : 'אפשר למשוך תנועות החל מ־' + from + ' ועד היום.');
      }
    }
    const match = transactionsLink.match(/\/consents\/([^/?]+)\/accounts\/([^/?]+)\/transactions(?:[/?]|$)/);
    if (!match) {
      throw Object.assign(
        new Error('The Feezback transactions link does not contain consentId and account resourceId'),
        { status: 400, code: 'INVALID_ACCOUNT_TRANSACTIONS_LINK' },
      );
    }
    const [, consentId, accountResourceId] = match;
    // The URL supplies resource identifiers, never authorization. Resolve its
    // identity only from this authenticated user's discovered source records.
    let identitySub = sub;
    if (sub.endsWith('_sub')) {
      const firebaseId = sub.slice(0, -4);
      const sources = await this.userSyncStateService.getSourceResults(firebaseId);
      const source = sources.find(row => row.type === 'bank' && row.resourceId === decodeURIComponent(accountResourceId)
        && row.consentId === decodeURIComponent(consentId));
      if (source) identitySub = subForSource(firebaseId, source.connectionRole);
    }
    return this.feezbackConsentApiService.getAccountTransactionsByConsent(
      identitySub,
      decodeURIComponent(consentId),
      decodeURIComponent(accountResourceId),
      bookingStatus,
      dateFrom,
      dateTo,
    );
  }

  /**
   * Extracts firebaseId from context string
   * @param context - Context string (e.g., "AxFm5xBcYlMTV5kb5OAnde5Rbh62_context")
   * @returns Firebase ID
   */
  extractFirebaseIdFromContext(context: string): string {
    if (context.endsWith('_context')) {
      return context.replace('_context', '');
    }
    return context;
  }

  /**
   * Extracts sub from user identifier
   * @param user - User identifier (e.g., "AxFm5xBcYlMTV5kb5OAnde5Rbh62_sub@KNCAXnwXk1")
   * @returns Sub identifier
   */
  extractSubFromUser(user: string): string {
    // Remove @TPP_ID part
    const parts = user.split('@');
    return parts[0];
  }

  private normalizeMaskedPan(maskedPan?: string | null): string {
    return (maskedPan ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  }

  private dedupeCardsPreferActive(cards: any[]): any[] {
    const map = new Map<string, any>();
  
    for (const card of cards) {
      const key = this.normalizeMaskedPan(card?.maskedPan);
      if (!key) continue;
  
      const existing = map.get(key);
  
      // אם אין עדיין כרטיס — שמור
      if (!existing) {
        map.set(key, card);
        continue;
      }
  
      const existingExpired = existing?.consentStatus === 'expired';
      const currentExpired = card?.consentStatus === 'expired';
  
      // אם הקיים expired והחדש לא — תחליף
      if (existingExpired && !currentExpired) {
        map.set(key, card);
      }
  
      // אחרת לא עושים כלום (שומרים את הקיים)
    }
  
    return Array.from(map.values());
  }

  private readonly runningCardSyncByUser = new Map<string, Promise<any>>();

  private async getAndSaveUserCardTransactionsInternal(userId: string, sub: string, bookingStatus = 'booked', dateFrom?: string, dateTo?: string, cardResourceIds?: string | string[]): Promise<any> {
    return this.identityScope.run(sub, async () => {
      const response = await this.getAndSaveUserCardTransactionsInternalForIdentity(userId, sub, bookingStatus, dateFrom, dateTo, cardResourceIds);
      return { ...await this.attachSourceRecords(userId, sub, 'card', response), __sub: sub };
    });
  }

  private async getAndSaveUserCardTransactionsInternalForIdentity(
    userId: string,
    sub: string,
    bookingStatus: string = 'booked',
    dateFrom?: string,
    dateTo?: string,
    cardResourceIds?: string | string[],
  ): Promise<any> {
    const bounded = experimentWindow(userId); if(bounded){ dateFrom=bounded.from; dateTo=bounded.to; }
    const tCard = Date.now();

    const cardsResponse = await this.feezbackApiService.getUserCards(sub, {
      withBalances: true,
      withInvalid: false,
      preventUpdate: true,
    });
    const storedCards = await this.sourceRepository.find({where:{userId,connectionRole:this.connectionRole,sourceType:SourceType.CREDIT_CARD}});
    const cards = this.dedupeCardsPreferActive((cardsResponse?.cards ?? []).filter(card => !providerSourceDeleted(card))).map(card => {
      const name = this.deriveSourceName(card.maskedPan?.slice(-4),card.currency);
      const previous = storedCards.find(source=>source.sourceName===name)?.isDirect;
      // Positive balances prove credit; absence alone must never introduce a new Direct classification.
      const classification = Array.isArray(card.balances) && card.balances.length ? false
        : typeof previous==='boolean' ? previous : null;
      return {...card,__directClassification:classification};
    });
    const selectedCardIds = cardResourceIds
      ? new Set(Array.isArray(cardResourceIds) ? cardResourceIds : [cardResourceIds])
      : null;
    // const cards = cardsResponse?.cards || [];
    // Keep proven kinds when balances are absent; only the data-ready handler introduces Direct.
    const cardUpsertItems = (cards ?? [])
      .map((card: any) => {
        const rawId = card?.maskedPan?.match(/(\d{4})$/)?.[1];
        if (!rawId) return null;
        return {
          sourceName: this.deriveSourceName(rawId, card?.currency),
          resourceId: card?.resourceId ?? null,
          aspspCode: normalizeAspspCode(card.aspspCode),
          isDirect: card.__directClassification,
        };
      })
      .filter((x): x is { sourceName: string; resourceId: string | null; isDirect: boolean | null; aspspCode: string | undefined } => x !== null);
    await this.upsertSources(userId, SourceType.CREDIT_CARD, cardUpsertItems, new Date(tCard));

    // Direct cards now use the same card-feed import and error handling as credit cards.
    const directCardsResult: any[] = [];
    const syncableCards = cards ?? [];
    const filteredCards = selectedCardIds
      ? syncableCards.filter(card => selectedCardIds.has(card?.resourceId))
      : syncableCards;

    const cardInfoMap: Record<string, any> = {};
    const cardsResult: any[] = [];

    // ✅ נשמור טרנזקציות עם מטא — משמש גם ל-DB וגם לפיצול לקובץ דיבוג לפי כרטיס
    const allTransactionsForDb: any[] = [];

    // ✅ חלוקה לפי כרטיס לקובץ — keyed by card.resourceId (cardId), not name.
    // displayName/maskedPan are still preserved inside __cardMeta for human-friendly logs.
    const transactionsByCard: Record<string, any[]> = {};

    const cardErrors: Array<{
      cardResourceId: string;
      consentId: string | null;
      displayName: string;
      maskedPan: string | null;
      currency: string | null;
      status?: number;
      code?: string;
      message: string;
      responseData?: any;
      method?: string;
      url?: string;
    }> = [];

    // Fetch all card transactions in parallel
    const cardFetchResults = await Promise.all(
      filteredCards.map(async (card: any) => {
        const cardId = card?.resourceId;
        if (!cardId) {
          this.logger.warn('Skipping card without resourceId');
          return null;
        }

        const consentId =
          card?.consentId ||
          card?.relatedConsents?.[0]?.resourceId ||
          null;

        const cardName =
          card?.displayName ||
          card?.name ||
          card?.maskedPan ||
          cardId;

        try {
          if (card.__directClassification === null) {
            throw Object.assign(new Error('Card data readiness has not been verified'),{code:'CARD_DATA_NOT_READY'});
          }
          if (!consentId) {
            throw Object.assign(new Error('Missing consentId for card'), { status: 400 });
          }

          const transactionsResponse =
            await this.feezbackConsentApiService.getCardTransactions(
              sub,
              consentId,
              cardId,
              bookingStatus,
              dateFrom,
              dateTo,
            );
          const providerResponseReceivedAt = new Date().toISOString();

          const transactions = this.extractCardTransactions(transactionsResponse);
          const cardMeta = {
            cardResourceId: cardId,
            displayName: cardName,
            maskedPan: card?.maskedPan ?? null,
            currency: card?.currency ?? null,
            consentId,
            providerResponseReceivedAt,
          };
          const transactionsWithMeta = transactions.map((tx: any) => ({ ...tx, __cardMeta: cardMeta }));

          return { card, cardId, cardName, consentId, transactions, transactionsWithMeta, rawResponse: transactionsResponse, failed: false };
        } catch (err: any) {
          const status = err?.status ?? err?.response?.status;
          const code = err?.code;
          const message = err?.message || 'Unknown error';
          this.logger.warn(
            `[CardFetch] Failed | card=${cardName} | consent=${consentId} | status=${status} | error=${message}`,
          );
          return {
            card, cardId, cardName, consentId: consentId ?? null,
            transactions: [] as any[], transactionsWithMeta: [] as any[],
            failed: true, err: {
              status,
              code,
              message,
              responseData: err?.responseBody ?? err?.response?.data,
              method: err?.method,
              url: err?.url,
            },
          };
        }
      }),
    );

    for (const result of cardFetchResults) {
      if (!result) continue; // skipped (no resourceId)

      const { card, cardId, cardName, consentId, transactions, transactionsWithMeta, rawResponse, failed } = result as any;
      cardInfoMap[cardId] = card;

      if (failed) {
        const { status, code, message, responseData, method, url } = (result as any).err;
        cardErrors.push({ cardResourceId: cardId, consentId, displayName: cardName, maskedPan: card?.maskedPan ?? null, currency: card?.currency ?? null, status, code, message, responseData, method, url });
        if (!(cardId in transactionsByCard)) {
          transactionsByCard[cardId] = [{ __cardMeta: { cardResourceId: cardId, displayName: cardName, maskedPan: card?.maskedPan ?? null, currency: card?.currency ?? null, consentId }, __error: { status, code, message } }];
        }
      } else {
        transactionsByCard[cardId] = transactionsWithMeta;
        allTransactionsForDb.push(...transactionsWithMeta);
        cardsResult.push({ cardResourceId: cardId, displayName: cardName, maskedPan: card?.maskedPan, currency: card?.currency, consentId, transactions, rawResponse });
      }
    }


    // Build valid-card set from cards successfully fetched (withInvalid=false already filters at API level).
    // Filtering by cardResourceId keeps historical transactions after consent renewal, where old
    // transactions still carry the old consentId even though the card itself has a valid consent.
    const validCardIds = new Set<string>(
      cardFetchResults
        .filter((r): r is NonNullable<typeof r> => !!r && !r.failed)
        .map(r => r.cardId),
    );

    // Normalize only — DB persistence is handled by the caller (doFullSync).
    let normalizedTransactions: NormalizedTransaction[] = [];
    let processingError: string | null = null;
    const databaseSaveResult: { saved: number; skipped: number; message: string } | null = null;
    for (const cardId of validCardIds) {
      const received = allTransactionsForDb.filter(tx => tx.__cardMeta?.cardResourceId === cardId);
      try {
        normalizedTransactions.push(...this.normalizeCardTransactions(received, cardInfoMap, new Set([cardId])));
      } catch (error) {
        const card = filteredCards.find(c => c.resourceId === cardId);
        const issue = bankingIssue(this.logger, 'transaction_save', userId, 'card_normalization_failed', error,
          { sourceId:card?.maskedPan, connectionRole:this.connectionRole }, {received:received.length,notSaved:received.length});
        processingError = `${issue.code}|${issue.errorId}`;
        const fetched = cardFetchResults.find(result=>result?.cardId===cardId);
        if (fetched) { fetched.failed = true; (fetched as any).err = {message:processingError,code:'NORMALIZATION_FAILED'}; }
        const successIndex = cardsResult.findIndex(result=>result.cardResourceId===cardId);
        if (successIndex >= 0) cardsResult.splice(successIndex,1);
        cardErrors.push({cardResourceId:cardId,consentId:card?.consentId ?? null,displayName:card?.name ?? '',
          maskedPan:card?.maskedPan,currency:card?.currency,message:processingError,code:'NORMALIZATION_FAILED'});
      }
    }

    // Per-card debug files: one full + one simple per card. paymentIdentifier
    // includes the currency suffix so multi-currency cards (rare) get distinct files.
    // transactionsByCard is keyed by cardId; we read display info from __cardMeta.
    const fileTimestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const savedFiles: Array<{ paymentIdentifier: string; full: string | null; simple: string | null }> = [];
    for (const cardId of Object.keys(transactionsByCard)) {
      const txs = transactionsByCard[cardId] || [];
      const maskedPan: string | undefined = txs[0]?.__cardMeta?.maskedPan ?? undefined;
      const cardCurrency: string | null = txs[0]?.__cardMeta?.currency ?? null;
      const rawId = typeof maskedPan === 'string' ? maskedPan.match(/(\d{4})$/)?.[1] : undefined;
      if (!rawId) continue;
      const paymentIdentifier = this.deriveSourceName(rawId, cardCurrency);
      const normalizedForSource = normalizedTransactions.filter(n => n.paymentIdentifier === paymentIdentifier);
      savedFiles.push(
        this.saveSourceTransactionsToFile('card', paymentIdentifier, userId, txs, normalizedForSource, fileTimestamp),
      );
    }

    const cardNormalizedCount = normalizedTransactions.length;
    const syncSummary = {
      bank: { banksProcessed: 0, transactionsFetched: 0 },
      card: {
        cardsProcessed: cardsResult.length,
        transactionsFetched: cardNormalizedCount,
      },
      system: {
        totalProcessed: cardNormalizedCount,
        savedInCurrentImport: 0,
        alreadyExisting: 0,
      },
    };

    const cardSourceResults = cardFetchResults
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
      .map((entry: any) => {
        const maskedPan: string = entry.card?.maskedPan ?? '';
        const rawId = maskedPan.match(/(\d{4})$/)?.[1] ?? entry.cardId;
        const providerIds = new Set<string>(
          (entry.transactions ?? [])
            .map((transaction: any) => transaction?.cardTransactionId)
            .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0),
        );
        return {
          type: 'card' as const,
          sourceId: this.deriveSourceName(rawId, entry.card?.currency),
          displayName: entry.cardName,
          resourceId: entry.cardId,
          consentId: entry.consentId ?? null,
          status: entry.failed ? 'failed' as const : 'success' as const,
          transactionCount: entry.transactions?.length ?? 0,
          extractedTransactions: entry.transactions ?? [],
          normalizedTransactions: normalizedTransactions.filter(
            transaction => providerIds.has(this.identityScope.getStore()?.endsWith("_sub_spouse") ? transaction.externalTransactionId.slice(0, -SPOUSE_TRANSACTION_SUFFIX.length) : transaction.externalTransactionId),
          ),
          response: entry.failed ? entry.err?.responseData ?? null : entry.rawResponse ?? null,
          error: entry.failed ? entry.err : null,
        };
      });

    const selectedDirectCardResults = directCardsResult
      .filter(card => !selectedCardIds || selectedCardIds.has(card.cardResourceId))
      .map(card => ({
        type: 'card' as const,
        sourceId: card.sourceId,
        displayName: card.displayName,
        resourceId: card.cardResourceId,
        consentId: card.consentId ?? null,
        status: 'skipped_direct' as const,
        transactionCount: 0,
        extractedTransactions: [],
        normalizedTransactions: [],
        response: null,
        error: null,
      }));

    const result = {
      asOf: new Date().toISOString(),
      bookingStatus,
      dateFrom,
      dateTo,

      // Normalized fields (aligned with bank response shape)
      transactions: allTransactionsForDb,
      totalTransactions: allTransactionsForDb.length,
      accountsProcessed: filteredCards.length,
      databaseSaveResult,

      // Card-specific fields
      cardsProcessed: filteredCards.length,
      cardsSucceeded: cardsResult.length,
      cardsFailed: cardErrors.length,
      cardsSkippedDirect: directCardsResult.length,
      // Direct/Debit cards intentionally excluded from the card feed
      // (their transactions arrive via the bank-account feed).
      directCards: directCardsResult,

      savedFiles,
      normalizedTransactions,
      processingError,
      cards: cardsResult,
      cardErrors,
      sourceResults: [...cardSourceResults, ...selectedDirectCardResults],

      syncSummary,
    };

    return { ...result, __durationMs: Date.now() - tCard };
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Runs `fn` over `items` with at most `limit` concurrent executions,
   * preserving input order in the returned array. Used to cap how many
   * per-account Feezback calls fire at once (unbounded Promise.all over many
   * accounts can trip Feezback rate-limits and cause spurious failures).
   */
  private async mapWithConcurrency<T, R>(
    items: T[],
    limit: number,
    fn: (item: T, index: number) => Promise<R>,
  ): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let next = 0;
    const worker = async (): Promise<void> => {
      while (true) {
        const i = next++;
        if (i >= items.length) return;
        results[i] = await fn(items[i], i);
      }
    };
    const workerCount = Math.max(1, Math.min(limit, items.length));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return results;
  }

  async getAndSaveUserCardTransactions(
    userId: string,
    sub: string,
    bookingStatus: string = 'booked',
    dateFrom?: string,
    dateTo?: string,
    cardResourceIds?: string | string[],
  ): Promise<any> {
    const key = `${userId}:${sub}:cards`;

    const existing = this.runningCardSyncByUser.get(key);
    if (existing) {
      this.logger.warn(`[CardFetch] Already running for key=${key}, skipping duplicate`);
      return existing;
    }


    const promise = (async () => {
      try {
        return await this.getAndSaveUserCardTransactionsInternal(
          userId,
          sub,
          bookingStatus,
          dateFrom,
          dateTo,
          cardResourceIds,
        );
      } finally {
        this.runningCardSyncByUser.delete(key);
      }
    })();

    this.runningCardSyncByUser.set(key, promise);
    return promise;
  }

  /**
   * Persists a batch of already-normalized transactions for a user.
   * Exposed so that controller endpoints can opt-in to persistence after fetching,
   * without the fetch functions themselves calling process() directly.
   *
   * Returns null when the array is empty (nothing to persist).
   */
  async persistNormalizedTransactions(
    userId: string,
    normalizedTransactions: NormalizedTransaction[],
    alertContext = 'admin date-range pull',
  ): Promise<any> {
    if (!normalizedTransactions || normalizedTransactions.length === 0) {
      return null;
    }
    const pr = await this.processTransactionsWithDuplicateAlert(
      userId,
      normalizedTransactions,
      alertContext,
    );
    return pr;
  }

  private async processTransactionsWithDuplicateAlert(
    firebaseId: string,
    transactions: NormalizedTransaction[],
    context: string,
  ): Promise<any> {
    const saved = await this.withConnectedUserLock(firebaseId, async () => {
      const onboardingRange = this.onboardingPullWindow?.getStore();
      transactions = transactions.filter(tx =>
        experimentIncludes(firebaseId, tx.transactionDate) &&
        (!onboardingRange || transactionWithinWindow(tx.transactionDate, onboardingRange)));
      const runId = this.pullRunScope?.getStore();
      if (runId && (await this.userSyncStateService.getSyncState(firebaseId))?.fullRunId !== runId)
        throw new BankingBatchError([bankingIssue(this.logger,'transaction_save',firebaseId,'pull_run_superseded')]);
      const [sources, current] = await Promise.all([
        this.sourceRepository.find({ where: { userId: firebaseId } }),
        this.userSyncStateService.getSourceResults(firebaseId),
      ]);
      const owned = new Set(sources.map(source => source.id));
      const active = new Set(current.filter(source => source.sourceRecordId && owned.has(source.sourceRecordId) &&
        typeof source.consentId === 'string' && source.consentId.trim()).map(source => source.sourceRecordId));
      // A legacy payment label alone cannot disambiguate spouse/currency feeds.
      const eligible = transactions.filter(transaction => transaction.sourceRecordId && active.has(transaction.sourceRecordId));
      const excluded = transactions.filter(transaction => !transaction.sourceRecordId || !active.has(transaction.sourceRecordId));
      let supportIssue;
      const sourceFailures: Array<{ sourceRecordId: number; issue: BankingIssue }> = [];
      const excludedGroups = new Map<string, NormalizedTransaction[]>();
      for (const tx of excluded) {
        const key = tx.sourceRecordId ? `#${tx.sourceRecordId}` : tx.paymentIdentifier ?? 'unknown';
        excludedGroups.set(key,[...(excludedGroups.get(key) ?? []),tx]);
      }
      for (const group of excludedGroups.values()) {
        const issue = bankingIssue(this.logger, 'transaction_save', firebaseId, 'missing_current_consent_link', undefined,
          { sourceRecordId:group[0].sourceRecordId, sourceId:group[0].paymentIdentifier }, { received:group.length,notSaved:group.length });
        supportIssue ??= issue;
        if (group[0].sourceRecordId) sourceFailures.push({sourceRecordId:group[0].sourceRecordId,issue});
      }
      const result = await this.processEligibleTransactions(firebaseId, eligible, context);
      const counts = { received: transactions.length, notSaved: excluded.length,
        saved: result.newlySavedToCache ?? 0, existing: result.alreadyExistingInCache ?? 0,
        duplicates: result.deduplicatedCount ?? 0,
        matchedExistingExpenses: result.skippedDuplicateMatch ?? 0 };
      const unaccounted = counts.received - counts.saved - counts.existing - counts.duplicates - counts.notSaved;
      if (unaccounted !== 0) {
        counts.notSaved += Math.max(0,unaccounted);
        supportIssue ??= bankingIssue(this.logger, 'transaction_save', firebaseId, 'transaction_count_mismatch', undefined, undefined, counts);
      }
      this.logger.log('[OpenBanking] ' + JSON.stringify({ stage: 'transaction_save', userId: firebaseId, counts,
        outcome: supportIssue ? 'partial' : 'completed', errorId: supportIssue?.errorId }));
      return { ...result, excludedCount: counts.notSaved, supportIssue, sourceFailures };
    }, () => this.processingService.process(firebaseId, []), true).catch(error=>{
      if (error instanceof BankingBatchError) throw error;
      throw new BankingBatchError([bankingIssue(this.logger,'transaction_save',firebaseId,'transaction_processing_failed',error,
        undefined,{received:transactions.length,saveOutcomeUnknown:transactions.length},false)]);
    });
    // Publish after persistence and lock release. Never wait for AI on the sync path.
    if (saved.savedToCacheOnly > 0) notifyTransactionImport(firebaseId);
    return saved;
  }

  private async withConnectedUserLock<T>(firebaseId: string, operation: () => Promise<T>, disconnected: () => Promise<T>, transactionPull = false): Promise<T> {
    return connectionOperation(firebaseId, () => this.sourceRepository.manager.transaction(async manager => {
      // Same lock as verified-disconnection cleanup, including across replicas.
      const user = await manager.getRepository(User).findOne({ where: { firebaseId }, lock: { mode: 'pessimistic_write' } });
      if (!user?.hasOpenBanking) return disconnected();
      // Check both admission and persistence. A pre-existing job may return
      // from the provider after the owner has entered onboarding elsewhere.
      if (transactionPull && !this.onboardingPullWindow?.getStore() &&
          !experimentRun(firebaseId) && await onboardingIsolated(manager, firebaseId)) return disconnected();
      return operation();
    }));
  }

  private async markConnectedCacheReady(firebaseId: string, ...args: Parameters<UserSyncStateService['markCacheReadyAfterSourcePull']> extends [string, ...infer Rest] ? Rest : never): Promise<void> {
    await this.withConnectedUserLock(firebaseId,
      () => this.userSyncStateService.markCacheReadyAfterSourcePull(firebaseId, ...args), async () => undefined);
  }

  private async markConnectedSyncFinished(firebaseId: string, ...args: Parameters<UserSyncStateService['markSyncFinished']> extends [string, ...infer Rest] ? Rest : never): Promise<void> {
    await this.withConnectedUserLock(firebaseId,
      () => this.userSyncStateService.markSyncFinished(firebaseId, ...args),
      () => this.userSyncStateService.markSyncInterrupted(firebaseId));
  }

  private async processEligibleTransactions(firebaseId: string, transactions: NormalizedTransaction[], context: string): Promise<any> {
    const { duplicateGroups } = dedupeProviderTransactions(transactions);
    const alertPromise = this.notifyProviderDuplicates(
      firebaseId,
      context,
      duplicateGroups,
    );

    const [processingResult] = await Promise.all([
      this.processingService.process(firebaseId, transactions),
      alertPromise,
    ]);
    return processingResult;
  }

  private async notifyProviderDuplicates(
    firebaseId: string,
    context: string,
    duplicateGroups: ProviderTransactionDuplicateGroup[],
  ): Promise<void> {
    if (duplicateGroups.length === 0) return;

    try {
      const userName = await this.resolveUserLabel(firebaseId).catch(() => firebaseId);
      const duplicateRows = duplicateGroups.reduce(
        (count, group) => count + group.transactions.length - 1,
        0,
      );
      const lines = [
        'Feezback V2 returned duplicate representations of provider transactions.',
        '',
        `User: ${userName}`,
        `Firebase ID: ${firebaseId}`,
        `Flow: ${context}`,
        `Duplicate groups: ${duplicateGroups.length}`,
        `Rows suppressed from persistence: ${duplicateRows}`,
      ];

      duplicateGroups.forEach((group, index) => {
        const receivedAt = Array.from(new Set(
          group.transactions
            .map(transaction => transaction.providerResponseReceivedAt)
            .filter((value): value is string => !!value),
        ));
        const example = group.transactions[0];
        lines.push(
          '',
          `Duplicate ${index + 1}:`,
          `  Feezback response received at: ${receivedAt.join(', ') || 'not captured'}`,
          `  Source: ${group.paymentIdentifier}`,
          `  ASPSP original ID: ${group.providerOriginalId}`,
          `  Transaction date: ${example.transactionDate.toISOString()}`,
          `  Comparison date: ${(example.providerDedupDate ?? example.transactionDate).toISOString().slice(0, 10)}`,
          `  Merchant: ${example.merchantName}`,
          `  Amount: ${example.amount} ${example.currency ?? ''}`.trimEnd(),
          `  Returned transaction IDs: ${group.transactions.map(transaction => transaction.externalTransactionId).join(', ')}`,
          `  Kept transaction ID: ${group.keptExternalTransactionId}`,
        );
      });

      await this.mailService.sendMail(
        'info@keepintax.co.il',
        `[KeepInTax] Feezback duplicates detected (${duplicateGroups.length})`,
        lines.join('\n'),
      );
    } catch (error: any) {
      this.logger.error(
        `[FeezbackDuplicateAlert] Email failed | firebaseId=${firebaseId.substring(0, 8)}... | error=${error?.message ?? error}`,
        error?.stack,
      );
    }
  }

  /**
   * Fetches all bank account transactions, saves to legacy DB + new processing pipeline.
   * Moves orchestration that was previously in the controller into the service.
   */
  async getAndSaveBankTransactions(firebaseId: string, sub: string, bookingStatus = 'booked', dateFrom?: string, dateTo?: string, accountResourceIds?: string[]): Promise<any> {
    const bounded = experimentWindow(firebaseId); if(bounded){ dateFrom=bounded.from; dateTo=bounded.to; }
    return this.identityScope.run(sub, async () => {
      const response = await this.getAndSaveBankTransactionsForIdentity(firebaseId, sub, bookingStatus, dateFrom, dateTo, accountResourceIds);
      return { ...await this.attachSourceRecords(firebaseId, sub, 'bank', response), __sub: sub };
    });
  }

  private async getAndSaveBankTransactionsForIdentity(
    firebaseId: string,
    sub: string,
    bookingStatus: string = 'booked',
    dateFrom?: string,
    dateTo?: string,
    accountResourceIds?: string[],
  ): Promise<any> {
    const tBank = Date.now();

    // Step 1: Get all accounts
    let accountsResponse;
    try {
      accountsResponse = await this.feezbackApiService.getUserAccounts(sub, { preventUpdate: true, withInvalid: false });
    } catch (error: any) {
      this.logger.error(`[BankFetch] Accounts fetch failed | firebaseId=${firebaseId?.substring(0, 8)}... | status=${error?.status ?? 'unknown'} | error=${error?.message}`, error?.stack);
      if (error?.status === 404 || error?.code === 'ACCOUNTS_NOT_FOUND') {
        return {
          transactions: [],
          accountsProcessed: 0,
          accountsFailed: 1,
          bankErrors: [{ sourceId: 'consent', displayName: 'חשבון בנק', message: 'CONSENT_REQUIRED' }],
          totalTransactions: 0,
          transactionsByAccount: {},
          normalizedTransactions: [],
          sourceResults: [],
          error: 'CONSENT_REQUIRED',
          message: 'User accounts not found. Please complete the Feezback consent flow first.',
        };
      }
      throw error;
    }

    const rawAccounts = accountsResponse?.accounts || [];

    // Guard: skip accounts whose consent is not valid (expired, revoked, etc.).
    // withInvalid=false already asks the API to omit them, but we add a defensive
    // client-side check so we never process stale/invalid data regardless of API behaviour.
    const validAccounts = rawAccounts.filter((acc: any) => {
      if (providerSourceDeleted(acc)) return false;
      if (acc.consentStatus && acc.consentStatus !== 'valid') {
        this.logger.warn(`[BankFetch] Skipping account ***${String(acc.iban ?? acc.name ?? '').replace(/\D/g,'').slice(-4)} — consentStatus=${acc.consentStatus}`);
        return false;
      }
      if (acc._meta?.isExpired === true) {
        this.logger.warn(`[BankFetch] Skipping account ***${String(acc.iban ?? acc.name ?? '').replace(/\D/g,'').slice(-4)} — consent isExpired=true`);
        return false;
      }
      return true;
    });
    const selectedAccountIds = accountResourceIds ? new Set(accountResourceIds) : null;
    const accounts = selectedAccountIds
      ? validAccounts.filter((account: any) => selectedAccountIds.has(account?.resourceId))
      : validAccounts;

    const bankUpsertItems = accounts
      .map((acc: any) => {
        const rawId = acc?.iban?.trim().slice(-7);
        if (!rawId) return null;
        return {
          sourceName: this.deriveSourceName(rawId, acc?.currency),
          resourceId: acc?.resourceId ?? null,
          aspspCode: normalizeAspspCode(acc.aspspCode),
        };
      })
      .filter((x): x is { sourceName: string; resourceId: string | null; aspspCode: string | undefined } => x !== null);
    await this.upsertSources(firebaseId, SourceType.BANK_ACCOUNT, bankUpsertItems);

    if (!accounts || accounts.length === 0) {
      // No bank accounts linked yet (card-only user or pending consent) — not an error.
      return {
        transactions: [],
        accountsProcessed: 0,
        accountsFailed: 0,
        totalTransactions: 0,
        transactionsByAccount: {},
        normalizedTransactions: [],
        sourceResults: [],
      };
    }

    // Step 2: Fetch transactions per account — bounded parallelism so a user
    // with many accounts doesn't fire one unbounded burst at Feezback (429s).
    const ACCOUNT_FETCH_CONCURRENCY = 4;
    const accountFetchResults = await this.mapWithConcurrency(
      accounts,
      ACCOUNT_FETCH_CONCURRENCY,
      async (account: any) => {
        try {
          const resourceId = account?.resourceId;
          const consentId = account?.consentId ?? account?.relatedConsents?.[0]?.resourceId ?? null;
          if (!resourceId) {
            throw Object.assign(new Error('Missing resourceId for bank account'), {
              status: 400,
              code: 'MISSING_RESOURCE_ID',
            });
          }
          if (!consentId) {
            throw Object.assign(new Error('Missing consentId for bank account'), {
              status: 400,
              code: 'MISSING_CONSENT_ID',
            });
          }
          const transactionsResponse = await this.feezbackConsentApiService.getAccountTransactionsByConsent(
            sub,
            consentId,
            resourceId,
            bookingStatus,
            dateFrom,
            dateTo,
          );
          const providerResponseReceivedAt = new Date().toISOString();
          const rawTransactions = this.extractBankTransactions(transactionsResponse);
          // Stamp the account's IBAN + currency directly onto each transaction so
          // normalization can attribute the tx to the right Source row without relying
          // on the transactionToAccountMap lookup (which collides when two sub-accounts
          // share the same `name`, e.g., ILS + USD on the same IBAN).
          const transactions = rawTransactions.map((tx: any) => ({
            ...tx,
            __accountIban: account.iban ?? null,
            __accountCurrency: account.currency ?? null,
            __providerResponseReceivedAt: providerResponseReceivedAt,
          }));
          return { account, transactions, rawResponse: transactionsResponse, failed: false, error: null };
        } catch (error: any) {
          this.logger.error(
            `[BankFetch] Account failed | account=${account.iban?.slice(-7) ?? account.name} | status=${error?.status ?? 'unknown'} | error=${error.message}`,
            error.stack,
          );
          return { account, transactions: [] as any[], rawResponse: null, failed: true, error };
        }
      },
    );

    // All maps below are keyed by account.resourceId — Feezback's unique per-account
    // identifier. Previously they were keyed by account.name, which collides when two
    // sub-accounts (e.g., ILS + USD on the same IBAN) share the same name. resourceId
    // is always unique per fetched account, eliminating that whole class of bugs.
    const allTransactions: any[] = [];
    const accountTransactionsMap: { [accountResourceId: string]: any[] } = {};
    let accountsFailed = 0;
    const bankErrors: Array<{
      sourceId: string;
      displayName: string;
      iban?: string;
      currency?: string;
      status?: number;
      code?: string;
      message: string;
      responseData?: any;
      method?: string;
      url?: string;
    }> = [];

    for (const { account, transactions, failed, error } of accountFetchResults as any[]) {
      const accId: string | undefined = account?.resourceId ?? account?.iban ?? account?.name;
      if (failed) {
        accountsFailed++;
        bankErrors.push({
          sourceId: accId ?? 'unknown',
          displayName: account.name,
          iban: account.iban,
          currency: account.currency,
          status: error?.status,
          code: error?.code,
          message: error?.message || 'Unknown error',
          responseData: error?.responseBody ?? error?.response?.data,
          method: error?.method,
          url: error?.url,
        });
      } else if (accId) {
        if (accountTransactionsMap[accId]) {
          accountTransactionsMap[accId].push(...transactions);
        } else {
          accountTransactionsMap[accId] = transactions;
        }
        if (transactions.length > 0) {
          allTransactions.push(...transactions);
        }
      }
    }

    // Build account info/mapping for legacy save + normalization (keyed by resourceId).
    const accountInfoMap: { [accountResourceId: string]: any } = {};
    (accountsResponse?.accounts || []).forEach((acc: any) => {
      const id = acc?.resourceId ?? acc?.iban ?? acc?.name;
      if (id) accountInfoMap[id] = acc;
    });

    const transactionToAccountMap: { [transactionId: string]: string } = {};
    Object.keys(accountTransactionsMap).forEach(accResourceId => {
      (accountTransactionsMap[accResourceId] || []).forEach((tx: any) => {
        if (tx.transactionId) {
          transactionToAccountMap[tx.transactionId] = accResourceId;
        }
      });
    });

    const bankSourceResults = (accountFetchResults as any[]).map(entry => {
      const account = entry.account;
      const resourceId = account?.resourceId ?? account?.iban ?? account?.name ?? 'unknown';
      const rawId = account?.iban?.trim().slice(-7) ?? resourceId;
      const errorDetails = entry.failed ? this.serializeAdminPullError(entry.error) : null;
      return {
        type: 'bank' as const,
        sourceId: this.deriveSourceName(rawId, account?.currency),
        displayName: account?.name ?? account?.ownerName ?? account?.iban ?? resourceId,
        resourceId,
        consentId: account?.consentId ?? account?.relatedConsents?.[0]?.resourceId ?? null,
        status: entry.failed ? 'failed' as const : 'success' as const,
        transactionCount: entry.transactions?.length ?? 0,
        extractedTransactions: entry.transactions ?? [],
        normalizedTransactions: [] as NormalizedTransaction[],
        response: entry.failed
          ? (entry.error?.responseBody ?? entry.error?.response?.data ?? null)
          : entry.rawResponse,
        error: errorDetails,
      };
    });

    const response: any = {
      transactions: allTransactions,
      accountsProcessed: Object.keys(accountTransactionsMap).length,
      accountsFailed,
      bankErrors,
      totalTransactions: allTransactions.length,
      transactionsByAccount: accountTransactionsMap,
      accountInfoMap,
      sourceResults: bankSourceResults,
      savedFiles: [],
    };

    if (allTransactions.length === 0) {
      response.normalizedTransactions = [];
      response.databaseSaveResult = { saved: 0, skipped: 0, message: 'No transactions to save' };
      response.syncSummary = {
        bank: { banksProcessed: response.accountsProcessed, transactionsFetched: 0 },
        card: { cardsProcessed: 0, transactionsFetched: 0 },
        system: { totalProcessed: 0, savedInCurrentImport: 0, alreadyExisting: 0 },
      };
      return response;
    }

    // Build valid-IBAN set from accounts that already passed the consent filter above.
    // Filtering by account IBAN (not transaction consentId) ensures historical transactions
    // fetched under a previous consent are kept after renewal, as long as the account itself
    // still has a valid consent.
    const validIbans = new Set<string>(
      accounts.filter((acc: any) => acc.iban).map((acc: any) => acc.iban as string),
    );

    // Normalize only — DB persistence is handled by the caller (doFullSync).
    try {
      const normalized = this.normalizeBankTransactions(
        allTransactions,
        accountInfoMap,
        transactionToAccountMap,
        validIbans,
      );
      response.normalizedTransactions = normalized;
      for (const source of bankSourceResults) {
        const providerIds = new Set<string>(
          source.extractedTransactions
            .map((transaction: any) => transaction?.transactionId)
            .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0),
        );
        source.normalizedTransactions = normalized.filter(
          transaction => providerIds.has(this.identityScope.getStore()?.endsWith("_sub_spouse") ? transaction.externalTransactionId.slice(0, -SPOUSE_TRANSACTION_SUFFIX.length) : transaction.externalTransactionId),
        );
      }
    } catch (error: any) {
      this.logger.error(`[BankFetch] Normalize failed | firebaseId=${firebaseId?.substring(0, 8)}... | error=${error.message}`, error.stack);
      const issue = bankingIssue(this.logger, 'transaction_save', firebaseId, 'bank_normalization_failed', error);
      response.processingError = `${issue.code}|${issue.errorId}`;
      response.normalizedTransactions = [];
    }

    // Per-account debug files: one full + one simple per bank account. We iterate
    // accountFetchResults (not accountTransactionsMap) because the map is keyed by
    // account.name — when two sub-accounts share a name (e.g., ILS + USD on the
    // same IBAN), the map merges them. The fetch-results array preserves each
    // sub-account's own transactions distinctly.
    const fileTimestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const normalizedRows = response.normalizedTransactions as NormalizedTransaction[];
    for (const { account, transactions, failed } of accountFetchResults as any[]) {
      if (failed) continue;
      const iban: string | undefined = account?.iban;
      const rawId = iban?.trim().slice(-7);
      if (!rawId) continue;
      const paymentIdentifier = this.deriveSourceName(rawId, account?.currency);
      const normalizedForSource = normalizedRows.filter(n => n.paymentIdentifier === paymentIdentifier);
      response.savedFiles.push(
        this.saveSourceTransactionsToFile('bank', paymentIdentifier, firebaseId, transactions, normalizedForSource, fileTimestamp),
      );
    }

    const bankNormalizedCount = normalizedRows.length;
    response.syncSummary = {
      bank: {
        banksProcessed: response.accountsProcessed,
        transactionsFetched: bankNormalizedCount,
      },
      card: { cardsProcessed: 0, transactionsFetched: 0 },
      system: {
        totalProcessed: bankNormalizedCount,
        savedInCurrentImport: 0,
        alreadyExisting: 0,
      },
    };

    return { ...response, __durationMs: Date.now() - tBank };
  }

  // ---------------------------------------------------------------------------
  // Normalization: raw Feezback data → NormalizedTransaction[]
  // ---------------------------------------------------------------------------

  private normalizeBankTransactions(
    transactions: any[],
    accountInfoMap: { [accountResourceId: string]: any },
    transactionToAccountMap: { [transactionId: string]: string },
    validIbans: Set<string>,
    // Single-account pull knows every tx belongs to one account and overrides
    // paymentIdentifier itself, so a missing IBAN is expected — not an anomaly
    // worth alarming on (unlike the multi-account full sync, where it means a
    // tx couldn't be attributed). When true, suppress the missing-IBAN log.
    singleAccountMode = false,
  ): NormalizedTransaction[] {
    // Filter by account IBAN — keeps all transactions for accounts with a valid consent,
    // including historical transactions that carry an older consentId after consent renewal.
    // Transactions with no IBAN stamp are kept (they came from a valid account that had no IBAN).
    let droppedInvalidConsentBank = 0;
    const validTxs = transactions.filter(tx => {
      const iban = tx?.__accountIban;
      if (iban && !validIbans.has(iban)) {
        droppedInvalidConsentBank++;
        return false;
      }
      return true;
    });

    // In-response dedup by transactionId — cheap safety net in case Feezback ever
    // returns the same tx twice in one payload. Keep the entry with the latest referenceTime.
    const deduped = new Map<string, any>();
    for (const tx of validTxs) {
      const key = tx?.transactionId;
      if (!key) continue;
      const existing = deduped.get(key);
      if (!existing) {
        deduped.set(key, tx);
      } else {
        const existingTime = existing.referenceTime ? new Date(existing.referenceTime).getTime() : 0;
        const newTime = tx.referenceTime ? new Date(tx.referenceTime).getTime() : 0;
        if (newTime > existingTime) {
          deduped.set(key, tx);
        }
      }
    }
    const dedupedTransactions = Array.from(deduped.values());

    const result: NormalizedTransaction[] = [];
    let droppedMissingId = 0;
    let droppedInvalidDate = 0;
    let droppedInvalidAmount = 0;

    for (const tx of dedupedTransactions) {
      // Feezback's transactionId is now guaranteed unique + stable per physical tx
      // across sync calls, so we use it directly as the external id.
      const externalId = tx?.transactionId;
      if (!externalId || typeof externalId !== 'string' || externalId.trim() === '') {
        droppedMissingId++;
        continue;
      }

      const transactionDate = this.parseTxDate(tx, 'BANK');
      if (!transactionDate) { droppedInvalidDate++; continue; }

      const amount = this.parseTxAmount(tx, 'BANK');
      if (amount === null) { droppedInvalidAmount++; continue; }

      const accountResourceId = transactionToAccountMap[externalId] || null;
      const accountInfo = accountResourceId ? accountInfoMap[accountResourceId] : null;

      // .slice(-7) matches the format stored in Source.sourceName for bank accounts.
      // TransactionProcessingService.buildBillMap() looks up paymentIdentifier
      // against source.sourceName, so the format must be identical.
      // Currency suffix is appended via deriveSourceName so multi-currency sub-accounts
      // sharing the same IBAN (e.g., ILS + USD) get distinct paymentIdentifiers.
      const fullIdentifier = this.resolveBankPaymentIdentifier(tx, accountInfo, singleAccountMode);
      const accountCurrency = tx?.__accountCurrency ?? accountInfo?.currency ?? null;

      result.push({
        externalTransactionId: this.identityId(externalId),
        providerOriginalId: typeof tx?.aspspOriginalId === 'string' ? tx.aspspOriginalId : null,
        providerEntryReference: typeof tx?.entryReference === 'string' ? tx.entryReference : null,
        providerResponseReceivedAt: typeof tx?.__providerResponseReceivedAt === 'string'
          ? tx.__providerResponseReceivedAt
          : null,
        merchantName: this.resolveBankMerchantName(tx),
        amount,
        currency: tx?.transactionAmount?.currency ?? 'ILS',
        ...this.providerOriginalAmount(tx),
        transactionDate,
        paymentDate: this.parseDateCandidate(tx?.valueDate),
        providerDedupDate: this.parseDateCandidate(tx?.valueDate) ?? transactionDate,
        paymentIdentifier: this.deriveSourceName(fullIdentifier.slice(-7), accountCurrency),
        billId: null,
        billName: null,
        businessNumber: null,
        note: tx?.remittanceInformationUnstructured || tx?.additionalInformation || null,
      });
    }

    return result;
  }

  private normalizeCardTransactions(
    transactions: any[],
    cardInfoMap: Record<string, any>,
    validCardIds: Set<string>,
  ): NormalizedTransaction[] {
    const result: NormalizedTransaction[] = [];
    let droppedMissingId = 0;
    let droppedInvalidDate = 0;
    let droppedInvalidAmount = 0;
    let droppedInvalidConsent = 0;

    const seenCardIds = new Set<string>();
    let unrecognizedInstallments = 0;

    for (const tx of transactions) {
      const cardResourceId = tx?.__cardMeta?.cardResourceId;
      if (!cardResourceId || !validCardIds.has(cardResourceId)) {
        droppedInvalidConsent++;
        continue;
      }

      // Feezback's cardTransactionId is now guaranteed unique + stable per physical tx
      // across sync calls, so we use it directly as the external id.
      const externalId = tx?.cardTransactionId;
      if (!externalId || typeof externalId !== 'string' || externalId.trim() === '') {
        droppedMissingId++;
        continue;
      }
      if (seenCardIds.has(externalId)) continue;
      seenCardIds.add(externalId);

      const installment = parseCardInstallment(tx.transactionDetails);
      const details = typeof tx.transactionDetails === 'object' && tx.transactionDetails
        ? JSON.stringify(tx.transactionDetails) : tx.transactionDetails || null;
      if (!installment && /בתשלומים|תשלום.{0,12}\d+.{1,8}\d+/u.test(details)) unrecognizedInstallments++;
      const transactionDate = this.parseTxDate(tx, 'CARD', installment);
      const purchaseDate = this.parseDateCandidate(tx.transactionDate)
        ?? this.parseDateCandidate(tx.acceptorTransactionDateTime);
      const chargeDate = this.parseDateCandidate(tx.valueDate);
      if (!transactionDate) { droppedInvalidDate++; continue; }

      const cardAmountInfo = this.resolveCardAmount(tx);
      if (cardAmountInfo.amount === null) { droppedInvalidAmount++; continue; }
      const amount = -cardAmountInfo.amount;
      const currency = cardAmountInfo.currency ?? 'ILS';

      const cardMeta = tx?.__cardMeta || null;
      const cardInfo = cardMeta?.cardResourceId ? cardInfoMap[cardMeta.cardResourceId] : null;
      const { identifier: paymentIdentifier } = this.resolveCardPaymentIdentifier(tx, cardMeta, cardInfo);
      // Apply currency suffix so a card with non-ILS currency gets a distinct sourceName.
      const cardCurrency = cardMeta?.currency ?? cardInfo?.currency ?? null;
      const finalPaymentIdentifier = paymentIdentifier ? this.deriveSourceName(paymentIdentifier, cardCurrency) : paymentIdentifier;

      result.push({
        externalTransactionId: this.identityId(externalId),
        providerOriginalId: typeof tx?.aspspOriginalId === 'string' ? tx.aspspOriginalId : null,
        providerEntryReference: typeof tx?.entryReference === 'string' ? tx.entryReference : null,
        providerResponseReceivedAt: typeof cardMeta?.providerResponseReceivedAt === 'string'
          ? cardMeta.providerResponseReceivedAt
          : null,
        merchantName: this.resolveCardMerchantName(tx),
        amount,
        currency,
        ...this.providerOriginalAmount(tx),
        transactionDate,
        paymentDate: null,
        purchaseDate,
        chargeDate,
        ...installment,
        installmentSeriesKey: installment && typeof tx.aspspOriginalId === 'string' && tx.aspspOriginalId.trim()
          ? createHash('sha256').update(JSON.stringify([cardResourceId, tx.aspspOriginalId.trim()])).digest('hex')
          : null,
        providerDedupDate: chargeDate,
        paymentIdentifier: finalPaymentIdentifier,
        billId: null,
        billName: null,
        businessNumber: null,
        note: details,
      });
    }

    if (unrecognizedInstallments) {
      this.logger.warn(`[CardNormalize] Unrecognized installment descriptions: ${unrecognizedInstallments}`);
    }
    if (droppedInvalidConsent > 0) {
      this.logger.warn(`[CardNormalize] Skipped ${droppedInvalidConsent} transactions with unrecognised cardResourceId`);
    }

    return result;
  }

  /**
   * Extracts bank transactions from various Feezback response formats.
   */
  private extractBankTransactions(response: any): any[] {
    if (!response) return [];

    if (Array.isArray(response)) return response;

    if (response?.transactions) {
      if (Array.isArray(response.transactions)) return response.transactions;
      if (Array.isArray(response.transactions?.booked)) return response.transactions.booked;
      if (Array.isArray(response.transactions?.pending)) return response.transactions.pending;
    }

    if (Array.isArray(response?.data?.transactions)) return response.data.transactions;
    if (Array.isArray(response?.data)) return response.data;
    if (Array.isArray(response?.booked)) return response.booked;

    // Fallback: find first array property
    for (const key in response) {
      if (Array.isArray(response[key])) return response[key];
    }

    return [];
  }

  private extractCardTransactions(response: any): any[] {
    // console.log("transactionssssssssssss: ", JSON.stringify(response, null, 2));
    if (!response) {
      return [];
    }

    const booked = response?.transactions?.booked
      || response?.data?.transactions?.booked
      || response?.booked
      || response?.data?.booked;

    if (Array.isArray(booked)) {
      return booked;
    }

    if (Array.isArray(response?.transactions)) {
      return response.transactions;
    }

    if (Array.isArray(response?.data?.transactions)) {
      return response.data.transactions;
    }

    if (Array.isArray(response?.data)) {
      return response.data;
    }

    return Array.isArray(response) ? response : [];
  }

  private parseTxDate(
    tx: any,
    source: 'BANK' | 'CARD',
    installment = source === 'CARD' ? parseCardInstallment(tx?.transactionDetails) : null,
  ): Date | null {
    if (source === 'CARD' && installment) {
      const chargeDate = this.parseDateCandidate(tx?.valueDate);
      if (chargeDate) return chargeDate;
    }
    const candidates = source === 'CARD'
      ? [tx?.transactionDate, tx?.acceptorTransactionDateTime, tx?.bookingDate, tx?.valueDate]
      : [tx?.bookingDate, tx?.valueDate];

    for (const candidate of candidates) {
      const parsed = this.parseDateCandidate(candidate);
      if (parsed) {
        return parsed;
      }
    }

    return null;
  }

  private parseDateCandidate(value: any): Date | null {
    if (!value) {
      return null;
    }

    // JavaScript rolls invalid ISO calendar days (e.g. Feb 30) into the next month.
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:$|T| )/.test(value)) {
      const day = value.slice(0, 10);
      const parsed = new Date(day);
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) return null;
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private parseTxAmount(tx: any, source: 'BANK' | 'CARD'): number | null {
    const amountInfo = source === 'CARD'
      ? this.resolveCardAmount(tx)
      : { amount: this.parseNumericAmount(tx?.transactionAmount?.amount) };

    if (amountInfo.amount === null) {
      return null;
    }

    if (source === 'CARD') {
      return -amountInfo.amount;
    }

    return amountInfo.amount;
  }

  private resolveCardAmount(tx: any): { amount: number | null; currency: string | null } {
    const txAmount = this.parseNumericAmount(tx?.transactionAmount?.amount);
    const original = this.providerOriginalAmount(tx);
    if ((txAmount === null || txAmount === 0) && original.originalAmount != null) {
      return {
        amount: this.parseNumericAmount(tx.originalAmount.amount),
        currency: original.originalCurrency ?? null,
      };
    }
    return { amount: txAmount, currency: tx?.transactionAmount?.currency || null };
  }

  private providerOriginalAmount(tx: any): Pick<NormalizedTransaction, 'originalAmount' | 'originalCurrency'> {
    if (isCardFxFee(tx?.cardAcceptorName) || isCardFxFee(tx?.cardAcceptorId) ||
        isCardFxFee(tx?.transactionDetails)) return {};
    const raw = tx?.originalAmount?.amount;
    const currency = tx?.originalAmount?.currency;
    const amount = typeof raw === 'string' || typeof raw === 'number'
      ? Number(String(raw).replace(/,/g, '')) : NaN;
    if (!(Math.abs(amount) > 0 && Math.abs(amount) < 10_000_000_000) ||
        typeof currency !== 'string' || !/^[a-z]{3}$/i.test(currency) || currency.toUpperCase() === 'XXX') {
      return {};
    }
    return { originalAmount: Math.abs(amount), originalCurrency: currency.toUpperCase() };
  }

  private parseNumericAmount(value: any): number | null {
    if (value === undefined || value === null) {
      return null;
    }

    const parsed = parseFloat(value.toString().replace(/,/g, ''));
    return Number.isNaN(parsed) ? null : parsed;
  }

  private resolveBankPaymentIdentifier(tx: any, accountInfo: any, singleAccountMode = false): string {
    const accountReference = this.extractBankAccountReference(tx, accountInfo, singleAccountMode);
    if (accountReference) {
      return accountReference;
    }

    if (tx?.entryReference) {
      return tx.entryReference;
    }

    const txId = tx?.transactionId || '';
    return `feezback-${txId.substring(0, 8)}`;
  }

  private extractBankAccountReference(tx: any, accountInfo: any, singleAccountMode = false): string | null {
    // Prefer the IBAN stamped directly onto the transaction at fetch time.
    // Fall back to accountInfo (indirect map lookup) and maskedPan.
    const candidates = [
      tx?.__accountIban,
      accountInfo?.iban,
      accountInfo?.maskedPan,
    ];

    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim() !== '') {
        return candidate;
      }
    }

    // In single-account pull mode a missing IBAN is expected (caller overrides
    // paymentIdentifier with the known sourceId) — don't alarm on it.
    if (!singleAccountMode) {
      console.error(`[extractBankAccountReference] ❌ No IBAN found for transaction | transactionId=${tx?.transactionId} | aspspOriginalId=${tx?.aspspOriginalId}`);
    }
    return null;
  }

  private resolveCardPaymentIdentifier(
    tx: any,
    cardMeta?: any,
    cardInfo?: any,
  ): { identifier: string | null; warning: string | null } {
    type Candidate = { value: any; source: string };

    const candidates: Candidate[] = [
      { value: cardMeta?.maskedPan, source: 'meta.maskedPan' },
      { value: cardInfo?.maskedPan, source: 'cardInfo.maskedPan' },
      { value: tx?.cardAccount?.maskedPan, source: 'tx.cardAccount.maskedPan' },
      { value: tx?.cardDetails?.maskedPan, source: 'tx.cardDetails.maskedPan' },
      { value: tx?.account?.maskedPan, source: 'tx.account.maskedPan' },
      { value: tx?.maskedPan, source: 'tx.maskedPan' },
    ];

    let chosenLast4: string | null = null;
    let chosenSource: string | null = null;

    for (const candidate of candidates) {
      if (!candidate.value) {
        continue;
      }

      const last4 = this.extractCardLast4(candidate.value);
      if (!last4) {
        continue;
      }

      if (!chosenLast4) {
        chosenLast4 = last4;
        chosenSource = candidate.source;
        continue;
      }

      if (chosenLast4 !== last4) {
        return {
          identifier: null,
          warning: `Conflicting card identifiers (${chosenSource}=${chosenLast4} vs ${candidate.source}=${last4})`,
        };
      }
    }

    if (!chosenLast4) {
      console.error(`[resolveCardPaymentIdentifier] ❌ No maskedPan found | transactionId=${tx?.transactionId ?? tx?.cardTransactionId} | cardMeta=${JSON.stringify(cardMeta)}`);
      return {
        identifier: null,
        warning: 'No masked PAN available to derive card identifier',
      };
    }

    return {
      identifier: chosenLast4,
      warning: null,
    };
  }

  private extractCardLast4(value: any): string | null {
    if (typeof value !== 'string') {
      return null;
    }

    const match = value.match(/(\d{4})$/);
    return match ? match[1] : null;
  }

  private resolveCardMerchantName(tx: any): string {
    const candidates = [
      tx?.cardAcceptorId,
      tx?.cardAcceptorName,
      tx?.transactionDetails,
    ];

    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim() !== '') {
        return candidate;
      }
    }

    return 'לא זוהה בית עסק';
  }

  private resolveBankMerchantName(tx: any): string {
    const candidates = [
      tx?.creditorName,
      tx?.debtorName,
      tx?.remittanceInformationUnstructured,
      tx?.additionalInformation,
    ];

    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim() !== '') {
        return candidate;
      }
    }

    return 'לא זוהה בית עסק';
  }

  // ---------------------------------------------------------------------------
  // Full-sync orchestration (shared by login and webhook)
  // ---------------------------------------------------------------------------

  private readonly runningFullSyncByUser = new Map<string, Promise<void>>();

  /**
   * Entry point for the two-pull Feezback full-sync flow.
   * Safe to call concurrently from login, webhook, and manual triggers: a per-user
   * in-flight guard returns the existing promise if a sync is already running for that user.
   */

  /**
   * Clears the consentId on Source rows belonging to a revoked/expired consent.
   * Pass-through to UserSyncStateService — exposed here so the webhook handler
   * (which has FeezbackService injected) can call it without pulling in
   * UserSyncStateService directly through a different module path.
   */
  async clearConsentOnSources(firebaseId: string, consentId: string, spouse?: boolean): Promise<number> {
    return this.userSyncStateService.clearConsentOnSources(firebaseId, consentId, spouse);
  }

  /**
   * Pass-through to UserSyncStateService.getSyncState. Lets callers (e.g. the
   * users-controller login path) read the persisted sync state without having
   * to import UserSyncStateService directly through a different module path.
   */
  async getUserSyncState(firebaseId: string): Promise<UserSyncState | null> {
    return this.userSyncStateService.getSyncState(firebaseId);
  }

  /**
   * True iff the user clicked "Connect Open Banking" within the last
   * MAX_CONSENT_AGE_MS and the `UserDataIsAvailable` webhook hasn't completed
   * discovery for it yet (i.e. `refreshUserSources` hasn't stamped
   * `lastSourcesRefreshAt` after the consent click).
   *
   * Discovery — NOT a finished sync — is the "consent processed" signal: since
   * the webhook no longer triggers a transaction sync (the user pulls manually),
   * `fullFinishedAt` may never advance. Once discovery runs, Source rows
   * (consentId + resourceId) exist and a pull can succeed, so the consent flow
   * is no longer "pending".
   *
   * SCOPE: this is ONLY a post-consent dialog-readiness signal — it tells the
   * post-consent endpoint / dialog whether to keep showing the "waiting for
   * data-available webhook" loader or enable the manual pull button. It must
   * NOT gate login/manual sync: the webhook does discovery only and never a
   * sync, so there is nothing for a login sync to race.
   *
   * The max-age guard prevents permanent lockout if the user abandoned the
   * Feezback tab or the webhook was lost.
   */
  hasUnprocessedConsentFlow(state: UserSyncState | null): boolean {
    const MAX_CONSENT_AGE_MS = 30 * 60_000;
    const consentAt = state?.lastConsentInitiatedAt;
    if (!consentAt) return false;
    const consentMs = new Date(consentAt).getTime();
    if (Date.now() - consentMs >= MAX_CONSENT_AGE_MS) return false;
    const discoveredAt = state?.lastSourcesRefreshAt;
    if (!discoveredAt) return true;
    return consentMs > new Date(discoveredAt).getTime();
  }

  /**
   * Pass-through to UserSyncStateService.markConsentInitiated. Called by the
   * consent-link controller to stamp the moment the user kicks off a Feezback
   * consent flow.
   */
  async markConsentInitiated(firebaseId: string): Promise<void> {
    return this.userSyncStateService.markConsentInitiated(firebaseId);
  }

  /**
   * Pass-through to UserSyncStateService.clearConsentInitiated. Called by the
   * webhook handler when a consent is revoked/expired to release the user
   * from the "unprocessed consent" login-sync skip.
   */
  async clearConsentInitiated(firebaseId: string): Promise<void> {
    return this.userSyncStateService.clearConsentInitiated(firebaseId);
  }

  /**
   * Registers all discovered bank accounts and cards into user_sync_state.sourceResults
   * immediately after they are fetched from the Feezback API (before the sync runs).
   * New sources get status='not_synced'; existing sources get their consentId updated.
   */
  async prePopulateSourceResults(
    firebaseId: string,
    accounts: any[],
    cards: any[],
    verifiedAt = new Date(),
  ): Promise<void> {
    const sources: Parameters<UserSyncStateService['upsertSourceConsents']>[1] = [];

    for (const acc of accounts) {
      const iban = acc?.iban?.trim();
      if (!iban) continue;
      const rawId = iban.slice(-7);
      const sourceId = this.deriveSourceName(rawId, acc?.currency);
      const consentId = acc?.consentId ?? acc?.relatedConsents?.[0]?.resourceId ?? undefined;
      // consentId + resourceId are enough to reconstruct the per-account
      // transactions URL on demand (see pullOneSource) — no href is stored.
      sources.push({ type: 'bank', sourceId, connectionRole: this.connectionRole, resourceId: acc?.resourceId, consentId });
    }

    for (const card of cards) {
      const pan  = card?.maskedPan ?? '';
      const last4 = pan.slice(-4);
      if (!last4) continue;
      const sourceId = this.deriveSourceName(last4, card?.currency);
      const consentId = card?.consentId ?? card?.relatedConsents?.[0]?.resourceId ?? undefined;
      // Discovery carries a classification only for independently successful data-ready cards.
      sources.push({ type: 'card', sourceId, connectionRole: this.connectionRole, resourceId: card?.resourceId, consentId, isDirect: typeof card.__directClassification === 'boolean' ? card.__directClassification : null });
    }

    if (sources.length > 0) {
      await this.userSyncStateService.upsertSourceConsents(firebaseId, sources, verifiedAt);
      this.logger.log(`[PrePopulate] Registered ${sources.length} source(s) | firebaseId=${firebaseId?.substring(0, 8)}...`);
    }
  }

  private readonly adminHistory = new AsyncLocalStorage<boolean>();

  private sourcePullContext(): Pick<SourceResult, 'runId' | 'adminRange'> {
    const runId = this.pullRunScope.getStore();
    if (runId) return { runId };
    return this.adminHistory?.getStore() ? { adminRange: true } : {};
  }

  adminRetrySource(owner: string, type: 'bank' | 'card', id: string, record?: number) {
    return this.adminHistory.run(true, () => this.retrySource(owner, type, id, record));
  }

  async ownerHistoryWindow(owner: string) {
    const onboarding = this.onboardingPullWindow?.getStore();
    if (onboarding) return onboarding;
    if (this.adminHistory?.getStore() || !this.billingService?.importWindow || experimentWindow(owner)) {
      return this.getSyncWindow(owner);
    }
    const { from, to } = await this.billingService.importWindow(owner);
    return { from, to };
  }

  private getSyncWindow(owner?: string): { from: string; to: string } {
    const bounded = this.onboardingPullWindow?.getStore() ?? (owner && experimentWindow(owner));
    if (bounded) return bounded;
    const today = new Date();
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const yearBack = fmt(new Date(today.getFullYear() - 1, today.getMonth(), today.getDate()));
    const todayStr = fmt(today);
    return { from: yearBack, to: todayStr };
  }

  private async onboardingImportWindow(firebaseId: string) {
    const session = await readOnboarding(this.userRepository.manager, firebaseId);
    // A delayed callback must not start another pull after the document handoff.
    if (session && session.state !== 'setup') return;
    const window = session ? { from: session.startDate, to: session.endDate } : onboardingWindow();
    if (this.billingService?.importWindow) {
      const allowed = await this.billingService.importWindow(firebaseId);
      if (allowed.from > window.from) window.from = allowed.from;
      if (allowed.to < window.to) window.to = allowed.to;
      if (window.from > window.to) return;
    }
    return window;
  }

  /** Only invoked after an exact onboarding attempt verifies and saves its sources. */
  async prefetchOnboardingTransactions(firebaseId: string): Promise<void> {
    if (devExperimentEnabled()) return;
    const window = await this.onboardingImportWindow(firebaseId);
    if (!window) return;
    const state = await this.userSyncStateService.getSyncState(firebaseId);
    const coverage = fullSyncCoverage(state);
    if (state?.fullProcessStatus === 'completed' && state.fullResultStatus === 'success' &&
        !state.fullSkipReason && coverage && coverage.from <= window.from && coverage.to >= window.to &&
        (!state.lastConsentInitiatedAt || (state.fullStartedAt && state.fullStartedAt >= state.lastConsentInitiatedAt)) &&
        (await this.hasOnboardingSourceCoverage(firebaseId, state.fullRunId)) &&
        await this.userSyncStateService.pinCoveredOnboarding(firebaseId, state.fullRunId, window)) return;
    return this.onboardingPullWindow.run(window, () => this.triggerFullSync(firebaseId, 'webhook'));
  }

  /** Explicit recovery uses the same bounded import, even for an empty covered run.
   * Wait for the database claim, then let the existing readiness poll report completion. */
  async retryOnboardingTransactions(owner: string, expectedRunId?: string | null): Promise<void> {
    if (devExperimentEnabled()) return;
    const user = await this.userRepository.findOne({ where: { firebaseId: owner }, select: ['hasOpenBanking', 'email'] });
    if (!user?.hasOpenBanking || usesSyntheticOpenBanking(user.email)) return;
    const window = await this.onboardingImportWindow(owner);
    if (!window) return;
    const job = await this.onboardingPullWindow.run(window, () => this.startFullSync(owner, 'manual', false, expectedRunId));
    void job?.completion.catch(() => this.logger.error('[Onboarding] Bank retry failed'));
  }

  private async hasOnboardingSourceCoverage(firebaseId: string, runId: string | null) {
    if (!runId) return false;
    const sources = (await this.userSyncStateService.getSourceResults(firebaseId))
      .filter(source => FeezbackService.hasStoredConsent(source));
    return sources.length > 0 && sources.every(source =>
      source.status === 'success' && source.resultRunId === runId);
  }

  async completeTrialHistory(owner: string) {
    const user = await this.userRepository.findOne({ where: { firebaseId: owner }, select: ['hasOpenBanking', 'email'] });
    if (!user?.hasOpenBanking || usesSyntheticOpenBanking(user.email) || !await this.billingService.hasModuleAccess(owner, ModuleName.OPEN_BANKING)) return;
    const previous = this.runningFullSyncByUser.get(owner);
    if (previous) await previous.catch(() => undefined);
    await this.triggerFullSync(owner, 'manual');
  }

  async triggerFullSync(firebaseId: string, triggeredBy: 'login' | 'webhook' | 'manual'): Promise<void> {
    const job = await this.startFullSync(firebaseId, triggeredBy);
    await job?.completion;
  }

  /** Wait only for the atomic claim so the first page poll can see the running job. */
  async recoverEmptyCache(owner: string): Promise<void> {
    const job = await this.startFullSync(owner, 'login', true);
    void job?.completion.catch(error => this.logger.error('[CacheRecovery] Sync failed', error?.stack));
  }

  /** New Home and protected-entry recovery share the same per-owner claim and empty-result guard. */
  async syncIfTransactionCacheEmpty(owner:string):Promise<boolean> {
    if(this.runningFullSyncByUser.has(owner))return true;
    const state=await this.userSyncStateService.getSyncState(owner);
    if(state?.fullProcessStatus==='running')return false;
    const job=await this.startFullSync(owner,'login',true);
    if(!job)return false;
    void job.completion.catch(error=>this.logger.error('[CacheRecovery] Sync failed',error?.stack));
    return true;
  }

  private async startFullSync(firebaseId: string, triggeredBy: 'login' | 'webhook' | 'manual',
    restoreOnly = false, expectedRunId?: string | null): Promise<{ completion: Promise<void> } | undefined> {
    // The browser may sign in again on its way back from the provider. Keep
    // that login from starting a yearly pull or overwriting the bounded run.
    if (triggeredBy === 'login' && onboardingBankingBlocksClassification(firebaseId)) return;
    const masked = firebaseId?.length >= 8 ? firebaseId.substring(0, 8) + '...' : (firebaseId ?? '?');


    const timingRun=experimentRun(firebaseId);
    if (devExperimentEnabled() && (triggeredBy !== 'manual' || !timingRun || timingRun.pullStatus)) return;

    // Dev-only gate — FEEZBACK_MANUAL_SYNC_ONLY=true disables automatic syncs (login/webhook) in non-production.
    // Admin-panel pulls use getAndSaveBankTransactions directly and are not affected.
    if (process.env.NODE_ENV !== 'production' && process.env.FEEZBACK_MANUAL_SYNC_ONLY === 'true' && triggeredBy !== 'manual' && !this.onboardingPullWindow?.getStore()) {
      console.log(`⏭️  [FullSync] Skipped — FEEZBACK_MANUAL_SYNC_ONLY=true (dev only) | triggeredBy=${triggeredBy} | firebaseId=${masked}\n`);
      return;
    }

    // In-flight guard — reuse existing promise if sync is already running
    const existing = this.runningFullSyncByUser.get(firebaseId);
    if (existing) {
      console.log(`⏭️  [FullSync] Skipped — already running, reusing in-flight promise | triggeredBy=${triggeredBy} | firebaseId=${masked}\n`);
      return { completion: existing };
    }

    // Keep the cache probe and claim under the same per-owner lock as completion.
    // A second tab must see the first tab's result even if that pull was very fast.
    let preSyncState: UserSyncState | null = null;
    const lockResult = await this.withConnectedUserLock<{acquired:boolean;runId?:string}>(firebaseId,
      async () => {
        preSyncState = await this.userSyncStateService.getSyncState(firebaseId);
        if (expectedRunId !== undefined && (preSyncState?.fullRunId ?? null) !== expectedRunId) {
          return { acquired: false };
        }
        if (triggeredBy === 'login') {
          const populated = await this.processingService.hasTransactionCache(firebaseId);
          if (populated && restoreOnly) return { acquired: false };
          if (!populated) {
            if (await this.deferEmptyCachePull(firebaseId, preSyncState)) return { acquired: false };
            // A previous completion or partial retry cannot restore missing healthy sources.
            preSyncState = null;
          }
        }
        const range = this.onboardingPullWindow?.getStore();
        return range
          ? this.userSyncStateService.markSyncRunning(firebaseId, triggeredBy, range)
          : this.userSyncStateService.markSyncRunning(firebaseId, triggeredBy);
      }, async () => ({ acquired: false }), true)
      .catch(err => {
        this.logger.error(
          `[FullSync] Failed to acquire DB lock | firebaseId=${masked} | error=${err?.message}`,
          err?.stack,
        );
        return { acquired: false, runId: undefined as string | undefined }; // safer to skip than to dual-run
      });
    if (!lockResult.acquired) {
      console.log(
        `⏭️  [FullSync] Skipped — no new sync claimed | triggeredBy=${triggeredBy} | firebaseId=${masked}\n`,
      );
      return;
    }

    if (devExperimentEnabled()) changeExperiment(firebaseId, {pullStartedAt:Date.now(), pullStatus:'running', pullRunId:lockResult.runId});
    const promise = this.pullRunScope.run(lockResult.runId,()=>this.doFullSync(firebaseId, triggeredBy, masked, preSyncState, lockResult.runId, restoreOnly)).finally(() => {
      this.runningFullSyncByUser.delete(firebaseId);
    });

    this.runningFullSyncByUser.set(firebaseId, promise);
    return { completion: promise };
  }

  private async deferEmptyCachePull(owner: string, state: UserSyncState | null): Promise<boolean> {
    if (!state || state.fullProcessStatus === 'empty' || state.fullProcessStatus === 'running') return false;
    const elapsed = Date.now() - new Date(state.fullFinishedAt ?? 0).getTime();
    if (state.fullResultStatus !== 'success') {
      // Bound automatic retries after provider errors. Manual and webhook pulls bypass this.
      return elapsed < 15 * 60_000;
    }
    if (state.fullRowsWritten || !state.fullCoverageRunId || state.fullCoverageRunId !== state.fullRunId) return false;
    const window = await this.ownerHistoryWindow(owner);
    if (state.fullCoverageFrom !== window.from || state.fullCoverageTo !== window.to) return false;
    // Zero newly written rows can also mean deduplication. Check the actual source results.
    const sources = await this.userSyncStateService.getSourceResults(owner);
    return sources.filter(source => FeezbackService.hasStoredConsent(source)).every(source =>
      source.resultRunId === state.fullRunId && (source.status === 'success' || source.status === 'skipped_direct') &&
      source.transactionCount === 0);

  }

  /** Builds a SourceResult[] from the raw bank + card fetch responses. */
  private buildSourceResults(bankRes: any, cardRes: any): SourceResult[] {
    if (bankRes?.__identityResults || cardRes?.__identityResults) {
      return [...(bankRes?.__identityResults ?? []), ...(cardRes?.__identityResults ?? [])];
    }
    if (bankRes?.__sub || cardRes?.__sub) {
      return [
        ...(bankRes ? this.identityScope.run(bankRes.__sub, () => this.buildSourceResults({ ...bankRes, __sub: undefined }, undefined)) : []),
        ...(cardRes ? this.identityScope.run(cardRes.__sub, () => this.buildSourceResults(undefined, { ...cardRes, __sub: undefined })) : []),
      ];
    }
    const results: SourceResult[] = [];

    // Bank accounts — one SourceResult per sub-account. Both maps are now keyed by
    // account.resourceId, so multi-currency sub-accounts on the same IBAN
    // (e.g., ILS + USD) get distinct entries.
    if (bankRes && bankRes !== null) {
      const byAccount: { [accResourceId: string]: any[] } = bankRes.transactionsByAccount ?? {};
      const accountInfoMap: { [accResourceId: string]: any } = bankRes.accountInfoMap ?? {};

      const sourceBuckets = new Map<string, { sourceId: string; count: number; consentId: string | undefined; resourceId: string | undefined }>();
      for (const [accResourceId, txs] of Object.entries<any[]>(byAccount)) {
        const acc = accountInfoMap[accResourceId];
        const iban: string | undefined = acc?.iban;
        const rawKey = iban ? iban.slice(-7) : accResourceId;
        const sourceId = iban ? this.deriveSourceName(rawKey, acc?.currency) : rawKey;
        const existing = sourceBuckets.get(accResourceId);
        const count = (existing?.count ?? 0) + (Array.isArray(txs) ? txs.length : 0);
        sourceBuckets.set(accResourceId, {
          sourceId, count,
          consentId: existing?.consentId ?? acc?.consentId ?? acc?.relatedConsents?.[0]?.resourceId ?? undefined,
          resourceId: existing?.resourceId ?? acc?.resourceId ?? accResourceId,
        });
      }

      // Scale raw per-source counts to post-consent-filter total so SYNC RESULTS shows valid counts.
      const bankRawTotal = Array.from(sourceBuckets.values()).reduce((sum, b) => sum + b.count, 0);
      const bankValidTotal = (bankRes.normalizedTransactions as any[] ?? []).length;
      const scale = bankRawTotal > 0 ? bankValidTotal / bankRawTotal : 0;

      for (const bucket of sourceBuckets.values()) {
        results.push({
          type: 'bank',
          sourceId: bucket.sourceId,
          resourceId: bucket.resourceId,
          consentId: bucket.consentId,
          status: 'success',
          transactionCount: Math.round(bucket.count * scale),
        });
      }

      // Bank accounts — failed entries. err.currency is now propagated from the fetcher,
      // so the failed sourceId can include the currency suffix to match the right Source row.
      for (const err of bankRes.bankErrors ?? []) {
        const ibanRaw = err.iban ? err.iban.slice(-7) : null;
        const sourceId = ibanRaw ? this.deriveSourceName(ibanRaw, err.currency ?? null) : (err.sourceId ?? 'unknown');
        results.push({
          type: 'bank',
          sourceId,
          resourceId: err.sourceId,
          status: 'failed',
          transactionCount: 0,
          error: err.message,
        });
      }
    }

    // Credit cards — success entries
    if (cardRes && cardRes !== null) {
      // Scale raw per-card counts to post-dedup normalized total (mirrors bank scaling above).
      const cardRawTotal = (cardRes.cards ?? []).reduce(
        (sum: number, c: any) => sum + (Array.isArray(c.transactions) ? c.transactions.length : 0), 0,
      );
      const cardValidTotal = (cardRes.normalizedTransactions as any[] ?? []).length;
      const cardScale = cardRawTotal > 0 ? cardValidTotal / cardRawTotal : 0;

      for (const card of cardRes.cards ?? []) {
        const pan   = card.maskedPan ?? '';
        const last4 = pan.slice(-4) || card.cardResourceId;
        const sourceId = pan ? this.deriveSourceName(last4, card.currency) : last4;
        const rawCardCount = Array.isArray(card.transactions) ? card.transactions.length : 0;
        results.push({
          type: 'card',
          sourceId, connectionRole: this.connectionRole,
          resourceId: card.cardResourceId,
          consentId:  card.consentId ?? undefined,
          status: 'success',
          transactionCount: Math.round(rawCardCount * cardScale),
        });
      }
      // Credit cards — failed entries
      for (const err of cardRes.cardErrors ?? []) {
        const pan   = err.maskedPan ?? '';
        const last4 = pan.slice(-4) || err.cardResourceId;
        // err.currency is propagated by the fetcher, so the failed sourceId carries the
        // suffix and matches the corresponding Source row correctly.
        const sourceId = pan ? this.deriveSourceName(last4, err.currency ?? null) : last4;
        results.push({
          type: 'card',
          sourceId,
          resourceId: err.cardResourceId,
          consentId:  err.consentId ?? undefined,
          status: 'failed',
          transactionCount: 0,
          error: err.message,
        });
      }
      // Direct/Debit cards — terminal 'skipped_direct' entries. Intentionally
      // not pulled (transactions arrive via the bank feed); never retryable.
      for (const dc of cardRes.directCards ?? []) {
        if (!dc?.sourceId) continue;
        results.push({
          type: 'card',
          sourceId: dc.sourceId,
          resourceId: dc.cardResourceId ?? undefined,
          consentId:  dc.consentId ?? undefined,
          status: 'skipped_direct',
          transactionCount: 0,
        });
      }
    }

    return results.map(result => {
      // Join the fetch response's owned permanent ID by resource within this identity.
      // Currency-formatted labels are presentation metadata, not outcome identity.
      const metadata = [...(bankRes?.sourceResults ?? []), ...(cardRes?.sourceResults ?? [])]
        .find(source => source.type === result.type && result.resourceId && source.resourceId === result.resourceId);
      return { ...result, sourceId: metadata?.sourceId ?? result.sourceId,
        sourceRecordId: metadata?.sourceRecordId, connectionRole: this.connectionRole };
    });
  }

  /**
   * Evaluates the outcome quality of a single sync phase (Quick or Full) from
   * the raw results returned by getAndSaveBankTransactions and getAndSaveUserCardTransactions.
   *
   * Returns the backend-facing resultStatus only. The frontend-facing processStatus
   * is determined by the orchestration layer (doFullSync) after persistence, so
   * that it can account for normalizedTransactions.length cleanly.
   *
   * resultStatus values:
   *   'success'         — no errors; all normalized transactions persisted
   *   'partial_success' — some accounts/cards failed but normalized transactions still exist and are persisted
   *   'failed'          — errors occurred and no normalized transactions were produced; nothing persisted
   *
   * CONSENT_REQUIRED is explicitly treated as a bank error (→ failed if no card data).
   * This method has no side effects and does not touch the DB.
   */
  private async failedIdentityPull(firebaseId: string, sub: string, type: 'bank' | 'card', error: any) {
    this.logger.warn('Feezback identity ' + type + ' pull failed: ' + (error?.message ?? 'unknown'));
    const rows = await this.userSyncStateService.getSourceResults(firebaseId);
    return {
      normalizedTransactions: [], accountsFailed: type === 'bank' ? 1 : 0,
      processingError: error instanceof BankingBatchError && error.issues[0].code === 'OB-04' ? error.message : undefined,
      cardErrors: type === 'card' ? [{ message: error?.message ?? 'identity_fetch_failed' }] : [],
      __identityResults: rows.filter(row => FeezbackService.hasStoredConsent(row) && row.type === type && subForSource(firebaseId, row.connectionRole) === sub)
        .map(row => ({ ...row, status: row.status === 'skipped_direct' ? 'skipped_direct' : 'failed',
          transactionCount: 0, error: row.status === 'skipped_direct' ? undefined : (error?.message ?? 'identity_fetch_failed').slice(0, 255) })),
    };
  }

  private combineIdentityPulls(pulls: any[], type: 'bank' | 'card'): any {
    if (pulls.length === 1) return pulls[0];
    const successful = pulls.filter(Boolean);
    if (!successful.length) return null;
    return {
      normalizedTransactions: successful.flatMap(p => p.normalizedTransactions ?? []),
      __identityResults: successful.flatMap(p => this.buildSourceResults(type === 'bank' ? p : undefined, type === 'card' ? p : undefined)),
      accountsProcessed: successful.reduce((n, p) => n + (p.accountsProcessed ?? 0), 0),
      accountsFailed: pulls.filter(p => !p).length + successful.reduce((n, p) => n + (p.accountsFailed ?? 0), 0),
      cardsSucceeded: successful.reduce((n, p) => n + (p.cardsSucceeded ?? 0), 0),
      cardErrors: [...successful.flatMap(p => p.cardErrors ?? []), ...pulls.filter(p => !p).map(() => ({ message: 'identity_fetch_failed' }))],
      processingError: successful.find(p => p.processingError)?.processingError,
      error: successful.find(p => p.error)?.error,
    };
  }

  private computePhaseStatus(
    bankRes: any,
    cardRes: any,
  ): {
    resultStatus: 'success' | 'partial_success' | 'failed';
    normalizedTransactions: NormalizedTransaction[];
    hasErrors: boolean;
    diagnostics: {
      errors: string[];
      bankAccountsProcessed: number;
      bankAccountsFailed: number;
      cardsFailed: number;
      cardsSucceeded: number;
      bankNormalized: number;
      cardNormalized: number;
    };
  } {
    const errors: string[] = [];

    // ── Bank error signals ─────────────────────────────────────────────────────
    if (bankRes === null) {
      errors.push('bank_fetch_failed');
    } else {
      if (bankRes?.error === 'CONSENT_REQUIRED') {
        // No bank accounts connected — treat as a bank-level failure.
        errors.push('bank_consent_required');
      }
      if ((bankRes?.accountsFailed ?? 0) > 0) {
        errors.push(`bank_accounts_failed:${bankRes.accountsFailed}`);
      }
      if (bankRes?.processingError) {
        errors.push(`bank_normalize_error:${bankRes.processingError}`);
      }
    }

    // ── Card error signals ─────────────────────────────────────────────────────
    if (cardRes === null) {
      errors.push('card_fetch_failed');
    } else {
      if ((cardRes?.cardErrors?.length ?? 0) > 0) {
        errors.push(`card_errors:${cardRes.cardErrors.length}`);
      }
      if (cardRes?.processingError) {
        errors.push(`card_normalize_error:${cardRes.processingError}`);
      }
    }

    const hasErrors = errors.length > 0;

    const normalizedTransactions: NormalizedTransaction[] = [
      ...((bankRes?.normalizedTransactions as NormalizedTransaction[]) ?? []),
      ...((cardRes?.normalizedTransactions as NormalizedTransaction[]) ?? []),
    ];

    let resultStatus: 'success' | 'partial_success' | 'failed';
    if (!hasErrors) {
      resultStatus = 'success';
    } else if (normalizedTransactions.length > 0) {
      resultStatus = 'partial_success';
    } else {
      resultStatus = 'failed';
    }

    return {
      resultStatus,
      normalizedTransactions,
      hasErrors,
      diagnostics: {
        errors,
        bankAccountsProcessed: bankRes?.accountsProcessed ?? 0,
        bankAccountsFailed: bankRes?.accountsFailed ?? 0,
        cardsFailed: cardRes?.cardErrors?.length ?? 0,
        cardsSucceeded: cardRes?.cardsSucceeded ?? 0,
        bankNormalized: ((bankRes?.normalizedTransactions as NormalizedTransaction[]) ?? []).length,
        cardNormalized: ((cardRes?.normalizedTransactions as NormalizedTransaction[]) ?? []).length,
      },
    };
  }

  /**
   * A full sync consumes only the locally linked, already discovered sources.
   * Discovery/webhooks own permissions; HTTP failures never revoke them.
   * Re-read after the provider call so a concurrent revocation cannot create a false error.
   */
  private async pullExpectedIdentitySources(firebaseId: string, sub: string, type: 'bank' | 'card', from: string, to: string): Promise<any> {
    const selected = (await this.userSyncStateService.getSourceResults(firebaseId)).filter(row =>
      FeezbackService.hasStoredConsent(row) && row.type === type && subForSource(firebaseId, row.connectionRole) === sub);
    const legacyDirect = (row: SourceResult) => type === 'card' &&
      ((row as SourceResult & { source?: Source }).source?.isDirect === true ||
        (row.status === 'skipped_direct' && (row as SourceResult & { source?: Source }).source?.isDirect !== false)) &&
      !FeezbackService.isRetryablePendingStatus('skipped_direct');
    const pullable = selected.filter(row => !legacyDirect(row));
    const resourceIds = pullable.map(row => row.resourceId).filter((id): id is string => !!id);
    let response: any = { normalizedTransactions: [] };
    let failure: any;
    if (resourceIds.length) {
      try {
        response = await feezbackDiagnosticContext.run({
          syncRunId: this.pullRunScope.getStore(), connectionRole: sub.endsWith('_sub_spouse') ? 'spouse' : 'primary',
          sourceRecordIds: pullable.map(row => row.sourceRecordId), operation: type + '_full_sync',
        }, () => type === 'bank'
          ? this.getAndSaveBankTransactions(firebaseId, sub, 'booked', from, to, resourceIds)
          : this.getAndSaveUserCardTransactions(firebaseId, sub, 'booked', from, to, resourceIds));
      } catch (error) { failure = error; }
    }
    const current = await this.userSyncStateService.getSourceResults(firebaseId);
    const expected = selected.filter(row => current.some(now => now.sourceRecordId === row.sourceRecordId &&
      now.type === type && subForSource(firebaseId, now.connectionRole) === sub && FeezbackService.hasStoredConsent(now) &&
      now.consentId === row.consentId && now.resourceId === row.resourceId));
    const fetched = this.buildSourceResults(type === 'bank' ? response : undefined, type === 'card' ? response : undefined);
    const outcomes: SourceResult[] = expected.map(row => {
      if (legacyDirect(row)) return { ...row, status: 'skipped_direct', transactionCount: 0, error: undefined };
      const result = fetched.find(item => item.sourceRecordId === row.sourceRecordId && item.type === type &&
        (item.connectionRole ?? 'primary') === (row.connectionRole ?? 'primary'));
      if (result && !failure) return { ...result, consentId: row.consentId, resourceId: row.resourceId };
      const issue = failure instanceof BankingBatchError ? failure.issues[0] : bankingIssue(this.logger,
        'transaction_fetch', firebaseId, failure ? 'expected_source_list_failed' :
          !row.resourceId ? 'expected_source_resource_missing' : 'expected_source_absent_from_response', failure, row);
      const httpStatus = Number.isInteger(failure?.status) ? failure.status : undefined;
      return { ...row, status: 'failed', transactionCount: 0,
        error: issue.code + '|' + issue.errorId + (httpStatus ? '|' + httpStatus : '') };
    });
    const allowedIds = new Set(expected.map(row => row.sourceRecordId));
    // Unknown/unmapped IDs remain in the persistence pipeline, which reports OB-04.
    const transactions = (response.normalizedTransactions ?? []).filter(tx =>
      !tx.sourceRecordId || allowedIds.has(tx.sourceRecordId));
    const failed = outcomes.filter(row => row.status === 'failed');
    const processingError = expected.length ? response.processingError ??
      (failure instanceof BankingBatchError ? failure.message : undefined) : undefined;
    return { normalizedTransactions: transactions, __identityResults: outcomes,
      accountsProcessed: type === 'bank' ? outcomes.filter(row => row.status === 'success').length : 0,
      accountsFailed: type === 'bank' ? failed.length : 0,
      cardsSucceeded: type === 'card' ? outcomes.filter(row => row.status === 'success').length : 0,
      cardErrors: type === 'card' ? failed : [], processingError };
  }

  // Retry only read-only preparation under the existing claim. Once a pull starts,
  // each failed source owns its own retries and successful sources must not replay.
  private async prepareFullSync(firebaseId: string, recovering: boolean) {
    for (let attempt = 1; ; attempt++) {
      try {
        const user = await this.userRepository.findOne({ where: { firebaseId }, select: ['fName', 'lName', 'hasOpenBanking'] });
        const hasPlanAccess = await this.billingService.hasModuleAccess(firebaseId, ModuleName.OPEN_BANKING);
        const inputs = recovering && hasPlanAccess && user?.hasOpenBanking
          ? { subs: await this.userSubs(firebaseId), window: await this.ownerHistoryWindow(firebaseId) }
          : undefined;
        return { user, hasPlanAccess, inputs };
      } catch (error) {
        if (!recovering || attempt >= 3 || !isRetryableFeezbackError(error)) throw error;
        await this.sleep(5000);
      }
    }
  }

  private async doFullSync(firebaseId: string, triggeredBy: 'login' | 'webhook' | 'manual', masked: string, preSyncState?: UserSyncState | null, runId?: string, cacheWasEmpty = false): Promise<void> {
    try {
      // Gate — requires BOTH: subscription plan includes OPEN_BANKING, AND
      // the user has actually completed OB onboarding (connected a bank
      // account). Plan access alone isn't enough — there's nothing to sync
      // until hasOpenBanking is true.
      const { user, hasPlanAccess, inputs } = await this.prepareFullSync(firebaseId, triggeredBy === 'login' && preSyncState === null);
      if (!hasPlanAccess || !user?.hasOpenBanking) {
        console.log(`⏭️  [FullSync] Skipped — no OPEN_BANKING access | planAccess=${hasPlanAccess} | hasOpenBanking=${user?.hasOpenBanking} | triggeredBy=${triggeredBy} | firebaseId=${masked}\n`);
        if (devExperimentEnabled()) changeExperiment(firebaseId,{pullStatus:'failed',pullFinishedAt:Date.now()});
        await this.withConnectedUserLock(firebaseId, () => this.userSyncStateService.markSyncSkipped(firebaseId, 'no_access'), async () => undefined).catch(err => {
          this.logger.error(`[FullSync] Failed to write skipped(no_access) state | firebaseId=${masked} | error=${err?.message}`);
        });
        return;
      }

      // Log #4 gate — use the pre-markSyncRunning state captured in triggerFullSync so we see
      // the true state before 'running' was written (avoids false "not empty" reads).
      const syncState = preSyncState !== undefined ? preSyncState : await this.userSyncStateService.getSyncState(firebaseId);
      // A previous sync has run (or is running) when status is in a terminal-or-running state.
      // 'failed' is intentionally included so a failed webhook sync doesn't bypass the retry path.
      const NON_FRESH_STATUSES = ['completed', 'running', 'failed'];
      const syncHasRun = !!syncState &&
        NON_FRESH_STATUSES.includes(syncState.fullProcessStatus as string);
      // Ordinary LOGIN uses the recorded state. Home cache recovery has already
      // verified that no rows exist, so an old completed state cannot skip it.
      // If a prior ordinary login sync exists it either retries
      // pending sources or skips. MANUAL always runs a fresh full sync
      // regardless of cache (explicit user intent). WEBHOOK always forces a
      // fresh sync (Feezback signaled new data is ready).
      if (syncHasRun && triggeredBy === 'login' && !cacheWasEmpty) {
        const sourceRows = await this.userSyncStateService.getSourceResults(firebaseId);
        const pendingSources = sourceRows.filter(
          s => FeezbackService.hasStoredConsent(s) && FeezbackService.isRetryablePendingStatus(s.status) && !/\|(?:401|403|404)$/.test(s.error ?? '') && !/^OB-0[24]\|/.test(s.error ?? ''),
        );
        if (pendingSources.length > 0) {
          console.log(`🔁 [FullSync] Cache exists but ${pendingSources.length} source(s) pending (failed/not_synced) — retrying | firebaseId=${masked}`);
          await this.retryFailedSources(firebaseId, pendingSources, masked);
          return;
        }
        // Repair only a proven historical false OB-03: this run failed exclusively on
        // disconnected sources, and every currently linked source has a healthy outcome.
        const activeSources = sourceRows.filter(source => FeezbackService.hasStoredConsent(source));
        const oldRunSources = sourceRows.filter(source => !!syncState.fullRunId && source.resultRunId === syncState.fullRunId);
        if (syncState.fullFailureReason?.startsWith('OB-03|') && oldRunSources.length > 0 &&
          oldRunSources.every(source => source.status === 'failed' && !FeezbackService.hasStoredConsent(source)) && activeSources.length > 0 &&
          activeSources.every(source => source.status === 'success' || source.status === 'skipped_direct')) {
          await this.markConnectedSyncFinished(firebaseId, 'completed', 'success', 0, undefined, runId);
          return;
        }
        // Only truly skip when sync completed successfully
        if (syncState.fullProcessStatus === 'completed') {
          console.log(`⏭️  [FullSync] Skipped — cache_exists | status=${syncState.fullProcessStatus} | triggeredBy=${triggeredBy} | firebaseId=${masked}\n`);
          await this.withConnectedUserLock(firebaseId, () => this.userSyncStateService.markSyncSkipped(firebaseId, 'cache_exists', syncState, runId), async () => undefined).catch(err => {
            this.logger.error(`[FullSync] Failed to write skipped(cache_exists) state | firebaseId=${masked} | error=${err?.message}`);
          });
          return;
        }
        // Failed with no recoverable sourceResults — run a fresh sync
        console.log(`🔁 [FullSync] Previous sync failed with no recoverable sources — running fresh | firebaseId=${masked}`);
      }
      if (syncHasRun && triggeredBy === 'webhook') {
        console.log(`🔁 [FullSync] Forcing sync — webhook override | firebaseId=${masked}`);
      }

      const subs = inputs?.subs ?? await this.userSubs(firebaseId);
      const userName = [user?.fName, user?.lName].filter(Boolean).join(' ') || masked;
      const tTotal = Date.now();

      const window = inputs?.window ?? await this.ownerHistoryWindow(firebaseId);

      // Inner helper — fetch bank + cards for one date window, process, persist source results.
      const runPass = async (from: string, to: string, label: string) => {
        console.log(`\n════════════════════════════════════`);
        console.log(`  ${label}`);
        console.log(`  User : ${userName}`);
        console.log(`  Dates: ${from} → ${to}`);
        console.log(`════════════════════════════════════`);
        const tPull = Date.now();
        const pulls = await Promise.all(subs.map(async sub => Promise.all([
          this.pullExpectedIdentitySources(firebaseId, sub, 'bank', from, to),
          this.pullExpectedIdentitySources(firebaseId, sub, 'card', from, to),
        ])));
        const bankRes = this.combineIdentityPulls(pulls.map(p => p[0]), 'bank');
        const cardRes = this.combineIdentityPulls(pulls.map(p => p[1]), 'card');
        console.log(`  Pull — bank=${((bankRes?.__durationMs ?? 0) / 1000).toFixed(2)}s card=${((cardRes?.__durationMs ?? 0) / 1000).toFixed(2)}s total=${((Date.now() - tPull) / 1000).toFixed(2)}s\n`);

        experimentSample(firebaseId,'provider.pull',Date.now()-tPull);
        const phase = this.computePhaseStatus(bankRes, cardRes);
        if (devExperimentEnabled()) phase.normalizedTransactions = phase.normalizedTransactions.filter(tx=>experimentIncludes(firebaseId,tx.transactionDate));
        let rowsWritten = 0;
        let handledTransactions = 0;
        const sourceFailures = new Map<number,BankingIssue>();
        let processStatus: import('../transactions/user-sync-state.entity').ProcessStatus;

        if (phase.normalizedTransactions.length > 0) {
          console.log(`════════════════════════════════════`);
          console.log(`  ${label} — Process transactions`);
          console.log(`  Valid (after consent filter): ${phase.normalizedTransactions.length}${phase.hasErrors ? ` (partial — errors: ${phase.diagnostics.errors.join(', ')})` : ''}`);
          console.log(`════════════════════════════════════`);
          const tDb = Date.now();
          const pr = await this.processTransactionsWithDuplicateAlert(
            firebaseId,
            phase.normalizedTransactions,
            `${triggeredBy} full sync`,
          );
          experimentSample(firebaseId,'database.ingest',Date.now()-tDb);
          rowsWritten = pr.newlySavedToCache;
          handledTransactions = (pr.newlySavedToCache ?? 0) + (pr.alreadyExistingInCache ?? 0) + (pr.deduplicatedCount ?? 0);
          for (const failure of pr.sourceFailures ?? []) sourceFailures.set(failure.sourceRecordId,failure.issue);
          if (pr.supportIssue) {
            phase.resultStatus = handledTransactions > 0 ? 'partial_success' : 'failed';
            phase.hasErrors = true;
            phase.diagnostics.errors.push(`${pr.supportIssue.code}|${pr.supportIssue.errorId}`);
          }
          const dedupNote = pr.deduplicatedCount > 0 ? ` | deduped=${pr.deduplicatedCount}` : '';
          const dupMatchNote = pr.skippedDuplicateMatch > 0 ? ` | dupMatch=${pr.skippedDuplicateMatch}` : '';
          console.log(`  ✓ Process done — ${((Date.now() - tDb) / 1000).toFixed(2)}s | saved=${pr.newlySavedToCache} | cached=${pr.alreadyExistingInCache}${dedupNote}${dupMatchNote}\n`);
          processStatus = phase.resultStatus === 'failed' ? 'failed' : 'completed';
        } else if (!phase.hasErrors) {
          console.log(`  ℹ ${label} — no transactions in date range\n`);
          processStatus = 'completed';
        } else {
          this.logger.warn(`[${label}] No transactions and errors — marking failed | errors=${JSON.stringify(phase.diagnostics.errors)}`);
          processStatus = 'failed';
        }

        const sourceResults = this.buildSourceResults(bankRes, cardRes).map(source=>{
          source.runId = runId;
          const issue = source.sourceRecordId ? sourceFailures.get(source.sourceRecordId) : undefined;
          return issue ? {...source,status:'failed' as const,transactionCount:0,error:`${issue.code}|${issue.errorId}`} : source;
        });
        try {
          await this.userSyncStateService.updateSourceResults(firebaseId, sourceResults);
        } catch (error) {
          const issue = error instanceof BankingBatchError ? error.issues[0]
            : bankingIssue(this.logger, 'transaction_save', firebaseId, 'source_outcomes_not_saved', error);
          phase.hasErrors = true;
          phase.resultStatus = handledTransactions > 0 ? 'partial_success' : 'failed';
          phase.diagnostics.errors.push(`${issue.code}|${issue.errorId}`);
          processStatus = phase.resultStatus === 'failed' ? 'failed' : 'completed';
        }

        console.log(`════════════════════════════════════`);
        console.log(`  SYNC RESULTS [${label}] — ${processStatus === 'completed' ? '✅ OK' : '⚠️  ERRORS'}`);
        console.log(`════════════════════════════════════`);
        for (const r of sourceResults) {
          const icon = r.status === 'success' ? '✓' : r.status === 'skipped_direct' ? '⏭' : '✗';
          const typeLabel = r.type === 'bank' ? 'Bank' : 'Card';
          const id = '***' + r.sourceId.replace(/\D/g,'').slice(-4);
          const detail = r.status === 'success'
            ? `SUCCESS — ${r.transactionCount} transactions`
            : r.status === 'skipped_direct'
              ? `SKIPPED — direct card (transactions come via the bank feed)`
              : `FAILED — ${r.error ?? 'unknown'}`;
          console.log(`  ${icon}  ${typeLabel.padEnd(4)} ${id.padEnd(20)} ${detail}`);
        }
        if (sourceResults.length === 0) console.log(`  (no sources)`);
        console.log(`════════════════════════════════════\n`);

        return { phase, rowsWritten, processStatus };
      };

      const syncLabel = triggeredBy === 'webhook'
        ? 'WEBHOOK SYNC'
        : triggeredBy === 'login'
          ? 'LOGIN SYNC'
          : 'FULL SYNC';

      const result = await runPass(window.from, window.to, syncLabel);

      // ── Auto-retry sources that failed in the initial pass ──────────────
      // 5s between attempts, up to 2 retries (3 attempts total per source).
      let finalProcessStatus = result.processStatus;
      let finalResultStatus: 'success' | 'partial_success' | 'failed' = result.phase.resultStatus;
      const storageFailure = result.phase.diagnostics.errors.map(e => /(OB-0[24]\|[0-9a-f-]{36})/.exec(e)?.[1]).find(Boolean);
      let finalFailureReason = storageFailure;
      if (!finalFailureReason && result.phase.hasErrors) {
        const issue = bankingIssue(this.logger, 'transaction_fetch', firebaseId, 'some_sources_not_fetched');
        finalFailureReason = `${issue.code}|${issue.errorId}`;
      }

      const afterPass = await this.userSyncStateService
        .getSourceResults(firebaseId)
        .catch(() => [] as SourceResult[]);
      const failedAfterPass = afterPass.filter(s => FeezbackService.hasStoredConsent(s) && s.status === 'failed' && !/\|(?:401|403|404)$/.test(s.error ?? '') && !/^OB-0[24]\|/.test(s.error ?? ''));
      if (failedAfterPass.length > 0) {
        await this.autoRetryFailedSources(firebaseId, failedAfterPass, masked);
        const afterRetry = await this.userSyncStateService
          .getSourceResults(firebaseId)
          .catch(() => afterPass);
        const stillFailed = afterRetry.filter(s => FeezbackService.hasStoredConsent(s) && s.status === 'failed');
        if (!storageFailure && stillFailed.length === 0 && afterRetry.length > 0) {
          // Every previously-failed source recovered on retry.
          finalProcessStatus = 'completed';
          finalResultStatus = 'success';
          finalFailureReason = undefined;
          console.log(`  ✓ [AutoRetry] all previously-failed sources recovered | firebaseId=${masked}`);
        } else if (stillFailed.length > 0) {
          const issue = bankingIssue(this.logger, 'transaction_fetch', firebaseId, 'sources_failed_after_retry');
          finalFailureReason ??= `${issue.code}|${issue.errorId}`;
          console.log(`  ✗ [AutoRetry] ${stillFailed.length} source(s) still failed after retries | firebaseId=${masked}`);
        }
      }

      if (devExperimentEnabled()) changeExperiment(firebaseId, {pullFinishedAt:Date.now(), pullStatus:finalResultStatus});
      console.log(`  DONE | ${result.rowsWritten} saved | total=${((Date.now() - tTotal) / 1000).toFixed(2)}s\n`);
      const coverage = finalProcessStatus === 'completed' && finalResultStatus === 'success' && runId &&
        (!this.onboardingPullWindow?.getStore() || await this.hasOnboardingSourceCoverage(firebaseId, runId))
        ? { from: window.from, to: window.to } : undefined;
      await this.markConnectedSyncFinished(
        firebaseId, finalProcessStatus, finalResultStatus, result.rowsWritten,
        finalFailureReason, runId, ...(coverage ? [coverage] as const : []),
      );

    } catch (err: any) {
      if (devExperimentEnabled()) changeExperiment(firebaseId, {pullFinishedAt:Date.now(),pullStatus:'failed'});
      console.error(`\n❌ [FullSync] FAILED | triggeredBy=${triggeredBy} | firebaseId=${masked} | error=${err?.message ?? err}\n`);
      this.logger.error(`[FullSync] Failed | triggeredBy=${triggeredBy} | firebaseId=${masked} | error=${err?.message ?? err}`, err?.stack);
      const issue = err instanceof BankingBatchError ? err.issues[0]
        : bankingIssue(this.logger, 'transaction_save', firebaseId, 'sync_failed', err);
      await this.withConnectedUserLock(firebaseId, () => this.userSyncStateService.markSyncFailed(firebaseId, `${issue.code}|${issue.errorId}`, runId),
        () => this.userSyncStateService.markSyncInterrupted(firebaseId)).catch(writeErr => {
        this.logger.error(`[FullSync] Failed to write failed state | firebaseId=${masked} | error=${writeErr?.message}`);
      });
    }
  }

  /**
   * Called on login when cache exists but some sources failed in the previous sync.
   * Retries all failed sources in parallel, then marks the sync completed.
   * The frontend poller sees running → completed with updated sourceResults.
   */
  private async retryFailedSources(firebaseId: string, failedSources: SourceResult[], masked: string): Promise<void> {
    failedSources = failedSources.filter(source => FeezbackService.hasStoredConsent(source));
    // Mark as running first so frontend polling sees the state transition
    const inheritedRun = this.pullRunScope?.getStore();
    const acquired = inheritedRun ? {acquired:true,runId:inheritedRun} : await this.withConnectedUserLock<{acquired:boolean;runId?:string}>(firebaseId, () => this.userSyncStateService.markSyncRunning(firebaseId, 'manual'), async () => ({ acquired: false }), true)
      .catch(()=>({acquired:false,runId:undefined as string|undefined}));
    if (!acquired.acquired) return;

    console.log(`\n════════════════════════════════════`);
    console.log(`  RETRY FAILED SOURCES`);
    console.log(`  Count : ${failedSources.length}`);
    console.log(`  Sources: ${failedSources.map(s => `${s.type}:***${s.sourceId.slice(-4)}`).join(', ')}`);
    console.log(`════════════════════════════════════`);
    const tStart = Date.now();

    const retried = await Promise.all(
      failedSources.map(source =>
        this.retrySource(firebaseId, source.type, source.sourceId, source.sourceRecordId, acquired.runId).catch(err => {
          bankingIssue(this.logger,'transaction_fetch',firebaseId,'source_retry_failed',err,source);
          return undefined;
        }),
      ),
    );

    console.log(`  ✓ All retries done — ${((Date.now() - tStart) / 1000).toFixed(2)}s`);
    console.log(`════════════════════════════════════\n`);

    const stored = (await this.userSyncStateService.getSourceResults(firebaseId)).filter(source => FeezbackService.hasStoredConsent(source));
    // A consent can be revoked after selection but before a retry completes.
    const relevantResults = retried.filter((_result, index) => stored.some(source => {
      const selected = failedSources[index];
      return source.sourceRecordId && selected.sourceRecordId
        ? source.sourceRecordId === selected.sourceRecordId
        : source.type === selected.type && source.sourceId === selected.sourceId &&
          (source.connectionRole ?? 'primary') === (selected.connectionRole ?? 'primary');
    }));
    const failed = relevantResults.filter(result => !result || result.status === 'failed');
    const unresolved = stored.filter(source=>source.status==='failed' || (source.status==='not_synced' && !!source.consentId));
    const complete = !failed.length && !unresolved.length;
    const hasData = relevantResults.some(result=>result?.status==='success') || stored.some(source=>source.status==='success' || source.status==='skipped_direct');
    const previousIssue = failed.find(result=>result?.supportError)?.supportError ??
      issueFromReason(unresolved[0]?.error?.split('|').slice(0,2).join('|'));
    const stage = previousIssue?.code==='OB-02' ? 'connection_save' : previousIssue?.code==='OB-04' ? 'transaction_save' : 'transaction_fetch';
    const issue = !complete ? bankingIssue(this.logger, stage, firebaseId, 'retry_batch_incomplete', undefined,
      undefined, { sources:stored.length, failed:failed.length, unresolved:unresolved.length }, hasData) : undefined;
    await this.markConnectedSyncFinished(firebaseId, !complete && !hasData ? 'failed' : 'completed',
      complete ? 'success' : hasData ? 'partial_success' : 'failed', 0,
      issue ? `${issue.code}|${issue.errorId}` : undefined, acquired.runId);
  }

  /**
   * Auto-retry sources that failed in the initial sync pass.
   *
   * For each failed source: waits AUTO_RETRY_DELAY_MS then re-fetches it via
   * retrySource(), up to AUTO_RETRY_MAX extra attempts. Combined with the
   * initial pass this gives AUTO_RETRY_MAX + 1 attempts total per source
   * (default: 1 initial + 2 retries = 3). Stops early once a source succeeds.
   * retrySource() itself persists the per-source state and processes the
   * fetched transactions, so the DB is authoritative after this returns.
   */
  private async autoRetryFailedSources(
    firebaseId: string,
    failedSources: SourceResult[],
    masked: string,
  ): Promise<void> {
    const AUTO_RETRY_MAX = 2;        // extra attempts after the initial pass
    const AUTO_RETRY_DELAY_MS = 5000; // 5s between attempts
    const totalAttempts = AUTO_RETRY_MAX + 1;

    for (const source of failedSources.filter(source => FeezbackService.hasStoredConsent(source))) {
      const typeLabel = source.type === 'bank' ? 'Bank' : 'Card';
      const id = '***' + source.sourceId.replace(/\D/g,'').slice(-4);
      let current = source;

      // attempt #1 was the initial pass; retries are attempts 2..totalAttempts
      for (let attempt = 2; attempt <= totalAttempts; attempt++) {
        await this.sleep(AUTO_RETRY_DELAY_MS);
        console.log(
          `\n🔁 [AutoRetry] ${typeLabel} ${id} — attempt ${attempt}/${totalAttempts} | firebaseId=${masked}`,
        );
        current = await this.retrySource(firebaseId, source.type, source.sourceId, source.sourceRecordId, source.runId).catch(
          (err: any) => {
            console.error(
              `  ✗ [AutoRetry] ${typeLabel} ${id} attempt ${attempt}/${totalAttempts} threw: ${err?.message ?? err}`,
            );
            return { ...source, status: 'failed' as const, error: err?.message ?? 'unknown' };
          },
        );
        console.log(
          `  ${current.status === 'success' ? '✓' : '✗'} [AutoRetry] ${typeLabel} ${id} attempt ${attempt}/${totalAttempts} → ${current.status}`,
        );
        if (current.status === 'success' || current.status === 'not_synced' || /\|(?:401|403|404)$/.test(current.error ?? '')) break;
      }
    }
  }

  /**
   * Per-account primitive — pulls transactions for ONE source without calling
   * getUserAccounts.
   *
   *  - bank: reconstructs the per-account transactions URL from the stored
   *    consentId + resourceId (same URL Feezback returns in
   *    _links.transactions.href; mirrors how cards are fetched). It is per
   *    sub-account so every returned tx belongs to this one `sourceId`. The
   *    normalizer's IBAN-based account attribution is irrelevant here — we
   *    simply overwrite `paymentIdentifier = sourceId` on every normalized row,
   *    then process + persist. No iban/currency/href needed.
   *  - card: delegates to the existing single-card path (already an efficient
   *    resourceId-based single fetch).
   *
   * On ANY failure (missing stored ref, fetch/normalize error) it returns a
   * failed SourceResult and persists it. It NEVER falls back to
   * getUserAccounts — discovery is the only place that refreshes the stored
   * href/consentId. Uses the full one-year sync window.
   */
  /** Human-readable label for sync logs: "First Last" or masked firebaseId. */
  private async resolveUserLabel(firebaseId: string): Promise<string> {
    const masked = firebaseId?.length >= 8 ? firebaseId.substring(0, 8) + '...' : (firebaseId ?? '?');
    const user = await this.userRepository
      .findOne({ where: { firebaseId }, select: ['fName', 'lName'] })
      .catch(() => null);
    return [user?.fName, user?.lName].filter(Boolean).join(' ') || masked;
  }

  async pullOneSource(firebaseId: string, type: 'bank' | 'card', sourceId: string, sourceRecordId?: number): Promise<SourceResult> {
    const row = await this.findSyncSource(firebaseId, type, sourceId, sourceRecordId);
    if (!FeezbackService.hasStoredConsent(row)) return this.withoutConsentResult(row);
    const sub = subForSource(firebaseId, row.connectionRole);
    const result = await feezbackDiagnosticContext.run({ syncRunId: this.pullRunScope.getStore(),
      connectionRole: row.connectionRole ?? 'primary', sourceRecordId: row.sourceRecordId, operation: type + '_single_pull' },
      () => this.identityScope.run(sub, () => this.pullOneSourceForIdentity(firebaseId, type, row.sourceId, sub, row.sourceRecordId)));
    return { ...result, sourceRecordId: row.sourceRecordId, connectionRole: row.connectionRole };
  }

  private async pullOneSourceForIdentity(firebaseId: string, type: 'bank' | 'card', sourceId: string, sub: string, sourceRecordId?: number): Promise<SourceResult> {
    const { from: dateFrom, to: dateTo } = await this.ownerHistoryWindow(firebaseId);

    // Card: reuse the proven single-card path (resourceId-based, no re-pull-all).
    if (type === 'card') {
      const row = (await this.userSyncStateService.getSourceResults(firebaseId)).find(row => row.type === 'card' && (sourceRecordId ? row.sourceRecordId === sourceRecordId : row.sourceId === sourceId) && row.connectionRole === this.connectionRole);
      if (!row) throw new BadRequestException('Card source not found');
      return this.retrySource(firebaseId, 'card', sourceId, row.sourceRecordId);
    }

    const userName = await this.resolveUserLabel(firebaseId);

    const rows = await this.userSyncStateService.getSourceResults(firebaseId);
    const row = rows.find(r => (sourceRecordId ? r.sourceRecordId === sourceRecordId : r.sourceId === sourceId) && r.type === 'bank' && r.connectionRole === this.connectionRole);

    const fail = async (error: string): Promise<SourceResult> => {
      const result: SourceResult = {
        type: 'bank',
        sourceId, sourceRecordId: row?.sourceRecordId, connectionRole: this.connectionRole,
        resourceId: row?.resourceId ?? undefined,
        consentId: row?.consentId ?? undefined,
        status: 'failed',
        transactionCount: 0,
        error,
      };
      await this.userSyncStateService.updateSourceResults(firebaseId, [{ ...result, connectionRole: this.connectionRole, ...this.sourcePullContext() }]).catch(() => {});
      return result;
    };

    if (!row) return fail('source not found in user_source_sync_state — run discovery first');
    if (!row.consentId) return fail('no consentId stored — run discovery (getUserAccounts) first');
    if (!row.resourceId) return fail('no resourceId stored — run discovery (getUserAccounts) first');

    console.log(`\n[PullOneSource] Bank | user=${userName} | sourceId=***${sourceId.replace(/\D/g,'').slice(-4)} | dates=${dateFrom}→${dateTo}`);
    try {
      // Reconstruct the per-account URL from sub + consentId + resourceId
      // (same shape Feezback returns in _links.transactions.href; mirrors how
      // card transactions are fetched). No stored href / no getUserAccounts.
      const resp = await this.feezbackConsentApiService.getAccountTransactionsByConsent(
        sub, row.consentId, row.resourceId, 'booked', dateFrom, dateTo,
      );
      const providerResponseReceivedAt = new Date().toISOString();
      const rawTransactions = this.extractBankTransactions(resp).map((tx: any) => ({
        ...tx,
        __providerResponseReceivedAt: providerResponseReceivedAt,
      }));

      // This endpoint is per sub-account, so every tx here belongs to this
      // exact `sourceId`. We don't stamp __accountIban (the normalizer keeps
      // txs with no IBAN stamp and we don't want its consent-IBAN drop), and we
      // override paymentIdentifier directly below — so account maps can be empty.
      let normalized: NormalizedTransaction[];
      try {
        normalized = this.normalizeBankTransactions(rawTransactions, {}, {}, new Set<string>(), true);
      } catch(error) {
        throw new BankingBatchError([bankingIssue(this.logger,'transaction_save',firebaseId,'bank_normalization_failed',error,
          row,{received:rawTransactions.length,notSaved:rawTransactions.length},false)]);
      }
      for (const n of normalized) {
        n.paymentIdentifier = sourceId; n.sourceRecordId = row.sourceRecordId;
      }

      if (normalized.length > 0) {
        const saved = await this.processTransactionsWithDuplicateAlert(
          firebaseId,
          normalized,
          'single bank source pull',
        );
        if (saved.supportIssue) throw new BankingBatchError([saved.supportIssue]);
      }

      const result: SourceResult = {
        type: 'bank',
        sourceId, sourceRecordId: row.sourceRecordId,
        resourceId: row.resourceId ?? undefined,
        consentId: row.consentId ?? undefined,
        status: 'success',
        transactionCount: normalized.length,
        // Full raw Feezback response (account/asOf/transactions.booked+pending).
        // Transient — updateSourceResults ignores it, so it never hits the DB.
        rawTransactionsResponse: resp,
      };
      await this.userSyncStateService.updateSourceResults(firebaseId, [{ ...result, connectionRole: this.connectionRole, ...this.sourcePullContext() }]);
      console.log(`  ✓ Bank ***${sourceId.replace(/\D/g,'').slice(-4)} (${userName}) — success | count=${normalized.length}`);
      return result;
    } catch (err: any) {
      console.log(`  ✗ Bank ***${sourceId.replace(/\D/g,'').slice(-4)} (${userName}) — failed`);
      return fail(err?.message ?? 'unknown');
    }
  }

  /**
   * Retries a single bank account or credit card fetch.
   * Uses the full one-year sync window (same as a full sync).
   */
  async retrySource(firebaseId: string, type: 'bank' | 'card', sourceId: string, sourceRecordId?: number, runId?: string): Promise<SourceResult> {
    const row = await this.findSyncSource(firebaseId, type, sourceId, sourceRecordId);
    if (!FeezbackService.hasStoredConsent(row)) return this.withoutConsentResult(row);
    const sub = subForSource(firebaseId, row.connectionRole);
    const result = await feezbackDiagnosticContext.run({ syncRunId: runId ?? this.pullRunScope.getStore(),
      connectionRole: row.connectionRole ?? 'primary', sourceRecordId: row.sourceRecordId, operation: type + '_retry' },
      () => this.pullRunScope.run(runId ?? this.pullRunScope.getStore(),()=>this.identityScope.run(sub, () => this.retrySourceForIdentity(firebaseId, type, row.sourceId, sub, row.sourceRecordId))));
    const supportError = result.status === 'failed' ? issueFromReason(result.error?.split('|').slice(0,2).join('|'))
      ?? bankingIssue(this.logger, 'transaction_fetch', firebaseId, 'single_source_pull_failed', undefined, row) : undefined;
    const httpStatus = /(?:status[=:]|\|)(401|403|404)\b/.exec(result.error ?? '')?.[1];
    return { ...result, ...(supportError ? { error: `${supportError.code}|${supportError.errorId}${httpStatus ? '|' + httpStatus : ''}`, supportError } : {}),
      sourceRecordId: row.sourceRecordId, connectionRole: row.connectionRole };
  }

  private async retrySourceForIdentity(firebaseId: string, type: 'bank' | 'card', sourceId: string, sub: string, sourceRecordId?: number): Promise<SourceResult> {
    const { from: dateFrom, to: dateTo } = await this.ownerHistoryWindow(firebaseId);

    if (type === 'card') {
      const userName = await this.resolveUserLabel(firebaseId);

      const dbSources = await this.userSyncStateService.getSourceResults(firebaseId);
      const dbSource = dbSources.find(s => (sourceRecordId ? s.sourceRecordId === sourceRecordId : s.sourceId === sourceId) && s.type === 'card' && s.connectionRole === this.connectionRole);
      const cardResourceId = dbSource?.resourceId;
      if (!cardResourceId) {
        // Disambiguate the failure so the cause is unmistakable in logs/JSON:
        //  - no row at all for this sourceId (sourceId mismatch or never discovered)
        //  - row exists but resourceId is still null (discovery hasn't filled it)
        const knownCardIds = dbSources.filter(s => s.type === 'card').map(s => s.sourceId);
        const error = !dbSource
          ? `no card row for sourceId='${sourceId}' (known card sourceIds: [${knownCardIds.join(', ')}]) — sourceId mismatch or not discovered`
          : `card row exists for sourceId='${sourceId}' but resourceId is null — discovery has not populated it yet`;
        console.log(`  ✗ Card *${sourceId} (${userName}) — failed | ${error}`);
        const result: SourceResult = {
          type: 'card',
          sourceId, sourceRecordId: dbSource?.sourceRecordId,
          consentId: dbSource?.consentId ?? undefined,
          status: 'failed',
          transactionCount: 0,
          error,
        };
        await this.userSyncStateService.updateSourceResults(firebaseId, [{ ...result, connectionRole: this.connectionRole, ...this.sourcePullContext() }]).catch(() => {});
        return result;
      }

      console.log(`\n[RetrySource] Card | user=${userName} | sourceId=${sourceId} | resourceId=${cardResourceId} | dates=${dateFrom}→${dateTo}`);
      try {
        const cardRes = await this.getAndSaveUserCardTransactionsInternal(
          firebaseId, sub, 'booked', dateFrom, dateTo, cardResourceId,
        );

        const succeeded = cardRes.cards?.find((c: any) => c.cardResourceId === cardResourceId);
        const failed = cardRes.cardErrors?.find((e: any) => e.cardResourceId === cardResourceId);

        const result: SourceResult = succeeded
          ? {
            type: 'card', sourceId, sourceRecordId: dbSource?.sourceRecordId, resourceId: cardResourceId,
            consentId: succeeded.consentId ?? dbSource?.consentId ?? undefined,
            status: 'success', transactionCount: succeeded.transactions?.length ?? 0,
            rawTransactionsResponse: succeeded.rawResponse,
          }
          : {
            type: 'card', sourceId, sourceRecordId: dbSource?.sourceRecordId, resourceId: cardResourceId,
            consentId: failed?.consentId ?? dbSource?.consentId ?? undefined,
            status: 'failed', transactionCount: 0, error: failed?.message,
          };

        console.log(`  ${result.status === 'success' ? '✓' : '✗'} Card *${sourceId} (${userName}) — ${result.status} | count=${result.transactionCount}`);

        if (result.status === 'success' && cardRes.normalizedTransactions?.length > 0) {
          const saved = await this.processTransactionsWithDuplicateAlert(
            firebaseId,
            cardRes.normalizedTransactions,
            'single card source retry',
          );
          if (saved.supportIssue) throw new BankingBatchError([saved.supportIssue]);
        }
        await this.userSyncStateService.updateSourceResults(firebaseId, [{ ...result, connectionRole: this.connectionRole, ...this.sourcePullContext() }]);
        if (result.status === 'success') {
          // Open the fetch gate so the user sees what they just pulled.
          await this.markConnectedCacheReady(firebaseId).catch(() => {});
        }
        return result;
      } catch (err: any) {
        const result: SourceResult = {
          type: 'card',
          sourceId, sourceRecordId: dbSource?.sourceRecordId,
          resourceId: cardResourceId,
          consentId: dbSource?.consentId ?? undefined,
          status: 'failed',
          transactionCount: 0,
          error: err?.message,
        };
        await this.userSyncStateService.updateSourceResults(firebaseId, [{ ...result, connectionRole: this.connectionRole, ...this.sourcePullContext() }]).catch(() => {});
        return result;
      }
    }

    // Bank: route through the per-account primitive — fetches ONLY this one
    // account via stored consentId + resourceId (no getUserAccounts re-pull).
    const bankResult = await this.pullOneSource(firebaseId, 'bank', sourceId, sourceRecordId ?? (await this.userSyncStateService.getSourceResults(firebaseId)).find(r => r.type === 'bank' && r.sourceId === sourceId && r.connectionRole === this.connectionRole)?.sourceRecordId);
    if (bankResult.status === 'success') {
      // Open the fetch gate so the user sees what they just pulled.
      await this.markConnectedCacheReady(firebaseId).catch(() => {});
    }
    return bankResult;
  }

}
