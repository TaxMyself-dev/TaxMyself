import { onboardingBlockSql } from '../shared/onboarding-isolation';
import { recordMembership } from './installment-evidence';
import { recordClassificationWrite } from '../auto-classification/classification-feedback';
import { localResearchEnabled } from '../auto-classification/classification-privacy';
import { overview as questionOverview, readItems } from '../auto-classification/continuation';
import { recordImport, clearOldActivity, recentActivity } from '../transactions/automation-activity';
import { onboardingDemoKey } from '../demo-data/onboarding/access';
import { hasDebitCardEvidence, MONTHLY_CARD_CHARGE } from './card-charge';
import { MatchingService } from '../reports/matching.service';
import { cashflowExcludedSql } from './cashflow-exclusion';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Optional,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull, In, Repository, Between, MoreThanOrEqual, LessThanOrEqual, Brackets } from 'typeorm';
import { subYears } from 'date-fns';
import { performance } from 'node:perf_hooks';
import { recordPerformance, timed } from '../shared/performance-probe';

import { SlimTransaction } from './slim-transaction.entity';
import { FullTransactionCache } from './full-transaction-cache.entity';
import { UserTransactionCacheState } from './user-transaction-cache-state.entity';
import { ClassifiedTransactions } from './classified-transactions.entity';
import { Bill } from './bill.entity';
import { Source } from './source.entity';
import { Business } from 'src/business/business.entity';
import { Expense } from 'src/expenses/expenses.entity';
import { SharedService } from 'src/shared/shared.service';
import { FxRateService } from 'src/shared/fx-rate.service';
import { CategoryType, BusinessType, VATReportingType, ExpenseReportScope, ExpenseApprovalStatus } from 'src/enum';

import { NormalizedTransaction } from './interfaces/normalized-transaction.interface';
import { dedupeProviderTransactions } from './utils/provider-transaction-dedup.util';
import { ProcessingResult } from './interfaces/processing-result.interface';
import { ClassifyManuallyDto } from './dtos/classify-manually.dto';
import { ClassifyWithRuleDto } from './dtos/classify-with-rule.dto';
import { UpdateClassificationRuleDto } from './dtos/update-classification-rule.dto';
import { ClassifyWithRuleResult } from './interfaces/classify-with-rule-result.interface';
import { FlowAnalysisResponse, MonthlyFlowPoint } from './interfaces/flow-analysis-response.interface';
export type HomeHistory = (rows: FullTransactionCache[], slim: Map<string, SlimTransaction>) =>
  Promise<Set<string>>;

import { ClassificationType } from './enums/classification-type.enum';
import { UserSyncStateService } from './user-sync-state.service';
import { UserSyncState } from './user-sync-state.entity';
import { ExpensesService } from '../expenses/expenses.service';
import { User } from 'src/users/user.entity';
// Pure function over the static profile registry — no Nest provider, no
// module dependency on DemoDataModule. It is the project's single demo-user
// detection mechanism (also drives userData.isDemo and the test-reset guard).
import { isDemoEmail } from 'src/demo-data/profiles';

/** Hours before a user's full_transactions_cache is considered stale. */
const CACHE_TTL_HOURS = 24;

interface BillInfo {
  businessDefault: boolean;
  billId: number;
  billName: string;
  businessNumber: string | null;
}

/**
 * Core pipeline for the Feezback transaction flow.
 *
 * Responsibilities:
 *  - Resolve billId from paymentIdentifier (batch, never per-transaction).
 *  - Run STEP 0–3 for each NormalizedTransaction.
 *  - Perform deterministic rule matching with specificity scoring.
 *  - Manage full_transactions_cache UPSERTs and slim_transactions INSERTs.
 *  - Manage user_transaction_cache_state lifecycle.
 *  - Implement classifyManually() with VAT lock and billId guard.
 */
export interface AppliedAutomaticRule {
  id: number;
  action: 'created' | 'applied';
}

@Injectable()
export class TransactionProcessingService {
  private readonly logger = new Logger(TransactionProcessingService.name);
  constructor(
    @InjectRepository(SlimTransaction)
    private readonly slimRepo: Repository<SlimTransaction>,

    @InjectRepository(FullTransactionCache)
    private readonly cacheRepo: Repository<FullTransactionCache>,

    @InjectRepository(UserTransactionCacheState)
    private readonly cacheStateRepo: Repository<UserTransactionCacheState>,

    @InjectRepository(ClassifiedTransactions)
    private readonly rulesRepo: Repository<ClassifiedTransactions>,

    @InjectRepository(Source)
    private readonly sourceRepo: Repository<Source>,

    @InjectRepository(Bill)
    private readonly billRepo: Repository<Bill>,

    @InjectRepository(Business)
    private readonly businessRepo: Repository<Business>,

    @InjectRepository(Expense)
    private readonly expenseRepo: Repository<Expense>,

    private readonly userSyncStateService: UserSyncStateService,
    private readonly sharedService: SharedService,
    private readonly fxRateService: FxRateService,
    private readonly dataSource: DataSource,
    // Re-classifying a confirmed transaction can change the expense's
    // accountCode → re-sync its journal entry (syncExpenseJournalEntry).
    private readonly expensesService: ExpensesService,
    @Optional() private readonly documentMatching?: MatchingService,
  ) {}

  /**
   * Runs `fn` over `items` with at most `limit` concurrent executions,
   * preserving input order in the returned array.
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

  /**
   * slimRepo.upsert() runs TypeORM's returning-entity updater after INSERT,
   * which requires PrimaryGeneratedColumn `id` on each row — absent for these payloads.
   * Same fix as FullTransactionCache batch upserts: query builder + updateEntity(false).
   */
  private async upsertSlimTransactions(
    rows: Partial<SlimTransaction>[],
  ): Promise<void> {
    if (rows.length === 0) return;
    // values() maps entity properties, but orUpdate() expects database names.
    const updateColumns = Object.keys(rows[0] as object)
      .filter((k) => !['userId', 'externalTransactionId', 'isRejected', 'reviewDisposition', 'reviewDispositionDocumentId'].includes(k))
      .map((k) => this.slimRepo.metadata.findColumnWithPropertyName(k)?.databaseName ?? k);
    await this.slimRepo
      .createQueryBuilder()
      .insert()
      .into(SlimTransaction)
      .values(rows as SlimTransaction[])
      .orUpdate(updateColumns, ['userId', 'externalTransactionId'])
      .updateEntity(false)
      .execute();
  }

  /** Only retain the source identity; bank financial data stays in the cache. */
  private slimSourceReference(cache: FullTransactionCache): Pick<SlimTransaction, 'sourceRecordId'> {
    return {
      sourceRecordId: cache.sourceRecordId ?? null,
    };
  }

  /**
   * Resolves which period label to stamp on `slim.vatReportingDate` for a
   * classification operation. Decision tree:
   *
   *   1. If the slim row already exists with a non-null `vatReportingDate`,
   *      keep it — re-classification shouldn't shuffle the period the user/
   *      system already committed to.
   *   2. Else if `explicitPeriod` is supplied (user picked from the locked-
   *      period dialog), use that.
   *   3. Else compute the natural period from the business's cadence + the
   *      transaction's date. If that period is already submitted (any sibling
   *      row in same business + period has `isLocked = true`), throw 423 with
   *      the next 3 candidate periods so the frontend can prompt.
   *
   * Returns the resolved label OR throws an HttpException 423.
   */
  private async resolveStampPeriod(
    userId: string,
    cacheRow: FullTransactionCache,
    explicitPeriod: string | null | undefined,
    /** Business number override from the classify DTO. When the user
     *  re-attributes a transaction to a different business (e.g. spouse's
     *  EXEMPT business), the period cadence must come from THAT business,
     *  not the cache row's original (pre-override) businessNumber. */
    effectiveBusinessNumber?: string | null,
    lockedSlim?: SlimTransaction | null,
  ): Promise<string | null> {
    const existing = lockedSlim === undefined
      ? await this.slimRepo.findOne({
          where: { userId, externalTransactionId: cacheRow.externalTransactionId },
        })
      : lockedSlim;
    if (existing?.vatReportingDate && (!effectiveBusinessNumber ||
        (existing.businessNumber ?? cacheRow.businessNumber) === effectiveBusinessNumber)) return existing.vatReportingDate;
    if (explicitPeriod) return explicitPeriod;

    const businessNumber = effectiveBusinessNumber ?? cacheRow.businessNumber;
    if (!businessNumber) return null;
    const business = await this.businessRepo.findOne({
      where: { firebaseId: userId, businessNumber },
    });
    if (!business) return null;

    const businessType = business.businessType ?? BusinessType.EXEMPT;
    const vatReportingType = business.vatReportingType ?? VATReportingType.NOT_REQUIRED;
    const naturalLabel = this.sharedService.buildReportPeriodLabel(
      businessType,
      vatReportingType,
      new Date(cacheRow.transactionDate),
    );

    // Locked-sibling check uses the SAME resolved business number — when the
    // user reattributes a row from a locked-period business to a different
    // (open-period) business, we must not raise 423 against the original.
    const lockedSibling = await this.slimRepo.findOne({
      where: {
        userId,
        businessNumber,
        vatReportingDate: naturalLabel,
        isLocked: true,
      },
    });
    if (!lockedSibling) return naturalLabel;

    // Natural period is locked — surface the next 3 cadence-step labels so
    // the user can pick one. Filtering out also-locked ones is best done on
    // the frontend after the dialog opens (rare to hit two consecutive locked
    // periods), so we keep the backend response simple here.
    const next3 = this.sharedService.nextOpenPeriodLabels(
      businessType,
      vatReportingType,
      new Date(cacheRow.transactionDate),
      3,
    );
    throw new HttpException(
      {
        type: 'natural_period_locked',
        message: `הדוח לתקופה ${naturalLabel} כבר הוגש לרשויות המס. בחר תקופה אחרת לשיוך התנועה:`,
        naturalPeriod: naturalLabel,
        availablePeriods: next3,
      },
      423,
    );
  }


  /**
   * After re-classifying a confirmed (V-stamped) transaction, propagate the
   * fresh classification into the Expense row so reports stay correct.
   * No-op when no Expense exists for this externalTransactionId — e.g. the
   * transaction hasn't been confirmed yet, or the Expense was created from
   * a different source (manual entry).
   */
  private async syncExpenseFromSlim(
    userId: string,
    cacheRow: FullTransactionCache,
    slim: Pick<
      SlimTransaction,
      'category' | 'subCategory' | 'subCategoryId' | 'vatPercent' | 'taxPercent' | 'reductionPercent' | 'isEquipment' | 'isRecognized' | 'reportScope' | 'businessNumber' | 'vatReportingDate'
    >,
  ): Promise<void> {
    const expense = await this.expenseRepo.findOne({
      where: { userId, externalTransactionId: cacheRow.externalTransactionId },
    });
    if (!expense) return;

    // D10 stickiness (Phase 4.1): an expense carrying a manual classification
    // override is NEVER auto re-resolved — the accountant's decision sticks
    // even when the source transaction is re-classified.
    if (expense.classificationOverrideByUserId != null) {
      this.logger.log(
        `syncExpenseFromSlim: expense ${expense.id} carries a manual classification override — skipping auto re-sync (D10)`,
      );
      return;
    }

    // Phase 4.1: route through ExpensesService so subCategoryId, the
    // accounting snapshots, description and the journal entry all move
    // together instead of raw field copies. Also re-asserts the period lock
    // (belt-and-braces on top of the slim-side isLocked guard).
    await this.expensesService.reclassifyExpenseFromNames(expense, {
      category: slim.category,
      subCategory: slim.subCategory,
      subCategoryId: slim.subCategoryId ?? null,
      vatPercent: slim.vatPercent,
      taxPercent: slim.taxPercent,
      reductionPercent: slim.reductionPercent,
      isEquipment: slim.isEquipment,
      reportScope: slim.reportScope ?? undefined,
      businessNumber: slim.businessNumber ?? undefined,
      vatReportingDate: (slim.vatReportingDate as any) ?? undefined,
      sum: Math.abs(Number(cacheRow.amount)),
    }, this.expenseRepo.manager.queryRunner?.isTransactionActive ? this.expenseRepo.manager : undefined);
  }


  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /**
   * Main entry point.
   *
   * Processes a batch of NormalizedTransactions for a user, applying STEP 0–3:
   *   STEP 0 – no billId → full_transactions_cache only (no classification).
   *   STEP 1 – slim row exists for this externalTransactionId → overlay
   *            classification onto cache row. If classificationType =
   *            ONE_TIME, rule matching is SKIPPED.
   *   STEP 1b – no slim row for this externalTransactionId, but a slim row
   *            already exists for this user with the same paymentIdentifier +
   *            merchantName + amount + transactionDate (the same real-world
   *            transaction re-arriving under a different provider-issued ID)
   *            → overlay that existing classification instead of creating a
   *            second slim row. Only applies when paymentIdentifier is set.
   *   STEP 2 – no slim match → attempt rule matching → create slim + update cache.
   *   STEP 3 – no rule match → cache only.
   *
   * Cache UPSERTs are batched. Slim INSERTs are batch-inserted with
   * INSERT IGNORE semantics (race-safe).
   */
  async process(
    userId: string,
    transactions: NormalizedTransaction[],
  ): Promise<ProcessingResult> {
    await this.expensesService.refreshPendingTransactionClassifications(userId);
    const providerDedup = dedupeProviderTransactions(transactions);
    const transactionsToProcess = providerDedup.transactions;
    const result: ProcessingResult = {
      totalReceived: transactions.length,
      savedToSlim: 0,
      savedToCacheOnly: 0,
      ruleMatched: 0,
      skippedNoBillId: 0,
      newlySavedToCache: 0,
      alreadyExistingInCache: 0,
      deduplicatedCount: providerDedup.duplicateCount,
      skippedDuplicateMatch: 0,
    };


    if (transactionsToProcess.length === 0) {
      return result;
    }

    // Batch: paymentIdentifier → BillInfo (one query for all bills/sources).
    const billMap = await this.buildBillMap(userId);

    // Enrich: resolve billId/billName from paymentIdentifier where not already set.
    const businessRows = new Set<NormalizedTransaction>();
    const enriched: NormalizedTransaction[] = transactionsToProcess.map((tx) => {
      const resolved = tx.sourceRecordId || tx.paymentIdentifier
        ? (billMap.get(tx.sourceRecordId ? `#${tx.sourceRecordId}` : tx.paymentIdentifier) ?? null)
        : null;
      const row = {
        ...tx,
        billId: tx.billId ?? resolved?.billId ?? null,
        billName: tx.billName ?? resolved?.billName ?? null,
        businessNumber: tx.businessNumber ?? resolved?.businessNumber ?? null,
      };
      if (resolved?.businessDefault && resolved.businessNumber && tx.amount < 0 &&
          row.billId === resolved.billId && row.businessNumber === resolved.businessNumber)
        businessRows.add(row);
      return row;
    });

    // Batch: load existing slim rows for this batch.
    const externalIds = enriched.map((tx) => tx.externalTransactionId);
    const slimMap = await this.loadSlimMap(userId, externalIds);

    // Batch: load existing slim rows matching on (paymentIdentifier,
    // merchantName, amount, transactionDate) — catches the same real-world
    // transaction re-arriving under a different externalTransactionId.
    const compositeSlimMap = await this.loadSlimByCompositeKey(userId, enriched);

    // Batch: load rules only for bills present in this batch (avoids loading
    // every rule the user has ever created).
    const billIds = [
      ...new Set(
        enriched
          .map((tx) => tx.billId)
          .filter((id): id is number => id !== null),
      ),
    ];
    const userRules =
      billIds.length > 0
        ? await this.rulesRepo.find({ where: { userId, billId: In(billIds) } })
        : [];

    // Resolve once per business and label, rather than once per imported row.
    const privateTargets = new Map<number, Promise<boolean>>();
    const effectiveLaws = new Map<string, ReturnType<ExpensesService['effectiveTransactionClassification']>>();
    const effectiveLaw = (businessNumber: string | null, input: { category: string; subCategory: string; privateOverride?: boolean }) => {
      const key = JSON.stringify([businessNumber, input.category, input.subCategory, !!input.privateOverride]);
      if (!effectiveLaws.has(key)) effectiveLaws.set(key, this.expensesService.effectiveTransactionClassification(
        userId, businessNumber, { category: input.category, subCategory: input.subCategory, privateOverride: !!input.privateOverride }));
      return effectiveLaws.get(key)!;
    };

    // Prefetch FX stamps for every non-ILS transaction in the batch.
    // FxRateService's in-memory cache makes repeat (date, currency) pairs
    // free, but the *first* resolution of each pair still costs a DB
    // round-trip and possibly a live BOI call. Resolving those one
    // transaction at a time serialized the whole batch behind however many
    // unique pairs existed (a year of transactions can easily be 100+,
    // each ~1s — this was the dominant cost of processing). Instead, dedup to
    // the unique pairs first, then resolve those with a small concurrency cap
    // — still not hammering BOI in parallel, just no longer one-at-a-time.
    const dateKey = (d: Date) => d.toISOString().slice(0, 10);
    const seenPairKeys = new Set<string>();
    const pendingPairs: { key: string; date: Date; currency: string }[] = [];
    for (const tx of enriched) {
      const currency = (tx.currency ?? 'ILS').toUpperCase();
      if (currency === 'ILS') continue;
      const key = `${dateKey(tx.transactionDate)}|${currency}`;
      if (!seenPairKeys.has(key)) {
        seenPairKeys.add(key);
        pendingPairs.push({ key, date: tx.transactionDate, currency });
      }
    }

    const FX_RESOLVE_CONCURRENCY = 4;
    const rateByPairKey = new Map<string, number | null>();
    await this.mapWithConcurrency(pendingPairs, FX_RESOLVE_CONCURRENCY, async (pair) => {
      try {
        const rate = await this.fxRateService.getRate(pair.date, pair.currency);
        rateByPairKey.set(pair.key, rate);
      } catch (err) {
        this.logger.warn(
          `FX resolution failed for ${pair.currency} on ${dateKey(pair.date)}: ${(err as Error)?.message ?? err}`,
        );
        rateByPairKey.set(pair.key, null);
      }
    });

    // Failures degrade gracefully — the row gets a null stamp and the column
    // renderer falls back to the raw amount.
    const fxStampByExternalId = new Map<string, { ilsAmount: number; fxRateToIls: number } | null>();
    for (const tx of enriched) {
      const currency = (tx.currency ?? 'ILS').toUpperCase();
      if (currency === 'ILS') {
        fxStampByExternalId.set(tx.externalTransactionId, null);
        continue;
      }
      const rate = rateByPairKey.get(`${dateKey(tx.transactionDate)}|${currency}`) ?? null;
      if (rate == null) {
        fxStampByExternalId.set(tx.externalTransactionId, null);
        continue;
      }
      const ilsAmount = Number((tx.amount * rate).toFixed(2));
      fxStampByExternalId.set(tx.externalTransactionId, { ilsAmount, fxRateToIls: rate });
    }

    const cacheUpserts: Partial<FullTransactionCache>[] = [];
    const slimInserts: Partial<SlimTransaction>[] = [];
    const linkedRuleUpdates: Array<{ id: number; classification: Partial<SlimTransaction> }> = [];
    const slimSourceRefreshes: Array<{
      id: number;
      reference: ReturnType<TransactionProcessingService['slimSourceReference']>;
    }> = [];

    // Import immediately even if the preference store is unavailable. Check once
    // before matching, then lock and recheck before writing any matched rows.
    const unclassified = new Map<number, Partial<FullTransactionCache>>();
    let canApplyRules: boolean | undefined;
    const importOrigins = localResearchEnabled() ? new Map<string, { source: string; ruleId?: number; externalId?: string }>() : undefined;
    for (const tx of enriched) {
      const fxStamp = fxStampByExternalId.get(tx.externalTransactionId) ?? null;

      // STEP 0 – no billId → cache only, classification blocked.
      if (tx.billId === null) {
        result.skippedNoBillId++;
        cacheUpserts.push(this.buildCacheRow(userId, tx, fxStamp));
        result.savedToCacheOnly++;
        continue;
      }

      const slim = slimMap.get(tx.externalTransactionId);

      // STEP 1 – slim exists → overlay and skip rule matching.
      if (slim && slim.classificationType !== null) {
        cacheUpserts.push(this.buildCacheRowWithSlim(userId, tx, slim, fxStamp));
        if (slim.sourceRecordId == null) {
          slimSourceRefreshes.push({
            id: slim.id,
            reference: this.slimSourceReference(
              this.buildCacheRow(userId, tx, fxStamp) as FullTransactionCache,
            ),
          });
        }
        continue;
      }

      // STEP 1b – no slim for this externalTransactionId, but the same
      // (paymentIdentifier, merchantName, amount, transactionDate) tuple was
      // already classified under a different externalTransactionId → treat
      // as the same transaction, overlay that classification, do not create
      // a second slim row.
      // A second installment can legitimately share every historical overlay
      // key with another one. Trust its permanent external ID instead.
      if (tx.paymentIdentifier && !tx.installmentNumber) {
        const dupKey = this.buildDupKey(tx.sourceRecordId ? `#${tx.sourceRecordId}` : tx.paymentIdentifier, tx.merchantName, tx.amount, tx.transactionDate);
        const dupSlim = compositeSlimMap.get(dupKey);
        if (dupSlim) {
          cacheUpserts.push(this.buildCacheRowWithSlim(userId, tx, dupSlim, fxStamp));
          importOrigins?.set(tx.externalTransactionId, { source: 'duplicate', externalId: dupSlim.externalTransactionId });
          result.skippedDuplicateMatch++;
          continue;
        }
      }

      // STEP 2 – no slim → deterministic rule matching.
      if (userRules.length && canApplyRules === undefined) {
        try {
          const rows = await this.dataSource.query(
            'SELECT 1 FROM agent_auto_preferences WHERE owner_uid=? AND BINARY owner_uid=BINARY ? AND classification_started=true',
            [userId, userId],
          );
          canApplyRules = rows.length > 0;
        } catch {
          this.logger.warn('CLASSIFICATION_START_UNAVAILABLE');
          canApplyRules = false;
        }
      }
      const businessDefault = businessRows.has(tx);
      let matchedRule = canApplyRules ? this.matchRule(tx, userRules, businessDefault) : null;
      const systemDefault = businessDefault && matchedRule &&
        (matchedRule.updatedBySource ?? matchedRule.createdBySource) === 'SYSTEM';
      // A foreign SYSTEM rule must reach automation's cross-business clarification.
      // Do not apply it here or resolve the destination catalog on its behalf.
      if (systemDefault && (matchedRule.privateOverride ||
          (matchedRule.businessNumber && matchedRule.businessNumber !== tx.businessNumber))) matchedRule = null;
      if (matchedRule) {
        matchedRule = { ...matchedRule, ...await effectiveLaw(matchedRule.businessNumber ?? tx.businessNumber ?? null, matchedRule) };
        // Recognition is independent of privacy. Resolve the effective ID
        // once per target, including inherited categories overridden by name.
        if (systemDefault && matchedRule.reportScope !== ExpenseReportScope.ANNUAL &&
            matchedRule.reportScope !== ExpenseReportScope.TECHNICAL) {
          const { subCategoryId, category, subCategory } = matchedRule;
          if (!privateTargets.has(subCategoryId))
            privateTargets.set(subCategoryId, this.expensesService.resolveTransactionSubCategory(
              userId, tx.businessNumber, category, subCategory, subCategoryId,
            ).then(target => target.isPrivate));
          if (await privateTargets.get(subCategoryId)) matchedRule = null;
        }
      }
      if (matchedRule) {
        importOrigins?.set(tx.externalTransactionId, { source: 'imported_rule', ruleId: matchedRule.id });
        const classification: Partial<SlimTransaction> = {
          userId,
          externalTransactionId: tx.externalTransactionId,
          billId: tx.billId,
          classificationType: ClassificationType.RULE,
          classificationRuleId: matchedRule.id,
          classificationSource: matchedRule.updatedBySource ?? matchedRule.createdBySource ?? null,
          category: matchedRule.category,
          subCategory: matchedRule.subCategory,
          subCategoryId: matchedRule.subCategoryId ?? null,
          vatPercent: matchedRule.vatPercent,
          taxPercent: matchedRule.taxPercent,
          reductionPercent: matchedRule.reductionPercent,
          isEquipment: matchedRule.isEquipment,
          isRecognized: matchedRule.isRecognized,
          privateOverride: !!matchedRule.privateOverride,
          reportScope: matchedRule.reportScope,
          confirmed: false,
          vatReportingDate: null,
          businessNumber: matchedRule.businessNumber ?? tx.businessNumber ?? null,
          ...this.slimSourceReference(this.buildCacheRow(userId, tx, fxStamp) as FullTransactionCache),
        };
        if (slim) linkedRuleUpdates.push({ id: slim.id, classification });
        else slimInserts.push(classification);
        result.savedToSlim++;
        result.ruleMatched++;
        unclassified.set(cacheUpserts.length, this.buildCacheRow(userId, tx, fxStamp));
        cacheUpserts.push(this.buildCacheRowWithRule(userId, tx, matchedRule, fxStamp));
        continue;
      }

      // STEP 3 – no rule match → cache only.
      cacheUpserts.push(this.buildCacheRow(userId, tx, fxStamp));
      result.savedToCacheOnly++;
    }

    // Detect and log duplicate externalTransactionIds in this batch.
    const idCount = new Map<string, number>();
    for (const tx of enriched) {
      if (tx.externalTransactionId) {
        idCount.set(tx.externalTransactionId, (idCount.get(tx.externalTransactionId) ?? 0) + 1);
      }
    }
    const duplicates = enriched.filter(tx => (idCount.get(tx.externalTransactionId) ?? 0) > 1);
    if (duplicates.length > 0) {
      console.log(`  ⚠️  Duplicate transactions (${duplicates.length}):`);
    }

    const persist = async (slimRepo: Repository<SlimTransaction>, cacheRepo: Repository<FullTransactionCache>) => {
      // Persist slim rows: INSERT IGNORE (do not overwrite existing ONE_TIME rows
      // in case of a race condition or double-processing).
      if (slimInserts.length > 0) {
        await slimRepo
          .createQueryBuilder()
          .insert()
          .into(SlimTransaction)
          .values(slimInserts as SlimTransaction[])
          .orIgnore()
          .execute();
      }

      for (const { id, classification } of linkedRuleUpdates) {
        await slimRepo.update({ id, userId, classificationType: IsNull() }, classification);
      }

      // Heal missing permanent source references without retaining financial data.
      await this.mapWithConcurrency(slimSourceRefreshes, 8, async ({ id, reference }) => {
        await slimRepo.update({ id }, reference);
      });

      // Count existing cache rows before upsert to distinguish inserts from updates.
      if (cacheUpserts.length > 0) {
        const upsertExternalIds = [
          ...new Set(
            cacheUpserts
              .map((r) => r.externalTransactionId)
              .filter((id): id is string => !!id),
          ),
        ];

        const existingCacheRows = upsertExternalIds.length > 0
          ? await cacheRepo
              .createQueryBuilder('c')
              .select('c.externalTransactionId')
              .where('c.userId = :userId', { userId })
              .andWhere('c.externalTransactionId IN (:...ids)', { ids: upsertExternalIds })
              .getCount()
          : 0;

        result.deduplicatedCount += cacheUpserts.length - upsertExternalIds.length;
        result.alreadyExistingInCache = existingCacheRows;
        result.newlySavedToCache = upsertExternalIds.length - existingCacheRows;


        // UPSERT full_transactions_cache: refresh provider data and overlay on
        // conflict (userId, externalTransactionId).
        //
        // NOTE: cacheRepo.upsert() is NOT used here because FullTransactionCache has
        // several columns with `default:` values (e.g. isRecognized, vatPercent).
        // TypeORM includes those in getInsertionReturningColumns(), then tries to
        // SELECT them back after the MySQL INSERT — but needs entity.id to do so,
        // which is absent in a Partial<> upsert payload.  Using the query builder
        // with .updateEntity(false) skips that re-select entirely.
        const withOriginal = cacheUpserts.filter(row => row.originalCurrency != null);
        const withoutOriginal = cacheUpserts.filter(row => row.originalCurrency == null);
        // A refresh that omits provider FX data must preserve an earlier pair.
        for (const rows of [withoutOriginal, withOriginal]) {
          if (!rows.length) continue;
          const upsertUpdateColumns = Object.keys(rows[0])
            .filter((key) => key !== 'userId' && key !== 'externalTransactionId')
            .map((key) => cacheRepo.metadata.findColumnWithPropertyName(key)?.databaseName ?? key);
          await cacheRepo
            .createQueryBuilder()
            .insert()
            .into(FullTransactionCache)
            .values(rows as FullTransactionCache[])
            .orUpdate(upsertUpdateColumns, ['userId', 'externalTransactionId'])
            .updateEntity(false)
            .execute();
        }
      }
      if (cacheUpserts.some(row => row.installmentCount > 1)) {
        await recordMembership(cacheRepo.manager, userId, cacheUpserts);
      }
    };
    if (unclassified.size) {
      await this.dataSource.transaction(async manager => {
        const [started] = await manager.query(
          'SELECT 1 FROM agent_auto_preferences WHERE owner_uid=? AND classification_started=true FOR UPDATE',
          [userId],
        );
        if (!started) {
          for (const [index, row] of unclassified) cacheUpserts[index] = row;
          slimInserts.length = linkedRuleUpdates.length = 0;
          result.savedToCacheOnly += unclassified.size;
          result.savedToSlim -= unclassified.size;
          result.ruleMatched -= unclassified.size;
        }
        await persist(manager.getRepository(SlimTransaction), manager.getRepository(FullTransactionCache));
      });
    } else {
      if (cacheUpserts.some(row => row.installmentCount > 1)) {
        await this.dataSource.transaction(manager =>
          persist(manager.getRepository(SlimTransaction), manager.getRepository(FullTransactionCache)));
      } else {
        await persist(this.slimRepo, this.cacheRepo);
      }
    }

    await this.updateCacheState(userId);

    if (localResearchEnabled()) {
      for (const row of cacheUpserts) {
        if (row.classificationType && importOrigins?.has(row.externalTransactionId))
          recordClassificationWrite(this.cacheRepo.manager, userId, row.businessNumber, 'import.overlay', row.externalTransactionId,
            () => ({ final: { subCategoryId: row.subCategoryId }, classificationType: row.classificationType, decision: importOrigins.get(row.externalTransactionId) }));
      }
    }
    if (cacheUpserts.length) await recordImport(this.dataSource, userId, cacheUpserts, slimMap);
    if (cacheUpserts.length && this.documentMatching) {
      try {
        await this.documentMatching.matchPendingDocuments(userId,{ payments: cacheUpserts });
      } catch (error) {
        this.logger.warn('Could not match pending documents after saving transactions', error);
      }
    }
    return result;
  }

  /** Agent-only transaction boundary. No expense approval. Mode is chosen on its card.
   * Row locks serialize repeated approvals across requests and instances.
   * preflight runs after locks; failure rolls the entire classification back. */
  async classifyPendingForAgent<T>(
    userId: string,
    externalTransactionId: string,
    preflight: (
      cache: FullTransactionCache,
      slim: SlimTransaction | null,
      manager: EntityManager,
      owner: User | null,
    ) => Promise<{
      result: T;
      dto?: ClassifyManuallyDto;
      afterClassification?: (rule?: AppliedAutomaticRule) => Promise<void>;
    }>,
    isSingleUpdate = true,
    automatic?: { existingRuleId?: number; oneTime?: boolean },
  ): Promise<T> {
    if(automatic && isSingleUpdate && !automatic.oneTime)throw new BadRequestException('Automatic classification only creates permanent rules');
    const opening = performance.now();
    return timed('write.db_transaction', () => this.dataSource.transaction(async (manager) => {
      recordPerformance('write.db_transaction_open', performance.now() - opening);
      const owner = await timed('write.lock_owner', () => manager.getRepository(User).findOne({ where: { firebaseId: userId }, lock: { mode: 'pessimistic_write' } }));
      const cache = await timed('write.lock_cache', () => manager.getRepository(FullTransactionCache).findOne({ where: { userId, externalTransactionId }, lock: { mode: 'pessimistic_write' } }));
      if (!cache) throw new NotFoundException('CLASSIFICATION_STALE: transaction no longer available');
      const slim = await timed('write.lock_existing_classification', () => manager.getRepository(SlimTransaction).findOne({ where: { userId, externalTransactionId }, lock: { mode: 'pessimistic_write' } }));
      if (automatic && (slim?.classificationSource === 'USER' || cache.classificationSource === 'USER' ||
          slim?.isLocked || slim?.isRejected || slim?.reviewDisposition))
        throw new ConflictException('CLASSIFICATION_STALE: protected payment');
      if (slim?.confirmed || cache.confirmed)
        throw new ConflictException('CLASSIFICATION_BLOCKED: agent cannot edit an approved transaction');
      const expense = await timed('write.check_related_expense', () => manager.getRepository(Expense).findOne({ where: { userId, externalTransactionId } }));
      if (expense?.approvalStatus === ExpenseApprovalStatus.APPROVED || expense?.approvedAt || expense?.isReported)
        throw new ConflictException('CLASSIFICATION_BLOCKED: agent cannot edit an approved expense');
      const { result, dto, afterClassification } = await timed('write.preflight', () => preflight(cache, slim?.classificationType === null ? null : slim, manager, owner));
      if (dto) {
        let rule: AppliedAutomaticRule | undefined;
        if (automatic && dto.externalTransactionId !== externalTransactionId)
          throw new ConflictException('CLASSIFICATION_STALE: transaction does not match locked row');
        const scoped = this.withManager(manager);
        if (isSingleUpdate) {
          if (automatic?.oneTime) {
            await timed('write.apply_classification', () => scoped.classifyManually(userId, dto, true, 'SYSTEM', { cache, slim }));
          } else await scoped.classifyManually(userId, dto, true);
        }
        else {
          const applied = automatic
            ? await scoped.classifyWithRule(userId,{...dto,confirmOverride:false},true,cache.businessNumber,automatic,undefined,{ cache, slim })
            : await scoped.classifyWithRule(userId,{...dto,confirmOverride:true},true,cache.businessNumber);
          if (applied.status !== 'applied') throw new ConflictException('CLASSIFICATION_BLOCKED: ' + applied.message);
          if (automatic && afterClassification) {
            if (applied.ruleId == null) throw new ConflictException('CLASSIFICATION_RULE_MISSING');
            rule = { id: applied.ruleId, action: automatic.existingRuleId ? 'applied' : 'created' };
          }
          if (result !== null && typeof result === 'object')
            Object.assign(result, { ruleId: applied.ruleId, backfillCount: applied.backfillCount });
        }
        await afterClassification?.(rule);
        recordClassificationWrite(manager, userId, dto.businessNumber ?? cache.businessNumber,
          automatic ? 'storage.automatic' : 'feedback.agent_card', externalTransactionId,
          () => ({ transactionId: cache.id, rule, subCategoryId: dto.subCategoryId, previous: slim?.subCategoryId ?? cache.subCategoryId }));
      }
      return result;
    }));
  }

  // Home owns the transaction and the document/exception checks. Keep legacy
  // rule dates and approval paths unchanged for all other callers.
  async classifyForHome(manager: EntityManager, userId: string,
    dto: ClassifyManuallyDto & { selectionType?: CategoryType; confirmOverride?: boolean },
    history?: HomeHistory, sourceBusiness = dto.businessNumber) {
    const scoped = this.withManager(manager);
    if (!history) return scoped.classifyManually(userId, dto, true);
    const result = await scoped.classifyWithRule(userId, { ...dto, confirmOverride: true, isExpense: true },
      true, sourceBusiness, undefined, history);
    if (result.status !== 'applied') throw new ConflictException(result.message);
    return result;
  }

  private withManager(manager: EntityManager) {
    return new TransactionProcessingService(
      manager.getRepository(SlimTransaction), manager.getRepository(FullTransactionCache),
      manager.getRepository(UserTransactionCacheState), manager.getRepository(ClassifiedTransactions),
      manager.getRepository(Source), manager.getRepository(Bill), manager.getRepository(Business),
      manager.getRepository(Expense), this.userSyncStateService, this.sharedService,
      this.fxRateService, this.dataSource, this.expensesService,
    );
  }

  private async lockQuickClassification(manager: EntityManager, userId: string, externalTransactionId: string) {
    const where = { userId, externalTransactionId };
    const lock = { mode: 'pessimistic_write' as const };
    const cache = await manager.getRepository(FullTransactionCache).findOne({ where, lock });
    if (!cache) throw new NotFoundException('התנועה אינה זמינה');
    const slim = await manager.getRepository(SlimTransaction).findOne({ where, lock });
    const expense = await manager.getRepository(Expense).findOne({ where, lock });
    if (cache.isLocked || slim?.isLocked || expense?.isReported) {
      throw new HttpException({ type: 'blocked_report_submitted',
        message: 'התנועה נכללת בדוח שכבר הוגש ולכן לא ניתן לשנות את הסיווג שלה.' }, 423);
    }
    return { cache, slim };
  }

  async quickClassify(userId: string, input: {
    externalTransactionId: string; confirmOverride?: boolean; expectedCategory?: string;
    expectedSubCategory?: string; businessNumber?: string;
  }, classificationOnly: boolean) {
    const { externalTransactionId } = input;
    await this.runQuickTransaction(async manager => {
      const { cache, slim } = await this.lockQuickClassification(manager, userId, externalTransactionId);
      const business = slim?.businessNumber ?? cache.businessNumber;
      if (input.businessNumber != null && input.businessNumber !== business) {
        throw new ConflictException('שיוך העסק השתנה. יש לרענן את התנועה.');
      }
      if (classificationOnly && (slim?.confirmed || cache.confirmed)) {
        throw new ConflictException('רק רואה החשבון יכול לשנות תנועה שכבר אושרה כהוצאה');
      }
      const category = slim?.category ?? cache.category;
      const subCategory = slim?.subCategory ?? cache.subCategory;
      if (category && (input.confirmOverride !== true || category !== input.expectedCategory ||
          subCategory !== input.expectedSubCategory)) {
        throw new ConflictException({ type: 'confirm_override', category, subCategory,
          message: 'לתנועה כבר קיים סיווג. האם להחליף אותו?' });
      }
      const scoped = this.withManager(manager);
      await scoped.classifyManually(userId, {
        externalTransactionId, category: 'שונות', subCategory: 'שונות',
        vatPercent: 0, taxPercent: 0, reductionPercent: 0, isEquipment: false, isRecognized: false,
      }, classificationOnly);
    });
    return { classified: true };
  }

  private async runQuickTransaction(work: (manager: EntityManager) => Promise<void>): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.dataSource.transaction(work);
      } catch (error) {
        if (error instanceof HttpException) throw error;
        const db = error?.driverError ?? error;
        if (db?.code !== 'ER_LOCK_DEADLOCK' && db?.errno !== 1213) {
          this.logger.error(`Quick classification failed without a retryable deadlock`);
          throw new InternalServerErrorException(`לא ניתן לסווג את התנועה כרגע. יש לרענן את התנועות ולבדוק את הסיווג.`);
        }
        if (attempt >= 3) {
          throw new ServiceUnavailableException({ type: 'classify_busy',
            message: `לא ניתן לסווג את התנועה עקב עומס זמני. יש לרענן את התנועות ולבדוק את הסיווג.` });
        }
        // MySQL rolled back the whole transaction. Retry with fresh locks and a fresh snapshot.
        await new Promise(resolve => setTimeout(resolve, 40 * 2 ** attempt + Math.floor(Math.random() * 30)));
      }
    }
  }

  /**
   * Manually classifies a transaction (ONE_TIME).
   *
   * Guards:
   *  - Transaction must exist in full_transactions_cache.
   *  - Cache row must have a billId (no billId → classification blocked).
   *  - If slim row exists with isLocked = true → blocked (report submitted).
   *
   * ONE_TIME classifications can be updated manually again as long as the
   * report has not been submitted (isLocked = false). Rules will never
   * override a ONE_TIME slim row (STEP 1 short-circuits rule matching when
   * a slim row exists).
   */
  async classifyManually(
    userId: string,
    dto: ClassifyManuallyDto & { selectionType?: CategoryType; confirmOverride?: boolean },
    classificationOnly = false,
    origin: 'USER' | 'SYSTEM' = 'USER',
    locked?: { cache: FullTransactionCache; slim: SlimTransaction | null },
  ): Promise<void> {
    // The trusted automatic caller supplies the same transaction's locked rows.
    const cacheRow = locked?.cache ?? await this.cacheRepo.findOne({
      where: { userId, externalTransactionId: dto.externalTransactionId },
    });
    if (!cacheRow) {
      throw new NotFoundException(
        `Transaction "${dto.externalTransactionId}" not found in cache.`,
      );
    }

    // 2. billId guard – no classification without billId.
    if (cacheRow.billId === null) {
      throw new BadRequestException(
        `Transaction "${dto.externalTransactionId}" has no billId and cannot be classified.`,
      );
    }

    // 3. Load slim to check VAT lock.
    const slim = locked ? locked.slim : await this.slimRepo.findOne({
      where: { userId, externalTransactionId: dto.externalTransactionId },
    });
    if (classificationOnly && slim?.confirmed) {
      throw new ConflictException('רק רואה החשבון יכול לשנות תנועה שכבר אושרה כהוצאה');
    }
    if (slim?.isLocked || cacheRow.isLocked) {
      // Typed 423 (Locked) — frontend distinguishes this from generic 400s and
      // surfaces a dedicated "report submitted" info dialog instead of a toast.
      throw new HttpException(
        {
          type: 'blocked_report_submitted',
          message: 'התנועה שייכת לדוח שכבר דווח לרשויות המס ולא ניתן לשנות את הסיווג שלה.',
        },
        423, // HTTP 423 Locked — NestJS HttpStatus enum doesn't include this constant.
      );
    }

    const privateOverride = dto.privateOverride === true;
    if (privateOverride && slim?.confirmed) {
      throw new ConflictException('יש לבטל את אישור ההוצאה לפני סימון התנועה כפרטית');
    }
    if (dto.selectionType && (slim?.category || cacheRow.category) && dto.confirmOverride !== true) {
      throw new ConflictException({ type: 'confirm_override',
        message: 'לתנועה כבר קיים סיווג. האם להחליף אותו בסיווג חד־פעמי?' });
    }
    const targetBusiness = dto.businessNumber ?? slim?.businessNumber ?? cacheRow.businessNumber;
    if (dto.selectionType) dto = { ...dto, businessNumber: targetBusiness };
    if (!slim?.confirmed || dto.selectionType) {
      const effective = await this.expensesService.effectiveTransactionClassification(
        userId, targetBusiness, dto, dto.selectionType);
      // Preserve approved tax snapshots while validating the catalog entry.
      dto = slim?.confirmed ? { ...dto, subCategoryId: effective.subCategoryId } : { ...dto, ...effective };
    } else if (dto.subCategoryId != null) {
      await this.expensesService.resolveTransactionSubCategory(
        userId, targetBusiness, dto.category, dto.subCategory, dto.subCategoryId);
    }

    // 3b. Resolve the report period to stamp. May throw 423 if the
    //     natural period is locked and the caller didn't pre-select one.
    //     Use the EFFECTIVE business number (override if supplied) so the
    //     cadence + locked-sibling check come from the destination business.
    const businessNumberFinal = dto.businessNumber ?? slim?.businessNumber ?? cacheRow.businessNumber ?? null;
    const periodLabel = origin === 'SYSTEM' && dto.reportScope === ExpenseReportScope.ANNUAL
      ? null
      : await this.resolveStampPeriod(userId, cacheRow, dto.targetPeriodLabel, businessNumberFinal, locked?.slim);

    // 4. Upsert slim with ONE_TIME.
    await this.upsertSlimTransactions([
      {
        userId,
        externalTransactionId: dto.externalTransactionId,
        billId: cacheRow.billId,
        privateOverride,
        classificationType: ClassificationType.ONE_TIME,
        classificationRuleId: null,
        classificationSource: origin,
        category: dto.category,
        subCategory: dto.subCategory,
        subCategoryId: dto.subCategoryId ?? null,
        vatPercent: dto.vatPercent,
        taxPercent: dto.taxPercent,
        reductionPercent: dto.reductionPercent,
        isEquipment: dto.isEquipment,
        isRecognized: dto.isRecognized,
        reportScope: dto.reportScope ?? ExpenseReportScope.PNL,
        confirmed: slim?.confirmed ?? false,
        vatReportingDate: periodLabel,
        businessNumber: businessNumberFinal,
        ...this.slimSourceReference(cacheRow),
      },
    ]);

    // Only an explicit classification of this payment releases review routing.
    if (slim?.reviewDisposition) await this.slimRepo.update(
      { id: slim.id, userId }, { reviewDisposition: null, reviewDispositionDocumentId: null },
    );

    // 5. Update cache overlay.
    await this.cacheRepo.update(
      { userId, externalTransactionId: dto.externalTransactionId },
      {
        category: dto.category,
        subCategory: dto.subCategory,
        subCategoryId: dto.subCategoryId ?? null,
        vatPercent: dto.vatPercent,
        taxPercent: dto.taxPercent,
        reductionPercent: dto.reductionPercent,
        isEquipment: dto.isEquipment,
        isRecognized: dto.isRecognized,
        reportScope: dto.reportScope ?? ExpenseReportScope.PNL,
        privateOverride,
        classificationType: ClassificationType.ONE_TIME,
        classificationSource: origin,
        vatReportingDate: periodLabel,
        // Only override the bill's default attribution when the caller
        // explicitly sent a businessNumber. Undefined leaves the column alone.
        ...(dto.businessNumber !== undefined && { businessNumber: dto.businessNumber }),
      },
    );

    // 6. If this transaction was previously confirmed, mirror the new
    //    classification onto its Expense row so reports stay in sync.
    if (slim?.confirmed) {
      await this.syncExpenseFromSlim(userId, cacheRow, {
        category: dto.category,
        subCategory: dto.subCategory,
        subCategoryId: dto.subCategoryId ?? null,
        vatPercent: dto.vatPercent,
        taxPercent: dto.taxPercent,
        reductionPercent: dto.reductionPercent,
        isEquipment: dto.isEquipment,
        isRecognized: dto.isRecognized,
        reportScope: dto.reportScope ?? ExpenseReportScope.PNL,
        businessNumber: businessNumberFinal,
        vatReportingDate: periodLabel,
      });
    }
    recordClassificationWrite(this.cacheRepo.manager, userId, businessNumberFinal,
      origin === 'SYSTEM' ? 'storage.one_time' : 'feedback.manual', dto.externalTransactionId, () => ({
        transactionId: cacheRow.id, previous: { subCategoryId: slim?.subCategoryId ?? cacheRow.subCategoryId },
        final: { subCategoryId: dto.subCategoryId, category: dto.category, subCategory: dto.subCategory,
          privateOverride, isRecognized: dto.isRecognized, vatPercent: dto.vatPercent, taxPercent: dto.taxPercent },
      }));
  }

  /**
   * Rule-based classification (isSingleUpdate = false).
   *
   * Guard order (checked BEFORE any write):
   *
   *  1. billId must not be null.
   *
   *  2. isLocked = true → HARD STOP.
   *     Nothing is written. Returns status = 'blocked_vat_reported'.
   *
   *  3. classificationType = ONE_TIME (without confirmOverride) →
   *     Nothing is written. Returns status = 'confirm_override'.
   *     The frontend must re-send the request with confirmOverride = true
   *     after the user explicitly agrees.
   *
   * When no blocker exists (or ONE_TIME override is confirmed):
   *  - Create or update a rule in classified_transactions.
   *  - Upsert slim row with classificationType = RULE, classificationRuleId.
   *  - Update cache overlay for the classified transaction.
   *  - Backfill: apply the rule to all existing matching cache rows within
   *    the effective date range, skipping ONE_TIME and VAT-reported rows.
   *    Lower bound: dto.startDate if the client sent one; otherwise one calendar year
   *    before the classified transaction’s date (see getEffectiveBackfillStartDate).
   *    Upper bound: dto.endDate (absent = no upper bound).
   *  - Returns status = 'applied' with backfillCount.
   */
  async classifyWithRule(
    userId: string,
    dto: ClassifyWithRuleDto & { selectionType?: CategoryType; privateOverride?: boolean },
    classificationOnly = false,
    agentBusinessNumber?: string,
    automatic?: { existingRuleId?: number },
    homeHistory?: HomeHistory,
    // Only the scoped agent path supplies rows locked in the current transaction.
    locked?: { cache: FullTransactionCache; slim: SlimTransaction | null },
  ): Promise<ClassifyWithRuleResult> {
    // 1. Locate in cache.
    const cacheRow = locked?.cache ?? await this.cacheRepo.findOne({
      where: { userId, externalTransactionId: dto.externalTransactionId },
    });
    if (!cacheRow) {
      throw new NotFoundException(
        `Transaction "${dto.externalTransactionId}" not found in cache.`,
      );
    }

    // 2. billId guard.
    if (cacheRow.billId === null) {
      throw new BadRequestException(
        `Transaction "${dto.externalTransactionId}" has no billId and cannot be classified.`,
      );
    }

    // 3. Load existing slim to check guards.
    const slim = locked ? locked.slim : await this.slimRepo.findOne({
      where: { userId, externalTransactionId: dto.externalTransactionId },
    });
    if (classificationOnly && slim?.confirmed) {
      throw new ConflictException('רק רואה החשבון יכול לשנות תנועה שכבר אושרה כהוצאה');
    }

    // Guard: report has been submitted → absolute stop. No writes at all.
    if (slim?.isLocked || cacheRow.isLocked) {
      return {
        status: 'blocked_vat_reported',
        message:
          'Transaction belongs to a submitted report and cannot be changed.',
      };
    }

    // Guard: ONE_TIME → require explicit confirmation before override.
    if (
      slim?.classificationType === ClassificationType.ONE_TIME &&
      !dto.confirmOverride
    ) {
      return {
        status: 'confirm_override',
        message:
          'This transaction was previously classified as one-time. ' +
          'Resend with confirmOverride = true to replace it with a rule.',
      };
    }

    // 4. Create or update rule.
    //    Rule identity: full constraint signature (same logic as legacy flow).
    //    הערה: startDate/endDate נשמרים רק אם המשתמש שלח אותם. ברירת המחדל ל־backfill
    //    (שנה אחורה מתאריך התנועה) לא נכתבת לכאן — כדי שלא ייווצר חתך תחתון ב־matchRule
    //    על תנועות שייובאו מאוחר יותר עם תאריך ישן.
    const constraintWhere: Record<string, any> = {
      userId,
      billId: cacheRow.billId,
      transactionName: cacheRow.merchantName,
      startDate: dto.startDate ?? null,
      endDate: dto.endDate ?? null,
      minAbsSum: dto.minAbsSum ?? null,
      maxAbsSum: dto.maxAbsSum ?? null,
      commentPattern: dto.commentPattern ?? null,
      commentMatchType: dto.commentMatchType ?? 'equals',
    };

    let rule = automatic?.existingRuleId ? null : await this.rulesRepo.findOne({ where: Object.fromEntries(Object.entries(constraintWhere).map(([key, value]) => [key, value === null ? IsNull() : value])) });

    // Guard: existing rule with same signature → require explicit confirmation before override.
    if (automatic?.existingRuleId) {
      rule = await this.rulesRepo.findOne({where:{id:automatic.existingRuleId,userId,billId:cacheRow.billId}});
      if (!rule || this.matchRule({ ...cacheRow, transactionDate:new Date(cacheRow.transactionDate), amount:Number(cacheRow.amount) } as NormalizedTransaction, [rule])?.id !== rule.id)
        throw new ConflictException('CLASSIFICATION_STALE: rule no longer matches');
    }
    if (homeHistory && rule?.businessNumber && rule.businessNumber !== dto.businessNumber && rule.businessNumber !== agentBusinessNumber)
      throw new ConflictException('קיים כלל לעסק אחר בחשבון הזה. יש לבחור בסיווג חד־פעמי.');
    if (rule && !dto.confirmOverride && !automatic?.existingRuleId) {
      return {
        status: 'confirm_rule_override' as const,
        message: 'קיים כלל סיווג למוסד זה. האם ברצונך לדרוס אותו?',
      };
    }

    // A new rule with a different signature can also replace a classified row.
    if (dto.selectionType && (slim?.category || cacheRow.category) && dto.confirmOverride !== true) {
      return { status: 'confirm_override', message: 'לתנועה כבר קיים סיווג. האם להחליף אותו?' };
    }
    if (dto.selectionType) {
      dto = { ...dto, businessNumber: dto.businessNumber ?? slim?.businessNumber ?? cacheRow.businessNumber,
        isExpense: dto.selectionType === CategoryType.EXPENSE };
    }
    // Only the scoped home editor and guarded agent writer can opt in. Replaying an existing rule
    // uses its persisted treatment, never a caller-supplied percentage.
    const privateOverride = automatic?.existingRuleId ? !!rule?.privateOverride : !!(homeHistory || automatic) && dto.privateOverride === true;
    dto = { ...dto, privateOverride, ...await this.expensesService.effectiveTransactionClassification(
      userId, dto.businessNumber ?? slim?.businessNumber ?? cacheRow.businessNumber, { ...dto, privateOverride }, dto.selectionType) };

    const classificationFields = {
      privateOverride,
      category: dto.category,
      subCategory: dto.subCategory,
        subCategoryId: dto.subCategoryId ?? null,
      vatPercent: dto.vatPercent,
      taxPercent: dto.taxPercent,
      reductionPercent: dto.reductionPercent,
      isEquipment: dto.isEquipment,
      isRecognized: dto.isRecognized,
      reportScope: dto.reportScope ?? ExpenseReportScope.PNL,
      isExpense: dto.isExpense ?? false,
      businessNumber: dto.businessNumber ?? null,
    };

    if (rule && !automatic?.existingRuleId) {
      Object.assign(rule, classificationFields, {updatedBySource:'USER'});
    } else if (!rule) {
      rule = this.rulesRepo.create({
        ...constraintWhere, ...classificationFields,
        createdBySource: automatic ? 'SYSTEM' : 'USER', updatedBySource: automatic ? 'SYSTEM' : 'USER',
      });
    }
    const savedRule = automatic?.existingRuleId ? rule : await this.rulesRepo.save(rule);

    // 4b. Resolve the period for the FOCUS transaction. May throw 423.
    //     Use the EFFECTIVE business number so the cadence comes from the
    //     destination business when the user reattributes.
    const focusBusinessNumber = dto.businessNumber ?? slim?.businessNumber ?? cacheRow.businessNumber ?? null;
    const focusPeriodLabel = await this.resolveStampPeriod(
      userId,
      cacheRow,
      dto.targetPeriodLabel,
      focusBusinessNumber,
      locked?.slim,
    );

    // 5. Upsert slim row with RULE classification.
    await this.upsertSlimTransactions([
      {
        userId,
        externalTransactionId: dto.externalTransactionId,
        billId: cacheRow.billId,
        privateOverride,
        classificationType: ClassificationType.RULE,
        classificationRuleId: savedRule.id,
        classificationSource: savedRule.updatedBySource ?? savedRule.createdBySource ?? null,
        category: dto.category,
        subCategory: dto.subCategory,
        subCategoryId: dto.subCategoryId ?? null,
        vatPercent: dto.vatPercent,
        taxPercent: dto.taxPercent,
        reductionPercent: dto.reductionPercent,
        isEquipment: dto.isEquipment,
        isRecognized: dto.isRecognized,
        reportScope: dto.reportScope ?? ExpenseReportScope.PNL,
        confirmed: slim?.confirmed ?? false,
        vatReportingDate: focusPeriodLabel,
        businessNumber: focusBusinessNumber,
        ...this.slimSourceReference(cacheRow),
      },
    ]);

    if (slim?.reviewDisposition) await this.slimRepo.update(
      { id: slim.id, userId }, { reviewDisposition: null, reviewDispositionDocumentId: null },
    );

    // 6. Update cache overlay for the classified transaction.
    await this.cacheRepo.update(
      { userId, externalTransactionId: dto.externalTransactionId },
      {
        category: dto.category,
        subCategory: dto.subCategory,
        subCategoryId: dto.subCategoryId ?? null,
        vatPercent: dto.vatPercent,
        taxPercent: dto.taxPercent,
        reductionPercent: dto.reductionPercent,
        isEquipment: dto.isEquipment,
        isRecognized: dto.isRecognized,
        reportScope: dto.reportScope ?? ExpenseReportScope.PNL,
        privateOverride,
        classificationType: ClassificationType.RULE,
        classificationSource: savedRule.updatedBySource ?? savedRule.createdBySource ?? null,
        vatReportingDate: focusPeriodLabel,
        // Only override the bill's default attribution when the caller
        // explicitly sent a businessNumber. Undefined leaves the column alone.
        ...(dto.businessNumber !== undefined && { businessNumber: dto.businessNumber }),
      },
    );

    // 6b. If the focus transaction was already confirmed, sync its Expense
    //     row so reports stay correct after re-classification.
    if (slim?.confirmed) {
      await this.syncExpenseFromSlim(userId, cacheRow, {
        category: dto.category,
        subCategory: dto.subCategory,
        subCategoryId: dto.subCategoryId ?? null,
        vatPercent: dto.vatPercent,
        taxPercent: dto.taxPercent,
        reductionPercent: dto.reductionPercent,
        isEquipment: dto.isEquipment,
        isRecognized: dto.isRecognized,
        reportScope: dto.reportScope ?? ExpenseReportScope.PNL,
        businessNumber: focusBusinessNumber,
        vatReportingDate: focusPeriodLabel,
      });
    }

    // 7. Backfill: apply rule to all other existing matching transactions.
    const backfillCount = automatic ? 0 : await this.applyRuleToExistingTransactions(
      userId,
      cacheRow,
      savedRule,
      dto,
      classificationOnly,
      agentBusinessNumber,
      homeHistory,
    );

    recordClassificationWrite(this.cacheRepo.manager, userId, focusBusinessNumber,
      automatic ? 'storage.rule' : 'feedback.rule', dto.externalTransactionId, () => ({
        transactionId: cacheRow.id, ruleId: savedRule.id, backfillCount,
        previous: { subCategoryId: slim?.subCategoryId ?? cacheRow.subCategoryId },
        final: { subCategoryId: dto.subCategoryId, category: dto.category, subCategory: dto.subCategory },
      }));
    return {
      status: 'applied',
      ruleId: savedRule.id,
      backfillCount,
      message: `Rule created and classification applied. ${backfillCount} existing transaction(s) updated.`,
    };
  }

  // ---------------------------------------------------------------------------
  // Read queries (classification domain)
  // ---------------------------------------------------------------------------

  /**
   * Returns cache rows that have NO matching slim_transactions row.
   * These are the unclassified transactions the user needs to classify.
   *
   * Uses LEFT JOIN ... IS NULL (not NOT IN) for SQL safety.
   *
   * Returns cache rows in the transaction response format used by the frontend.
   */
  async getTransactionsToClassify(
    userId: string,
    startDate?: Date,
    endDate?: Date,
    businessNumber?: string,
  ): Promise<any[]> {
    const qb = this.cacheRepo
      .createQueryBuilder('c')
      .leftJoin(
        SlimTransaction,
        's',
        's.userId = c.userId AND s.externalTransactionId = c.externalTransactionId',
      )
      .where('c.userId = :userId', { userId })
      .andWhere('s.classificationType IS NULL');

    if (startDate && endDate) {
      qb.andWhere('c.transactionDate BETWEEN :startDate AND :endDate', {
        startDate,
        endDate,
      });
    } else if (startDate) {
      qb.andWhere('c.transactionDate >= :startDate', { startDate });
    } else if (endDate) {
      qb.andWhere('c.transactionDate <= :endDate', { endDate });
    }

    if (businessNumber) {
      qb.andWhere('c.businessNumber = :businessNumber', { businessNumber });
    }

    qb.orderBy('c.transactionDate', 'DESC');

    const rows = await qb.getMany();

    return rows.map((r) => this.mapCacheToLegacyShape(r));
  }

  /**
   * Finds a single cache row by its PK id (the numeric id the frontend sends).
   * Returns null if not found or not owned by the user.
   */
  async findCacheRowById(
    id: number,
    userId: string,
  ): Promise<FullTransactionCache | null> {
    return this.cacheRepo.findOne({ where: { id, userId } });
  }

  /**
   * Finds a single cache row by its stable provider transaction ID.
   * Classification endpoints use externalTransactionId because cache row IDs
   * can change during a refresh.
   */
  async findCacheRowByExternalId(
    externalTransactionId: string,
    userId: string,
  ): Promise<FullTransactionCache | null> {
    return this.cacheRepo.findOne({ where: { externalTransactionId, userId } });
  }

  // ---------------------------------------------------------------------------
  // Transactions page read paths (replaces legacy `transactions` table reads)
  // ---------------------------------------------------------------------------

  /**
   * Returns income rows (amount > 0) from full_transactions_cache, mapped to
   * the transaction response format used by the frontend.
   *
   * Filters:
   *   - userId (always scoped)
   *   - date range → transactionDate
   *   - billIds  → billId (numeric) | 'notBelong' → billId IS NULL
   *   - sources  → paymentIdentifier
   *   - categories → category (null rows always included)
   */
  async getIncomesFromCache(
    userId: string,
    startDate: Date,
    endDate: Date,
    billIds: string[] | null,
    categories: string[] | null,
    sources: string[] | null,
    includeExcluded = false,
  ): Promise<Record<string, unknown>[]> {
    return this.getPageTransactions(
      userId, startDate, endDate, billIds, categories, sources, 'positive', includeExcluded,
    );
  }

  /**
   * Returns expense rows (amount < 0) from full_transactions_cache, mapped to
   * the transaction response format used by the frontend.
   */
  async getExpensesFromCache(
    userId: string,
    startDate: Date,
    endDate: Date,
    billIds: string[] | null,
    categories: string[] | null,
    sources: string[] | null,
    includeExcluded = false,
  ): Promise<Record<string, unknown>[]> {
    return this.getPageTransactions(
      userId, startDate, endDate, billIds, categories, sources, 'negative', includeExcluded,
    );
  }

  /**
   * Core read query for the Transactions page.
   *
   * Bill filter logic:
   *   billIds = null        → no bill filter (all rows for user)
   *   billIds = ['notBelong'] → only unlinked rows (billId IS NULL)
   *   billIds = ['1','2']   → rows where billId IN (1, 2)
   *   'notBelong' can be combined with numeric ids.
   *
   * NOT IN is never used; unlinked rows are matched with IS NULL.
   */
  private async getPageTransactions(
    userId: string,
    startDate: Date,
    endDate: Date,
    billIds: string[] | null,
    categories: string[] | null,
    sources: string[] | null,
    amountSign: 'positive' | 'negative',
    includeExcluded = false,
  ): Promise<Record<string, unknown>[]> {
    await this.expensesService.refreshPendingTransactionClassifications(userId);
    const qb = this.cacheRepo
      .createQueryBuilder('c')
      .leftJoinAndMapOne('c.reviewDecision', SlimTransaction, 'decision',
        'decision.userId = c.userId AND decision.externalTransactionId = c.externalTransactionId')
      .where('c.userId = :userId', { userId })
      .andWhere('DATE(c.transactionDate) BETWEEN :startDate AND :endDate', {
        startDate,
        endDate,
      })
      .andWhere(amountSign === 'positive' ? 'c.amount > 0' : 'c.amount < 0');

    // Bill filter
    if (billIds !== null) {
      const numericBillIds = billIds
        .filter((id) => id !== 'notBelong')
        .map((id) => parseInt(id, 10))
        .filter((id) => !isNaN(id));
      const includeUnlinked = billIds.includes('notBelong');

      if (numericBillIds.length === 0 && !includeUnlinked) {
        // Nothing can possibly match — skip the DB round-trip.
        return [];
      }

      if (numericBillIds.length > 0 && includeUnlinked) {
        qb.andWhere(
          new Brackets((qb2) => {
            qb2
              .where('c.billId IN (:...numericBillIds)', { numericBillIds })
              .orWhere('c.billId IS NULL');
          }),
        );
      } else if (numericBillIds.length > 0) {
        qb.andWhere('c.billId IN (:...numericBillIds)', { numericBillIds });
      } else {
        // includeUnlinked only
        qb.andWhere('c.billId IS NULL');
      }
    }

    // Sources filter — paymentIdentifier exact match list.
    if (sources && sources.length > 0) {
      qb.andWhere('c.paymentIdentifier IN (:...sources)', { sources });
    }

    // Category filter — always include NULL category (unclassified) rows.
    if (categories && categories.length > 0) {
      qb.andWhere(
        new Brackets((qb2) => {
          qb2
            .where('c.category IN (:...categories)', { categories })
            .orWhere('c.category IS NULL');
        }),
      );
    }

    if (!includeExcluded) {
      qb.andWhere('NOT (' + cashflowExcludedSql('c') + ')');
      qb.orderBy('c.transactionDate', 'DESC');
      const rows = await qb.getMany();
      return rows.map(r => ({ ...this.mapCacheToLegacyShape(r), excludedFromCashflow: false }));
    }
    qb.addSelect(cashflowExcludedSql('c'), 'cashflowExcluded');
    qb.orderBy('c.transactionDate', 'DESC');

    const { entities, raw } = await qb.getRawAndEntities();
    return entities.map((r, i) => ({ ...this.mapCacheToLegacyShape(r), excludedFromCashflow: Number(raw[i]?.cashflowExcluded) === 1 }));
  }

  // ---------------------------------------------------------------------------
  // Cache lifecycle
  // ---------------------------------------------------------------------------

  /** Returns true if the user has at least one row in full_transactions_cache. */
  async hasTransactionCache(userId: string): Promise<boolean> {
    const row = await this.cacheRepo.findOne({ where: { userId }, select: ['id'] });
    return row !== null;
  }

  /** Returns true if this user's cache exists and has not expired. */
  async isCacheValid(userId: string): Promise<boolean> {
    const state = await this.cacheStateRepo.findOne({ where: { userId } });
    if (!state) return false;
    return new Date() < new Date(state.expiresAt);
  }

  /**
   * Deletes the user's full_transactions_cache rows and their cache state row.
   * Call before rebuilding the cache (e.g. after expiry).
   */
  async invalidateCache(userId: string): Promise<void> {
    await this.cacheRepo.delete({ userId });
    await this.cacheStateRepo.delete({ userId });
  }

  /**
   * Admin: clears a user's transaction cache and resets sync state to empty.
   * The next login will trigger a fresh Feezback sync for this user.
   */
  async clearUserCache(userId: string): Promise<void> {
    await this.cacheRepo.delete({ userId });
    await this.cacheStateRepo.delete({ userId });
    await this.userSyncStateService.markSyncEmpty(userId);
  }


  /**
   * One-shot backfill of `ilsAmount` + `fxRateToIls` for the user's existing
   * non-ILS cache rows whose FX columns are null (e.g. rows synced before
   * the FX layer existed). For each unique (date, currency) we hit
   * FxRateService once — its in-memory + DB caches make N rows touching K
   * distinct (date, currency) pairs cost K BOI fetches max.
   *
   * Returns counts so the caller can surface useful feedback. Rows that
   * can't be resolved (unsupported currency, persistent BOI failure) stay
   * null and are counted in `skipped`.
   */
  async backfillFxForUser(userId: string): Promise<{ updated: number; skipped: number; total: number }> {
    const rows = await this.cacheRepo
      .createQueryBuilder('c')
      .where('c.userId = :userId', { userId })
      .andWhere('c.currency IS NOT NULL')
      .andWhere('c.currency <> :ils', { ils: 'ILS' })
      .andWhere('c.ilsAmount IS NULL')
      .getMany();

    let updated = 0;
    let skipped = 0;
    for (const row of rows) {
      try {
        const rate = await this.fxRateService.getRate(row.transactionDate, row.currency);
        if (rate == null) {
          skipped++;
          continue;
        }
        const ils = Number((Math.abs(Number(row.amount)) * rate).toFixed(2));
        await this.cacheRepo.update(
          { id: row.id },
          { ilsAmount: ils, fxRateToIls: rate },
        );
        updated++;
      } catch (err) {
        this.logger.warn(
          `backfillFxForUser: failed for cache id ${row.id} (${row.currency} on ${row.transactionDate}): ${(err as Error)?.message ?? err}`,
        );
        skipped++;
      }
    }
    return { updated, skipped, total: rows.length };
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Builds a paymentIdentifier → BillInfo map for the user.
   * One DB round-trip; used to resolve billId without per-transaction queries.
   */
  private async buildBillMap(userId: string): Promise<Map<string, BillInfo>> {
    const sources = await this.sourceRepo.find({
      where: { userId },
      relations: ['bill'],
    });

    const map = new Map<string, BillInfo>();
    const counts = new Map<string, number>();
    for (const source of sources) counts.set(source.sourceName, (counts.get(source.sourceName) ?? 0) + 1);
    for (const source of sources) {
      if (source.bill) {
        const bill = {
          businessDefault: source.bill.userId === userId && source.bill.usageType === 'business',
          billId: source.bill.id, billName: source.bill.billName, businessNumber: source.bill.businessNumber ?? null };
        map.set(`#${source.id}`, bill);
        if (counts.get(source.sourceName) !== 1) continue;
        map.set(source.sourceName, bill);
      }
    }
    return map;
  }

  /**
   * Loads existing slim rows for the given externalTransactionIds.
   * Keyed by externalTransactionId for O(1) lookup.
   */
  private async loadSlimMap(
    userId: string,
    externalIds: string[],
  ): Promise<Map<string, SlimTransaction>> {
    if (externalIds.length === 0) return new Map();

    const rows = await this.slimRepo.find({
      where: { userId, externalTransactionId: In(externalIds) },
    });
    return new Map(rows.map((r) => [r.externalTransactionId, r]));
  }

  /** Composite dedup key: paymentIdentifier + merchantName + amount + date (day-precision). */
  private buildDupKey(
    paymentIdentifier: string,
    merchantName: string,
    amount: number,
    date: Date | string,
  ): string {
    const dateStr = date instanceof Date ? date.toISOString().slice(0, 10) : String(date).slice(0, 10);
    return `${paymentIdentifier}|${merchantName}|${Number(amount).toFixed(2)}|${dateStr}`;
  }

  /**
   * Loads already-classified slim rows for this user that match on
   * (paymentIdentifier, merchantName, amount, transactionDate) rather than
   * externalTransactionId — catches the same real-world transaction
   * re-arriving under a different provider-issued ID. Only rows with a
   * non-null paymentIdentifier are considered (matching on null would
   * collide unrelated transactions). Keyed by the composite dedup key.
   */
  private async loadSlimByCompositeKey(
    userId: string,
    txs: NormalizedTransaction[],
  ): Promise<Map<string, SlimTransaction>> {
    const paymentIdentifiers = [
      ...new Set(
        txs.map((tx) => tx.paymentIdentifier).filter((id): id is string => !!id),
      ),
    ];
    if (paymentIdentifiers.length === 0) return new Map();

    const cacheRows = await this.cacheRepo.find({
      where: { userId, paymentIdentifier: In(paymentIdentifiers) },
      select: ['externalTransactionId', 'paymentIdentifier', 'sourceRecordId', 'merchantName', 'amount', 'transactionDate', 'installmentNumber'],
    });
    if (cacheRows.length === 0) return new Map();

    const externalIds = cacheRows.map((r) => r.externalTransactionId);
    const slimRows = await this.slimRepo.find({
      where: { userId, externalTransactionId: In(externalIds) },
    });
    const slimByExternalId = new Map(slimRows.map((s) => [s.externalTransactionId, s]));

    const map = new Map<string, SlimTransaction>();
    for (const row of cacheRows) {
      const slim = slimByExternalId.get(row.externalTransactionId);
      if (!slim || slim.classificationType === null || !row.paymentIdentifier || row.installmentNumber) continue;
      const key = this.buildDupKey(row.sourceRecordId ? `#${row.sourceRecordId}` : row.paymentIdentifier, row.merchantName, Number(row.amount), row.transactionDate);
      map.set(key, slim);
    }
    return map;
  }

  /**
   * תחתית טווח ה־backfill כשמסווגים בכלל בלי לבחור תאריך התחלה בצד הלקוח.
   * משתמשים בתאריך התנועה פחות שנה קלנדרית אחת, כדי לכלול תנועות היסטוריות
   * אחורה בלי לחסום התאמות עתידיות בכלל (שדה startDate ב־DB נשאר null).
   */
  private getEffectiveBackfillStartDate(
    dto: ClassifyWithRuleDto,
    cacheRow: FullTransactionCache,
  ): Date {
    if (dto.startDate) {
      return new Date(dto.startDate);
    }
    return subYears(new Date(cacheRow.transactionDate), 1);
  }

  /**
   * Backfills a freshly saved RULE classification to all existing matching
   * cache rows for the same user.
   *
   * Effective date range:
   *   lower bound = dto.startDate if provided; otherwise
   *                 getEffectiveBackfillStartDate() (one calendar year before
   *                 the classified transaction’s date).
   *   upper bound = dto.endDate    (no upper bound when absent)
   *
   * Skips rows where the slim row has:
   *   - classificationType = ONE_TIME
   *   - isLocked          = true
   *
   * Also post-filters by the rule's optional constraints (commentPattern,
   * minAbsSum, maxAbsSum) so that only genuinely matching rows are updated.
   *
   * Returns the count of rows updated.
   */
  private async applyRuleToExistingTransactions(
    userId: string,
    cacheRow: FullTransactionCache,
    savedRule: ClassifiedTransactions,
    dto: ClassifyWithRuleDto,
    classificationOnly = false,
    agentBusinessNumber?: string,
    homeHistory?: HomeHistory,
  ): Promise<number> {
    // טווח תאריכים ל־SQL: transactionDate >= effectiveStart (וגם <= endDate אם הוגדר).
    const effectiveStart = this.getEffectiveBackfillStartDate(dto, cacheRow);

    // 1. Candidate cache rows: same merchant + bill, within date range,
    //    excluding the transaction that was just classified.
    const qb = this.cacheRepo
      .createQueryBuilder('c')
      .where('c.userId = :userId', { userId })
      .andWhere('c.merchantName = :merchantName', {
        merchantName: cacheRow.merchantName,
      })
      .andWhere('c.billId = :billId', { billId: cacheRow.billId })
      .andWhere('c.externalTransactionId != :currentId', {
        currentId: dto.externalTransactionId,
      });
    if (homeHistory) {
      qb.andWhere('c.amount < 0').andWhere('NOT (' + cashflowExcludedSql('c') + ')')
        .setLock('pessimistic_write');
    } else qb.andWhere('c.transactionDate >= :startDate', { startDate: effectiveStart });

    if (dto.endDate) {
      qb.andWhere('c.transactionDate <= :endDate', {
        endDate: new Date(dto.endDate),
      });
    }

    if (agentBusinessNumber !== undefined) {
      qb.andWhere('c.businessNumber = :agentBusinessNumber', { agentBusinessNumber });
      qb.andWhere('c.confirmed = :agentConfirmed AND c.isLocked = :agentLocked', { agentConfirmed: false, agentLocked: false });
    }
    const candidates = await qb.getMany();
    if (candidates.length === 0) return 0;

    // 2. Post-filter by the rule's optional constraints.
    const filtered = candidates.filter((row) => {
      const absAmount = Math.abs(Number(row.amount));
      if (savedRule.minAbsSum != null && absAmount < savedRule.minAbsSum) return false;
      if (savedRule.maxAbsSum != null && absAmount > savedRule.maxAbsSum) return false;

      if (savedRule.commentPattern != null) {
        const note = row.note ?? '';
        if (savedRule.commentMatchType === 'equals') {
          if (note !== savedRule.commentPattern) return false;
        } else {
          if (!note.includes(savedRule.commentPattern)) return false;
        }
      }
      return true;
    });

    if (filtered.length === 0) return 0;

    // 3. Load slim rows in one query.
    const externalIds = filtered.map((r) => r.externalTransactionId);
    const slimRows = homeHistory ? await this.slimRepo.createQueryBuilder('s')
      .where('s.userId = :userId AND s.externalTransactionId IN (:...externalIds)', { userId, externalIds })
      .setLock('pessimistic_write').getMany() : await this.slimRepo.find({
      where: { userId, externalTransactionId: In(externalIds) },
    });
    const slimByExternalId = new Map(
      slimRows.map((s) => [s.externalTransactionId, s]),
    );

    // 4. Exclude protected rows (ONE_TIME or report already submitted).
    const protectedRows = homeHistory && await homeHistory(filtered, slimByExternalId);
    const eligible = filtered.filter((row) => {
      if (protectedRows?.has(row.externalTransactionId)) return false;
      const slim = slimByExternalId.get(row.externalTransactionId);
      if (!slim) return !row.confirmed && !row.isLocked;
      if (slim.classificationType === ClassificationType.ONE_TIME) return false;
      if (slim.isLocked) return false;
      if (slim.confirmed || row.confirmed) return false;
      return true;
    });

    if (eligible.length === 0) return 0;

    // Resolve each backfilled row's report period. Stamp the existing one
    // (re-classification preserves it), then the row's natural period — if
    // that period is already locked for the row's effective business, skip
    // the row so we don't quietly file it under a submitted report. Late
    // arrivals into a locked period need explicit user attention via the
    // single-tx classify flow's natural_period_locked dialog.
    // "Effective business" = rule-level override if set, else the row's own.
    const businessNumbersForLookup = eligible
      .map((r) => savedRule.businessNumber ?? r.businessNumber)
      .filter((bn): bn is string => bn != null);
    const businessByNumber = await this.loadBusinessMap(userId, businessNumbersForLookup);
    const lockedNaturalPeriodsByBusiness = await this.loadLockedPeriodsByBusiness(
      userId,
      Array.from(businessByNumber.keys()),
    );

    const periodLabelByRow = new Map<string, string | null>();
    const rowsSkippedDueToLockedPeriod: string[] = [];
    for (const row of eligible) {
      const existingSlim = slimByExternalId.get(row.externalTransactionId);
      if (existingSlim?.vatReportingDate && (!savedRule.businessNumber ||
          (existingSlim.businessNumber ?? row.businessNumber) === savedRule.businessNumber)) {
        periodLabelByRow.set(row.externalTransactionId, existingSlim.vatReportingDate);
        continue;
      }
      const effectiveBn = savedRule.businessNumber ?? row.businessNumber;
      if (!effectiveBn) {
        periodLabelByRow.set(row.externalTransactionId, null);
        continue;
      }
      const business = businessByNumber.get(effectiveBn);
      if (!business) {
        periodLabelByRow.set(row.externalTransactionId, null);
        continue;
      }
      const naturalLabel = this.sharedService.buildReportPeriodLabel(
        business.businessType ?? BusinessType.EXEMPT,
        business.vatReportingType ?? VATReportingType.NOT_REQUIRED,
        new Date(row.transactionDate),
      );
      const lockedSet = lockedNaturalPeriodsByBusiness.get(effectiveBn);
      if (lockedSet?.has(naturalLabel)) {
        rowsSkippedDueToLockedPeriod.push(row.externalTransactionId);
        continue;
      }
      periodLabelByRow.set(row.externalTransactionId, naturalLabel);
    }

    const writable = eligible.filter(
      (r) => !rowsSkippedDueToLockedPeriod.includes(r.externalTransactionId),
    );
    if (writable.length === 0) return 0;

    type Law = Awaited<ReturnType<ExpensesService['effectiveTransactionClassification']>>;
    const payloadById = new Map<string, Law>();
    const payloadByBusiness = new Map<string | null, Law>();
    for (const row of writable) {
      const bn = savedRule.businessNumber ?? slimByExternalId.get(row.externalTransactionId)?.businessNumber ?? row.businessNumber;
      if (!payloadByBusiness.has(bn)) payloadByBusiness.set(bn,
        await this.expensesService.effectiveTransactionClassification(userId, bn,
          { category: dto.category, subCategory: dto.subCategory, privateOverride: !!savedRule.privateOverride }));
      payloadById.set(row.externalTransactionId, payloadByBusiness.get(bn)!);
    }
    const slimUpserts: Partial<SlimTransaction>[] = writable.map((row) => {
      const existingSlim = slimByExternalId.get(row.externalTransactionId);
      return {
        userId,
        externalTransactionId: row.externalTransactionId,
        billId: row.billId!,
        classificationType: ClassificationType.RULE,
        classificationRuleId: savedRule.id,
        classificationSource: savedRule.updatedBySource ?? savedRule.createdBySource ?? null,
        ...payloadById.get(row.externalTransactionId)!,
        privateOverride: !!savedRule.privateOverride,
        confirmed: existingSlim?.confirmed ?? false,
        vatReportingDate: periodLabelByRow.get(row.externalTransactionId) ?? null,
        // Rule-level businessNumber wins; otherwise preserve whatever the slim
        // row already had (which itself may be the bill default or a prior override).
        businessNumber: savedRule.businessNumber ?? existingSlim?.businessNumber ?? row.businessNumber ?? null,
        ...this.slimSourceReference(row),
      };
    });

    // INSERT IGNORE cannot overwrite an approval/manual pick that raced the
    // candidate read. Existing rows are updated below with write-time guards.
    await this.slimRepo.createQueryBuilder().insert().into(SlimTransaction)
      .values(slimUpserts as SlimTransaction[]).orIgnore().updateEntity(false).execute();
    const groups = new Map<string, { ids: string[]; patch: Partial<SlimTransaction> }>();
    for (const row of slimUpserts) {
      const patch = { ...payloadById.get(row.externalTransactionId!)!, privateOverride: row.privateOverride,
        classificationType: ClassificationType.RULE, classificationRuleId: savedRule.id,
        classificationSource: savedRule.updatedBySource ?? savedRule.createdBySource ?? null,
        businessNumber: row.businessNumber, vatReportingDate: row.vatReportingDate, billId: row.billId };
      const key = JSON.stringify(patch);
      if (!groups.has(key)) groups.set(key, { ids: [], patch });
      groups.get(key)!.ids.push(row.externalTransactionId!);
    }
    for (const { ids, patch } of groups.values()) {
      await this.slimRepo.createQueryBuilder().update(SlimTransaction).set(patch)
        .where('userId = :userId AND externalTransactionId IN (:...ids)', { userId, ids })
        .andWhere('confirmed = false AND isLocked = false')
        .andWhere('(classificationType IS NULL OR classificationType != :oneTime)', { oneTime: ClassificationType.ONE_TIME })
        .andWhere('NOT EXISTS (SELECT 1 FROM expense e WHERE e.userId = slim_transactions.userId AND e.externalTransactionId = slim_transactions.externalTransactionId AND (e.approvalStatus = :approved OR e.isReported = true))', { approved: ExpenseApprovalStatus.APPROVED })
        .execute();
      const { classificationRuleId, ...cachePatch } = patch;
      await this.cacheRepo.createQueryBuilder().update(FullTransactionCache).set(cachePatch)
        .where('userId = :userId AND externalTransactionId IN (:...ids)', { userId, ids })
        .andWhere('confirmed = false AND isLocked = false')
        .andWhere('NOT EXISTS (SELECT 1 FROM expense e WHERE e.userId = full_transactions_cache.userId AND e.externalTransactionId = full_transactions_cache.externalTransactionId AND (e.approvalStatus = :approved OR e.isReported = true))', { approved: ExpenseApprovalStatus.APPROVED })
        .andWhere('EXISTS (SELECT 1 FROM slim_transactions s WHERE s.userId = full_transactions_cache.userId AND s.externalTransactionId = full_transactions_cache.externalTransactionId AND s.confirmed = false AND s.isLocked = false AND s.classificationType = :ruleType AND s.classificationRuleId = :ruleId)', { ruleType: ClassificationType.RULE, ruleId: savedRule.id })
        .execute();
    }

    if (localResearchEnabled()) for (const row of slimUpserts)
      recordClassificationWrite(this.cacheRepo.manager, userId, row.businessNumber, 'rule.backfill_candidate',
        row.externalTransactionId, () => ({ ruleId: savedRule.id, subCategoryId: row.subCategoryId }));
    return writable.length;
  }


  /** Loads businesses by number, keyed by businessNumber. */
  private async loadBusinessMap(
    userId: string,
    businessNumbers: string[],
  ): Promise<Map<string, Business>> {
    if (businessNumbers.length === 0) return new Map();
    const unique = Array.from(new Set(businessNumbers));
    const rows = await this.businessRepo.find({
      where: { firebaseId: userId, businessNumber: In(unique) },
    });
    return new Map(rows.map((b) => [b.businessNumber!, b]));
  }


  /**
   * For each business, returns the set of period labels that have at least
   * one locked transaction — used during backfill to skip writing into a
   * report that was already submitted.
   */
  private async loadLockedPeriodsByBusiness(
    userId: string,
    businessNumbers: string[],
  ): Promise<Map<string, Set<string>>> {
    const result = new Map<string, Set<string>>();
    if (businessNumbers.length === 0) return result;
    const rows = await this.slimRepo
      .createQueryBuilder('slim')
      .select('slim.businessNumber', 'businessNumber')
      .addSelect('slim.vatReportingDate', 'periodLabel')
      .where('slim.userId = :userId', { userId })
      .andWhere('slim.businessNumber IN (:...bns)', { bns: businessNumbers })
      .andWhere('slim.isLocked = TRUE')
      .andWhere('slim.vatReportingDate IS NOT NULL')
      .distinct(true)
      .getRawMany<{ businessNumber: string; periodLabel: string }>();
    for (const r of rows) {
      if (!result.has(r.businessNumber)) result.set(r.businessNumber, new Set());
      result.get(r.businessNumber)!.add(r.periodLabel);
    }
    return result;
  }

  /**
   * Deterministic rule matching.
   *
   * Step 1: Filter rules that fully match all conditions present in the rule.
   * Step 2: Score each match (+1 per condition field: commentPattern,
   *         sum range, date range).  Higher score = higher priority.
   * Step 3: Tie-break by updatedAt desc (newest rule wins).
   *
   * Returns null if no rule matches.
   *
   * SQL NOT IN is never used here.  Rules are pre-loaded for the batch,
   * and filtering is done in-process.
   */
  automaticRule(cache: FullTransactionCache, rules: ClassifiedTransactions[], businessDefault = false) {
    return this.matchRule({...cache, amount:Number(cache.amount), transactionDate:new Date(cache.transactionDate)} as NormalizedTransaction, rules, businessDefault);
  }
  private matchRule(
    tx: NormalizedTransaction,
    rules: ClassifiedTransactions[],
    businessDefault = false,
  ): ClassifiedTransactions | null {
    if (!tx.billId) return null;

    // Step 1: full match filter.
    const debitCard = hasDebitCardEvidence(tx.merchantName, tx.note);
    const matching = rules.filter((rule) => {
      if (debitCard && rule.subCategory === MONTHLY_CARD_CHARGE) return false;
      if (rule.billId !== tx.billId) return false;
      if (rule.transactionName !== tx.merchantName) return false;
      if (rule.privateOverride && !(tx.amount < 0)) return false;
      // The automatic recurring-charge rule uses exact amount and description constraints.
      const recurringDebit = rule.createdBySource === 'SYSTEM' &&
        rule.commentMatchType === 'equals' && !!rule.commentPattern &&
        rule.minAbsSum != null && rule.minAbsSum === rule.maxAbsSum;
      if (recurringDebit && !(tx.amount < 0)) return false;

      // commentPattern: if rule defines it, transaction note must match.
      if (rule.commentPattern !== null && rule.commentPattern !== undefined) {
        const note = tx.note ?? '';
        if (rule.commentMatchType === 'equals') {
          if (note !== rule.commentPattern) return false;
        } else {
          if (!note.includes(rule.commentPattern)) return false;
        }
      }

      // Sum range: if rule defines minAbsSum or maxAbsSum, amount must be in range.
      const absAmount = Math.abs(tx.amount);
      if (rule.minAbsSum !== null && rule.minAbsSum !== undefined) {
        if (absAmount < rule.minAbsSum) return false;
      }
      if (rule.maxAbsSum !== null && rule.maxAbsSum !== undefined) {
        if (absAmount > rule.maxAbsSum) return false;
      }

      // Date range: if rule defines startDate or endDate, transactionDate must be in range.
      if (rule.startDate) {
        if (tx.transactionDate < new Date(rule.startDate)) return false;
      }
      if (rule.endDate) {
        if (tx.transactionDate > new Date(rule.endDate)) return false;
      }

      return true;
    });

    if (matching.length === 0) return null;
    if (matching.length === 1) return matching[0];

    // Step 2: specificity score.
    type ScoredRule = { rule: ClassifiedTransactions; score: number };
    const scored: ScoredRule[] = matching.map((rule) => {
      let score = 0;
      if (rule.commentPattern !== null && rule.commentPattern !== undefined) score++;
      if (rule.minAbsSum !== null || rule.maxAbsSum !== null) score++;
      if (rule.startDate !== null || rule.endDate !== null) score++;
      return { rule, score };
    });

    // Step 3: sort by score desc, then updatedAt desc (tie-breaker).
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const aTime = a.rule.updatedAt ? new Date(a.rule.updatedAt).getTime() : 0;
      const bTime = b.rule.updatedAt ? new Date(b.rule.updatedAt).getTime() : 0;
      return bTime - aTime;
    });

    // A manually selected destination can override the Bill. Preserve the
    // original winner across businesses, including a conflict for automation.
    // USER priority is only a choice among rules for the current business.
    const winner = scored[0].rule;
    const local = (rule: ClassifiedTransactions) =>
      !rule.businessNumber || rule.businessNumber === tx.businessNumber;
    if (!businessDefault || !local(winner)) return winner;
    return scored.find(({ rule }) => local(rule) &&
      (rule.updatedBySource ?? rule.createdBySource) === 'USER')?.rule ?? winner;
  }

  private buildCacheRow(
    userId: string,
    tx: NormalizedTransaction,
    /** Per-batch resolved FX stamp. Caller pre-fetches and passes in. */
    fxStamp?: { ilsAmount: number; fxRateToIls: number } | null,
  ): Partial<FullTransactionCache> {
    return {
      userId,
      externalTransactionId: tx.externalTransactionId,
      billId: tx.billId,
      billName: tx.billName,
      merchantName: tx.merchantName,
      amount: tx.amount,
      currency: tx.currency ?? 'ILS',
      ...(tx.originalAmount != null && tx.originalCurrency
        ? { originalAmount: tx.originalAmount, originalCurrency: tx.originalCurrency }
        : {}),
      ilsAmount: fxStamp?.ilsAmount ?? null,
      fxRateToIls: fxStamp?.fxRateToIls ?? null,
      transactionDate: tx.transactionDate,
      purchaseDate: tx.purchaseDate ?? null,
      chargeDate: tx.chargeDate ?? null,
      installmentNumber: tx.installmentNumber ?? null,
      installmentCount: tx.installmentCount ?? null,
      installmentSeriesKey: tx.installmentSeriesKey ?? null,
      paymentDate: tx.paymentDate,
      paymentIdentifier: tx.paymentIdentifier,
      sourceRecordId: tx.sourceRecordId ?? null,
      businessNumber: tx.businessNumber,
      note: tx.note,
      category: null,
      subCategory: null,
      subCategoryId: null,
      vatPercent: 0,
      taxPercent: 0,
      reductionPercent: 0,
      isEquipment: false,
      isRecognized: false,
      privateOverride: false,
      reportScope: ExpenseReportScope.PNL,
      confirmed: false,
      vatReportingDate: null,
      classificationType: null,
      classificationSource: null,
    };
  }

  private buildCacheRowWithSlim(
    userId: string,
    tx: NormalizedTransaction,
    slim: SlimTransaction,
    fxStamp?: { ilsAmount: number; fxRateToIls: number } | null,
  ): Partial<FullTransactionCache> {
    return {
      ...this.buildCacheRow(userId, tx, fxStamp),
      category: slim.category,
      subCategory: slim.subCategory,
      subCategoryId: slim.subCategoryId ?? null,
      vatPercent: slim.vatPercent,
      taxPercent: slim.taxPercent,
      reductionPercent: slim.reductionPercent,
      isEquipment: slim.isEquipment,
      isRecognized: slim.isRecognized,
      privateOverride: slim.privateOverride === true,
      reportScope: slim.reportScope,
      confirmed: slim.confirmed,
      vatReportingDate: slim.vatReportingDate,
      classificationType: slim.classificationType,
      classificationSource: slim.classificationSource ?? null,
      // Preserve the user's per-row override if one is set; otherwise fall
      // back to the bill default already present on the base cache row.
      ...(slim.businessNumber != null && { businessNumber: slim.businessNumber }),
    };
  }

  private buildCacheRowWithRule(
    userId: string,
    tx: NormalizedTransaction,
    rule: ClassifiedTransactions,
    fxStamp?: { ilsAmount: number; fxRateToIls: number } | null,
  ): Partial<FullTransactionCache> {
    return {
      ...this.buildCacheRow(userId, tx, fxStamp),
      category: rule.category,
      subCategory: rule.subCategory,
      subCategoryId: rule.subCategoryId ?? null,
      vatPercent: rule.vatPercent,
      taxPercent: rule.taxPercent,
      reductionPercent: rule.reductionPercent,
      isEquipment: rule.isEquipment,
      isRecognized: rule.isRecognized,
      privateOverride: !!rule.privateOverride,
      reportScope: rule.reportScope,
      classificationType: ClassificationType.RULE,
      classificationSource: rule.updatedBySource ?? rule.createdBySource ?? null,
      // Rule-level override wins over the bill default on the base cache row.
      ...(rule.businessNumber != null && { businessNumber: rule.businessNumber }),
    };
  }

  /**
   * Maps a cache row to the existing frontend transaction response fields.
   */
  private mapCacheToLegacyShape(row: FullTransactionCache): Record<string, any> {
    const decision = (row as FullTransactionCache & { reviewDecision?: SlimTransaction }).reviewDecision;
    return {
      id: row.id,
      slimTransactionId: decision?.id ?? null,
      ...(onboardingDemoKey(row.userId) && { webinarHasDocument: !!(decision?.matchedDocumentId || decision?.hasPhysicalDocument) }),
      isRejected: decision?.isRejected === true,
      externalTransactionId: row.externalTransactionId,
      classificationSource: row.classificationSource ?? null,
      userId: row.userId,
      paymentIdentifier: row.paymentIdentifier,
      sourceRecordId: row.sourceRecordId,
      billName: row.billName,
      businessNumber: row.businessNumber,
      name: row.merchantName,
      note2: row.note,
      billDate: row.transactionDate,
      ...(row.installmentNumber && {
        purchaseDate: row.purchaseDate,
        chargeDate: row.chargeDate,
        installmentNumber: row.installmentNumber,
        installmentCount: row.installmentCount,
      }),
      payDate: row.paymentDate,
      sum: row.amount,
      currency: row.currency ?? 'ILS',
      category: row.category,
      subCategory: row.subCategory,
      isRecognized: row.isRecognized,
      privateOverride: row.privateOverride === true,
      reportScope: row.reportScope,
      vatPercent: row.vatPercent,
      taxPercent: row.taxPercent,
      isEquipment: row.isEquipment,
      reductionPercent: row.reductionPercent,
      vatReportingDate: row.vatReportingDate,
      isLocked: row.isLocked,
      confirmed: row.confirmed,
      // FX: original currency + ILS-converted amount. The תזרים column
      // renderer shows `$X` on top and `(₪Y)` underneath when non-ILS.
      ilsAmount: row.ilsAmount,
      fxRateToIls: row.fxRateToIls,
    };
  }

  private async updateCacheState(userId: string): Promise<void> {
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + CACHE_TTL_HOURS * 60 * 60 * 1000,
    );
    await this.cacheStateRepo.upsert(
      { userId, lastBuiltAt: now, expiresAt } as UserTransactionCacheState,
      ['userId'],
    );
  }

  /**
   * Daily cache cleanup entrypoint.
   * Intended to be called from AppService daily-task flow.
   */
  async handleDailyCacheCleanup(): Promise<void> {
    await this.runDailyCacheCleanup('daily-task');
  }

  /**
   * Shared cleanup logic for both daily runs.
   *
   * Runs entirely inside a single DB transaction:
   *   1. SELECT eligible user IDs (WHERE neither stage is 'running') — SQL-filtered, no JS loop.
   *   2. DELETE their rows from full_transactions_cache.
   *   3. DELETE their row from user_transaction_cache_state.
   *   4. UPDATE user_sync_state to empty — with a WHERE NOT running guard for race safety.
   *
   * If any step fails the transaction rolls back and no partial state is written.
   * Users whose sync starts between the SELECT and the UPDATE are protected by the guard
   * in step 4 — their row simply won't be updated.
   *
   * Israel Standard Time = UTC+2 → 03:00 fires at 01:00 UTC in winter.
   * Israel Daylight Time = UTC+3 → 03:00 fires at 00:00 UTC in summer.
   */
  async getFlowAnalysis(
    userId: string,
    startDate: string,
    endDate: string,
    billId: number,
    lineFilterType: 'all' | 'category' | 'subCategory' | 'merchant' | 'paymentMethod',
    lineFilterValue?: string,
  ): Promise<FlowAnalysisResponse> {
    // ── Monthly flow query (affected by lineFilter) ──────────────────────────
    const monthlyQb = this.cacheRepo
      .createQueryBuilder('c')
      .select("DATE_FORMAT(c.transactionDate, '%Y-%m')", 'month')
      .addSelect('SUM(CASE WHEN c.amount > 0 THEN c.amount ELSE 0 END)', 'incomes')
      .addSelect('SUM(CASE WHEN c.amount < 0 THEN ABS(c.amount) ELSE 0 END)', 'expenses')
      .where('c.userId = :userId', { userId })
      .andWhere('c.billId = :billId', { billId })
      .andWhere('c.transactionDate BETWEEN :startDate AND :endDate', { startDate, endDate })
      .groupBy("DATE_FORMAT(c.transactionDate, '%Y-%m')")
      .orderBy("DATE_FORMAT(c.transactionDate, '%Y-%m')", 'ASC');

    if (lineFilterType !== 'all' && lineFilterValue) {
      const columnMap: Record<string, string> = {
        category:      'c.category',
        subCategory:   'c.subCategory',
        merchant:      'c.merchantName',
        paymentMethod: 'c.paymentIdentifier',
      };
      monthlyQb.andWhere(`${columnMap[lineFilterType]} = :lineFilterValue`, { lineFilterValue });
    }

    monthlyQb.andWhere('NOT (' + cashflowExcludedSql('c') + ')');
    const monthlyRaw = await monthlyQb.getRawMany<{ month: string; incomes: string; expenses: string }>();

    // Fill every month in range so there are no gaps in the chart
    const monthlyMap = new Map(monthlyRaw.map(r => [r.month, r]));
    const monthlyFlow: MonthlyFlowPoint[] = [];
    const cursor = new Date(`${startDate}T00:00:00`);
    const endMonth = endDate.substring(0, 7);
    cursor.setDate(1);
    while (true) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
      const raw = monthlyMap.get(key);
      monthlyFlow.push({
        month: key,
        expenses: raw ? Math.round(parseFloat(raw.expenses) * 100) / 100 : 0,
        incomes:  raw ? Math.round(parseFloat(raw.incomes)  * 100) / 100 : 0,
      });
      if (key === endMonth) break;
      cursor.setMonth(cursor.getMonth() + 1);
    }

    const totalExpenses = monthlyFlow.reduce((s, m) => s + m.expenses, 0);
    const totalIncomes  = monthlyFlow.reduce((s, m) => s + m.incomes,  0);

    // ── Category breakdown query (NOT affected by lineFilter) ────────────────
    const categoryRaw = await this.cacheRepo
      .createQueryBuilder('c')
      .select('c.category', 'label')
      .addSelect('SUM(ABS(c.amount))', 'amount')
      .where('c.userId = :userId', { userId })
      .andWhere('c.billId = :billId', { billId })
      .andWhere('c.transactionDate BETWEEN :startDate AND :endDate', { startDate, endDate })
      .andWhere('c.amount < 0')
      .andWhere('NOT (' + cashflowExcludedSql('c') + ')')
      .groupBy('c.category')
      .orderBy('SUM(ABS(c.amount))', 'DESC')
      .getRawMany<{ label: string | null; amount: string }>();

    const categoryTotal = categoryRaw.reduce((s, r) => s + parseFloat(r.amount), 0);
    const toPercent = (amount: number) =>
      categoryTotal > 0 ? Math.round((amount / categoryTotal) * 1000) / 10 : 0;

    const expensesByCategory = categoryRaw.map(r => {
      const amount = Math.round(parseFloat(r.amount) * 100) / 100;
      return { label: r.label ?? null, amount, percentage: toPercent(amount) };
    });

    return { totalExpenses, totalIncomes, monthlyFlow, expensesByCategory };
  }

  async automationActivity(owner: string, ai: boolean, expenses: boolean) {
    const businesses = await this.businessRepo.find({ where: { firebaseId: owner }, select: ['businessNumber'] });
    const allowed = new Set(businesses.map(b => b.businessNumber).filter(Boolean));
    const events = (await recentActivity(this.dataSource, owner)).filter(row =>
      allowed.has(row.business) && (row.kind === 'import' || (row.kind === 'match' ? expenses : ai)));
    const questions: { business: string; count: number }[] = [];
    if (ai) {
      const scopes = await this.dataSource.query(
        "SELECT DISTINCT business_number AS business FROM agent_auto_items WHERE owner_uid=? AND state='waiting'", [owner]);
      for (const { business } of scopes) {
        if (!allowed.has(business)) continue;
        const { count } = questionOverview(await readItems(this.dataSource, owner, business), false);
        if (count) questions.push({ business, count });
      }
    }
    return { events, questions };
  }

  private async runDailyCacheCleanup(label: string): Promise<void> {
    await clearOldActivity(this.dataSource);
    this.logger.log(`Daily cache cleanup started (${label} Asia/Jerusalem)`);
    try {
      let cleanedCount = 0;
      let cacheDeleted = 0;
      let stateDeleted = 0;
      let demoSkipped = 0;

      await this.dataSource.transaction(async (manager) => {
        // Step 1 — SQL-efficient: get eligible user IDs directly from DB, no JS filtering.
        const rows = await manager
          .createQueryBuilder(UserSyncState, 'uss')
          .select('uss.userId', 'userId')
          .where('uss.fullProcessStatus != :r AND NOT ' + onboardingBlockSql('uss.userId'), { r: 'running' })
          .getRawMany<{ userId: string }>();

        let eligibleUserIds = rows.map(r => r.userId);

        // Step 1b — never clean demo users. Their transactions are seeded, not
        // synced: wiping the cache and flipping the sync state to 'empty' would
        // leave a permanently-broken demo account that no login sync can refill
        // (there is no Feezback consent behind it). Only "אפס נתוני בדיקה" /
        // an admin re-seed is allowed to rewind their data.
        if (eligibleUserIds.length > 0) {
          const users = await manager
            .createQueryBuilder(User, 'u')
            .select('u.firebaseId', 'firebaseId')
            .addSelect('u.email', 'email')
            .where('u.firebaseId IN (:...ids)', { ids: eligibleUserIds })
            .getRawMany<{ firebaseId: string; email: string | null }>();
          const demoIds = new Set(
            users.filter(u => isDemoEmail(u.email)).map(u => u.firebaseId),
          );
          if (demoIds.size > 0) {
            demoSkipped = demoIds.size;
            eligibleUserIds = eligibleUserIds.filter(id => !demoIds.has(id));
          }
        }

        cleanedCount = eligibleUserIds.length;

        if (eligibleUserIds.length === 0) return;

        // Step 2 — delete cache rows for eligible users only.
        // The home questionnaire needs the original transaction details until
        // classification finishes. The scheduler no longer uses a feature flag.
        const cacheResult = await manager.createQueryBuilder().delete().from(FullTransactionCache)
          .where('userId IN (:...userIds)', { userIds: eligibleUserIds })
          .andWhere(`NOT (amount < 0 AND (category IS NULL OR category = '') AND EXISTS (
            SELECT 1 FROM agent_auto_preferences p
            WHERE p.owner_uid=full_transactions_cache.userId AND p.classification_started=true
          ))`)
          .execute();
        cacheDeleted = cacheResult.affected ?? 0;

        // Step 3 — delete cache-state rows for eligible users only.
        const stateResult = await manager.delete(UserTransactionCacheState, { userId: In(eligibleUserIds) });
        stateDeleted = stateResult.affected ?? 0;

        // Step 4 — mark eligible users as empty, guarded against races.
        await manager
          .createQueryBuilder()
          .update(UserSyncState)
          .set({
            fullProcessStatus: 'empty',
            fullResultStatus: 'none',
            fullRowsWritten: 0,
            fullStartedAt: null,
            fullFinishedAt: null,
            fullFailureReason: null,
            fullSkipReason: null,
          })
          .where('userId IN (:...userIds)', { userIds: eligibleUserIds })
          .andWhere('fullProcessStatus != :r', { r: 'running' })
          .execute();
      });

      if (cleanedCount === 0) {
        this.logger.log(
          `Daily cache cleanup (${label}) — no eligible users ` +
          `(all currently running or demo users; demo skipped: ${demoSkipped})`,
        );
        return;
      }

      this.logger.log(
        `Daily cache cleanup (${label}) done — ` +
        `users cleaned: ${cleanedCount}, ` +
        `demo users skipped: ${demoSkipped}, ` +
        `cache rows deleted: ${cacheDeleted}, ` +
        `cache-state rows deleted: ${stateDeleted}`,
      );
    } catch (err: any) {
      this.logger.error(`Daily cache cleanup (${label}) failed`, err?.stack ?? err);
    }
  }

  /**
   * List classification rules for a user, scoped to a single business.
   *
   * A rule's effective business is its own `businessNumber` override when
   * set, otherwise the bill's `businessNumber`. Each returned row is
   * augmented with `billName` so the UI can render the bill column without
   * a second round-trip.
   */
  async listRulesForUser(
    userId: string,
    businessNumber: string,
  ): Promise<(ClassifiedTransactions & { billName: string | null })[]> {
    const result = await this.rulesRepo
      .createQueryBuilder('r')
      .leftJoin(Bill, 'b', 'b.id = r.billId AND b.userId = r.userId')
      .addSelect('b.billName', 'r_billName')
      .where('r.userId = :userId', { userId })
      .andWhere(
        new Brackets(qb => {
          qb.where('r.businessNumber = :bn', { bn: businessNumber })
            .orWhere('r.businessNumber IS NULL AND b.businessNumber = :bn', { bn: businessNumber });
        }),
      )
      .orderBy('r.updatedAt', 'DESC')
      .getRawAndEntities();

    return result.entities.map((rule, i) => ({
      ...rule,
      billName: (result.raw[i]?.r_billName as string | null) ?? null,
    }));
  }

  // Match listRulesForUser and hold the rule and any inherited business
  // assignment stable until the mutation commits.
  private async lockBusinessRule(
    manager: EntityManager, userId: string, ruleId: number, businessNumber: string,
  ): Promise<ClassifiedTransactions> {
    if (!userId || !businessNumber?.trim() || !Number.isSafeInteger(ruleId) || ruleId < 1) {
      throw new BadRequestException('Invalid rule scope');
    }
    const rule = await manager.findOne(ClassifiedTransactions, {
      where: { id: ruleId, userId }, lock: { mode: 'pessimistic_write' },
    });
    const bill = rule && rule.businessNumber == null && rule.billId != null
      ? await manager.findOne(Bill, {
          where: { id: rule.billId, userId }, lock: { mode: 'pessimistic_read' },
        })
      : null;
    if (!rule || (rule.businessNumber ?? bill?.businessNumber) !== businessNumber) {
      throw new NotFoundException(`Rule ${ruleId} not found.`);
    }
    return rule;
  }

  /**
   * Delete a classification rule for the user. Slim rows that reference the
   * rule are deleted (so the transactions reappear in the "to classify"
   * list) and their cache rows are reverted to "unclassified". Locked slim
   * rows belong to a submitted report and block the delete with a 409.
   */
  async deleteRuleForUser(
    userId: string,
    ruleId: number,
    businessNumber: string,
  ): Promise<{ deleted: true; unclassifiedCount: number }> {
    return this.dataSource.transaction(async (manager) => {
      await this.lockBusinessRule(manager, userId, ruleId, businessNumber);
      const slimRows = await manager.find(SlimTransaction, {
        where: { userId, classificationRuleId: ruleId },
      });

      const lockedCount = slimRows.filter(s => s.isLocked).length;
      if (lockedCount > 0) {
        throw new ConflictException(
          `Cannot delete rule: ${lockedCount} classified transaction(s) belong to a submitted report.`,
        );
      }

      const externalIds = slimRows.map(s => s.externalTransactionId);
      if (externalIds.length > 0) {
        await manager.update(
          FullTransactionCache,
          { userId, externalTransactionId: In(externalIds) },
          {
            category: null,
            subCategory: null,
            subCategoryId: null,
            classificationType: null,
            privateOverride: false,
            isRecognized: false,
            reportScope: ExpenseReportScope.PNL,
            vatPercent: 0,
            taxPercent: 0,
            isEquipment: false,
            reductionPercent: 0,
            vatReportingDate: null,
          },
        );

        await manager.delete(SlimTransaction, {
          userId,
          classificationRuleId: ruleId,
        });
      }

      await manager.delete(ClassifiedTransactions, { id: ruleId, userId });

      return { deleted: true as const, unclassifiedCount: slimRows.length };
    });
  }

  /**
   * Update a classification rule. When classification fields change
   * (category/subCategory/percents/flags), the new values are propagated to
   * slim_transactions and full_transactions_cache rows that reference this
   * rule (locked rows are skipped). Constraint changes (min/max/dates/comment)
   * affect future matches only — existing classifications are not
   * re-evaluated.
   */
  async updateRuleForUser(
    userId: string,
    ruleId: number,
    businessNumber: string,
    dto: UpdateClassificationRuleDto,
  ): Promise<ClassifiedTransactions> {
    return this.dataSource.transaction(async manager => {
      const rule = await this.lockBusinessRule(manager, userId, ruleId, businessNumber);
      if (dto.subCategoryId != null) {
        await this.expensesService.resolveTransactionSubCategory(userId, businessNumber, dto.category ?? rule.category, dto.subCategory ?? rule.subCategory, dto.subCategoryId);
      }
      const classificationChanged =
        (dto.subCategoryId !== undefined && dto.subCategoryId !== rule.subCategoryId) ||
        (dto.category !== undefined && dto.category !== rule.category) ||
        (dto.subCategory !== undefined && dto.subCategory !== rule.subCategory) ||
        (dto.vatPercent !== undefined && dto.vatPercent !== rule.vatPercent) ||
        (dto.taxPercent !== undefined && dto.taxPercent !== rule.taxPercent) ||
        (dto.reductionPercent !== undefined && dto.reductionPercent !== rule.reductionPercent) ||
        (dto.isEquipment !== undefined && dto.isEquipment !== rule.isEquipment) ||
        (dto.isRecognized !== undefined && dto.isRecognized !== rule.isRecognized) ||
        (dto.reportScope !== undefined && dto.reportScope !== rule.reportScope);

      if ((dto.category !== undefined && dto.category !== rule.category) || (dto.subCategory !== undefined && dto.subCategory !== rule.subCategory)) rule.subCategoryId = dto.subCategoryId ?? null;
      Object.assign(rule, dto, {updatedBySource:'USER'});
      Object.assign(rule, await this.expensesService.effectiveTransactionClassification(userId,
        businessNumber,
        { category: rule.category, subCategory: rule.subCategory, privateOverride: !!rule.privateOverride }));
      const saved = await manager.save(ClassifiedTransactions, rule);

      if (classificationChanged) {
        await this.propagateRuleUpdate(manager, userId, ruleId, {
          category: saved.category,
          subCategory: saved.subCategory,
          subCategoryId: saved.subCategoryId ?? null,
          vatPercent: saved.vatPercent,
          taxPercent: saved.taxPercent,
          reductionPercent: saved.reductionPercent,
          isEquipment: saved.isEquipment,
          isRecognized: saved.isRecognized,
          privateOverride: !!saved.privateOverride,
          reportScope: saved.reportScope,
        });
      }

      return saved;
    });
  }

  private async propagateRuleUpdate(
    manager: EntityManager,
    userId: string,
    ruleId: number,
    fields: {
      subCategoryId: number | null;
      category: string;
      subCategory: string;
      vatPercent: number;
      taxPercent: number;
      reductionPercent: number;
      isEquipment: boolean;
      isRecognized: boolean;
      privateOverride: boolean;
      reportScope: ExpenseReportScope;
    },
  ): Promise<void> {
    const slimRows = await manager.find(SlimTransaction, {
      where: { userId, classificationRuleId: ruleId, isLocked: false, confirmed: false },
    });
    if (slimRows.length === 0) return;

    const groups = new Map<string | null, { ids: string[]; law: Awaited<ReturnType<ExpensesService['effectiveTransactionClassification']>> }>();
    for (const row of slimRows) {
      if (!groups.has(row.businessNumber)) groups.set(row.businessNumber, {
        ids: [], law: await this.expensesService.effectiveTransactionClassification(userId, row.businessNumber,
          { category: fields.category, subCategory: fields.subCategory, privateOverride: fields.privateOverride }),
      });
      groups.get(row.businessNumber)!.ids.push(row.externalTransactionId);
    }
    if (localResearchEnabled()) for (const row of slimRows)
      recordClassificationWrite(manager, userId, row.businessNumber, 'rule.update_candidate', row.externalTransactionId,
        () => ({ ruleId, proposed: fields.subCategory }));
    for (const { ids, law } of groups.values()) {
      await manager.getRepository(SlimTransaction).createQueryBuilder().update(SlimTransaction).set({...law,privateOverride:fields.privateOverride,classificationSource:'USER'})
        .where('userId = :userId AND classificationRuleId = :ruleId AND externalTransactionId IN (:...ids)', { userId, ruleId, ids })
        .andWhere('confirmed = false AND isLocked = false')
        .andWhere('NOT EXISTS (SELECT 1 FROM expense e WHERE e.userId = slim_transactions.userId AND e.externalTransactionId = slim_transactions.externalTransactionId AND (e.approvalStatus = :approved OR e.isReported = true))', { approved: ExpenseApprovalStatus.APPROVED })
        .execute();
      await manager.getRepository(FullTransactionCache).createQueryBuilder().update(FullTransactionCache).set({...law,privateOverride:fields.privateOverride,classificationSource:'USER'})
        .where('userId = :userId AND externalTransactionId IN (:...ids)', { userId, ids })
        .andWhere('confirmed = false AND isLocked = false')
        .andWhere('NOT EXISTS (SELECT 1 FROM expense e WHERE e.userId = full_transactions_cache.userId AND e.externalTransactionId = full_transactions_cache.externalTransactionId AND (e.approvalStatus = :approved OR e.isReported = true))', { approved: ExpenseApprovalStatus.APPROVED })
        .andWhere('EXISTS (SELECT 1 FROM slim_transactions s WHERE s.userId = full_transactions_cache.userId AND s.externalTransactionId = full_transactions_cache.externalTransactionId AND s.confirmed = false AND s.isLocked = false AND s.classificationRuleId = :ruleId)', { ruleId })
        .execute();
    }
  }
}
