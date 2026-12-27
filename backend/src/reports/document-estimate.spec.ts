import { DocumentEstimateController } from './document-estimate.controller';
import { estimateTotals, expenseLines, incomeLines, EstimatePeriod, Evidence } from './document-estimate';
import { BusinessType, UserRole, VATReportingType } from '../enum';
import { User } from '../users/user.entity';
import { Business } from '../business/business.entity';
import { Documents } from '../documents/documents.entity';
import { Expense } from '../expenses/expenses.entity';
import { ExtractedDocument } from '../documents/extracted-document.entity';

const period: EstimatePeriod = { from: '2026-01-01', to: '2026-01-31', labels: ['1/2026'], exempt: false, pnl: false };
const year = { ...period, to: '2026-12-31', pnl: true };
const sub: any = { id: 3, category: { name: 'business' }, name: 'equipment', approvalStatus: 'APPROVED',
  account: { isActive: true, type: 'expense', reportScope: 'pnl', recognitionType: 'RECOGNIZED',
    sectionId: 5, taxPercent: 50, vatPercent: 50 } };
const doc = (id: number, props: any = {}): Evidence => ({
  id, supplier: 'shop', supplierId: '01', subCategoryId: 3, amount: '118', vat: '18', currency: 'ILS',
  date: '2026-01-01', status: 'pending_review', documentType: 'tax_invoice_receipt',
  documentKind: 'EXPENSE_INVOICE', driveFileId: 'file' + id, ...props,
} as Evidence);
const run = (docs: Evidence[], p = period) => expenseLines(docs, p, [sub], new Map());
const issued = (docType: string, id: number, extra = {}) => ({
  docType, id, docDate: '2026-01-12', docStatus: 'OPEN', sumAftDisBefVAT: 100, vatSum: 18, ...extra,
} as unknown as Documents);
const snapshot = { id: 1, reportScope: 'pnl', approvalStatus: 'APPROVED', sum: 118, totalVatPayable: 18,
  totalTaxPayable: 100, date: '2026-01-01', taxPercentSnapshot: 100 };

describe('document estimates', () => {
  it('counts a classified document without banking, validates the breakdown and applies overrides', () => {
    const d = Object.freeze(doc(1));
    expect(estimateTotals(run([d]))).toMatchObject({ current: 9, expenses: 54.5 });
    const overrides: any = new Map([['document:1', { category: 'business', subCategory: 'equipment', vat: 0, tax: 25 }]]);
    expect(expenseLines([d], period, [sub], overrides)[0].deductible).toBe(29.5);
    expect(run([doc(2, { vat: 120 })])[0].kind).toBe('excluded');
  });
  it('counts separate invoices for one payment and only one copy across duplicate imports and installments', () => {
    const payment = { id: 14, subCategoryId: 3 };
    const lines = run([doc(1, { payment, invoiceNumber: 'a' }), doc(2, { payment, invoiceNumber: 'b' }),
      doc(3, { payment: { id: 15 }, invoiceNumber: 'a' }), doc(4, { driveFileMd5: 'h' }),
      doc(5, { driveFileMd5: 'h' }), doc(6, { driveFileMd5: 'h', subIndex: 1 })]);
    expect(estimateTotals(lines).current).toBe(36);
    expect(lines.filter(l => l.reason)).toHaveLength(2);
  });
  it('uses frozen amounts once despite another source and a different current mapping', () => {
    const lines = run([doc(1, { invoiceNumber: 'a' }), doc(2, { expense: snapshot, invoiceNumber: 'a' }),
      doc(3, { expense: snapshot })]);
    expect(estimateTotals(lines)).toMatchObject({ current: 18, expenses: 100 });
  });
  it('applies only year-end depreciation inside the selected P&L dates, never annual-only documents', () => {
    const equipment = doc(1, { expense: { ...snapshot, isEquipmentSnapshot: true, reductionPercentSnapshot: 10 } });
    expect(estimateTotals(run([equipment], { ...period, pnl: true })).depreciation).toBe(0);
    expect(estimateTotals(run([equipment], year)).depreciation).toBe(11.8);
  });
  it('retains tax-only receipts and VAT-only invoices without double recognition', () => {
    const docs = [doc(1, { documentType: 'receipt', vat: null }), doc(2, { documentType: 'invoice' })];
    expect(estimateTotals(run(docs))).toMatchObject({ current: 9, expenses: 59 });
  });
  it.each([true, false])('keeps an unpaired invoice and receipt with the same number (receipt first %s)', receiptFirst => {
    const invoice = doc(receiptFirst ? 2 : 1, { documentType: 'invoice', invoiceNumber: '42' });
    const receipt = doc(receiptFirst ? 1 : 2, { documentType: 'receipt', invoiceNumber: '42', vat: null });
    const full = { ...sub, account: { ...sub.account, taxPercent: 100, vatPercent: 100 } };
    const lines = expenseLines([invoice, receipt], period, [full], new Map());
    expect(estimateTotals(lines)).toMatchObject({ current: 18, expenses: 118 });
  });
  it.each(['abc','acb','bac','bca','cab','cba'])('coalesces transitive file and invoice matches %s', order => {
    const copies = { a: { driveFileMd5: 'h' }, b: { driveFileMd5: 'h', invoiceNumber: '42' },
      c: { invoiceNumber: '42', driveFileMd5: 'other' } };
    const docs = [...order].map((key, index) => doc(index + 1, copies[key]));
    const full = { ...sub, account: { ...sub.account, taxPercent: 100, vatPercent: 100 } };
    expect(estimateTotals(expenseLines(docs, period, [full], new Map()))).toMatchObject({ current: 18, expenses: 100 });
    docs[order.indexOf('c')].expense = snapshot as any;
    expect(estimateTotals(run(docs))).toMatchObject({ current: 18, expenses: 100 });
    expect(run(docs).filter(l => l.reason === 'עותק נוסף')).toHaveLength(2);
  });
  it('keeps distinct subdocuments and isolates rejected payments from valid evidence', () => {
    const payment = { isRejected: true, privateOverride: true, subCategoryId: 88 };
    const docs = [doc(1, { driveFileMd5: 'h', subIndex: 0, payment }),
      doc(2, { driveFileMd5: 'h', subIndex: 1 }), doc(3, { payment, status: 'rejected' }),
      doc(4, { subCategoryId: null, payment: { isRejected: true, subCategoryId: 3 } })];
    expect(estimateTotals(run(docs))).toMatchObject({ current: 18, expenses: 109 });
    expect(run(docs)[0]).toEqual(run([doc(1)])[0]);
    expect(run(docs)[3].reason).toBe('ממתין לסיווג');
  });
  it.each([true, false])('assigns VAT once across windows, frozen first %s', first => {
    const frozen = doc(first ? 1 : 2, { status: 'approved', invoiceNumber: '7', vatReportingDate: '2/2026',
      expense: { ...snapshot, vatReportingDate: '2/2026' } });
    const pending = doc(first ? 2 : 1, { invoiceNumber: '7' });
    const docs = first ? [frozen, pending] : [pending, frozen];
    const feb = { ...period, from: '2026-02-01', to: '2026-02-28', labels: ['2/2026'] };
    const full = { ...sub, account: { ...sub.account, taxPercent: 100, vatPercent: 100 } };
    const totals = (p: EstimatePeriod) => estimateTotals(expenseLines(docs, p, [full], new Map()));
    expect(totals(period).current).toBe(0);
    expect(totals(feb).current).toBe(18);
    expect(totals({ ...period, to: feb.to, labels: [...period.labels, ...feb.labels] }).current).toBe(18);
    expect(totals({ ...period, pnl: true }).expenses).toBe(100);
    expect(totals({ ...feb, pnl: true }).expenses).toBe(0);
  });
  it.each([[1, 1], [1, 3], [2, 1], [2, 3]])('assigns P&L by posted month %i, posted ID %i through a bridge', (month, id) => {
    const date = '2026-0' + month + '-01';
    const other = month === 1 ? '2026-02-01' : '2026-01-01';
    const posted = doc(id, { status: 'approved', date, invoiceNumber: '7',
      expense: { ...snapshot, date, vatReportingDate: '3/2026' } });
    const bridge = doc(2, { date: '2026-03-01', invoiceNumber: '7', driveFileMd5: 'same' });
    const copy = doc(4 - id, { date: other, driveFileMd5: 'same' });
    const docs = id === 1 ? [posted, bridge, copy] : [copy, bridge, posted];
    const full = { ...sub, account: { ...sub.account, taxPercent: 100, vatPercent: 100 } };
    const expenses = (from: string, to: string) => estimateTotals(expenseLines(docs,
      { ...year, from, to }, [full], new Map())).expenses;
    expect([expenses(period.from, period.to), expenses('2026-02-01', '2026-02-28'),
      expenses(period.from, '2026-02-28')]).toEqual(month === 1 ? [100, 0, 100] : [0, 100, 100]);
  });
  it('falls back to January when a February asset fails validation', () => {
    const bad = doc(1, { invoiceNumber: '7', expense: { ...snapshot, date: '2026-02-01',
      isEquipmentSnapshot: true, reductionPercentSnapshot: 10, activationDate: '2026-01-01' } });
    expect(estimateTotals(run([bad, doc(2, { invoiceNumber: '7' })], { ...period, pnl: true })).expenses).toBe(54.5);
  });
  it('does not reserve the VAT period for an unusable frozen copy', () => {
    const frozen = doc(1, { status: 'approved', invoiceNumber: '7',
      expense: { ...snapshot, totalVatPayable: null, vatReportingDate: '2/2026' } });
    expect(estimateTotals(run([frozen, doc(2, { invoiceNumber: '7' })])).current).toBe(9);
  });
  it('filters VAT labels independently of annual dates', () => {
    const d = doc(1, { date: '2025-12-01', vatReportingDate: '1/2026' });
    expect(run([d])).toHaveLength(1);
    expect(run([d], year)).toHaveLength(0);
    expect(run([doc(2, { vatReportingDate: '2/2026' })])).toHaveLength(0);
  });
  it('excludes rejected, private, deleted, missing classification and annual-only documents from VAT', () => {
    const docs = [doc(1, { status: 'rejected' }), doc(2, { payment: { privateOverride: true } }),
      doc(3, { deletedAt: new Date() }), doc(4, { subCategoryId: null }),
      doc(5, { documentKind: 'ANNUAL_DOCUMENT', status: 'not_an_expense' })];
    expect(estimateTotals(run(docs)).current).toBe(0);
    expect(run(docs, year).filter(l => l.reason === 'מיועד לדוח שנתי בלבד')).toHaveLength(1);
  });
  it('uses the pure annual schedule for prior equipment and never deducts acquisition twice', () => {
    const e = { ...snapshot, isEquipmentSnapshot: true, sum: 1000, reductionPercentSnapshot: 10, taxPercentSnapshot: 45 };
    const d = doc(1, { expense: e });
    expect(estimateTotals(run([d]))).toMatchObject({ current: 0, equipment: 18 });
    expect(estimateTotals(run([d], year))).toMatchObject({ depreciation: 45, expenses: 0 });
    expect(estimateTotals(run([doc(2, { expense: { ...e, date: '2025-01-01' } })], year)).depreciation).toBe(45);
  });
  it('pairs receipt and invoice once, and subtracts credits', () => {
    const pair = [doc(1, { documentType: 'invoice_receipt_pair', pairedWithDocumentId: 2, vat: null }),
      doc(2, { documentType: 'invoice', pairedWithDocumentId: 1, status: 'paired' })];
    expect(estimateTotals(run(pair)).current).toBe(9);
    expect(estimateTotals(run([...pair, doc(3, { documentType: 'credit_invoice', amount: -118, vat: -18 })])).current).toBe(0);
  });
  it('counts only issued income, not payments, drafts, cancelled copies or duplicate invoices', () => {
    const invoice = issued('TAX_INVOICE', 1);
    const lines = incomeLines([invoice, invoice, issued('RECEIPT', 2), issued('TAX_INVOICE', 3, { isCancelled: true }),
      issued('TAX_INVOICE', 4, { docStatus: 'DRAFT' }), issued('CREDIT_INVOICE', 5)], period);
    expect(lines).toHaveLength(2);
    expect(estimateTotals(lines)).toMatchObject({ profit: 0, vat: 0 });
    expect(incomeLines([issued('RECEIPT', 6, { vatSum: 0 })], { ...year, exempt: true })).toHaveLength(1);
  });
});

describe('estimate authorization and read isolation', () => {
  const req: any = { user: { role: 'user', firebaseId: 'owner' } };
  const query = { kind: 'vat' as const, businessNumber: 'one', from: period.from, to: period.to };
  function setup() {
    const linked = jest.fn().mockResolvedValue(false);
    const business = { findOne: jest.fn().mockResolvedValue({ id: 1, businessType: BusinessType.LICENSED,
      vatReportingType: VATReportingType.MONTHLY_REPORT }) };
    const user = { findOne: jest.fn().mockResolvedValue({ index: 17, role: [UserRole.REGULAR] }) };
    const qb = { leftJoinAndMapOne: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), getMany: jest.fn().mockResolvedValue([]) };
    const issuedDocs = { find: jest.fn().mockResolvedValue([]) };
    const files = { find: jest.fn().mockResolvedValue([]) };
    const repos = new Map<any, any>([[User,user], [Business,business], [Documents,issuedDocs],
      [ExtractedDocument, { createQueryBuilder: () => qb }], [Expense, files]]);
    const management = jest.fn().mockResolvedValue([]);
    const controller = new DocumentEstimateController({ query: management, getRepository: (entity: any) => repos.get(entity) } as any,
      { isRepresentedByAccountant: linked, expandPeriodLabelsInRange: () => period.labels } as any,
      { hasModuleAccess: async () => true } as any, { getMergedExpenseCatalog: async () => [sub] } as any,
      { forUser: async () => ({}) } as any);
    return { controller, management, linked, user, business, qb, issuedDocs, files };
  }
  it.each([
    ['2024-01-01', '2024-02-29', 0.17],
    ['2025-12-01', '2026-01-31', 0.18],
    ['2024-12-01', '2025-01-31', null],
    ['2000-01-01', '2000-01-31', null],
  ] as const)('returns a single configured estimate rate for %s through %s or null', async (from, to, vatRate) => {
    const { controller } = setup();
    expect(await controller.read(req, { ...query, from, to })).toMatchObject({ mode: 'estimate', vatRate });
    expect(await controller.read(req, { ...query, from, to, kind: 'pnl' })).not.toHaveProperty('vatRate');
  });
  it('only reads scoped sources, including when no bank is connected', async () => {
    const { controller, qb, issuedDocs } = setup();
    expect(await controller.read(req, query)).toMatchObject({ mode: 'estimate', lines: [], totals: { vat: 0 } });
    expect(qb.where).toHaveBeenCalledWith(expect.any(String), { uid: 'owner', bn: 'one', userId: 17 });
    expect(issuedDocs.find).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ issuerBusinessNumber: 'one' }) }));
  });
  it('keeps February evidence for a January VAT label on a March copy within the same business', async () => {
    const { controller, qb } = setup();
    qb.getMany.mockResolvedValue([
      doc(1, { invoiceNumber: '7', date: '2026-03-01', vatReportingDate: '1/2026' }),
      doc(2, { invoiceNumber: '7', status: 'approved', date: '2026-02-01', vatReportingDate: '2/2026',
        expense: { ...snapshot, date: '2026-02-01', vatReportingDate: '2/2026' } }),
    ]);
    expect(await controller.read(req, query)).toMatchObject({ totals: { current: 0 } });
    expect(qb.where).toHaveBeenCalledWith('d.userId=:userId AND d.businessNumber=:bn AND d.deletedAt IS NULL',
      { uid: 'owner', userId: 17, bn: 'one' });
    expect(qb.andWhere).not.toHaveBeenCalled();
    expect(qb.select).toHaveBeenCalledWith(expect.arrayContaining(['e.vatReportingDate', 'd.vatReportingDate', 'd.invoiceNumber']));
  });
  it.each([true, false])('reads both sides of the P&L cutoff, February posted %s', async later => {
    const { controller, qb, files, management } = setup();
    const date = later ? '2026-02-01' : period.from;
    const posted = doc(2, { invoiceNumber: '7', status: 'approved', date, expense: { ...snapshot, date } });
    const copy = doc(1, { invoiceNumber: '7', date: later ? period.from : '2026-02-01' });
    qb.getMany.mockResolvedValue(later ? [copy, posted] : [posted, copy]);
    expect(await controller.read(req, { ...query, kind: 'pnl' })).toMatchObject({ totals: { expenses: later ? 0 : 100 } });
    expect(qb.where).toHaveBeenCalledWith('d.userId=:userId AND d.businessNumber=:bn AND d.deletedAt IS NULL',
      { uid: 'owner', userId: 17, bn: 'one' });
    expect(qb.andWhere).not.toHaveBeenCalled();
    expect(files.find).toHaveBeenCalledWith({
      where: { userId: 'owner', businessNumber: 'one', sourceDocumentId: expect.anything(), file: expect.anything() },
      select: expect.arrayContaining(['id', 'file', 'date', 'activationDate', 'totalTaxPayable']),
    });
    expect(management).toHaveBeenCalledWith(expect.stringContaining('home_beta_item_override'),
      ['owner', 'one', [-1], [1]]);
  });
  it('rejects a foreign business and exempt VAT request', async () => {
    const { controller, business } = setup();
    business.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({ businessType: BusinessType.EXEMPT });
    await expect(controller.read(req, query)).rejects.toThrow('Forbidden');
    expect(business.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { businessNumber: 'one', firebaseId: 'owner' } }));
    await expect(controller.read(req, query)).rejects.toThrow('Forbidden');
  });
  it('keeps self-management official and re-evaluates the next business', async () => {
    const { controller, management } = setup();
    management.mockResolvedValueOnce([{ management: 'self' }]).mockResolvedValue([{ management: 'external' }]);
    expect(await controller.read(req, query)).toEqual({ mode: 'official' });
    expect(await controller.read(req, { ...query, businessNumber: 'two', kind: 'pnl' })).toMatchObject({ mode: 'estimate', pnl: true });
  });
  it('preserves official handling for delegated access, admins and linked or newly relinked owners', async () => {
    const { controller, user, linked } = setup();
    const official = { mode: 'official' };
    expect(await controller.read({ ...req, isDelegatedAccess: true }, query)).toEqual(official);
    user.findOne.mockResolvedValueOnce({ role: [UserRole.ADMIN] });
    expect(await controller.read(req, query)).toEqual(official);
    linked.mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await controller.read(req, query)).toEqual(official);
    expect(await controller.read(req, query)).toEqual(official);
  });
});
