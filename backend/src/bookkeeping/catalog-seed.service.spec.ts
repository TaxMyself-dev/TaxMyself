import { Category } from './category.entity';
import { SubCategory } from './sub-category.entity';
import { BookingAccount } from './account.entity';
import { AccountingSection } from './accounting-section.entity';
/**
 * Unit tests: CatalogSeedService (Phase 2.7 / D13)
 *
 * Covers the seeder's core idempotency contract: running twice never
 * duplicates rows and never overwrites a row that already exists (an admin
 * edit via the default-sub-category endpoints owns that row from then on).
 */
import { CatalogSeedService } from './catalog-seed.service';
import { CatalogService } from './catalog.service';
import { AccountCodeAllocatorService } from './account-code-allocator.service';
import { SYSTEM_CATEGORIES, SYSTEM_SUB_CATEGORIES } from './catalog.seed';
import { CHART_ACCOUNTS, ACCOUNTING_SECTIONS } from './chart.seed';
import { BusinessFieldType, RecognitionType, SYSTEM_CHART_OWNER_KEY } from '../enum';
import { startupTiming } from '../startup-timing';

function makeRepo<T extends { id?: number }>(rows: T[] = []) {
  let nextId = (Math.max(0, ...rows.map((r) => r.id ?? 0)) || 0) + 1;
  return {
    rows,
    find: jest.fn(async (opts: any) =>
      rows.filter((r) => matches(r, opts?.where)),
    ),
    findOne: jest.fn(
      async (opts: any) => rows.find((r) => matches(r, opts?.where)) ?? null,
    ),
    create: jest.fn((partial: any) => ({ isActive: true, ...partial })),
    save: jest.fn(async (entity: any) =>
      Array.isArray(entity) ? entity.map(saveOne) : saveOne(entity),
    ),
    upsert: jest.fn(async (entities: any[], conflictCols: string[]) => {
      for (const e of entities) {
        const existing = rows.find((r) =>
          conflictCols.every((c) => (r as any)[c] === e[c]),
        );
        if (existing) Object.assign(existing, e);
        else saveOne({ ...e });
      }
    }),
  };

  function saveOne(entity: any) {
    if (entity.id == null) {
      entity.id = nextId++;
      rows.push(entity);
    }
    return entity;
  }
}

function matches(row: any, where: any): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, value]) => {
    if (value && typeof value === 'object' && (value as any).type === 'in') {
      return ((value as any).value as any[]).includes(row[key]);
    }
    return row[key] === value;
  });
}

describe('CatalogSeedService', () => {
  let categoryRepo: ReturnType<typeof makeRepo<any>>;
  let subCategoryRepo: ReturnType<typeof makeRepo<any>>;
  let accountRepo: ReturnType<typeof makeRepo<any>>;
  let sectionRepo: ReturnType<typeof makeRepo<any>>;
  let catalogService: CatalogService;
  let seeder: CatalogSeedService;

  beforeEach(() => {
    categoryRepo = makeRepo<any>([]);
    subCategoryRepo = makeRepo<any>([]);
    accountRepo = makeRepo<any>([]);
    sectionRepo = makeRepo<any>([]);
    const allocator = {
      getNextAccountCode: jest.fn(),
    } as unknown as AccountCodeAllocatorService;

    catalogService = new CatalogService(
      categoryRepo as any,
      subCategoryRepo as any,
      accountRepo as any,
      sectionRepo as any,
      allocator,
      { transaction: jest.fn(async work => work({
        connection: { driver: { escape: name => name } },
        getRepository: entity => new Map<any, any>([
          [Category, categoryRepo], [SubCategory, subCategoryRepo],
          [BookingAccount, accountRepo], [AccountingSection, sectionRepo],
        ]).get(entity) ?? { find: async () => [], metadata: { tableName: entity.name } },
      })) } as any,
      { createQueryBuilder: jest.fn() } as any,
      makeRepo<any>([]) as any,
      makeRepo<any>([]) as any,
    );
    seeder = new CatalogSeedService(
      sectionRepo as any,
      accountRepo as any,
      catalogService,
    );
    delete process.env.SKIP_BOOT_SEED;
  });

  it('seeds every SYSTEM category and sub-category on the first run', async () => {
    await seeder.onModuleInit();

    expect(
      categoryRepo.rows.filter(
        (c: any) => c.chartOwnerKey === SYSTEM_CHART_OWNER_KEY,
      ),
    ).toHaveLength(SYSTEM_CATEGORIES.length);
    expect(
      subCategoryRepo.rows.filter(
        (s: any) => s.chartOwnerKey === SYSTEM_CHART_OWNER_KEY,
      ),
    ).toHaveLength(SYSTEM_SUB_CATEGORIES.length);
    expect(sectionRepo.rows).toHaveLength(ACCOUNTING_SECTIONS.length);
    expect(accountRepo.rows).toHaveLength(CHART_ACCOUNTS.length);
  });

  it('maps business suppliers to the recognized card while preserving the unrecognized catch-all', async () => {
    await seeder.onModuleInit();
    const category = categoryRepo.rows.find(c => c.name === 'עסק');
    const suppliers = subCategoryRepo.rows.find(s => s.categoryId === category.id && s.name === 'ספקים');
    const account = accountRepo.rows.find(a => a.id === suppliers.accountId);
    expect(suppliers.isPrivate).toBe(false);
    expect(account).toMatchObject({ code: '60010', recognitionType: RecognitionType.RECOGNIZED, vatPercent: 100, taxPercent: 100 });
    expect(accountRepo.rows.find(a => a.code === '60000')).toMatchObject({ recognitionType: RecognitionType.NOT_RECOGNIZED, vatPercent: 0, taxPercent: 0 });

    // Existing database repair is explicit SQL, never an automatic boot rewrite.
    suppliers.accountId = accountRepo.rows.find(a => a.code === '60000').id;
    await seeder.onModuleInit();
    expect(suppliers.accountId).not.toBe(account.id);
  });

  it('is idempotent — a second run creates no new rows and does not touch existing ones', async () => {
    await seeder.onModuleInit();
    const categoryCountAfterFirst = categoryRepo.rows.length;
    const subCategoryCountAfterFirst = subCategoryRepo.rows.length;

    // Simulate an admin edit: flip one sub-category's necessity.
    const edited = subCategoryRepo.rows.find((s: any) => s.name === 'דלק');
    edited.necessity = 'MANDATORY';

    await seeder.onModuleInit();

    expect(categoryRepo.rows).toHaveLength(categoryCountAfterFirst);
    expect(subCategoryRepo.rows).toHaveLength(subCategoryCountAfterFirst);
    expect(
      subCategoryRepo.rows.find((s: any) => s.name === 'דלק').necessity,
    ).toBe('MANDATORY');
  });

  it('respects SKIP_BOOT_SEED', async () => {
    process.env.SKIP_BOOT_SEED = 'true';
    await seeder.onModuleInit();
    expect(categoryRepo.rows).toHaveLength(0);
    expect(accountRepo.rows).toHaveLength(0);
  });

  it('every accountCode referenced by a seed row resolves to a real CHART_ACCOUNTS code', () => {
    const validCodes = new Set(CHART_ACCOUNTS.map((a) => a.code));
    const missing = SYSTEM_SUB_CATEGORIES.filter(
      (s) => s.accountCode && !validCodes.has(s.accountCode),
    );
    expect(missing).toEqual([]);
  });

  it('every sub-category references a category present in SYSTEM_CATEGORIES', () => {
    const categoryNames = new Set(SYSTEM_CATEGORIES.map((c) => c.name));
    const missing = SYSTEM_SUB_CATEGORIES.filter(
      (s) => !categoryNames.has(s.category),
    );
    expect(missing).toEqual([]);
  });

  it('every active seed account is visible to every business field on a fresh database', () => {
    const expected = [
      BusinessFieldType.SERVICE_PROVIDER,
      BusinessFieldType.COMMERCIAL,
      BusinessFieldType.CONTRACTOR,
    ];

    for (const account of CHART_ACCOUNTS.filter((row) => row.isActive)) {
      expect(account.visibleBusinessTypes).toEqual(expected);
    }
  });

  it('fails loudly instead of serving an empty catalog when an existing active card has no visibility', async () => {
    accountRepo.rows.push({
      id: 9999,
      code: '79999',
      chartOwnerKey: 'ACCOUNTANT_test',
      isActive: true,
      visibleBusinessTypes: [],
    });

    await expect(seeder.runSeed()).rejects.toThrow(
      /active booking_account row\(s\) have empty visibleBusinessTypes/,
    );

    // The create-only seeder diagnoses the row but never rewrites an
    // accountant/admin-owned value behind their back.
    expect(
      accountRepo.rows.find((row: any) => row.id === 9999)
        ?.visibleBusinessTypes,
    ).toEqual([]);
  });

  it('instruments the existing seed phases without changing their operations', async () => {
    const measured: string[] = [];
    const timingSpy = jest
      .spyOn(startupTiming, 'measureAsync')
      .mockImplementation(async (event, operation) => {
        measured.push(event);
        return operation();
      });

    await seeder.runSeed();

    expect(measured).toEqual([
      'catalog_seed.total',
      'catalog_seed.sections',
      'catalog_seed.accounts',
      'catalog_seed.categories_subcategories',
      'catalog_seed.visibility_integrity',
    ]);
    expect(sectionRepo.rows).toHaveLength(ACCOUNTING_SECTIONS.length);
    expect(accountRepo.rows).toHaveLength(CHART_ACCOUNTS.length);
    expect(subCategoryRepo.rows).toHaveLength(SYSTEM_SUB_CATEGORIES.length);
    timingSpy.mockRestore();
  });
});
