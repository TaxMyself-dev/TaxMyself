import { recordClassificationWrite } from '../auto-classification/classification-feedback';
import { localResearchEnabled } from '../auto-classification/classification-privacy';
import { cashflowExcludedSql } from './cashflow-exclusion';
import { Injectable, BadRequestException, NotFoundException, HttpException, HttpStatus, UnauthorizedException, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { SourceType, VATReportingType, BusinessType, ExpenseReportScope, RecordSource, ExpenseApprovalStatus } from 'src/enum';

import { Bill } from './bill.entity';
import { Source } from './source.entity';
import { Expense } from '../expenses/expenses.entity';
import { FullTransactionCache } from './full-transaction-cache.entity';
import { SlimTransaction } from './slim-transaction.entity';
import { UserSourceSyncState } from './user-source-sync-state.entity';

//Services
import { SharedService } from '../shared/shared.service';
import { ExpensesService } from '../expenses/expenses.service';
import { CatalogService } from 'src/bookkeeping/catalog.service';

//DTOs
import { UpdateTransactionsDto } from './dtos/update-transactions.dto';
import { CreateBillDto } from './dtos/create-bill.dto';
import { Business } from 'src/business/business.entity';
import { User } from '../users/user.entity';


@Injectable()
export class TransactionsService {
  async hasDetectedDirectCard(userId: string): Promise<boolean> {
    return this.sourceRepo.existsBy({ userId, sourceType: SourceType.CREDIT_CARD, isDirect: true });
  }

  constructor(
    private readonly sharedService: SharedService,
    private readonly expenseService: ExpensesService,
    @InjectRepository(Bill)
    private billRepo: Repository<Bill>,
    @InjectRepository(Source)
    private sourceRepo: Repository<Source>,
    @InjectRepository(Expense)
    private expenseRepo: Repository<Expense>,
    private readonly catalogService: CatalogService,
    @InjectRepository(FullTransactionCache)
    private cacheRepo: Repository<FullTransactionCache>,
    @InjectRepository(SlimTransaction)
    private slimRepo: Repository<SlimTransaction>,
    @InjectRepository(UserSourceSyncState)
    private userSourceSyncStateRepo: Repository<UserSourceSyncState>,
    @InjectRepository(Business)
    private businessRepo: Repository<Business>,
  ) { }

  async getBusinessNumberByBillId(billId: number, userId: string): Promise<string | null> {
    const bill = await this.billRepo.findOne({
      where: { id: billId, userId },
      select: ['businessNumber'],
    });
    return bill?.businessNumber ?? null;
  }

  async updateTransaction(updateDto: UpdateTransactionsDto, userId: string, startDate: Date, endDate: Date): Promise<void> {
    const {
      id,
      isSingleUpdate,
      category,
      subCategory,
      isRecognized,
      vatPercent,
      taxPercent,
      isEquipment,
      reductionPercent,
      businessNumber,
    } = updateDto;

    // ── 1. Resolve the target cache rows ────────────────────────────────────
    // `id` is a full_transactions_cache PK (the frontend receives cache rows
    // from getExpenses/getIncomes which map cache.id → id in the response).
    let cacheRows: FullTransactionCache[];

    if (isSingleUpdate) {
      const row = await this.cacheRepo.findOne({ where: { id, userId } });
      if (!row) {
        throw new NotFoundException(`Transaction with id ${id} not found.`);
      }
      cacheRows = [row];
    } else {
      // Multi-update: find all cache rows for the same merchant + bill.
      // DTO.name maps to merchantName; DTO.billName maps to billName.
      cacheRows = await this.cacheRepo.find({
        where: {
          userId,
          merchantName: updateDto.name,
          billName: updateDto.billName,
        },
      });
    }

    if (cacheRows.length === 0) return;

    // ── 2. Bulk-load the corresponding slim rows in one query ────────────────
    const externalIds = cacheRows.map((r) => r.externalTransactionId);
    const slimRows = await this.slimRepo.find({
      where: { userId, externalTransactionId: In(externalIds) },
    });
    const slimMap = new Map(slimRows.map((s) => [s.externalTransactionId, s]));

    // ── 3. Apply updates to cache rows (read model / display data) ───────────
    for (const row of cacheRows) {
      if (row.privateOverride) continue;
      if (category !== undefined)        row.category = category;
      if (subCategory !== undefined)     row.subCategory = subCategory;
      if (isRecognized !== undefined)    row.isRecognized = isRecognized;
      if (vatPercent !== undefined)      row.vatPercent = vatPercent;
      if (taxPercent !== undefined)      row.taxPercent = taxPercent;
      if (isEquipment !== undefined)     row.isEquipment = isEquipment;
      if (reductionPercent !== undefined) row.reductionPercent = reductionPercent;
      if (businessNumber !== undefined)  row.businessNumber = businessNumber;
    }
    await this.cacheRepo.save(cacheRows);

    // ── 4. Apply updates to slim rows (application state) ───────────────────
    // Only update slim rows that already exist. If no slim row exists for a
    // cache row, the transaction has not been classified yet — skip it here;
    // the classification flow will create the slim row when it runs.
    const slimToSave: SlimTransaction[] = [];
    for (const row of cacheRows) {
      const slim = slimMap.get(row.externalTransactionId);
      if (!slim || slim.privateOverride) continue;

      if (category !== undefined)        slim.category = category;
      if (subCategory !== undefined)     slim.subCategory = subCategory;
      if (isRecognized !== undefined)    slim.isRecognized = isRecognized;
      if (vatPercent !== undefined)      slim.vatPercent = vatPercent;
      if (taxPercent !== undefined)      slim.taxPercent = taxPercent;
      if (isEquipment !== undefined)     slim.isEquipment = isEquipment;
      if (reductionPercent !== undefined) slim.reductionPercent = reductionPercent;
      if (businessNumber !== undefined)  slim.businessNumber = businessNumber;
      slimToSave.push(slim);
    }
    if (slimToSave.length > 0) {
      await this.slimRepo.save(slimToSave);
    }
  }


  ///////////////////////////////////////////////////////////////////////////////////////////////
  /////////////////////////////               Bills                 /////////////////////////////
  ///////////////////////////////////////////////////////////////////////////////////////////////

  async addBill(userId: string, createBillDto: CreateBillDto) {
    const isAlreadyExist = await this.billRepo.findOne({ where: { userId: userId, billName: createBillDto.billName } });
    if (isAlreadyExist) {
      throw new HttpException({
        status: HttpStatus.CONFLICT,
        error: `Bill with this name: "${createBillDto.billName}" already exists`
      }, HttpStatus.CONFLICT);
    }

    const bill = this.billRepo.create({
      userId: userId,
      billName: createBillDto.billName,
      businessNumber: createBillDto.businessNumber
    });
    return this.billRepo.save(bill);
  }


  async deleteBill(id: number, userId: string): Promise<void> {
    const bill = await this.billRepo.findOne({ where: { id } });
    if (!bill) {
      throw new NotFoundException(`Bill with ID ${id} not found`);
    }
    //Check if the user making the request is the owner of the expense
    if (bill.userId !== userId) {
      throw new UnauthorizedException(`You do not have permission to delete this bill`);
    }
    await this.billRepo.remove(bill);
  }


  findOne(id: number): Promise<Bill> {
    return this.billRepo.findOne({ where: { id }, relations: ['sources'] });
  }


  async addSourceToBill(billId: number, sourceName: string, sourceType: SourceType, userId: string, sourceRecordId?: number): Promise<Source> {

    if (!sourceType || !Object.values(SourceType).includes(sourceType)) {
      throw new BadRequestException(
        `sourceType is required and must be one of: ${Object.values(SourceType).join(', ')}`,
      );
    }

    return this.sourceRepo.manager.transaction(async manager => {
      // Prefetch persistence takes the same owner lock before reading source assignments.
      const owner = await manager.getRepository(User).findOne({
        where: { firebaseId: userId }, lock: { mode: 'pessimistic_write' },
      });
      if (!owner) throw new NotFoundException('User not found');
      const bills = manager.getRepository(Bill);
      const sources = manager.getRepository(Source);
      const cache = manager.getRepository(FullTransactionCache);
      const bill = await bills.findOne({ where: { id: billId, userId }, relations: ['sources'] });
      if (!bill) {
        throw new NotFoundException('Bill not found');
      }

      const candidates = await sources.find({ where: sourceRecordId ? { userId, id: sourceRecordId, sourceName } : { userId, sourceName, sourceType } });
      if (candidates.length > 1) throw new BadRequestException('Select a unique sourceRecordId');
      const existing = candidates[0];
      if (!existing || existing.providerDeletedAt) {
        throw new NotFoundException(
          `אמצעי התשלום "${sourceName}" לא נמצא בטבלת המקורות (source). ` +
            'רק מקורות שכבר קיימים במערכת (למשל לאחר סנכרון בנקאות פתוחה) ניתן לשייך לחשבון.',
        );
      }

      if (existing.sourceType !== sourceType) {
        throw new BadRequestException(
          `סוג אמצעי התשלום לא תואם לרשומה השמורה (שמור: ${existing.sourceType}, התקבל: ${sourceType}).`,
        );
      }

      existing.bill = bill;
      await sources.save(existing);

      // Backfill: update all full_transactions_cache rows that already carry this
      // sourceRecordId so they become linked to the bill immediately.
      // Cashflow views read the cache without updating saved classifications.
      await cache.update(
        { userId, sourceRecordId: existing.id },
        {
          billId: bill.id,
          billName: bill.billName,
          businessNumber: bill.businessNumber ?? null,
        },
      );

      return existing;
    });
  }


  async getBillsByUserId(userId: string): Promise<Bill[]> {

    const bills = await this.billRepo.find({
      where: { userId: userId }
    });
    if (!bills || bills.length === 0) {
      return [];
    }
    return bills;

  }

  async getSourcesByBillId(userId: string, billId: number): Promise<string[]> {
    let sources: string[] = [];

    const bill = await this.billRepo.findOne({ where: { userId, id: billId }, relations: ['sources'] });
    if (!bill) {
      return [];
    }

    sources.push(...bill.sources.filter(source => !source.providerDeletedAt).map(source => source.sourceName));

    return sources;
  }


  async getSources(userId: string): Promise<string[]> {
    let sources: string[] = [];

    // Get all bills for the user
    const bills = await this.billRepo.find({ where: { userId }, relations: ['sources'] });
    if (!bills || bills.length === 0) {
      return [];
    }

    if (bills.length > 0) {
      bills.forEach(bill => {
        sources.push(...bill.sources.map(source => source.sourceName));
      });
    }

    return sources;
  }

  /**
   * Sources list for the settings page, including disconnected Source records.
   * Consent metadata comes from user_source_sync_state (updated on discovery).
   * billName is joined from `source` (sourceName == sourceId); no Bill link →
   * null (frontend shows «לא משויך»). hasConsent = user_source_sync_state
   * .consentId non-null (revoke/expire nulls it via clearConsentOnSources).
   * isDirect is joined from `source` — true marks a detected Direct/Debit card.
   * Card transactions are imported normally; owners can exclude classified bank
   * mirrors through the independent cashflow preference.
   */
  async getSourcesWithTypes(userId: string): Promise<{ sourceRecordId: number; sourceName: string; sourceType: SourceType; connectionRole: 'primary' | 'spouse'; billName: string | null; hasConsent: boolean; isDirect: boolean | null }[]> {
    const [syncStates, sourceRows] = await Promise.all([
      this.userSourceSyncStateRepo.find({ where: { userId } }),
      this.sourceRepo.find({ where: { userId }, relations: ['bill'] }),
    ]);
    const byId = new Map(syncStates.map(state => [state.sourceRecordId, state]));
    return sourceRows.filter(source => !source.providerDeletedAt).map(source => ({
      sourceRecordId: source.id, sourceName: source.sourceName,
      sourceType: source.sourceType, connectionRole: source.connectionRole,
      billName: source.bill?.billName ?? null, hasConsent: !!byId.get(source.id)?.consentId,
      isDirect: source.isDirect ?? null,
    }));
  }

  /** Remove only disconnected source metadata; retain all historical transactions. */
  async deleteDisconnectedSource(userId: string, sourceRecordId: number): Promise<{ deleted: true }> {
    if (!userId) throw new UnauthorizedException();
    return this.sourceRepo.manager.transaction(async manager => {
      const source = await manager.findOne(Source, {
        where: { id: sourceRecordId, userId }, lock: { mode: 'pessimistic_write' },
      });
      if (!source) throw new NotFoundException('Payment source not found');
      const state = await manager.findOne(UserSourceSyncState, {
        where: { userId, sourceRecordId }, lock: { mode: 'pessimistic_write' },
      });
      if (state?.consentId) {
        throw new ConflictException({ code: 'SOURCE_HAS_ACTIVE_CONSENT', message: 'Create a new consent and select the payment sources to authorize.' });
      }
      await manager.update(FullTransactionCache, { userId, sourceRecordId }, { sourceRecordId: null });
      await manager.delete(UserSourceSyncState, { userId, sourceRecordId });
      await manager.delete(Source, { userId, id: sourceRecordId });
      return { deleted: true as const };
    });
  }

  async getTransactionToConfirmAndAddToExpenses(
    userId: string,
    businessNumber: string,
    startDate: Date,
    endDate: Date,
  ): Promise<Record<string, any>[]> {

    // Translate the report's date range into the period labels that span it.
    // Late stragglers whose `transactionDate` is outside the range but whose
    // `vatReportingDate` falls inside it (because the user reassigned them
    // from a locked period) should still surface in the confirm-trans dialog.
    let periodLabels: string[] = [];
    if (businessNumber && businessNumber !== 'ALL_BILLS') {
      const business = await this.businessRepo.findOne({
        where: { firebaseId: userId, businessNumber },
      });
      if (business) {
        periodLabels = this.sharedService.expandPeriodLabelsInRange(
          business.businessType ?? BusinessType.EXEMPT,
          business.vatReportingType ?? VATReportingType.NOT_REQUIRED,
          startDate,
          endDate,
        );
      }
    }

    // Join slim_transactions only for its confirmed state.
    // Rows with no slim row are treated as confirmed = false (LEFT JOIN IS NULL).
    const qb = this.cacheRepo
      .createQueryBuilder('c')
      .leftJoin(
        SlimTransaction,
        's',
        's.userId = c.userId AND s.externalTransactionId = c.externalTransactionId',
      )
      .where('c.userId = :userId', { userId })
      .andWhere('c.isRecognized = true')
      .andWhere('c.amount < 0')
      // slim.confirmed IS NULL  → no slim row yet → treat as unconfirmed
      // slim.confirmed = false  → explicitly not yet confirmed
      .andWhere('(s.confirmed IS NULL OR s.confirmed = false)')
      .andWhere('(s.id IS NULL OR (s.isRejected = false AND s.reviewDisposition IS NULL))')
      .andWhere('NOT (' + cashflowExcludedSql('c') + ')');

    if (periodLabels.length > 0) {
      // Period-stamped (classified) rows → match by label. Unclassified rows
      // (no slim row → vatReportingDate IS NULL on cache too) → match by
      // transactionDate so the user can still classify+confirm them.
      qb.andWhere(
        '(c.vatReportingDate IN (:...labels) OR (c.vatReportingDate IS NULL AND DATE(c.transactionDate) BETWEEN :startDate AND :endDate))',
        { labels: periodLabels, startDate, endDate },
      );
    } else {
      qb.andWhere('DATE(c.transactionDate) BETWEEN :startDate AND :endDate', { startDate, endDate });
    }

    if (businessNumber && businessNumber !== 'ALL_BILLS') {
      qb.andWhere('c.businessNumber = :businessNumber', { businessNumber });
    }

    qb.orderBy('c.transactionDate', 'DESC');

    const rows = await qb.getMany();

    return rows.map((r) => {
      // Same canonical formula used by expenses.service.ts:59,65 when an
      // expense is saved. Cache amounts are negative for expenses; the
      // expense formula expects a positive base, so use Math.abs.
      const absSum = Math.abs(Number(r.amount));
      const vatRate = this.sharedService.getVatRateByYear(new Date(r.transactionDate));
      const totalVatPayable =
        (absSum / (1 + vatRate)) * vatRate * (Number(r.vatPercent) / 100);
      const totalTaxPayable =
        (absSum - totalVatPayable) * (Number(r.taxPercent) / 100);

      return {
        id: r.id,
        externalTransactionId: r.externalTransactionId,
        userId: r.userId,
        paymentIdentifier: r.paymentIdentifier,
        sourceRecordId: r.sourceRecordId,
        billName: r.billName,
        businessNumber: r.businessNumber,
        name: r.merchantName,
        note2: r.note,
        billDate: r.transactionDate,
        payDate: r.paymentDate,
        sum: r.amount,
        currency: r.currency ?? 'ILS',
        category: r.category,
        subCategory: r.subCategory,
        isRecognized: r.isRecognized,
        vatPercent: r.vatPercent,
        taxPercent: r.taxPercent,
        totalVatPayable,
        totalTaxPayable,
        isEquipment: r.isEquipment,
        reductionPercent: r.reductionPercent,
        vatReportingDate: r.vatReportingDate,
        confirmed: false, // only unconfirmed rows reach here
      };
    });
  }


  async saveTransactionsToExpenses(
    transactionData: { id: number, file?: string | null }[],
    userId: string,
    actorUserId: string = userId,
  ): Promise<{ message: string }> {

    // Frontend sends cache row `id`. Resolve to full cache rows first,
    // then derive externalTransactionId for all slim state operations.
    const cacheIds = transactionData.map(td => td.id);

    let cacheRows = await this.cacheRepo.findBy({
      id: In(cacheIds),
      userId,
    });

    if (!cacheRows || cacheRows.length === 0) {
      throw new Error('No transactions found with the provided IDs.');
    }

    const excluded = await this.cacheRepo.createQueryBuilder('c')
      .where('c.userId = :userId', { userId }).andWhere('c.id IN (:...ids)', { ids: cacheIds })
      .andWhere(cashflowExcludedSql('c')).getCount();
    if (excluded > 0) throw new BadRequestException('לא ניתן לאשר חיובי בנק שהוחרגו מהתזרים');
    await this.catalogService.refreshPendingClassifications({ userId });
    cacheRows = await this.cacheRepo.findBy({ id: In(cacheIds), userId });
    if (cacheRows.some(row => row.privateOverride)) {
      throw new BadRequestException('לא ניתן לאשר תנועה שסומנה כפרטית כהוצאה עסקית');
    }

    // Load existing slim rows so we can use the period label already stamped
    // at classification time. Confirm-trans no longer (re)computes the period;
    // it only flips `confirmed = true`.
    const externalIds = cacheRows.map((r) => r.externalTransactionId);
    const slimRows = externalIds.length > 0
      ? await this.slimRepo.find({ where: { userId, externalTransactionId: In(externalIds) } })
      : [];
    const slimByExternalId = new Map(slimRows.map((s) => [s.externalTransactionId, s]));
    if (slimRows.some(s => s.isRejected || s.reviewDisposition)) {
      throw new BadRequestException('לא ניתן לאשר תנועה שנדחתה או סווגה לטיפול אחר; יש לשנות את מצב הטיפול תחילה');
    }

    // ── Build and save Expense entities ───────────────────────────────────────
    const expenses: Expense[] = [];
    let skippedTransactions = 0;

    for (const row of cacheRows) {
      const transactionFile = transactionData.find(td => td.id === row.id)?.file || '';

      const existingExpense = await this.expenseRepo.findOne({
        where: [
          { userId: row.userId, externalTransactionId: row.externalTransactionId },
          // Fallback for legacy Expenses created before externalTransactionId was linked.
          {
            userId: row.userId,
            date: row.transactionDate,
            supplier: row.merchantName,
            sum: Math.abs(Number(row.amount)),
          },
        ],
      });

      if (existingExpense) {
        // Backfill the link on legacy rows so future re-classifications can
        // sync this Expense via the externalTransactionId path.
        if (!existingExpense.externalTransactionId) {
          existingExpense.externalTransactionId = row.externalTransactionId;
          await this.expenseRepo.save(existingExpense);
        }
        skippedTransactions++;
        continue;
      }

      const slim = slimByExternalId.get(row.externalTransactionId);
      // Expense.sum is always in ILS. For non-ILS transactions the cache row
      // carries `ilsAmount` (stamped at sync via FxRateService). Fall back to
      // `amount` for ILS rows and for rows where FX resolution failed at
      // sync time — `currency` stays on the source for audit.
      const sumIls = row.ilsAmount != null
        ? Math.abs(Number(row.ilsAmount))
        : Math.abs(Number(row.amount));

      const isForeignCurrency = row.currency != null && row.currency.toUpperCase() !== 'ILS';

      const expense = new Expense();
      expense.supplier = row.merchantName;
      expense.supplierID = '';
      expense.category = row.category;
      expense.subCategory = row.subCategory;
      expense.subCategoryId = row.subCategoryId;
      expense.sum = sumIls;
      expense.taxPercentSnapshot = row.taxPercent;
      expense.vatPercentSnapshot = row.vatPercent;
      expense.date = row.transactionDate;
      expense.note = '';
      expense.file = transactionFile as string;
      expense.isEquipmentSnapshot = row.isEquipment;
      expense.userId = row.userId;
      expense.loadingDate = new Date();
      expense.expenseNumber = '';
      expense.transId = null;
      expense.externalTransactionId = row.externalTransactionId;
      // For non-ILS source rows, mirror the original currency + amount onto
      // the Expense so the expenses table can render "$X (₪Y)".
      expense.originalCurrency = isForeignCurrency ? row.currency!.toUpperCase() : null;
      expense.originalSum = isForeignCurrency ? Math.abs(Number(row.amount)) : null;
      expense.reductionPercentSnapshot = row.reductionPercent;
      expense.businessNumber = row.businessNumber;
      expense.vatReportingDate = (slim?.vatReportingDate ?? row.vatReportingDate ?? null) as any;
      expense.annualReportingYear = new Date(expense.date).getFullYear();
      expense.approvalStatus = ExpenseApprovalStatus.APPROVED;
      expense.approvedByUserId = actorUserId;
      expense.approvedAt = new Date();
      expense.source = RecordSource.OPEN_BANKING;
      // Snapshot the report scope (slim wins, then cache, default PNL).
      // pnlCategory is intentionally NOT set here — it stays NULL and is
      // resolved live from the subcategory (with an optional per-expense
      // override set later via the Edit dialog).
      expense.reportScope = slim?.reportScope ?? row.reportScope ?? ExpenseReportScope.PNL;

      const vatRate = this.sharedService.getVatRateByYear(new Date(expense.date));
      expense.totalVatPayable = (expense.sum / (1 + vatRate)) * vatRate * (expense.vatPercentSnapshot / 100);
      expense.totalTaxPayable = (expense.sum - expense.totalVatPayable) * (expense.taxPercentSnapshot / 100);

      const purchaseYear = new Date(expense.date).getFullYear();
      const purchaseMonth = new Date(expense.date).getMonth() + 1;
      if (expense.reductionPercentSnapshot) {
        const fullReductionYears = Math.ceil(100 / expense.reductionPercentSnapshot);
        const isPartialYear = purchaseMonth > 1 || new Date(expense.date).getDate() > 1;
        expense.reductionDone = purchaseYear + fullReductionYears + (isPartialYear ? 1 : 0) - 1;
      } else {
        expense.reductionDone = 0;
      }

      expenses.push(expense);
    }

    // ── Mark confirmed in slim_transactions ───────────────────────────────────
    // Period is already on the slim row (stamped at classification). Confirm
    // only flips `confirmed = true`. Rows without billId are skipped — a
    // valid slim row requires it.
    const slimUpserts = cacheRows
      .filter(r => r.billId != null && r.classificationType != null && r.category != null && r.subCategory != null)
      .map((r) => {
        const slim = slimByExternalId.get(r.externalTransactionId);
        return {
          userId: r.userId,
          externalTransactionId: r.externalTransactionId,
          billId: r.billId,
          classificationType: r.classificationType,
          category: r.category,
          subCategory: r.subCategory,
          vatPercent: r.vatPercent,
          taxPercent: r.taxPercent,
          reductionPercent: r.reductionPercent,
          isEquipment: r.isEquipment,
          isRecognized: r.isRecognized,
          reportScope: r.reportScope,
          businessNumber: r.businessNumber,
          confirmed: true,
          // Prefer the period label already on the slim row (set at classify).
          // Fall back to the cache row's stamp for any path that bypassed
          // classify (legacy / manual ingest).
          vatReportingDate: slim?.vatReportingDate ?? r.vatReportingDate ?? null,
        };
      });

    // Serialize confirmation with rejection; a stale browser must not approve
    // a transaction after another request rejected it.
    const savedExpenses = await this.slimRepo.manager.transaction(async manager => {
      const currentRows = externalIds.length ? await manager.getRepository(SlimTransaction).find({
        where: { userId, externalTransactionId: In(externalIds) },
        lock: { mode: 'pessimistic_write' },
      }) : [];
      if (currentRows.some(row => row.isRejected || row.reviewDisposition || row.isLocked)) {
        throw new BadRequestException('לא ניתן לאשר תנועה שנדחתה, סווגה לטיפול אחר או ננעלה');
      }
      const saved = expenses.length ? await manager.getRepository(Expense).save(expenses) : [];
      if (slimUpserts.length > 0) {
        await manager.getRepository(SlimTransaction)
          .createQueryBuilder()
          .insert()
          .into(SlimTransaction)
          .values(slimUpserts as SlimTransaction[])
          .orUpdate(['confirmed'], ['userId', 'externalTransactionId'])
          .updateEntity(false)
          .execute();
      }

      // Mirror confirmation onto the financial read model atomically.
      await manager.getRepository(FullTransactionCache).update(
        { id: In(cacheRows.map((r) => r.id)), userId },
        { confirmed: true },
      );
      return saved;
    });
    if (localResearchEnabled()) for (const row of cacheRows)
      recordClassificationWrite(undefined, userId, row.businessNumber, 'feedback.expense_confirmed', row.externalTransactionId,
        () => ({ transactionId: row.id, subCategoryId: row.subCategoryId }));
    for (const saved of savedExpenses) {
      await this.expenseService.createExpenseJournalEntry(saved);
    }

    const message = `Successfully converted ${expenses.length} transactions to expenses. ${skippedTransactions} transactions were skipped because they already exist as expenses.`;
    return { message };
  }

  async getDistinctMerchants(userId: string, billId?: number): Promise<string[]> {
    const qb = this.cacheRepo
      .createQueryBuilder('c')
      .select('DISTINCT TRIM(c.merchantName)', 'merchantName')
      .where('c.userId = :userId', { userId })
      .andWhere('c.merchantName IS NOT NULL')
      .andWhere("TRIM(c.merchantName) != ''");

    if (billId) {
      qb.andWhere('c.billId = :billId', { billId });
    }

    qb.andWhere('NOT (' + cashflowExcludedSql('c') + ')');
    qb.orderBy('merchantName', 'ASC');
    const rows = await qb.getRawMany<{ merchantName: string }>();
    return rows.map(r => r.merchantName);
  }

}
