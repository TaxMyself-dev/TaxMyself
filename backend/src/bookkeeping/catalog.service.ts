import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, FindOptionsWhere, In, IsNull, Like, Repository } from 'typeorm';
import { PendingCatalogFilter, reconcilePendingClassifications } from './pending-classification';
import { Category } from './category.entity';
import { SubCategory } from './sub-category.entity';
import { BookingAccount } from './account.entity';
import { AccountingSection } from './accounting-section.entity';
import { AccountCodeAllocatorService } from './account-code-allocator.service';
import { Expense } from 'src/expenses/expenses.entity';
import { User } from 'src/users/user.entity';
import { Business } from 'src/business/business.entity';
import {
  ApprovalStatus,
  BusinessFieldType,
  CategoryType,
  ExpenseApprovalStatus,
  ExpenseNecessity,
  ExpenseReportScope,
  FormPart,
  OwnerType,
  RecognitionType,
  SYSTEM_CHART_OWNER_KEY,
  VisibilityScope,
} from 'src/enum';

/** Form 6111 reference-card project (2026-08-11/13): a reference card's
 *  formPart determines which report bucket the activated operational card
 *  belongs to. Same mapping used by 2026-08-11_import-6111-reference-cards.js
 *  and the formPart backfill — kept in sync deliberately, not re-derived. */
const REPORT_SCOPE_BY_FORM_PART: Record<FormPart, ExpenseReportScope> = {
  [FormPart.A]: ExpenseReportScope.PNL,
  [FormPart.B]: ExpenseReportScope.ANNUAL,
  [FormPart.C]: ExpenseReportScope.TECHNICAL,
};

export interface CatalogContext {
  userId?: string | null;
  /** Single acting accountant — the WRITE-scope field consumed by
   *  buildScope(ACCOUNTANT). Reads should use accountantIds instead. */
  accountantId?: string | null;
  /** Phase 5.1: the client's accountants (ACTIVE delegations), in precedence
   *  order — each contributes an ACCOUNTANT_<id> chart to the read merge.
   *  Built by CatalogContextService.forUser; hand-rolled ctx literals that
   *  omit it simply see no ACCOUNTANT layer (pre-5.1 behavior). */
  accountantIds?: string[] | null;
  businessNumber?: string | null;
  /** Phase 3 Step 3 (revised model, 2026-08-17): the acting business's
   *  BusinessFieldType. NOT a chartOwnerKey/ownership dimension — ownership
   *  stays CLIENT/ACCOUNTANT/SYSTEM via chartOwnerKeysFor, unchanged.
   *  businessType is a separate VISIBILITY FILTER: every read that builds
   *  what a business sees (getMergedCategories/getMergedSubCategories/
   *  getMergedExpenseCatalog) applies this alongside the chartOwnerKey
   *  filter — a card is included only if BOTH its chartOwnerKey is in
   *  chartOwnerKeysFor(ctx) AND ctx.businessType is in the card's
   *  visibleBusinessTypes (booking_account SET column). Built by
   *  CatalogContextService.forUser from Business.businessField; hand-rolled
   *  ctx literals that omit it simply can't pass the visibility filter for
   *  any type-restricted card (see the filter's own null-handling). */
  businessType?: BusinessFieldType | null;
}

export interface ResolvedSubCategory {
  subCategory: SubCategory;
  account: BookingAccount | null;
  section: AccountingSection | null;
  code6111: string | null;
  vatPercent: number | null;
  taxPercent: number | null;
  isEquipment: boolean | null;
  reductionPercent: number | null;
  recognitionType: RecognitionType | null;
  /** Report routing — now the CARD's property (model change, 2026-07-14),
   *  not sub_category's. PNL when there is no account (private/unmapped),
   *  matching the entity column's own default. */
  reportScope: ExpenseReportScope;
}

/**
 * Write scope for a create/update: who the new row belongs to (D4). Built by
 * `buildScope` from a `CatalogContext` + the caller's declared `ownerType` —
 * the CRUD layer (ExpensesService today) always knows which scope a given
 * endpoint targets (admin default-catalog endpoints => SYSTEM, client
 * endpoints => CLIENT), it is never inferred from precedence.
 */
export interface CatalogScope {
  ownerType: OwnerType;
  chartOwnerKey: string;
  accountantId?: string | null;
  userId?: string | null;
  businessNumber?: string | null;
  visibilityScope?: VisibilityScope | null;
}

/** The full accounting law a booking_account carries (D1 revised). */
export interface AccountLaw {
  vatPercent: number;
  taxPercent: number;
  reductionPercent: number;
  isEquipment: boolean;
  recognitionType: RecognitionType;
}

export interface CreateSubCategoryInput {
  systemKey?: string;
  isPrivate?: boolean;
  /** Legacy percent-bearing path (old CreateUserSubCategoryDto shape) — resolves
   *  to a card via findOrCreateVariantAccount rather than living on the row. */
  law?: AccountLaw;
  /** Direct pointer, when the caller already resolved an account (e.g. future
   *  D11 accountant flow, or a SYSTEM seed row pointing at an ANNUAL/TECHNICAL
   *  card). Takes precedence over `law` when both are given. */
  accountId?: number | null;
  necessity?: ExpenseNecessity;
  createdByUserId?: string | null;
}

/**
 * Single resolution + CRUD point for the D1 four-table catalog model,
 * replacing the old default_/user_ four-table 5-level chain (Phase 2.3 read
 * side; Phase 2.4 the write side). CLIENT > ACCOUNTANT > SYSTEM precedence
 * by name throughout (D4).
 *
 * Phase 4.6: the `resolveAccountCode` transition adapter (string pair in /
 * code out, with a silent '60000' fallback) is GONE — every write path
 * resolves through resolveSubCategory/resolveByName and rejects unmappable
 * classifications instead of falling back.
 */
@Injectable()
export class CatalogService {
  constructor(
    @InjectRepository(Category) private readonly categoryRepo: Repository<Category>,
    @InjectRepository(SubCategory) private readonly subCategoryRepo: Repository<SubCategory>,
    @InjectRepository(BookingAccount) private readonly accountRepo: Repository<BookingAccount>,
    @InjectRepository(AccountingSection) private readonly sectionRepo: Repository<AccountingSection>,
    private readonly accountCodeAllocator: AccountCodeAllocatorService,
    // Phase 5.2 (D11): createAccountWithSubCategory writes two rows atomically.
    private readonly dataSource: DataSource,
    // Phase 5.4: pending-approvals queue counts the blocked expenses per row.
    @InjectRepository(Expense) private readonly expenseRepo: Repository<Expense>,
    // "כרטיסים" admin screen: resolve ACCOUNTANT/CLIENT owner display names.
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Business) private readonly businessRepo: Repository<Business>,
  ) {}

  /** Reuse this resolver with transaction-scoped repositories. */
  withManager(manager: EntityManager): CatalogService {
    return new CatalogService(manager.getRepository(Category), manager.getRepository(SubCategory),
      manager.getRepository(BookingAccount), manager.getRepository(AccountingSection),
      this.accountCodeAllocator, this.dataSource, manager.getRepository(Expense),
      manager.getRepository(User), manager.getRepository(Business));
  }

  async refreshPendingClassifications(filter: PendingCatalogFilter = {}): Promise<void> {
    await this.dataSource.transaction(manager =>
      reconcilePendingClassifications(manager, this.withManager(manager), filter));
  }

  private async persistSubCategory(sub: SubCategory): Promise<SubCategory> {
    const persist = async (manager: EntityManager) => {
      const saved = await manager.getRepository(SubCategory).save(sub);
      const catalog = this.withManager(manager);
      // A newly created pointer may have only a parent ID. Load the committed
      // pair inside this transaction rather than matching a sibling by name.
      const selected = saved.businessNumber && this.subCategoryRepo.manager === manager
        ? await catalog.resolveSubCategory(saved.id, { businessNumber: saved.businessNumber, userId: saved.userId })
        : undefined;
      await reconcilePendingClassifications(manager, catalog, {
        subCategoryName: saved.name,
        ...(saved.businessNumber ? { businessNumber: saved.businessNumber } : {}),
        ...(selected ? { selected, userId: saved.userId } : {}),
      });
      return saved;
    };
    // A scoped catalog must commit its variant, pointer and pending refresh together.
    const manager = this.subCategoryRepo.manager;
    return manager?.queryRunner?.isTransactionActive ? persist(manager) : this.dataSource.transaction(persist);
  }

  /**
   * Phase 3 Step 2 — the single source of truth for a read-precedence
   * chartOwnerKey array (D4: CLIENT > ACCOUNTANT > SYSTEM). Every caller that
   * needs "every chart visible to this business" — not just this service's
   * own read methods below — must build it here, so a future precedence
   * change (e.g. the planned business-type tier) only has one place to land.
   * Public since 2026-08-17 so callers outside this file (e.g.
   * ReportsService's ledger/P&L account joins) can reach it too.
   *
   * NOT for write-target scopes (see `buildScope`) and NOT for write
   * allow-lists (deliberately narrower lists like
   * `AccountantBookingAccountsController.ownedChartOwnerKeys`, which excludes
   * SYSTEM and other accountants' charts on purpose) — both have different
   * semantics and must stay separate from this read-merge precedence.
   */
  chartOwnerKeysFor(ctx: CatalogContext): string[] {
    // Precedence order — earlier entries win (D4: CLIENT > ACCOUNTANT > SYSTEM).
    const keys: string[] = [];
    if (ctx.businessNumber) keys.push(`CLIENT_${ctx.businessNumber}`);
    for (const agentId of ctx.accountantIds ?? []) keys.push(`ACCOUNTANT_${agentId}`);
    if (ctx.accountantId) keys.push(`ACCOUNTANT_${ctx.accountantId}`);
    keys.push(SYSTEM_CHART_OWNER_KEY);
    return [...new Set(keys)];
  }

  /**
   * Build the write-scope for a create/update targeting `ownerType`. Unlike
   * `chartOwnerKeysFor` (read precedence), this is never inferred — the
   * caller always knows which scope an endpoint targets.
   */
  buildScope(ownerType: OwnerType, ctx: CatalogContext): CatalogScope {
    if (ownerType === OwnerType.SYSTEM) {
      return { ownerType: OwnerType.SYSTEM, chartOwnerKey: SYSTEM_CHART_OWNER_KEY };
    }
    if (ownerType === OwnerType.CLIENT) {
      if (!ctx.businessNumber) {
        throw new BadRequestException('businessNumber is required for a CLIENT-scoped catalog write');
      }
      return {
        ownerType: OwnerType.CLIENT,
        chartOwnerKey: `CLIENT_${ctx.businessNumber}`,
        userId: ctx.userId ?? null,
        businessNumber: ctx.businessNumber,
        visibilityScope: null,
      };
    }
    // ACCOUNTANT
    if (!ctx.accountantId) {
      throw new BadRequestException('accountantId is required for an ACCOUNTANT-scoped catalog write');
    }
    return {
      ownerType: OwnerType.ACCOUNTANT,
      chartOwnerKey: `ACCOUNTANT_${ctx.accountantId}`,
      accountantId: ctx.accountantId,
      visibilityScope: VisibilityScope.ALL_ACCOUNTANT_CLIENTS,
    };
  }

  /**
   * Phase 3 Step 3 (2026-08-17, revised model) — business-type VISIBILITY
   * filter, independent of the chartOwnerKey ownership filter (D4). A
   * sub_category with no linked account (isPrivate, or
   * MISSING_ACCOUNTING_MAPPING) has no card to check and is always visible —
   * the filter is a property of the CARD, not the sub_category itself.
   * `businessType` absent on ctx (e.g. an admin/no-specific-business
   * context) skips the filter entirely — never silently hide everything for
   * a context that doesn't know its business type; only a *present* type
   * that the card's `visibleBusinessTypes` doesn't list excludes it. Empty
   * `visibleBusinessTypes` on the card excludes it from every business type.
   */
  private isVisibleToBusinessType(
    account: BookingAccount | null | undefined,
    businessType: BusinessFieldType | null | undefined,
  ): boolean {
    if (!account || !businessType) return true;
    return account.visibleBusinessTypes?.includes(businessType) ?? false;
  }

  /**
   * Effective active chart for one business context. Account identity is its
   * code, so a higher-precedence CLIENT/ACCOUNTANT row overrides the same code
   * from a lower layer. Business-type visibility is applied after the scoped
   * read and before the precedence merge.
   */
  async getEffectiveAccounts(ctx: CatalogContext): Promise<BookingAccount[]> {
    const chartOwnerKeys = this.chartOwnerKeysFor(ctx);
    const rows = await this.accountRepo.find({
      where: { chartOwnerKey: In(chartOwnerKeys), isActive: true },
      relations: ['section'],
    });
    const rank = new Map(chartOwnerKeys.map((key, index) => [key, index]));
    const byCode = new Map<string, BookingAccount>();

    for (const row of rows.filter((account) => this.isVisibleToBusinessType(account, ctx.businessType))) {
      const existing = byCode.get(row.code);
      if (!existing || (rank.get(row.chartOwnerKey) ?? Infinity) < (rank.get(existing.chartOwnerKey) ?? Infinity)) {
        byCode.set(row.code, row);
      }
    }

    return [...byCode.values()].sort((a, b) =>
      a.code.localeCompare(b.code, undefined, { numeric: true }),
    );
  }

  /**
   * Merged category list for a business context, CLIENT > ACCOUNTANT > SYSTEM
   * by name (D4). A `Category` carries no `booking_account` of its own (D1
   * revised: only `sub_category` points at a card) — its business-type
   * visibility is DERIVED, not stored: a category is included only if it has
   * at least one sub-category that itself passes the Step 3 visibility
   * filter (isVisibleToBusinessType, same rule getMergedSubCategories uses).
   * Deliberately no `visibleBusinessTypes` column on `Category` — a second
   * stored copy of what the sub-category/account SET already encodes would
   * be exactly the kind of dual-source-of-truth drift this project has been
   * burned by before (code6111/seeder). `ctx.businessType` absent skips the
   * filter entirely (graceful degrade, matches every other Step 3 site) —
   * only ever narrows when a type is actually known.
   *
   * Bounded query cost regardless of category count: the merged-category
   * query (unchanged) + ONE additional sub_category query keyed by
   * `categoryId IN (...)` across every candidate category at once — never
   * one query per category.
   */
  async getMergedCategories(ctx: CatalogContext, type?: CategoryType): Promise<Category[]> {
    const chartOwnerKeys = this.chartOwnerKeysFor(ctx);
    const rows = await this.categoryRepo.find({
      where: { chartOwnerKey: In(chartOwnerKeys), isActive: true, ...(type ? { type } : {}) },
    });
    const categories = this.mergeByName(rows, chartOwnerKeys, (c) => c.name);
    if (!ctx.businessType || categories.length === 0) return categories;

    const categoryIds = rows.map((c) => c.id);
    const subRows = await this.subCategoryRepo.find({
      where: { chartOwnerKey: In(chartOwnerKeys), categoryId: In(categoryIds), isActive: true },
      relations: ['account'],
    });
    const categoryIdsWithVisibleChild = new Set(
      subRows.filter((s) => this.isVisibleToBusinessType(s.account, ctx.businessType)).map((s) => s.categoryId),
    );
    const namesWithVisibleChild = new Set(rows.filter(c => categoryIdsWithVisibleChild.has(c.id)).map(c => c.name));
    return categories.filter(c => namesWithVisibleChild.has(c.name));
  }

  async getMergedSubCategories(ctx: CatalogContext, categoryId: number): Promise<SubCategory[]> {
    const chartOwnerKeys = this.chartOwnerKeysFor(ctx);
    const parent = await this.categoryRepo.findOne({ where: { id: categoryId } });
    if (!parent || !chartOwnerKeys.includes(parent.chartOwnerKey)) return [];
    const parents = await this.categoryRepo.find({ where: {
      chartOwnerKey: In(chartOwnerKeys), name: parent.name, type: parent.type, isActive: true,
    } });
    const rows = await this.subCategoryRepo.find({
      where: { chartOwnerKey: In(chartOwnerKeys), categoryId: In(parents.map(p => p.id)), isActive: true },
      relations: ['account', 'account.section', 'category'],
    });
    if (!rows.some(row => row.systemKey === 'DIRECT_CARD_BANK_PAYMENT')) {
      const protectedSub = await this.subCategoryRepo.findOne({
        where: { systemKey: 'DIRECT_CARD_BANK_PAYMENT', ownerType: OwnerType.SYSTEM, isActive: true },
        relations: ['account', 'category'],
      });
      if (protectedSub) {
        const parent = await this.categoryRepo.findOne({ where: { id: categoryId } });
        if (parent?.name === protectedSub.category?.name && parent.type === protectedSub.category.type) rows.push(protectedSub);
      }
    }
    const visible = rows.filter((s) => this.isVisibleToBusinessType(s.account, ctx.businessType));
    const protectedRows = visible.filter(s => s.systemKey === 'DIRECT_CARD_BANK_PAYMENT');
    const protectedNames = new Set(protectedRows.map(s => s.name));
    return [...this.mergeByName(visible, chartOwnerKeys, s => s.name).filter(s => !protectedNames.has(s.name)), ...protectedRows];
  }

  /**
   * Merged (CLIENT > ACCOUNTANT > SYSTEM) list of every active EXPENSE
   * sub-category for a business context, across ALL categories at once —
   * unlike getMergedSubCategories, not scoped to one categoryId. Feeds the
   * OCR extraction catalog (documents.service.ts buildExtractionCatalog):
   * the allowed-category hint sent to Claude and the review dialog's
   * dropdown list.
   */
  async getMergedExpenseCatalog(ctx: CatalogContext): Promise<SubCategory[]> {
    return this.getMergedTransactionCatalog(ctx, CategoryType.EXPENSE);
  }

  async getMergedIncomeCatalog(ctx: CatalogContext): Promise<SubCategory[]> {
    return this.getMergedTransactionCatalog(ctx, CategoryType.INCOME);
  }

  private async getMergedTransactionCatalog(ctx: CatalogContext, type: CategoryType): Promise<SubCategory[]> {
    const chartOwnerKeys = this.chartOwnerKeysFor(ctx);
    const categories = await this.categoryRepo.find({
      where: { chartOwnerKey: In(chartOwnerKeys), isActive: true, type },
    });
    const categoryIds = [...new Set(categories.map((c) => c.id))];
    if (categoryIds.length === 0) return [];
    const rows = await this.subCategoryRepo.find({
      where: { chartOwnerKey: In(chartOwnerKeys), categoryId: In(categoryIds), isActive: true },
      // account.section joins the card's חתך so consumers (review-screen
      // resolution preview, professional card picker — Phase 6.1) can
      // group/display by section without a second query.
      relations: ['account', 'account.section', 'category'],
    });
    const visible = rows.filter((s) => this.isVisibleToBusinessType(s.account, ctx.businessType));
    const protectedRows = visible.filter(s => s.systemKey === 'DIRECT_CARD_BANK_PAYMENT');
    const protectedNames = new Set(protectedRows.map(s => s.name));
    return [...this.mergeByName(visible, chartOwnerKeys, s => JSON.stringify([s.category?.name, s.name])).filter(s => !protectedNames.has(s.name)), ...protectedRows];
  }

  /** All active rows for one chartOwnerKey (admin/user "list everything I own"
   *  endpoints — getAllDefaultSubCategories / getAllUserSubCategories). */
  async findCategoriesByChartOwnerKey(chartOwnerKey: string): Promise<Category[]> {
    return this.categoryRepo.find({ where: { chartOwnerKey, isActive: true }, order: { name: 'ASC' } });
  }

  async findSubCategoriesByChartOwnerKey(chartOwnerKey: string): Promise<SubCategory[]> {
    return this.subCategoryRepo.find({
      where: { chartOwnerKey, isActive: true },
      // account.section rides along for the admin catalog screen's card
      // columns (Phase 6.2c — accountName/sectionName in the legacy shape).
      relations: ['account', 'account.section', 'category'],
      order: { name: 'ASC' },
    });
  }

  async findCategoryInScope(id: number, chartOwnerKey: string): Promise<Category | null> {
    return this.categoryRepo.findOne({ where: { id, chartOwnerKey, isActive: true } });
  }

  async findSubCategoryInScope(id: number, chartOwnerKey: string): Promise<SubCategory | null> {
    return this.subCategoryRepo.findOne({
      where: { id, chartOwnerKey, isActive: true },
      relations: ['account', 'category'],
    });
  }

  /** Unmerged, single-chartOwnerKey lookup — used for "does the CALLER's own
   *  row with this name already exist" checks (addUserCategory / the
   *  sub-category duplicate check), which historically only ever checked the
   *  caller's own table, never the SYSTEM defaults (a CLIENT row with the
   *  same name as a SYSTEM row is a valid override, not a duplicate — D4). */
  async findCategoryInSingleScope(chartOwnerKey: string, name: string, type?: CategoryType): Promise<Category | null> {
    return this.categoryRepo.findOne({
      where: { chartOwnerKey, name: name?.trim(), isActive: true, ...(type ? { type } : {}) },
    });
  }

  async findSubCategoryInSingleScope(chartOwnerKey: string, categoryId: number, name: string): Promise<SubCategory | null> {
    return this.subCategoryRepo.findOne({
      where: { chartOwnerKey, categoryId, name: name?.trim(), isActive: true },
    });
  }

  /** Name lookup honoring D4 precedence (used to translate the legacy
   *  categoryName-string DTOs into a categoryId). */
  async findCategoryByNameInScope(ctx: CatalogContext, name: string, type?: CategoryType): Promise<Category | null> {
    const trimmed = name?.trim();
    if (!trimmed) return null;
    const chartOwnerKeys = this.chartOwnerKeysFor(ctx);
    const rows = await this.categoryRepo.find({
      where: { chartOwnerKey: In(chartOwnerKeys), name: trimmed, isActive: true, ...(type ? { type } : {}) },
    });
    return this.pickByPrecedence(rows, chartOwnerKeys);
  }

  /** Same precedence for a sub_category by (categoryId, name). */
  async findSubCategoryByNameInScope(ctx: CatalogContext, categoryId: number, name: string): Promise<SubCategory | null> {
    const trimmed = name?.trim();
    if (!trimmed) return null;
    return (await this.getMergedSubCategories(ctx, categoryId)).find(s => s.name === trimmed) ?? null;
  }

  /** The SYSTEM sub_category of this name, if any — the "canonical same-named
   *  card" a variant diverges from (used to inherit sectionId/code6111). */
  private async findSystemSubCategoryByName(name: string): Promise<SubCategory | null> {
    const trimmed = name?.trim();
    if (!trimmed) return null;
    return this.subCategoryRepo.findOne({
      where: { chartOwnerKey: SYSTEM_CHART_OWNER_KEY, name: trimmed, isActive: true },
      relations: ['account'],
    });
  }

  /** Given rows spanning multiple chartOwnerKeys, keep one row per distinct
   *  name — the highest-precedence chartOwnerKey wins (D4's name-keyed
   *  override, same semantics as today's getCategories/getSubCategories merge). */
  private mergeByName<T extends { chartOwnerKey: string }>(
    rows: T[],
    precedenceOrder: string[],
    nameOf: (row: T) => string,
  ): T[] {
    const rank = new Map(precedenceOrder.map((key, i) => [key, i]));
    const byName = new Map<string, T>();
    for (const row of rows) {
      const name = nameOf(row);
      const existing = byName.get(name);
      if (!existing || (rank.get(row.chartOwnerKey) ?? Infinity) < (rank.get(existing.chartOwnerKey) ?? Infinity)) {
        byName.set(name, row);
      }
    }
    return [...byName.values()];
  }

  private pickByPrecedence<T extends { chartOwnerKey: string }>(rows: T[], precedenceOrder: string[]): T | null {
    for (const key of precedenceOrder) {
      const match = rows.find((r) => r.chartOwnerKey === key);
      if (match) return match;
    }
    return null;
  }

  /** subCategoryId -> account -> the FULL accounting law (D1/D3 revised) —
   *  consumed by Phase 4's snapshot/journal write paths.
   *
   *  When `ctx` is provided the row's chartOwnerKey must be visible to that
   *  context (CLIENT_{biz} / ACCOUNTANT_{id} / SYSTEM) — without this check,
   *  any authenticated caller could classify onto another tenant's private
   *  sub_category by guessing ids. Out-of-scope ids 404 exactly like missing
   *  ones so existence is not leaked. */
  async resolveSubCategory(subCategoryId: number, ctx?: CatalogContext): Promise<ResolvedSubCategory> {
    const subCategory = await this.subCategoryRepo.findOne({
      where: { id: subCategoryId },
      relations: ['account', 'account.section', 'category'],
    });
    if (!subCategory || (ctx && !this.chartOwnerKeysFor(ctx).includes(subCategory.chartOwnerKey))) {
      throw new NotFoundException(`Sub-category ${subCategoryId} not found`);
    }
    return this.toResolved(subCategory);
  }

  private toResolved(subCategory: SubCategory): ResolvedSubCategory {
    const account = subCategory.account ?? null;
    return {
      subCategory,
      account,
      section: account?.section ?? null,
      code6111: account?.code6111 ?? null,
      vatPercent: account?.vatPercent ?? null,
      taxPercent: account?.taxPercent ?? null,
      isEquipment: account?.isEquipment ?? null,
      reductionPercent: account?.reductionPercent ?? null,
      recognitionType: account?.recognitionType ?? null,
      reportScope: account?.reportScope ?? ExpenseReportScope.PNL,
    };
  }

  /**
   * Name-based resolution (categoryName, subCategoryName) -> full law, honoring
   * D4 precedence. Used by ExpensesService's legacy-DTO resolvers
   * (getSubCategoryIsEquipment/getSubCategoryReportScope) which only have
   * strings to go on until Phase 4 moves expense creation to subCategoryId.
   * Returns null when unresolved (private, or no matching row) so callers
   * can tell "unknown" apart from "known but zero".
   */
  async resolveByName(
    categoryName: string,
    subCategoryName: string,
    ctx: CatalogContext,
    type?: CategoryType,
  ): Promise<ResolvedSubCategory | null> {
    const category = categoryName?.trim();
    const subCategory = subCategoryName?.trim();
    if (!category || !subCategory) return null;

    const categoryRow = await this.findCategoryByNameInScope(ctx, category, type);
    if (!categoryRow) return null;

    const subCategoryRow = await this.findSubCategoryByNameInScope(ctx, categoryRow.id, subCategory);
    if (!subCategoryRow) return null;
    return this.toResolved(subCategoryRow);
  }

  // ==========================================================================
  // Write side (Phase 2.4) — CRUD backing ExpensesService's ported endpoints.
  // ==========================================================================

  async findOrCreateCategory(
    scope: CatalogScope,
    name: string,
    type: CategoryType,
    createdByUserId?: string | null,
  ): Promise<Category> {
    const trimmed = name?.trim();
    if (!trimmed) throw new BadRequestException('categoryName is required');

    const existing = await this.categoryRepo.findOne({
      where: { chartOwnerKey: scope.chartOwnerKey, name: trimmed, type, isActive: true },
    });
    if (existing) return existing;

    return this.categoryRepo.save(
      this.categoryRepo.create({
        name: trimmed,
        type,
        ownerType: scope.ownerType,
        chartOwnerKey: scope.chartOwnerKey,
        accountantId: scope.accountantId ?? null,
        userId: scope.userId ?? null,
        businessNumber: scope.businessNumber ?? null,
        visibilityScope: scope.visibilityScope ?? null,
        isDefault: scope.ownerType === OwnerType.SYSTEM,
        createdByUserId: createdByUserId ?? null,
      }),
    );
  }

  /**
   * Find-or-create a booking_account carrying exactly `law` in `scope`
   * (D1: "a different percentage combination = a different card").
   *
   * Section resolution (corrected 2026-07-12 review — same rule the Phase
   * 2.2 migration used for percent-variant rows): a created variant NEVER
   * gets a null sectionId — that would silently drop the expense from the
   * P&L. Resolution order: (1) `baseAccount.sectionId` — the canonical
   * same-named card this variant diverges from; (2) a SYSTEM section whose
   * name matches `categoryName`, if resolvable; (3) refuse (return null) —
   * the caller must land the sub_category as MISSING_ACCOUNTING_MAPPING
   * instead of creating a sectionless card.
   */
  async findOrCreateVariantAccount(
    scope: CatalogScope,
    law: AccountLaw,
    nameHint: string,
    baseAccount?: BookingAccount | null,
    categoryName?: string | null,
    preserveMapping = false,
  ): Promise<BookingAccount | null> {
    const existing = await this.accountRepo.findOne({
      where: {
        chartOwnerKey: scope.chartOwnerKey,
        isActive: true,
        ...(preserveMapping && baseAccount ? {
          type: baseAccount.type, sectionId: baseAccount.sectionId,
          code6111: baseAccount.code6111 ?? IsNull(), reportScope: baseAccount.reportScope,
          name: `${nameHint} — מוכר ${law.taxPercent}%/${law.vatPercent}%`,
        } : {}),
        vatPercent: law.vatPercent,
        taxPercent: law.taxPercent,
        reductionPercent: law.reductionPercent,
        isEquipment: law.isEquipment,
        recognitionType: law.recognitionType,
      },
    });
    if (existing) return existing;

    const sectionId = await this.resolveVariantSectionId(baseAccount, categoryName);
    if (sectionId === null) return null;

    const allocation = { ownerType: scope.ownerType, type: 'expense' as const, chartOwnerKey: scope.chartOwnerKey };
    const code = preserveMapping
      ? await this.accountCodeAllocator.getNextAccountCode(allocation, this.accountRepo.manager)
      : await this.accountCodeAllocator.getNextAccountCode(allocation);

    const lawSummary = `מוכר ${law.taxPercent}%/${law.vatPercent}%`;
    return this.accountRepo.save(
      this.accountRepo.create({
        code,
        name: `${nameHint} — ${lawSummary}`,
        type: 'expense',
        sectionId,
        code6111: baseAccount?.code6111 ?? null,
        vatPercent: law.vatPercent,
        taxPercent: law.taxPercent,
        reductionPercent: law.reductionPercent,
        isEquipment: law.isEquipment,
        recognitionType: law.recognitionType,
        reportScope: baseAccount?.reportScope ?? ExpenseReportScope.PNL,
        ownerType: scope.ownerType,
        chartOwnerKey: scope.chartOwnerKey,
        accountantId: scope.accountantId ?? null,
        userId: scope.userId ?? null,
        businessNumber: scope.businessNumber ?? null,
        visibilityScope: scope.visibilityScope ?? null,
        isActive: true,
      }),
    );
  }

  private async resolveVariantSectionId(
    baseAccount?: BookingAccount | null,
    categoryName?: string | null,
  ): Promise<number | null> {
    if (baseAccount?.sectionId) return baseAccount.sectionId;
    const trimmed = categoryName?.trim();
    if (trimmed) {
      const section = await this.sectionRepo.findOne({
        where: { chartOwnerKey: SYSTEM_CHART_OWNER_KEY, name: trimmed, isActive: true },
      });
      if (section) return section.id;
    }
    return null;
  }

  /**
   * Create a thin sub_category in `scope` under `category`. When `input.law`
   * is given (the legacy percent-bearing DTO path) and no explicit
   * `accountId`, resolves/creates the matching card via
   * findOrCreateVariantAccount, using the SYSTEM sub_category of the same
   * name (if any) as the base card for section/6111 inheritance. Falls back
   * to MISSING_ACCOUNTING_MAPPING (not an error) when no card can be
   * resolved without inventing a section.
   *
   * ANNUAL rows are no longer a special case here (model change,
   * 2026-07-14) — they're a normal `accountId` pointer whose target card
   * happens to carry `reportScope=ANNUAL`; only PRIVATE rows (D5) never
   * carry an account.
   */
  async createSubCategory(scope: CatalogScope, category: Category, name: string, input: CreateSubCategoryInput): Promise<SubCategory> {
    const trimmed = name?.trim();
    if (!trimmed) throw new BadRequestException('subCategoryName is required');
    if (trimmed === 'כרטיס דיירקט' && (scope.ownerType !== OwnerType.SYSTEM || input.systemKey !== 'DIRECT_CARD_BANK_PAYMENT')) {
      throw new BadRequestException('כרטיס דיירקט הוא סיווג מערכת קבוע');
    }

    let accountId: number | null = input.accountId ?? null;
    let approvalStatus = ApprovalStatus.APPROVED;

    if (input.isPrivate) {
      // PRIVATE rows never carry an account (D5) — accountId stays whatever
      // was passed (normally null) and this is APPROVED, not
      // MISSING_ACCOUNTING_MAPPING.
    } else if (accountId == null && input.law) {
      const baseAccount = await this.findSystemSubCategoryByName(trimmed).then((s) => s?.account ?? null);
      const account = await this.findOrCreateVariantAccount(scope, input.law, trimmed, baseAccount, category.name);
      if (account) {
        accountId = account.id;
      } else {
        approvalStatus = ApprovalStatus.MISSING_ACCOUNTING_MAPPING;
      }
    } else if (accountId == null) {
      approvalStatus = ApprovalStatus.MISSING_ACCOUNTING_MAPPING;
    }

    return this.persistSubCategory(
      this.subCategoryRepo.create({
        categoryId: category.id,
        systemKey: input.systemKey ?? null,
        name: trimmed,
        isPrivate: input.isPrivate ?? false,
        accountId: input.isPrivate ? null : accountId,
        necessity: input.necessity ?? ExpenseNecessity.IMPORTANT,
        ownerType: scope.ownerType,
        chartOwnerKey: scope.chartOwnerKey,
        accountantId: scope.accountantId ?? null,
        userId: scope.userId ?? null,
        businessNumber: scope.businessNumber ?? null,
        visibilityScope: scope.visibilityScope ?? null,
        approvalStatus,
        isDefault: scope.ownerType === OwnerType.SYSTEM,
        createdByUserId: input.createdByUserId ?? null,
      }),
    );
  }

  /**
   * Re-resolve/create the variant card for a sub_category's new law and
   * repoint accountId — never mutates the old card in place (D10: "percents
   * are never edited in place — they belong to the card").
   */
  async updateSubCategoryLaw(sub: SubCategory, scope: CatalogScope, law: AccountLaw): Promise<SubCategory> {
    if (sub.systemKey) throw new BadRequestException('לא ניתן לשנות תת־קטגוריית מערכת קבועה');
    const baseAccount = sub.account ?? (await this.findSystemSubCategoryByName(sub.name).then((s) => s?.account ?? null));
    const category = sub.category ?? (await this.categoryRepo.findOne({ where: { id: sub.categoryId } }));
    const account = await this.findOrCreateVariantAccount(scope, law, sub.name, baseAccount, category?.name ?? null);
    sub.accountId = account?.id ?? null;
    sub.account = account;
    sub.approvalStatus = account ? ApprovalStatus.APPROVED : ApprovalStatus.MISSING_ACCOUNTING_MAPPING;
    return this.persistSubCategory(sub);
  }

  /** Soft delete — a hard delete of a SYSTEM category could orphan CLIENT
   *  sub_categories pointing at it by categoryId (D4 merge reads by name,
   *  but categoryId FKs on sub_category are real). */
  async deleteCategory(category: Category): Promise<void> {
    if (await this.subCategoryRepo.count({ where: { categoryId: category.id, systemKey: 'DIRECT_CARD_BANK_PAYMENT' } })) {
      throw new BadRequestException('הקטגוריה מכילה תת־קטגוריית מערכת קבועה');
    }
    category.isActive = false;
    await this.categoryRepo.save(category);
  }

  async deleteSubCategory(sub: SubCategory): Promise<void> {
    if (sub.systemKey) throw new BadRequestException('לא ניתן לשנות תת־קטגוריית מערכת קבועה');
    sub.isActive = false;
    await this.subCategoryRepo.save(sub);
  }

  async findCategoryById(id: number): Promise<Category | null> {
    return this.categoryRepo.findOne({ where: { id } });
  }

  /** Look up an existing chart account by its exact code (seeder use — the
   *  flat catalog seed points sub_category rows at already-known SYSTEM
   *  chart codes, never through the variant-law resolution path). */
  async findAccountByCode(chartOwnerKey: string, code: string): Promise<BookingAccount | null> {
    return this.accountRepo.findOne({ where: { chartOwnerKey, code } });
  }

  /** Unscoped lookup by id — for admin flows (the "כרטיסים" card-picker
   *  repoint on the default-sub-category screen) that already gate the
   *  caller at the controller level rather than via a CatalogContext. */
  async getAccountById(id: number): Promise<BookingAccount | null> {
    return this.accountRepo.findOne({ where: { id, isActive: true } });
  }

  /** Active sections across the given charts — feeds the D11 add-account
   *  form's section picker (Phase 6.2; a card is never sectionless). */
  async getSections(chartOwnerKeys: string[]): Promise<AccountingSection[]> {
    return this.sectionRepo.find({
      where: { chartOwnerKey: In(chartOwnerKeys), isActive: true },
      order: { displayOrder: 'ASC', code: 'ASC' },
    });
  }

  private systemExpenseBlockCodes(
    sections: Pick<AccountingSection, 'code'>[],
    accounts: Pick<BookingAccount, 'code'>[],
  ): number[] {
    return [...sections, ...accounts]
      .map((row) => Number(row.code))
      .filter((code) => Number.isInteger(code) && code >= 60000 && code <= 69999)
      .map((code) => Math.floor(code / 100) * 100);
  }

  /** Suggested SYSTEM expense block anchor; the editable preview is not a reservation. */
  async previewNextSystemExpenseSectionCode(): Promise<string> {
    const [sections, accounts] = await Promise.all([
      this.sectionRepo.find({ where: { chartOwnerKey: SYSTEM_CHART_OWNER_KEY }, select: ['code'] }),
      this.accountRepo.find({ where: { chartOwnerKey: SYSTEM_CHART_OWNER_KEY }, select: ['code'] }),
    ]);
    const occupied = new Set(this.systemExpenseBlockCodes(sections, accounts));
    const highest = Math.max(59900, ...occupied);
    for (let code = highest + 100; code <= 69900; code += 100) {
      if (!occupied.has(code)) return String(code);
    }
    for (let code = 60000; code <= Math.min(highest, 69900); code += 100) {
      if (!occupied.has(code)) return String(code);
    }
    throw new BadRequestException('No SYSTEM expense section codes remain');
  }

  /** Sections own 100-code blocks: an existing card reserves its block even if inactive. */
  async createSystemExpenseSection(nameInput: string, code: string): Promise<AccountingSection> {
    const name = nameInput?.trim();
    if (!name) throw new BadRequestException('Section name is required');
    if (!/^6\d{2}00$/.test(code)) {
      throw new BadRequestException('Section code must be a SYSTEM expense block anchor (60000-69900)');
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        const sectionRepo = manager.getRepository(AccountingSection);
        const accountRepo = manager.getRepository(BookingAccount);
        // Serialize section creation on the stable seed row. The UNIQUE
        // constraint remains the final guard if a database has no seed yet.
        await sectionRepo.findOne({
          where: { chartOwnerKey: SYSTEM_CHART_OWNER_KEY, code: '40000' },
          lock: { mode: 'pessimistic_write' },
        });
        const [sections, accounts] = await Promise.all([
          sectionRepo.find({ where: { chartOwnerKey: SYSTEM_CHART_OWNER_KEY } }),
          accountRepo.find({ where: { chartOwnerKey: SYSTEM_CHART_OWNER_KEY }, select: ['code'] }),
        ]);
        if (this.systemExpenseBlockCodes(sections, accounts).includes(Number(code))) {
          throw new ConflictException(`Section code block ${code} is already in use`);
        }
        return sectionRepo.save(sectionRepo.create({
          name,
          code,
          ownerType: OwnerType.SYSTEM,
          chartOwnerKey: SYSTEM_CHART_OWNER_KEY,
          displayOrder: Math.max(0, ...sections.map((section) => section.displayOrder ?? 0)) + 1,
          isActive: true,
        }));
      });
    } catch (error) {
      if ((error as any)?.driverError?.code === 'ER_DUP_ENTRY' || (error as any)?.code === 'ER_DUP_ENTRY') {
        throw new ConflictException(`Section code ${code} is already in use`);
      }
      throw error;
    }
  }

  /** Read-only preview for the admin add-card dialog. Creation recalculates
   * the value under a section-row lock, so this preview is never trusted as
   * the authoritative code. */
  async previewNextSystemAccountCode(sectionId: number, type: 'expense' | 'income' = 'expense'): Promise<string> {
    const section = await this.sectionRepo.findOne({
      where: { id: sectionId, isActive: true, chartOwnerKey: SYSTEM_CHART_OWNER_KEY },
    });
    if (!section) {
      throw new NotFoundException(`Accounting section ${sectionId} not found`);
    }
    return this.accountCodeAllocator.getNextSystemAccountCodeForSection({
      sectionId: section.id,
      sectionCode: section.code,
      type,
    });
  }

  /** Persist non-law field changes (necessity/reportScope/...) without
   *  touching accountId — callers that only need updateSubCategoryLaw's
   *  card-repointing skip this and call that instead. */
  async saveSubCategory(sub: SubCategory): Promise<SubCategory> {
    if (sub.systemKey) throw new BadRequestException('לא ניתן לשנות תת־קטגוריית מערכת קבועה');
    return this.persistSubCategory(sub);
  }

  async saveCategory(category: Category): Promise<Category> {
    return this.categoryRepo.save(category);
  }

  // ==========================================================================
  // Phase 5.2 — D11 accountant "add account" flow.
  // ==========================================================================

  /**
   * D11: create a booking_account carrying the FULL accounting law and (unless
   * `technicalOnly`) a same-named thin sub_category pointing at it — two rows,
   * one transaction. The caller builds `scope` (ACCOUNTANT for "all my
   * clients", CLIENT + accountantId=creator + SPECIFIC_CLIENT for "current
   * client only") and has already role-gated the actor.
   *
   * Code: manual codes are accepted when unique within the chartOwnerKey
   * (D2 — out-of-range codes like a 90000-series technical card are
   * tolerated); otherwise the next code in the owner's range is allocated
   * (jumps of 10).
   */
  async createAccountWithSubCategory(input: {
    scope: CatalogScope;
    name: string;
    code?: string | null;
    type: 'expense' | 'income';
    sectionId: number;
    code6111?: string | null;
    law: AccountLaw;
    technicalOnly?: boolean;
    categoryName?: string | null;
    createdByUserId?: string | null;
    /** Which report this card feeds — defaults to PNL (the only value the
     *  existing D11 accountant/admin add-account flow ever needed). The
     *  Form 6111 reference-card activation flow (activateReferenceCard)
     *  passes the reference row's formPart-derived value instead, since a
     *  card activated from a B/C reference line must not default to PNL. */
    reportScope?: ExpenseReportScope;
    /** Phase 3 Step 3 (revised model): visibility filter, required —
     *  callers (DTOs) enforce non-empty; see BookingAccount.visibleBusinessTypes. */
    visibleBusinessTypes: BusinessFieldType[];
  }): Promise<{ account: BookingAccount; subCategory: SubCategory | null }> {
    const { scope } = input;
    const name = input.name?.trim();
    if (!name) throw new BadRequestException('name is required');
    const categoryName = input.categoryName?.trim();
    if (!input.technicalOnly && !categoryName) {
      throw new BadRequestException('categoryName is required unless technicalOnly (the paired sub_category needs a parent category)');
    }

    return this.dataSource.transaction(async (m) => {
      const sectionRepo = m.getRepository(AccountingSection);
      const accountRepo = m.getRepository(BookingAccount);
      const categoryRepo = m.getRepository(Category);
      const subCategoryRepo = m.getRepository(SubCategory);

      // Section must exist and be visible to the target scope. No sectionless
      // cards — a D11 technical card still carries a section so it appears in
      // the manual-entry dropdown (sectionId NULL is excluded there) and
      // rolls up in the P&L if posted.
      const shouldAllocateBySystemSection =
        scope.ownerType === OwnerType.SYSTEM && !input.code?.trim();
      const section = await sectionRepo.findOne({
        where: { id: input.sectionId, isActive: true, chartOwnerKey: In([SYSTEM_CHART_OWNER_KEY, scope.chartOwnerKey]) },
        ...(shouldAllocateBySystemSection ? { lock: { mode: 'pessimistic_write' as const } } : {}),
      });
      if (!section) {
        throw new NotFoundException(`Accounting section ${input.sectionId} not found`);
      }

      let code = input.code?.trim() || null;
      if (code) {
        const collision = await accountRepo.findOne({ where: { chartOwnerKey: scope.chartOwnerKey, code } });
        if (collision) {
          throw new ConflictException(`חשבון עם קוד ${code} כבר קיים בתרשים החשבונות שלך`);
        }
      } else {
        code = shouldAllocateBySystemSection
          ? await this.accountCodeAllocator.getNextSystemAccountCodeForSection(
              { sectionId: section.id, sectionCode: section.code, type: input.type },
              m,
            )
          : await this.accountCodeAllocator.getNextAccountCode(
              { ownerType: scope.ownerType, type: input.type, chartOwnerKey: scope.chartOwnerKey },
              m,
            );
      }

      const account = await accountRepo.save(
        accountRepo.create({
          code,
          name,
          type: input.type,
          sectionId: section.id,
          code6111: input.code6111?.trim() || null,
          vatPercent: input.law.vatPercent,
          taxPercent: input.law.taxPercent,
          reductionPercent: input.law.reductionPercent,
          isEquipment: input.law.isEquipment,
          recognitionType: input.law.recognitionType,
          reportScope: input.reportScope ?? ExpenseReportScope.PNL,
          ownerType: scope.ownerType,
          chartOwnerKey: scope.chartOwnerKey,
          accountantId: scope.accountantId ?? null,
          userId: scope.userId ?? null,
          businessNumber: scope.businessNumber ?? null,
          visibilityScope: scope.visibilityScope ?? null,
          isActive: true,
          visibleBusinessTypes: input.visibleBusinessTypes,
        }),
      );

      if (input.technicalOnly) {
        return { account, subCategory: null };
      }

      // Parent category: any visible same-named row (the client's own, the
      // accountant's, or SYSTEM — precedence order), else created in the same
      // scope as the sub_category. Type mirrors the account's polarity.
      const categoryType = input.type === 'income' ? CategoryType.INCOME : CategoryType.EXPENSE;
      const visibleKeys = [...new Set([scope.chartOwnerKey, ...(scope.accountantId ? [`ACCOUNTANT_${scope.accountantId}`] : []), SYSTEM_CHART_OWNER_KEY])];
      const categoryRows = await categoryRepo.find({
        where: { chartOwnerKey: In(visibleKeys), name: categoryName, type: categoryType, isActive: true },
      });
      let category = this.pickByPrecedence(categoryRows, visibleKeys);
      if (!category) {
        category = await categoryRepo.save(
          categoryRepo.create({
            name: categoryName,
            type: categoryType,
            ownerType: scope.ownerType,
            chartOwnerKey: scope.chartOwnerKey,
            accountantId: scope.accountantId ?? null,
            userId: scope.userId ?? null,
            businessNumber: scope.businessNumber ?? null,
            visibilityScope: scope.visibilityScope ?? null,
            isDefault: false,
            createdByUserId: input.createdByUserId ?? null,
          }),
        );
      }

      const duplicate = await subCategoryRepo.findOne({
        where: { chartOwnerKey: scope.chartOwnerKey, categoryId: category.id, name, isActive: true },
      });
      if (duplicate) {
        throw new ConflictException(`תת-קטגוריה "${name}" כבר קיימת תחת "${category.name}" בהיקף זה`);
      }

      const subCategory = await subCategoryRepo.save(
        subCategoryRepo.create({
          categoryId: category.id,
          name,
          isPrivate: false,
          accountId: account.id,
          necessity: ExpenseNecessity.IMPORTANT,
          ownerType: scope.ownerType,
          chartOwnerKey: scope.chartOwnerKey,
          accountantId: scope.accountantId ?? null,
          userId: scope.userId ?? null,
          businessNumber: scope.businessNumber ?? null,
          visibilityScope: scope.visibilityScope ?? null,
          approvalStatus: ApprovalStatus.APPROVED,
          isDefault: false,
          createdByUserId: input.createdByUserId ?? null,
        }),
      );

      await reconcilePendingClassifications(m, this.withManager(m), {
        subCategoryName: subCategory.name,
        ...(scope.businessNumber ? { businessNumber: scope.businessNumber } : {}),
      });
      return { account, subCategory };
    });
  }

  // ==========================================================================
  // Phase 4.2 — reclassification primitives (D10).
  // ==========================================================================

  /** Account by code across the context's visible chart owners, CLIENT >
   *  ACCOUNTANT > SYSTEM precedence (Phase 4.2 override-mapping lookup).
   *  Loads the section relation — callers snapshot section fields from it. */
  async findAccountByCodeInScope(code: string, ctx: CatalogContext): Promise<BookingAccount | null> {
    const trimmed = code?.trim();
    if (!trimmed) return null;
    const chartOwnerKeys = this.chartOwnerKeysFor(ctx);
    const rows = await this.accountRepo.find({
      where: { chartOwnerKey: In(chartOwnerKeys), code: trimmed, isActive: true },
      relations: ['section'],
    });
    return this.pickByPrecedence(rows, chartOwnerKeys);
  }

  /** Account by id, validated against the context's visible chart owners —
   *  same no-existence-leak semantics as resolveSubCategory's scope check. */
  async findAccountByIdInScope(accountId: number, ctx: CatalogContext): Promise<BookingAccount | null> {
    const account = await this.accountRepo.findOne({
      where: { id: accountId, isActive: true },
      relations: ['section'],
    });
    if (!account || !this.chartOwnerKeysFor(ctx).includes(account.chartOwnerKey)) return null;
    return account;
  }

  /**
   * D9's "החל גם על סיווגים עתידיים" primitive (Phase 4.2; Phase 5.3 reuses
   * it): repoint a sub_category at a different card so FUTURE classifications
   * resolve there. History never moves (D10 — no journal or expense writes
   * here).
   *
   * Rows the acting business does not own (SYSTEM — and, since 5.1 made the
   * accountant layer visible, ACCOUNTANT rows too) are never edited from a
   * client context: a same-named CLIENT-scoped override row is created (or
   * repointed when one already exists) — D4 merge precedence makes it win by
   * name for this business. Editing an ACCOUNTANT row here would silently
   * re-map every other client of that accountant.
   */
  async repointSubCategoryAccount(
    subCategoryId: number,
    accountId: number,
    ctx: CatalogContext,
  ): Promise<SubCategory> {
    const sub = await this.subCategoryRepo.findOne({
      where: { id: subCategoryId },
      relations: ['category'],
    });
    if (!sub || !this.chartOwnerKeysFor(ctx).includes(sub.chartOwnerKey)) {
      throw new NotFoundException(`Sub-category ${subCategoryId} not found`);
    }
    if (sub.isPrivate) {
      throw new BadRequestException('תת-קטגוריה פרטית לעולם אינה ממופה לחשבון (D5)');
    }
    const account = await this.findAccountByIdInScope(accountId, ctx);
    if (!account) {
      throw new NotFoundException(`Account ${accountId} not found`);
    }

    const clientChartOwnerKey = ctx.businessNumber ? `CLIENT_${ctx.businessNumber}` : null;
    if (sub.chartOwnerKey !== clientChartOwnerKey) {
      const scope = this.buildScope(OwnerType.CLIENT, ctx);
      const category = await this.findOrCreateCategory(
        scope,
        sub.category?.name ?? '',
        sub.category?.type ?? CategoryType.EXPENSE,
        ctx.userId ?? null,
      );
      const existing = await this.subCategoryRepo.findOne({
        where: { chartOwnerKey: scope.chartOwnerKey, categoryId: category.id, name: sub.name, isActive: true },
      });
      if (existing) {
        existing.accountId = account.id;
        existing.approvalStatus = ApprovalStatus.APPROVED;
        return this.persistSubCategory(existing);
      }
      return this.createSubCategory(scope, category, sub.name, {
        accountId: account.id,
        necessity: sub.necessity,
        createdByUserId: ctx.userId ?? null,
      });
    }

    sub.accountId = account.id;
    sub.approvalStatus = ApprovalStatus.APPROVED;
    return this.persistSubCategory(sub);
  }

  // ==========================================================================
  // Phase 5.4 — accountant catalog management backend.
  // ==========================================================================

  /**
   * The management-screen listing: EVERY active row across the context's
   * visible layers (CLIENT / ACCOUNTANT / SYSTEM), NOT collapsed by name —
   * each row carries its owner badge fields plus `isEffective`: whether it
   * wins the D4 merge for its (categoryName, name) so the UI can render
   * shadowed rows as overridden.
   */
  async getCatalogOverview(ctx: CatalogContext): Promise<{
    categories: {
      id: number; name: string; type: CategoryType;
      ownerType: OwnerType; chartOwnerKey: string; isEffective: boolean;
    }[];
    subCategories: {
      id: number; name: string; categoryId: number; categoryName: string | null;
      ownerType: OwnerType; chartOwnerKey: string;
      isPrivate: boolean; reportScope: ExpenseReportScope | null;
      approvalStatus: ApprovalStatus;
      accountId: number | null; accountCode: string | null; accountName: string | null;
      sectionName: string | null;
      vatPercent: number | null; taxPercent: number | null;
      reductionPercent: number | null; isEquipment: boolean | null;
      recognitionType: RecognitionType | null;
      isEffective: boolean;
    }[];
  }> {
    const chartOwnerKeys = this.chartOwnerKeysFor(ctx);
    const [categories, subCategories] = await Promise.all([
      this.categoryRepo.find({ where: { chartOwnerKey: In(chartOwnerKeys), isActive: true } }),
      this.subCategoryRepo.find({
        where: { chartOwnerKey: In(chartOwnerKeys), isActive: true },
        relations: ['account', 'account.section', 'category'],
      }),
    ]);

    const effectiveCategoryIds = new Set(
      this.mergeByName(categories, chartOwnerKeys, (c) => `${c.type}::${c.name}`).map((c) => c.id),
    );
    const effectiveSubCategoryIds = new Set(
      this.mergeByName(subCategories, chartOwnerKeys, (s) => `${s.category?.name ?? s.categoryId}::${s.name}`).map((s) => s.id),
    );

    return {
      categories: categories.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        ownerType: c.ownerType,
        chartOwnerKey: c.chartOwnerKey,
        isEffective: effectiveCategoryIds.has(c.id),
      })),
      subCategories: subCategories.map((s) => ({
        id: s.id,
        name: s.name,
        categoryId: s.categoryId,
        categoryName: s.category?.name ?? null,
        ownerType: s.ownerType,
        chartOwnerKey: s.chartOwnerKey,
        isPrivate: !!s.isPrivate,
        reportScope: s.account?.reportScope ?? null,
        approvalStatus: s.approvalStatus,
        accountId: s.accountId ?? null,
        accountCode: s.account?.code ?? null,
        accountName: s.account?.name ?? null,
        sectionName: s.account?.section?.name ?? null,
        vatPercent: s.account?.vatPercent != null ? Number(s.account.vatPercent) : null,
        taxPercent: s.account?.taxPercent != null ? Number(s.account.taxPercent) : null,
        reductionPercent: s.account?.reductionPercent != null ? Number(s.account.reductionPercent) : null,
        isEquipment: s.account?.isEquipment ?? null,
        recognitionType: s.account?.recognitionType ?? null,
        isEffective: effectiveSubCategoryIds.has(s.id),
      })),
    };
  }

  /**
   * The accountant's pending-approval queue (D5/D9): sub_categories with
   * MISSING_ACCOUNTING_MAPPING / PENDING_ACCOUNTANT_APPROVAL across the given
   * clients (the caller fans out over its ACTIVE delegations), each with the
   * number of expenses currently blocked on it.
   */
  async getPendingApprovals(clientUserIds: string[]): Promise<{
    subCategoryId: number;
    subCategoryName: string;
    categoryId: number;
    categoryName: string | null;
    approvalStatus: ApprovalStatus;
    clientUserId: string | null;
    businessNumber: string | null;
    pendingExpenseCount: number;
  }[]> {
    if (!clientUserIds.length) return [];

    const rows = await this.subCategoryRepo.find({
      where: {
        userId: In(clientUserIds),
        isActive: true,
        approvalStatus: In([ApprovalStatus.MISSING_ACCOUNTING_MAPPING, ApprovalStatus.PENDING_ACCOUNTANT_APPROVAL]),
      },
      relations: ['category'],
    });
    if (!rows.length) return [];

    const ids = rows.map((r) => r.id);
    const counts = await this.expenseRepo
      .createQueryBuilder('e')
      .select('e.subCategoryId', 'subCategoryId')
      .addSelect('COUNT(*)', 'cnt')
      .where('e.subCategoryId IN (:...ids)', { ids })
      .andWhere('e.approvalStatus = :status', { status: ExpenseApprovalStatus.MISSING_ACCOUNTING_MAPPING })
      .groupBy('e.subCategoryId')
      .getRawMany<{ subCategoryId: number; cnt: string }>();
    const countBySubCategoryId = new Map(counts.map((c) => [Number(c.subCategoryId), Number(c.cnt)]));

    return rows.map((r) => ({
      subCategoryId: r.id,
      subCategoryName: r.name,
      categoryId: r.categoryId,
      categoryName: r.category?.name ?? null,
      approvalStatus: r.approvalStatus,
      clientUserId: r.userId ?? null,
      businessNumber: r.businessNumber ?? null,
      pendingExpenseCount: countBySubCategoryId.get(r.id) ?? 0,
    }));
  }

  // ==========================================================================
  // "כרטיסים" admin screen (Session 13) — standalone booking_account CRUD,
  // separate from the sub_category-triggered variant-resolution flow above.
  // ==========================================================================

  /**
   * Every card across all owner scopes (or one scope, filtered), each with a
   * resolved owner display name for ACCOUNTANT/CLIENT rows (SYSTEM rows have
   * none). Admin-only listing — unlike every read above, this is not
   * merged/scoped to one business's visible charts, it's the flat global
   * table.
   *
   * `isActive` is opt-in filtering, not a baked-in default: omit it to get
   * every row regardless of active state (what the Form 6111 admin screen
   * needs — 68 active operational + 321 inactive reference cards in one
   * view), or pass it explicitly to filter one way. The original caller
   * (GET /bookkeeping/accounts) now passes `isActive: true` explicitly at
   * the call site to keep its exact prior behavior — the default used to be
   * baked in here, which would have been wrong for the new admin screen.
   *
   * `formPart`/`search` (2026-08-13, Form 6111 reference-card project):
   * `search` matches `code` OR `name`, case-insensitive (MySQL's default
   * collation), substring.
   *
   * `chartOwnerKeys` (2026-08-17, accountant catalog Phase 2 cont'd): an
   * explicit allow-list, not a merge/precedence read — used by
   * AccountantBookingAccountsController.getCatalog to fetch one business's
   * own CLIENT_<businessNumber>/ACCOUNTANT_<agentId> rows in the same
   * IBookingAccountRow shape as the admin listing. Safe to reuse here
   * despite the "admin-only" framing above: this method itself does no
   * actor-scoping, the exposing ROUTE does — same division of responsibility
   * as every other CatalogService read.
   */
  async listAccountsForAdmin(filters: {
    ownerType?: OwnerType;
    isActive?: boolean;
    formPart?: FormPart;
    search?: string;
    chartOwnerKeys?: string[];
  } = {}): Promise<{
    id: number; code: string; name: string; type: string | null;
    sectionId: number | null; sectionName: string | null;
    code6111: string | null; category6111: string | null; subCategory6111: string | null; formPart: FormPart | null;
    vatPercent: number | null; taxPercent: number | null; reductionPercent: number | null;
    isEquipment: boolean | null; recognitionType: RecognitionType | null;
    reportScope: ExpenseReportScope;
    isActive: boolean;
    ownerType: OwnerType; chartOwnerKey: string;
    accountantId: string | null; businessNumber: string | null;
    ownerName: string | null;
    /** Phase 3 Step 3 — admin sees every card's visibility setting
     *  regardless of ownerType/chartOwnerKey; this listing is never itself
     *  filtered by it (see isVisibleToBusinessType's callers — this method
     *  isn't one of them). */
    visibleBusinessTypes: BusinessFieldType[];
  }[]> {
    const base: FindOptionsWhere<BookingAccount> = {};
    if (filters.ownerType && Object.values(OwnerType).includes(filters.ownerType)) {
      base.ownerType = filters.ownerType;
    }
    if (filters.isActive !== undefined) {
      base.isActive = filters.isActive;
    }
    if (filters.formPart && Object.values(FormPart).includes(filters.formPart)) {
      base.formPart = filters.formPart;
    }
    if (filters.chartOwnerKeys && filters.chartOwnerKeys.length) {
      base.chartOwnerKey = In(filters.chartOwnerKeys);
    }
    const search = filters.search?.trim();
    const where: FindOptionsWhere<BookingAccount> | FindOptionsWhere<BookingAccount>[] = search
      ? [{ ...base, code: Like(`%${search}%`) }, { ...base, name: Like(`%${search}%`) }]
      : base;

    const rows = await this.accountRepo.find({
      where,
      relations: ['section'],
      order: { ownerType: 'ASC', code: 'ASC' },
    });

    const accountantIds = [...new Set(
      rows.filter((r) => r.ownerType === OwnerType.ACCOUNTANT && r.accountantId).map((r) => r.accountantId as string),
    )];
    const businessNumbers = [...new Set(
      rows.filter((r) => r.ownerType === OwnerType.CLIENT && r.businessNumber).map((r) => r.businessNumber as string),
    )];
    const [accountants, businesses] = await Promise.all([
      accountantIds.length
        ? this.userRepo.find({ where: { firebaseId: In(accountantIds) }, select: ['firebaseId', 'email', 'fName', 'lName'] })
        : [],
      businessNumbers.length
        ? this.businessRepo.find({ where: { businessNumber: In(businessNumbers) }, select: ['businessNumber', 'businessName'] })
        : [],
    ]);
    const accountantNameById = new Map(
      accountants.map((a): [string, string] => [a.firebaseId, [a.fName, a.lName].filter(Boolean).join(' ').trim() || a.email]),
    );
    const businessNameByNumber = new Map(
      businesses.map((b): [string, string] => [b.businessNumber, b.businessName || b.businessNumber]),
    );

    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      type: r.type,
      sectionId: r.sectionId,
      sectionName: r.section?.name ?? null,
      code6111: r.code6111,
      category6111: r.category6111,
      subCategory6111: r.subCategory6111,
      formPart: r.formPart,
      vatPercent: r.vatPercent != null ? Number(r.vatPercent) : null,
      taxPercent: r.taxPercent != null ? Number(r.taxPercent) : null,
      reductionPercent: r.reductionPercent != null ? Number(r.reductionPercent) : null,
      isEquipment: r.isEquipment,
      recognitionType: r.recognitionType,
      reportScope: r.reportScope,
      isActive: r.isActive,
      ownerType: r.ownerType,
      chartOwnerKey: r.chartOwnerKey,
      accountantId: r.accountantId,
      businessNumber: r.businessNumber,
      ownerName:
        r.ownerType === OwnerType.ACCOUNTANT ? (r.accountantId ? accountantNameById.get(r.accountantId) ?? null : null)
        : r.ownerType === OwnerType.CLIENT ? (r.businessNumber ? businessNameByNumber.get(r.businessNumber) ?? null : null)
        : null,
      visibleBusinessTypes: r.visibleBusinessTypes,
    }));
  }

  /**
   * Impact count shown before an admin (or, since 2026-08-17, an accountant)
   * edits a shared card — "this affects N sub_categories across M
   * businesses". A direct COUNT of sub_category rows whose accountId points
   * here. Does NOT count businesses that implicitly inherit a SYSTEM card
   * via the D4 merge-by-name without an explicit override row — that set is
   * effectively "every business without an override" and isn't a countable
   * row, so this is a floor, not the true blast radius, for SYSTEM cards
   * specifically.
   *
   * `allowedChartOwnerKeys` — same ownership-gate contract as
   * updateAccountFields/deactivateAccount below: `null` = unrestricted
   * (admin, trusted with any row), a string array = the caller may only
   * query a row whose chartOwnerKey is in that list. Every caller MUST pass
   * this explicitly — see those two methods' doc comments for why it's a
   * parameter rather than inferred from ambient auth state.
   */
  async getAccountUsage(
    accountId: number,
    allowedChartOwnerKeys: string[] | null,
  ): Promise<{ subCategoryCount: number; businessCount: number }> {
    if (allowedChartOwnerKeys !== null) {
      const account = await this.accountRepo.findOne({ where: { id: accountId }, select: ['id', 'chartOwnerKey'] });
      // Same "404, not 403" choice as updateAccountFields/deactivateAccount —
      // see their comments for the existence-leak rationale.
      if (!account || !allowedChartOwnerKeys.includes(account.chartOwnerKey)) {
        throw new NotFoundException(`Account ${accountId} not found`);
      }
    }
    const [subCategoryCount, businessCountRow] = await Promise.all([
      this.subCategoryRepo.count({ where: { accountId, isActive: true } }),
      this.subCategoryRepo
        .createQueryBuilder('s')
        .select('COUNT(DISTINCT s.businessNumber)', 'cnt')
        .where('s.accountId = :accountId', { accountId })
        .andWhere('s.isActive = true')
        .andWhere('s.businessNumber IS NOT NULL')
        .getRawOne<{ cnt: string }>(),
    ]);
    return { subCategoryCount, businessCount: Number(businessCountRow?.cnt ?? 0) };
  }

  /**
   * Direct in-place edit of an existing card's own fields — the deliberate
   * mutation path D10's comment on updateSubCategoryLaw presupposes doesn't
   * otherwise exist. `sectionId` (if changed) must resolve to a section
   * visible to the card's own scope, same rule as createAccountWithSubCategory;
   * `code` (if changed) must stay unique within the card's chartOwnerKey.
   *
   * `allowedChartOwnerKeys` (2026-08-17, accountant catalog Phase 2 cont'd) —
   * the ownership gate is enforced HERE, inside the shared method, not left
   * to each controller, so the guarantee holds regardless of which
   * controller calls this in future:
   *   - `null` = unrestricted — the admin controllers pass this explicitly.
   *     Admins are trusted with any row (SYSTEM included), same as before
   *     this parameter existed.
   *   - a string array = the caller may only mutate a row whose
   *     chartOwnerKey is in that list — the accountant controller passes
   *     `[CLIENT_<businessNumber>, ACCOUNTANT_<actorId>]` for the business/
   *     agent it just verified via assertBusinessAccess. A SYSTEM row's
   *     chartOwnerKey ('SYSTEM') can never appear in that list, so this
   *     alone is what makes a SYSTEM card unwritable by an accountant —
   *     not UI gating, not the controller's role check alone.
   * This is a required parameter, not an optional one defaulting to
   * unrestricted — an omitted argument is a compile error, not a silent
   * admin-equivalent no-op.
   */
  async updateAccountFields(accountId: number, dto: {
    name?: string; code?: string; sectionId?: number; code6111?: string | null;
    recognitionType?: RecognitionType; vatPercent?: number; taxPercent?: number;
    reductionPercent?: number; isEquipment?: boolean; reportScope?: ExpenseReportScope;
    /** Phase 3 Step 3 (revised model): visibility filter. Omit to leave
     *  unchanged; UpdateAccountDto's @ArrayNotEmpty already rejects an empty
     *  array before this is reached. */
    visibleBusinessTypes?: BusinessFieldType[];
  }, allowedChartOwnerKeys: string[] | null): Promise<BookingAccount> {
    const account = await this.accountRepo.findOne({ where: { id: accountId } });
    if (!account) throw new NotFoundException(`Account ${accountId} not found`);

    // Ownership gate — checked before the reference-row guard below, since a
    // reference row's chartOwnerKey is always 'SYSTEM' and would never be in
    // an accountant's allow-list anyway; this way both cases (wrong owner,
    // reference row) surface the identical "not found" an out-of-scope id
    // gets everywhere else in this file (findAccountByIdInScope,
    // resolveSubCategory) — existence isn't leaked across tenants.
    if (allowedChartOwnerKeys !== null && !allowedChartOwnerKeys.includes(account.chartOwnerKey)) {
      throw new NotFoundException(`Account ${accountId} not found`);
    }

    // Form 6111 reference cards (code LIKE '6111-%', always isActive=false)
    // are informational Tax Authority lines, not editable cards — they're
    // turned into a real card via activateReferenceCard, never patched here.
    if (account.code.startsWith('6111-')) {
      throw new BadRequestException(
        `כרטיס ${account.code} הוא כרטיס ייחוס מטופס 6111 — יש להפעיל אותו (activate), לא לערוך אותו ישירות`,
      );
    }

    if (dto.sectionId !== undefined && dto.sectionId !== account.sectionId) {
      const section = await this.sectionRepo.findOne({
        where: { id: dto.sectionId, isActive: true, chartOwnerKey: In([SYSTEM_CHART_OWNER_KEY, account.chartOwnerKey]) },
      });
      if (!section) throw new NotFoundException(`Accounting section ${dto.sectionId} not found`);
    }
    if (dto.code !== undefined && dto.code !== account.code) {
      const collision = await this.accountRepo.findOne({ where: { chartOwnerKey: account.chartOwnerKey, code: dto.code } });
      if (collision) throw new ConflictException(`חשבון עם קוד ${dto.code} כבר קיים בתרשים החשבונות`);
    }

    const fields = ['name', 'code', 'sectionId', 'code6111', 'recognitionType', 'vatPercent', 'taxPercent', 'reductionPercent', 'isEquipment', 'reportScope', 'visibleBusinessTypes'] as const;
    for (const field of fields) {
      if (dto[field] !== undefined) (account as any)[field] = dto[field];
    }
    return this.dataSource.transaction(async manager => {
      const saved = await manager.getRepository(BookingAccount).save(account);
      await reconcilePendingClassifications(manager, this.withManager(manager),
        account.businessNumber ? { businessNumber: account.businessNumber } : {});
      return saved;
    });
  }

  // ==========================================================================
  // Form 6111 reference-card project, Phase 2 (2026-08-13) — activate/
  // deactivate. Shared between the admin (SYSTEM scope) and accountant
  // (CLIENT scope) controllers, which build `scope`/gate the actor
  // themselves and call these directly — no duplicated business logic.
  // ==========================================================================

  /**
   * Turn a Form 6111 reference card (isActive=false, code LIKE '6111-%')
   * into a real operational booking_account + paired sub_category, via
   * createAccountWithSubCategory — one atomic call, not a two-step
   * PATCH-then-activate, since the law is required up front either way.
   * The reference row itself is left untouched (informational, not
   * superseded/deleted) — its code/code6111/name/formPart are only ever
   * read here, never mutated.
   */
  async activateReferenceCard(input: {
    referenceAccountId: number;
    scope: CatalogScope;
    type: 'expense' | 'income';
    sectionId: number;
    law: AccountLaw;
    categoryName: string;
    createdByUserId?: string | null;
    /** Phase 3 Step 3 (revised model): visibility filter, required — see
     *  createAccountWithSubCategory. */
    visibleBusinessTypes: BusinessFieldType[];
  }): Promise<{ account: BookingAccount; subCategory: SubCategory | null }> {
    const ref = await this.accountRepo.findOne({ where: { id: input.referenceAccountId } });
    if (!ref) throw new NotFoundException(`Reference account ${input.referenceAccountId} not found`);
    if (ref.chartOwnerKey !== SYSTEM_CHART_OWNER_KEY || !ref.code.startsWith('6111-')) {
      throw new BadRequestException(`כרטיס ${ref.id} אינו כרטיס ייחוס מטופס 6111 (קוד ${ref.code})`);
    }
    if (!ref.formPart) {
      // Never invent a report-scope fallback — a reference row with no
      // formPart means the data itself is incomplete (see
      // 2026-08-13_backfill-formpart-on-reference-rows.js), not something
      // this call can silently paper over.
      throw new BadRequestException(`לכרטיס הייחוס ${ref.code} אין formPart מוגדר — לא ניתן לגזור ממנו את היקף הדיווח`);
    }

    return this.createAccountWithSubCategory({
      scope: input.scope,
      name: ref.name,
      type: input.type,
      sectionId: input.sectionId,
      code6111: ref.code6111,
      law: input.law,
      categoryName: input.categoryName,
      reportScope: REPORT_SCOPE_BY_FORM_PART[ref.formPart],
      createdByUserId: input.createdByUserId ?? null,
      visibleBusinessTypes: input.visibleBusinessTypes,
    });
  }

  /**
   * Deactivate/soft-delete an already-active card (isActive=false) — refuses
   * if any sub_category, active OR inactive, in ANY chartOwnerKey points at
   * it. An inactive row remains a real FK/history dependency and must be
   * repointed or removed explicitly; this operation never cascades.
   *
   * `allowedChartOwnerKeys` — identical contract to updateAccountFields
   * above (`null` = unrestricted/admin, array = the caller's owned
   * chartOwnerKeys only); see that method's comment for the full rationale.
   * Required, not optional, for the same reason.
   */
  async deactivateAccount(
    accountId: number,
    allowedChartOwnerKeys: string[] | null,
    actionLabel = 'להשבית',
  ): Promise<BookingAccount> {
    const account = await this.accountRepo.findOne({ where: { id: accountId } });
    if (!account) throw new NotFoundException(`Account ${accountId} not found`);

    if (allowedChartOwnerKeys !== null && !allowedChartOwnerKeys.includes(account.chartOwnerKey)) {
      throw new NotFoundException(`Account ${accountId} not found`);
    }

    const blocking = await this.subCategoryRepo.find({
      where: { accountId },
      select: ['id', 'name', 'chartOwnerKey'],
      order: { chartOwnerKey: 'ASC', name: 'ASC' },
    });
    if (blocking.length > 0) {
      throw new ConflictException({
        message: `לא ניתן ${actionLabel} את הכרטיס — קיימות ${blocking.length} תתי-קטגוריות מקושרות`,
        blockingSubCategories: blocking.map((b) => ({ id: b.id, name: b.name, chartOwnerKey: b.chartOwnerKey })),
      });
    }

    account.isActive = false;
    return this.accountRepo.save(account);
  }
}
