/**
 * Unit tests: CatalogService (Phase 2.7)
 *
 * Covers:
 *  - merge precedence (CLIENT > ACCOUNTANT > SYSTEM by name, D4)
 *  - findOrCreateVariantAccount: reuse vs. create, section inheritance from
 *    the base card, and the "refuse rather than create a sectionless card"
 *    rule (corrected in the Phase 2.4 plan review)
 *  - createSubCategory: isPrivate / ANNUAL bypass the law-resolution path
 *    entirely; a law with no resolvable section lands MISSING_ACCOUNTING_MAPPING
 */
import { ConflictException } from '@nestjs/common';
import { Category } from './category.entity';
import { SubCategory } from './sub-category.entity';
import { BookingAccount } from './account.entity';
import { AccountingSection } from './accounting-section.entity';
import { CatalogService } from './catalog.service';
import { AccountCodeAllocatorService } from './account-code-allocator.service';
import { ApprovalStatus, BusinessFieldType, CategoryType, OwnerType, RecognitionType, SYSTEM_CHART_OWNER_KEY, VisibilityScope } from '../enum';

function makeRepo<T extends { id?: number }>(rows: T[] = []) {
  let nextId = (Math.max(0, ...rows.map((r) => r.id ?? 0)) || 0) + 1;
  return {
    rows,
    find: jest.fn(async (opts: any) => rows.filter((r) => matches(r, opts?.where))),
    findOne: jest.fn(async (opts: any) => rows.find((r) => matches(r, opts?.where)) ?? null),
    findOneOrFail: jest.fn(async (opts: any) => {
      const found = rows.find((r) => matches(r, opts?.where));
      if (!found) throw new Error('not found');
      return found;
    }),
    create: jest.fn((partial: any) => ({ isActive: true, ...partial })),
    save: jest.fn(async (entity: any) => {
      if (Array.isArray(entity)) return entity.map((e) => saveOne(e));
      return saveOne(entity);
    }),
  };

  function saveOne(entity: any) {
    if (entity.id == null) {
      entity.id = nextId++;
      rows.push(entity);
    } else {
      const idx = rows.findIndex((r) => r.id === entity.id);
      if (idx >= 0) rows[idx] = entity;
      else rows.push(entity);
    }
    return entity;
  }
}

function matches(row: any, where: any): boolean {
  if (!where) return true;
  // TypeORM array-where = OR across the clauses.
  if (Array.isArray(where)) return where.some((clause) => matches(row, clause));
  return Object.entries(where).every(([key, value]) => {
    // TypeORM's In(...) returns a FindOperator whose `.type`/`.value` are
    // getters — duck-type it rather than importing the class.
    if (value && typeof value === 'object' && (value as any).type === 'in') {
      return ((value as any).value as any[]).includes(row[key]);
    }
    return row[key] === value;
  });
}

describe('CatalogService', () => {
  let categoryRepo: ReturnType<typeof makeRepo<any>>;
  let subCategoryRepo: ReturnType<typeof makeRepo<any>>;
  let accountRepo: ReturnType<typeof makeRepo<any>>;
  let sectionRepo: ReturnType<typeof makeRepo<any>>;
  let allocator: jest.Mocked<AccountCodeAllocatorService>;
  let expenseRepo: any;
  let userRepo: ReturnType<typeof makeRepo<any>>;
  let businessRepo: ReturnType<typeof makeRepo<any>>;
  let service: CatalogService;

  const SYS = SYSTEM_CHART_OWNER_KEY;
  const CLIENT = 'CLIENT_123456789';

  beforeEach(() => {
    categoryRepo = makeRepo<any>([
      { id: 1, name: 'רכב ותחבורה', type: CategoryType.EXPENSE, chartOwnerKey: SYS, isActive: true },
    ]);
    subCategoryRepo = makeRepo<any>([]);
    accountRepo = makeRepo<any>([
      {
        id: 1,
        code: '60220',
        name: 'דלק',
        type: 'expense',
        sectionId: 99,
        code6111: null,
        vatPercent: 66.66,
        taxPercent: 45,
        reductionPercent: 0,
        isEquipment: false,
        recognitionType: RecognitionType.RECOGNIZED,
        chartOwnerKey: SYS,
        isActive: true,
      },
    ]);
    sectionRepo = makeRepo<any>([{ id: 99, code: '60200', name: 'רכב ותחבורה', chartOwnerKey: SYS, isActive: true }]);
    allocator = {
      getNextAccountCode: jest.fn().mockResolvedValue('80000'),
      getNextSystemAccountCodeForSection: jest.fn().mockResolvedValue('60230'),
    } as any;

    // dataSource.transaction hands back a manager whose getRepository returns
    // the same in-memory repos (5.2's createAccountWithSubCategory).
    const reposByEntity = new Map<any, any>([
      [Category, categoryRepo],
      [SubCategory, subCategoryRepo],
      [BookingAccount, accountRepo],
      [AccountingSection, sectionRepo],
    ]);
    const mockManager = { getRepository: (entity: any) => reposByEntity.get(entity) ?? { find: async () => [], metadata: { tableName: entity.name } }, connection: { driver: { escape: (v: string) => v } } };
    const dataSource = {
      transaction: jest.fn().mockImplementation((cb: (m: any) => Promise<any>) => cb(mockManager)),
    };

    // 5.4 pending-approvals blocked-expense counts.
    expenseRepo = {
      createQueryBuilder: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      }),
    };

    // "כרטיסים" admin screen (Session 13) — owner-name resolution.
    userRepo = makeRepo<any>([]);
    businessRepo = makeRepo<any>([]);

    service = new CatalogService(
      categoryRepo as any,
      subCategoryRepo as any,
      accountRepo as any,
      sectionRepo as any,
      allocator,
      dataSource as any,
      expenseRepo as any,
      userRepo as any,
      businessRepo as any,
    );
  });

  it('keeps equal names in distinct income and expense catalogs', async () => {
    const expense = categoryRepo.rows[0];
    const income = { ...expense, id: 2, type: CategoryType.INCOME };
    categoryRepo.rows.push(income);
    for (const category of [income, expense]) {
      subCategoryRepo.rows.push({ id: category.id + 10, name: 'shared', categoryId: category.id,
        category, chartOwnerKey: SYS, isActive: true, account: null });
    }
    const ctx = { businessNumber: '123456789' };
    expect((await service.resolveByName(expense.name, 'shared', ctx, CategoryType.EXPENSE)).subCategory.id).toBe(11);
    expect((await service.resolveByName(income.name, 'shared', ctx, CategoryType.INCOME)).subCategory.id).toBe(12);
  });

  it('resolves personal subcategory law across same-named parent ids and retains other defaults', async () => {
    categoryRepo.rows.push({ id: 2, name: 'רכב ותחבורה', type: CategoryType.EXPENSE, chartOwnerKey: CLIENT, isActive: true });
    const parent = categoryRepo.rows[0];
    subCategoryRepo.rows.push(
      { id: 10, name: 'דלק', categoryId: 1, category: parent, chartOwnerKey: SYS, isActive: true, account: { vatPercent: 66 } },
      { id: 11, name: 'דלק', categoryId: 2, category: categoryRepo.rows[1], chartOwnerKey: CLIENT, isActive: true, account: { vatPercent: 100 } },
      { id: 12, name: 'חניה', categoryId: 1, category: parent, chartOwnerKey: SYS, isActive: true, account: null },
    );
    const ctx = { businessNumber: '123456789' };
    const resolved = await service.resolveByName('רכב ותחבורה', 'דלק', ctx);
    expect(resolved.subCategory.id).toBe(11);
    expect(resolved.vatPercent).toBe(100);
    expect((await service.getMergedSubCategories(ctx, 2)).map(s => s.id).sort()).toEqual([11,12]);
    expect((await service.getMergedSubCategories({ businessNumber: 'other' }, 1)).map(s => s.id).sort()).toEqual([10,12]);
  });

  describe('getEffectiveAccounts', () => {
    it('applies tenant scope, active/business visibility, and code precedence', async () => {
      accountRepo.rows.push(
        {
          id: 2, code: '1000', name: 'accountant override', chartOwnerKey: 'ACCOUNTANT_agent-1',
          isActive: true, visibleBusinessTypes: [BusinessFieldType.SERVICE_PROVIDER],
        },
        {
          id: 3, code: '1000', name: 'invisible client override', chartOwnerKey: CLIENT,
          isActive: true, visibleBusinessTypes: [BusinessFieldType.COMMERCIAL],
        },
        {
          id: 4, code: '2000', name: 'client account', chartOwnerKey: CLIENT,
          isActive: true, visibleBusinessTypes: [BusinessFieldType.SERVICE_PROVIDER],
        },
        {
          id: 5, code: '3000', name: 'foreign tenant', chartOwnerKey: 'CLIENT_999999999',
          isActive: true, visibleBusinessTypes: [BusinessFieldType.SERVICE_PROVIDER],
        },
        {
          id: 6, code: '4000', name: 'inactive client account', chartOwnerKey: CLIENT,
          isActive: false, visibleBusinessTypes: [BusinessFieldType.SERVICE_PROVIDER],
        },
      );
      accountRepo.rows[0].visibleBusinessTypes = [BusinessFieldType.SERVICE_PROVIDER];

      const result = await service.getEffectiveAccounts({
        businessNumber: '123456789',
        accountantIds: ['agent-1'],
        businessType: BusinessFieldType.SERVICE_PROVIDER,
      });

      expect(result.map((account) => [account.code, account.name])).toEqual([
        ['1000', 'accountant override'],
        ['2000', 'client account'],
        ['60220', 'דלק'],
      ]);
    });
  });

  // ── merge precedence (D4) ──────────────────────────────────────────────

  describe('getMergedCategories', () => {
    it('CLIENT overrides SYSTEM by name', async () => {
      categoryRepo.rows.push({ id: 2, name: 'רכב ותחבורה', type: CategoryType.EXPENSE, chartOwnerKey: CLIENT, isActive: true });

      const merged = await service.getMergedCategories({ businessNumber: '123456789' });
      const named = merged.filter((c) => c.name === 'רכב ותחבורה');
      expect(named).toHaveLength(1);
      expect(named[0].chartOwnerKey).toBe(CLIENT);
    });

    it('falls back to SYSTEM when no CLIENT override exists', async () => {
      const merged = await service.getMergedCategories({ businessNumber: '123456789' });
      expect(merged.find((c) => c.name === 'רכב ותחבורה')?.chartOwnerKey).toBe(SYS);
    });

    // ── Phase 5.1: the ACCOUNTANT layer joins the merge via accountantIds ──

    it('ACCOUNTANT overrides SYSTEM but loses to CLIENT (D4 precedence)', async () => {
      categoryRepo.rows.push(
        { id: 3, name: 'רכב ותחבורה', type: CategoryType.EXPENSE, chartOwnerKey: 'ACCOUNTANT_agent-1', isActive: true },
        { id: 4, name: 'ייעוץ', type: CategoryType.EXPENSE, chartOwnerKey: 'ACCOUNTANT_agent-1', isActive: true },
        { id: 5, name: 'ייעוץ', type: CategoryType.EXPENSE, chartOwnerKey: CLIENT, isActive: true },
      );

      const merged = await service.getMergedCategories({
        businessNumber: '123456789',
        accountantIds: ['agent-1'],
      });

      expect(merged.find((c) => c.name === 'רכב ותחבורה')?.chartOwnerKey).toBe('ACCOUNTANT_agent-1');
      expect(merged.find((c) => c.name === 'ייעוץ')?.chartOwnerKey).toBe(CLIENT);
    });

    it('without accountantIds the ACCOUNTANT layer stays invisible (pre-5.1 ctx literals)', async () => {
      categoryRepo.rows.push(
        { id: 4, name: 'ייעוץ', type: CategoryType.EXPENSE, chartOwnerKey: 'ACCOUNTANT_agent-1', isActive: true },
      );
      const merged = await service.getMergedCategories({ businessNumber: '123456789' });
      expect(merged.find((c) => c.name === 'ייעוץ')).toBeUndefined();
    });
  });

  // ── resolveSubCategory tenant-scope check (Phase 4.1) ──────────────────

  describe('resolveSubCategory scope check', () => {
    beforeEach(() => {
      subCategoryRepo.rows.push({
        id: 50, name: 'דלק', categoryId: 1, chartOwnerKey: 'CLIENT_OTHER_BIZ',
        isActive: true, isPrivate: false, accountId: 1,
      });
    });

    it('resolves an in-scope id', async () => {
      subCategoryRepo.rows.push({
        id: 51, name: 'דלק', categoryId: 1, chartOwnerKey: SYS,
        isActive: true, isPrivate: false, accountId: 1,
      });
      const resolved = await service.resolveSubCategory(51, { businessNumber: '123456789' });
      expect(resolved.subCategory.id).toBe(51);
    });

    it('404s for an id belonging to another tenant (existence not leaked)', async () => {
      await expect(service.resolveSubCategory(50, { businessNumber: '123456789' }))
        .rejects.toThrow('Sub-category 50 not found');
    });

    it('404s for a missing id', async () => {
      await expect(service.resolveSubCategory(999, { businessNumber: '123456789' }))
        .rejects.toThrow('Sub-category 999 not found');
    });

    it('without ctx, resolves any id (internal/legacy callers)', async () => {
      const resolved = await service.resolveSubCategory(50);
      expect(resolved.subCategory.id).toBe(50);
    });
  });

  // ── repointSubCategoryAccount (Phase 4.2 / D9) ─────────────────────────

  describe('repointSubCategoryAccount', () => {
    const ctx = { userId: 'uid-1', businessNumber: '123456789' };

    beforeEach(() => {
      accountRepo.rows.push({
        id: 2, code: '80010', name: 'כרטיס לקוח', type: 'expense', sectionId: 99,
        chartOwnerKey: CLIENT, isActive: true,
      });
    });

    it('CLIENT sub_category → repoints in place + APPROVED', async () => {
      subCategoryRepo.rows.push({
        id: 60, name: 'דלק', categoryId: 1, chartOwnerKey: CLIENT,
        isActive: true, isPrivate: false, accountId: 1,
        approvalStatus: ApprovalStatus.MISSING_ACCOUNTING_MAPPING,
      });

      const result = await service.repointSubCategoryAccount(60, 2, ctx);

      expect(result.id).toBe(60);
      expect(result.accountId).toBe(2);
      expect(result.approvalStatus).toBe(ApprovalStatus.APPROVED);
    });

    it('SYSTEM sub_category → never edited; creates a same-named CLIENT override row', async () => {
      subCategoryRepo.rows.push({
        id: 61, name: 'דלק', categoryId: 1, chartOwnerKey: SYS,
        isActive: true, isPrivate: false, accountId: 1,
        category: { id: 1, name: 'רכב ותחבורה', type: CategoryType.EXPENSE },
      });

      const result = await service.repointSubCategoryAccount(61, 2, ctx);

      // The SYSTEM row itself is untouched.
      const systemRow = subCategoryRepo.rows.find((r: any) => r.id === 61);
      expect(systemRow.accountId).toBe(1);
      // A CLIENT override row now exists and points at the new card.
      expect(result.id).not.toBe(61);
      expect(result.chartOwnerKey).toBe(CLIENT);
      expect(result.name).toBe('דלק');
      expect(result.accountId).toBe(2);
    });

    it('SYSTEM sub_category with an EXISTING client override → repoints the override', async () => {
      subCategoryRepo.rows.push(
        {
          id: 61, name: 'דלק', categoryId: 1, chartOwnerKey: SYS,
          isActive: true, isPrivate: false, accountId: 1,
          category: { id: 1, name: 'רכב ותחבורה', type: CategoryType.EXPENSE },
        },
        {
          id: 62, name: 'דלק', categoryId: 5, chartOwnerKey: CLIENT,
          isActive: true, isPrivate: false, accountId: 1,
        },
      );
      categoryRepo.rows.push({ id: 5, name: 'רכב ותחבורה', type: CategoryType.EXPENSE, chartOwnerKey: CLIENT, isActive: true });

      const result = await service.repointSubCategoryAccount(61, 2, ctx);

      expect(result.id).toBe(62);
      expect(result.accountId).toBe(2);
      expect(subCategoryRepo.rows.filter((r: any) => r.name === 'דלק' && r.chartOwnerKey === CLIENT)).toHaveLength(1);
    });

    it('account outside the context scope → 404', async () => {
      accountRepo.rows.push({
        id: 3, code: '80020', name: 'של עסק אחר', type: 'expense', sectionId: 99,
        chartOwnerKey: 'CLIENT_OTHER', isActive: true,
      });
      subCategoryRepo.rows.push({
        id: 63, name: 'דלק', categoryId: 1, chartOwnerKey: CLIENT,
        isActive: true, isPrivate: false, accountId: 1,
      });
      await expect(service.repointSubCategoryAccount(63, 3, ctx)).rejects.toThrow('Account 3 not found');
    });

    // ── Phase 5.1: ACCOUNTANT rows get the same never-edit protection ──────

    it('ACCOUNTANT sub_category → never edited from a client ctx; creates a CLIENT override row', async () => {
      const accountantCtx = { ...ctx, accountantIds: ['agent-1'] };
      subCategoryRepo.rows.push({
        id: 70, name: 'איתוראן', categoryId: 1, chartOwnerKey: 'ACCOUNTANT_agent-1',
        isActive: true, isPrivate: false, accountId: 1,
        category: { id: 1, name: 'רכב ותחבורה', type: CategoryType.EXPENSE },
      });

      const result = await service.repointSubCategoryAccount(70, 2, accountantCtx);

      // The shared ACCOUNTANT row is untouched — editing it would re-map
      // every other client of that accountant.
      const accountantRow = subCategoryRepo.rows.find((r: any) => r.id === 70);
      expect(accountantRow.accountId).toBe(1);
      expect(result.id).not.toBe(70);
      expect(result.chartOwnerKey).toBe(CLIENT);
      expect(result.accountId).toBe(2);
    });
  });

  // ── findOrCreateVariantAccount ─────────────────────────────────────────

  describe('findOrCreateVariantAccount', () => {
    const law100 = { vatPercent: 100, taxPercent: 100, reductionPercent: 0, isEquipment: false, recognitionType: RecognitionType.RECOGNIZED };

    it('reuses an existing card with the exact same law in scope', async () => {
      accountRepo.rows.push({
        id: 2,
        code: '80000',
        name: 'existing variant',
        chartOwnerKey: CLIENT,
        isActive: true,
        ...law100,
      });

      const scope = { ownerType: OwnerType.CLIENT, chartOwnerKey: CLIENT, businessNumber: '123456789' };
      const result = await service.findOrCreateVariantAccount(scope, law100, 'דלק');

      expect(result?.id).toBe(2);
      expect(allocator.getNextAccountCode).not.toHaveBeenCalled();
    });

    it('keeps other mapping families separate and reuses the exact business variant', async () => {
      const scope = { ownerType: OwnerType.CLIENT, chartOwnerKey: CLIENT, businessNumber: '123456789' };
      const base = { ...accountRepo.rows[0], sectionId: 99, type: 'expense', code6111: '1111', reportScope: 'pnl' };
      accountRepo.rows.push({ ...base, ...law100, id: 90, chartOwnerKey: CLIENT, sectionId: 100 });
      const created = await service.findOrCreateVariantAccount(scope, law100, 'דלק', base, 'רכב', true);
      const reused = await service.findOrCreateVariantAccount(scope, law100, 'דלק', base, 'רכב', true);
      expect(created?.sectionId).toBe(99);
      expect(reused?.id).toEqual(created?.id);
      expect(allocator.getNextAccountCode).toHaveBeenCalledTimes(1);
    });

    it('creates a new card inheriting sectionId from the base account', async () => {
      const baseAccount = accountRepo.rows[0]; // SYSTEM דלק card, sectionId 99
      const scope = { ownerType: OwnerType.CLIENT, chartOwnerKey: CLIENT, businessNumber: '123456789' };

      const result = await service.findOrCreateVariantAccount(scope, law100, 'דלק', baseAccount, 'רכב ותחבורה');

      expect(result).not.toBeNull();
      expect(result?.sectionId).toBe(99);
      expect(result?.code).toBe('80000');
      expect(allocator.getNextAccountCode).toHaveBeenCalledWith({
        ownerType: OwnerType.CLIENT,
        type: 'expense',
        chartOwnerKey: CLIENT,
      });
    });

    it('refuses (returns null) rather than creating a sectionless card when no base account and no matching SYSTEM section exist', async () => {
      const scope = { ownerType: OwnerType.CLIENT, chartOwnerKey: CLIENT, businessNumber: '123456789' };

      const result = await service.findOrCreateVariantAccount(scope, law100, 'משהו חדש', null, 'קטגוריה שלא קיימת');

      expect(result).toBeNull();
      expect(allocator.getNextAccountCode).not.toHaveBeenCalled();
    });

    it('falls back to a SYSTEM section matching the category name when there is no base account', async () => {
      const scope = { ownerType: OwnerType.CLIENT, chartOwnerKey: CLIENT, businessNumber: '123456789' };

      // categoryName matches the seeded section's name directly.
      const result = await service.findOrCreateVariantAccount(scope, law100, 'דלק', null, 'רכב ותחבורה');

      expect(result?.sectionId).toBe(99);
    });
  });

  // ── createSubCategory ──────────────────────────────────────────────────

  describe('createSubCategory', () => {
    // Deliberately a category name with NO matching SYSTEM section, so the
    // MISSING_ACCOUNTING_MAPPING test below actually exercises the refusal
    // path rather than the "fall back to a same-named section" path.
    const category = { id: 1, name: 'קטגוריה שלא קיימת', type: CategoryType.EXPENSE, chartOwnerKey: SYS };
    const scope = { ownerType: OwnerType.CLIENT, chartOwnerKey: CLIENT, businessNumber: '123456789' };

    it('isPrivate never resolves an account and is APPROVED', async () => {
      const sub = await service.createSubCategory(scope, category as any, 'הוצאה פרטית', { isPrivate: true });
      expect(sub.accountId).toBeNull();
      expect(sub.approvalStatus).toBe(ApprovalStatus.APPROVED);
      expect(allocator.getNextAccountCode).not.toHaveBeenCalled();
    });

    it('an explicit accountId (e.g. an ANNUAL card) is pointed at directly, no law resolution involved', async () => {
      // Model change (2026-07-14): ANNUAL is no longer a special case here —
      // it's a normal accountId pointer whose target card happens to carry
      // reportScope=ANNUAL (BookingAccount.reportScope, not tested at this
      // layer). createSubCategory just needs to accept an explicit accountId.
      const sub = await service.createSubCategory(scope, category as any, 'תרומה', {
        accountId: 1,
      });
      expect(sub.accountId).toBe(1);
      expect(sub.approvalStatus).toBe(ApprovalStatus.APPROVED);
      expect(allocator.getNextAccountCode).not.toHaveBeenCalled();
    });

    it('a law with no resolvable base card/section lands MISSING_ACCOUNTING_MAPPING, not an error', async () => {
      const sub = await service.createSubCategory(scope, category as any, 'תת קטגוריה חדשה לגמרי', {
        law: { vatPercent: 50, taxPercent: 50, reductionPercent: 0, isEquipment: false, recognitionType: RecognitionType.RECOGNIZED },
      });
      expect(sub.accountId).toBeNull();
      expect(sub.approvalStatus).toBe(ApprovalStatus.MISSING_ACCOUNTING_MAPPING);
    });

    it('a law matching an existing SYSTEM sub-category of the same name resolves via the base card', async () => {
      subCategoryRepo.rows.push({
        id: 10,
        categoryId: 1,
        name: 'דלק',
        chartOwnerKey: SYS,
        isActive: true,
        accountId: 1,
        account: accountRepo.rows[0],
      });

      const sub = await service.createSubCategory(scope, category as any, 'דלק', {
        law: { vatPercent: 100, taxPercent: 100, reductionPercent: 0, isEquipment: false, recognitionType: RecognitionType.RECOGNIZED },
      });

      expect(sub.approvalStatus).toBe(ApprovalStatus.APPROVED);
      expect(sub.accountId).not.toBeNull();
      const created = accountRepo.rows.find((a: any) => a.id === sub.accountId);
      expect(created?.sectionId).toBe(99); // inherited from the base דלק card
    });
  });

  // ── createAccountWithSubCategory (Phase 5.2 / D11) ───────────────────────

  describe('SYSTEM expense sections', () => {
    it('suggests the next unoccupied 100-code block', async () => {
      await expect(service.previewNextSystemExpenseSectionCode()).resolves.toBe('60300');
    });

    it('wraps to an available block if a later card occupies the end of the range', async () => {
      accountRepo.rows.push({ code: '69990', chartOwnerKey: SYS, isActive: false });
      await expect(service.previewNextSystemExpenseSectionCode()).resolves.toBe('60000');
    });

    it('creates a section with an editable free code and returns it in section reads', async () => {
      const created = await service.createSystemExpenseSection('ספקים', '60300');
      expect(created).toEqual(expect.objectContaining({
        name: 'ספקים', code: '60300', chartOwnerKey: SYS, ownerType: OwnerType.SYSTEM,
      }));
      await expect(service.getSections([SYS])).resolves.toContainEqual(created);
    });

    it('rejects an existing section or card block, including inactive cards', async () => {
      accountRepo.rows.push({ code: '60420', chartOwnerKey: SYS, isActive: false });
      await expect(service.createSystemExpenseSection('כפול', '60200')).rejects.toBeInstanceOf(ConflictException);
      await expect(service.createSystemExpenseSection('כפול', '60400')).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects codes outside the SYSTEM expense block-anchor convention', async () => {
      await expect(service.createSystemExpenseSection('שגוי', '60310')).rejects.toThrow();
    });
  });

  describe('createAccountWithSubCategory', () => {
    const law = { vatPercent: 100, taxPercent: 100, reductionPercent: 0, isEquipment: false, recognitionType: RecognitionType.RECOGNIZED };
    const visibleBusinessTypes = [BusinessFieldType.SERVICE_PROVIDER];
    const accountantScope = {
      ownerType: OwnerType.ACCOUNTANT,
      chartOwnerKey: 'ACCOUNTANT_agent-1',
      accountantId: 'agent-1',
      visibilityScope: VisibilityScope.ALL_ACCOUNTANT_CLIENTS,
    };

    it('allocates a SYSTEM code inside the selected section', async () => {
      const { account } = await service.createAccountWithSubCategory({
        scope: { ownerType: OwnerType.SYSTEM, chartOwnerKey: SYS },
        name: 'חניה',
        type: 'expense',
        sectionId: 99,
        law,
        visibleBusinessTypes,
        technicalOnly: true,
      });

      expect(allocator.getNextSystemAccountCodeForSection).toHaveBeenCalledWith(
        { sectionId: 99, sectionCode: '60200', type: 'expense' },
        expect.anything(),
      );
      expect(account.code).toBe('60230');
    });

    it('creates account + paired sub_category atomically (ACCOUNTANT scope, auto code)', async () => {
      allocator.getNextAccountCode.mockResolvedValue('70000');

      const { account, subCategory } = await service.createAccountWithSubCategory({
        scope: accountantScope,
        name: 'איתוראן',
        type: 'expense',
        sectionId: 99,
        law,
        visibleBusinessTypes,
        categoryName: 'רכב ותחבורה',
        createdByUserId: 'agent-1',
      });

      expect(allocator.getNextAccountCode).toHaveBeenCalledWith(
        { ownerType: OwnerType.ACCOUNTANT, type: 'expense', chartOwnerKey: 'ACCOUNTANT_agent-1' },
        expect.anything(),
      );
      expect(account.code).toBe('70000');
      expect(account.chartOwnerKey).toBe('ACCOUNTANT_agent-1');
      expect(account.recognitionType).toBe(RecognitionType.RECOGNIZED);
      expect(subCategory).not.toBeNull();
      expect(subCategory!.accountId).toBe(account.id);
      expect(subCategory!.name).toBe('איתוראן');
      // Parent category resolved to the existing SYSTEM row by name — no new
      // category row was created.
      expect(subCategory!.categoryId).toBe(1);
      expect(subCategory!.approvalStatus).toBe(ApprovalStatus.APPROVED);
      expect(subCategory!.visibilityScope).toBe(VisibilityScope.ALL_ACCOUNTANT_CLIENTS);
    });

    it('technicalOnly creates the account row only', async () => {
      allocator.getNextAccountCode.mockResolvedValue('70010');
      const before = subCategoryRepo.rows.length;

      const { account, subCategory } = await service.createAccountWithSubCategory({
        scope: accountantScope,
        name: 'כרטיס טכני',
        type: 'expense',
        sectionId: 99,
        law,
        visibleBusinessTypes,
        technicalOnly: true,
      });

      expect(account.code).toBe('70010');
      expect(subCategory).toBeNull();
      expect(subCategoryRepo.rows.length).toBe(before);
    });

    it('manual code is accepted when free, rejected on collision within the chartOwnerKey', async () => {
      const { account } = await service.createAccountWithSubCategory({
        scope: accountantScope,
        name: 'קוד ידני',
        code: '90910',
        type: 'expense',
        sectionId: 99,
        law,
        visibleBusinessTypes,
        technicalOnly: true,
      });
      expect(account.code).toBe('90910');
      expect(allocator.getNextAccountCode).not.toHaveBeenCalled();

      await expect(
        service.createAccountWithSubCategory({
          scope: accountantScope,
          name: 'קוד ידני כפול',
          code: '90910',
          type: 'expense',
          sectionId: 99,
          law,
          visibleBusinessTypes,
          technicalOnly: true,
        }),
      ).rejects.toThrow('כבר קיים');
    });

    it('requires categoryName unless technicalOnly', async () => {
      await expect(
        service.createAccountWithSubCategory({
          scope: accountantScope,
          name: 'בלי קטגוריה',
          type: 'expense',
          sectionId: 99,
          law,
          visibleBusinessTypes,
        }),
      ).rejects.toThrow('categoryName is required');
    });

    it('404s on a section that is not visible to the scope', async () => {
      await expect(
        service.createAccountWithSubCategory({
          scope: accountantScope,
          name: 'סקשן לא קיים',
          type: 'expense',
          sectionId: 12345,
          law,
          visibleBusinessTypes,
          categoryName: 'רכב ותחבורה',
        }),
      ).rejects.toThrow('section 12345 not found');
    });

    it('creates the parent category in the target scope when no visible one matches', async () => {
      allocator.getNextAccountCode.mockResolvedValue('70020');

      const { subCategory } = await service.createAccountWithSubCategory({
        scope: accountantScope,
        name: 'ייעוץ עסקי',
        type: 'expense',
        sectionId: 99,
        law,
        visibleBusinessTypes,
        categoryName: 'קטגוריה חדשה של רו"ח',
      });

      const createdCategory = categoryRepo.rows.find((c: any) => c.name === 'קטגוריה חדשה של רו"ח');
      expect(createdCategory).toBeDefined();
      expect(createdCategory.chartOwnerKey).toBe('ACCOUNTANT_agent-1');
      expect(subCategory!.categoryId).toBe(createdCategory.id);
    });

    it('rejects a duplicate same-named sub_category in the target scope', async () => {
      allocator.getNextAccountCode.mockResolvedValue('70030');
      subCategoryRepo.rows.push({
        id: 200, name: 'איתוראן', categoryId: 1, chartOwnerKey: 'ACCOUNTANT_agent-1', isActive: true,
      });

      await expect(
        service.createAccountWithSubCategory({
          scope: accountantScope,
          name: 'איתוראן',
          type: 'expense',
          sectionId: 99,
          law,
          visibleBusinessTypes,
          categoryName: 'רכב ותחבורה',
        }),
      ).rejects.toThrow('כבר קיימת');
    });
  });

  // ── getMergedExpenseCatalog ──────────────────────────────────────────────
  // Regression coverage for the 2026-07-12 documents.service.ts bug:
  // buildExtractionCatalog (OCR/GET /documents/me/catalog) was still reading
  // the legacy DefaultSubCategory/UserSubCategory tables directly, which 500s
  // against a real prod-shaped DB (DefaultSubCategory.subAccountCode was
  // never actually present in production — schema-drift.md Gap 1). Ported to
  // this method instead.

  describe('getMergedExpenseCatalog', () => {
    it('returns EXPENSE sub-categories across ALL categories, not scoped to one categoryId', async () => {
      subCategoryRepo.rows.push({
        id: 10,
        categoryId: 1,
        name: 'דלק',
        chartOwnerKey: SYS,
        isActive: true,
        accountId: 1,
        account: accountRepo.rows[0],
        category: categoryRepo.rows[0],
      });

      const catalog = await service.getMergedExpenseCatalog({ businessNumber: '123456789' });

      expect(catalog).toHaveLength(1);
      expect(catalog[0]).toMatchObject({ name: 'דלק', chartOwnerKey: SYS });
      expect(catalog[0].account?.taxPercent).toBe(45);
    });

    it('CLIENT override wins over SYSTEM by name (D4)', async () => {
      subCategoryRepo.rows.push(
        { id: 10, categoryId: 1, name: 'דלק', chartOwnerKey: SYS, isActive: true, accountId: 1, account: accountRepo.rows[0] },
        { id: 11, categoryId: 1, name: 'דלק', chartOwnerKey: CLIENT, isActive: true, accountId: 1, account: accountRepo.rows[0] },
      );

      const catalog = await service.getMergedExpenseCatalog({ businessNumber: '123456789' });
      const delek = catalog.filter((s) => s.name === 'דלק');
      expect(delek).toHaveLength(1);
      expect(delek[0].chartOwnerKey).toBe(CLIENT);
    });

    it('keeps the income and expense catalogs separate', async () => {
      categoryRepo.rows.push({ id: 2, name: 'שכר', type: CategoryType.INCOME, chartOwnerKey: SYS, isActive: true });
      subCategoryRepo.rows.push({
        id: 20, categoryId: 2, name: 'משכורת', chartOwnerKey: SYS, isActive: true, accountId: null, account: null,
      });

      const catalog = await service.getMergedExpenseCatalog({ businessNumber: '123456789' });
      expect(catalog.find((s) => s.name === 'משכורת')).toBeUndefined();
      const incomes = await service.getMergedIncomeCatalog({ businessNumber: '123456789' });
      expect(incomes.map(s => s.id)).toEqual([20]);
    });
  });

  // ── getCatalogOverview + getPendingApprovals (Phase 5.4) ─────────────────

  describe('getCatalogOverview', () => {
    it('returns ALL rows across the visible layers with isEffective marking the D4 winner', async () => {
      categoryRepo.rows.push(
        { id: 2, name: 'רכב ותחבורה', type: CategoryType.EXPENSE, chartOwnerKey: CLIENT, isActive: true, ownerType: OwnerType.CLIENT },
      );
      subCategoryRepo.rows.push(
        {
          id: 10, name: 'דלק', categoryId: 1, chartOwnerKey: SYS, isActive: true, ownerType: OwnerType.SYSTEM,
          accountId: 1, account: accountRepo.rows[0], category: categoryRepo.rows[0],
          approvalStatus: ApprovalStatus.APPROVED,
        },
        {
          id: 11, name: 'דלק', categoryId: 2, chartOwnerKey: CLIENT, isActive: true, ownerType: OwnerType.CLIENT,
          accountId: null, account: null, category: categoryRepo.rows[1],
          approvalStatus: ApprovalStatus.MISSING_ACCOUNTING_MAPPING,
        },
      );

      const overview = await service.getCatalogOverview({ businessNumber: '123456789' });

      // Both rows are listed (NOT collapsed), the CLIENT one is effective.
      const delek = overview.subCategories.filter((s) => s.name === 'דלק');
      expect(delek).toHaveLength(2);
      expect(delek.find((s) => s.id === 11)?.isEffective).toBe(true);
      expect(delek.find((s) => s.id === 10)?.isEffective).toBe(false);
      // Card law is surfaced from the account on the mapped row only.
      expect(delek.find((s) => s.id === 10)?.taxPercent).toBe(45);
      expect(delek.find((s) => s.id === 11)?.accountCode).toBeNull();
      // Categories carry the same effective marking.
      const cats = overview.categories.filter((c) => c.name === 'רכב ותחבורה');
      expect(cats).toHaveLength(2);
      expect(cats.find((c) => c.chartOwnerKey === CLIENT)?.isEffective).toBe(true);
      expect(cats.find((c) => c.chartOwnerKey === SYS)?.isEffective).toBe(false);
    });
  });

  describe('getPendingApprovals', () => {
    it('returns MISSING/PENDING rows for the given clients with blocked-expense counts', async () => {
      subCategoryRepo.rows.push(
        {
          id: 20, name: 'איתוראן', categoryId: 1, chartOwnerKey: 'CLIENT_111', isActive: true,
          userId: 'client-1', businessNumber: '111',
          approvalStatus: ApprovalStatus.MISSING_ACCOUNTING_MAPPING,
          category: categoryRepo.rows[0],
        },
        {
          id: 21, name: 'ממופה', categoryId: 1, chartOwnerKey: 'CLIENT_111', isActive: true,
          userId: 'client-1', businessNumber: '111',
          approvalStatus: ApprovalStatus.APPROVED,
          category: categoryRepo.rows[0],
        },
        {
          id: 22, name: 'של לקוח אחר', categoryId: 1, chartOwnerKey: 'CLIENT_222', isActive: true,
          userId: 'client-other', businessNumber: '222',
          approvalStatus: ApprovalStatus.MISSING_ACCOUNTING_MAPPING,
          category: categoryRepo.rows[0],
        },
      );
      expenseRepo.createQueryBuilder.mockReturnValue({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([{ subCategoryId: 20, cnt: '3' }]),
      });

      const queue = await service.getPendingApprovals(['client-1']);

      expect(queue).toHaveLength(1);
      expect(queue[0]).toMatchObject({
        subCategoryId: 20,
        subCategoryName: 'איתוראן',
        approvalStatus: ApprovalStatus.MISSING_ACCOUNTING_MAPPING,
        clientUserId: 'client-1',
        businessNumber: '111',
        pendingExpenseCount: 3,
      });
    });

    it('empty client list → empty queue, no queries', async () => {
      const queue = await service.getPendingApprovals([]);
      expect(queue).toEqual([]);
      expect(expenseRepo.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe('deactivateAccount', () => {
    it('soft-deletes an unreferenced card', async () => {
      const account = await service.deactivateAccount(1, null, 'למחוק');

      expect(account.isActive).toBe(false);
      expect(accountRepo.save).toHaveBeenCalledWith(expect.objectContaining({ id: 1, isActive: false }));
    });

    it('refuses deletion when any sub-category points at the card, including an inactive one', async () => {
      subCategoryRepo.rows.push({
        id: 44,
        name: 'תת-קטגוריה לא פעילה',
        accountId: 1,
        chartOwnerKey: SYS,
        isActive: false,
      });

      await expect(service.deactivateAccount(1, null, 'למחוק')).rejects.toMatchObject({
        response: expect.objectContaining({
          message: expect.stringContaining('תתי-קטגוריות מקושרות'),
          blockingSubCategories: [expect.objectContaining({ id: 44 })],
        }),
      });
      expect(accountRepo.save).not.toHaveBeenCalled();
    });
  });
});
