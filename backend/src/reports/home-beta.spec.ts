import { betaEligible, HomeBetaController } from './home-beta.controller';
import { homePeriod, summarizeHome, safeHomeFiles } from './home-beta.model';

import { saveHomeRule } from './home-beta.rules';
import { loadItemOverrides, applyReviewOverrides } from './home-beta.overrides';
import { calculateHome } from './home-beta.calculation';
import { buildHomeZip, homeZipName } from './home-beta.zip';
import AdmZip = require('adm-zip');
import { ONBOARDING_IDENTITIES } from '../demo-data/onboarding/access';
import { fileKey } from '../demo-data/onboarding/webinar-links';
import { webinar } from '../demo-data/onboarding/webinar-scenario';
import { syntheticReceiptPdf } from '../demo-data/onboarding/receipt-pdf';
import { homePreparationOnly } from '../guards/home-preparation';
import { DEMO_PROFILES } from '../demo-data/profiles';
import { User } from '../users/user.entity';
import { Business } from '../business/business.entity';
import { ModuleName } from '../enum';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { ExtractedDocument } from '../documents/extracted-document.entity';

const demo = { email: DEMO_PROFILES[0].email, role: ['REGULAR'] } as any;
const ordinary = { email: 'ordinary@example.invalid', role: ['REGULAR'] } as any;
const req = { user: { role: 'user', firebaseId: 'demo' } } as any;
describe('home beta', () => {
  it('offers mapped annual and technical choices outside the P&L rate catalog', () => {
    const card = {id: 4, category: {name: 'בנק, אשראי ותנועות'}, name: 'חיוב אשראי חודשי',
      isPrivate: false, approvalStatus: 'APPROVED', account: {isActive: true, reportScope: 'technical'}};
    const options = HomeBetaController.prototype['options']([
      card, {...card, id: 5, account: {isActive: true, reportScope: 'annual'}},
      {...card, id: 6, systemKey: 'protected'}, {...card, id: 7, approvalStatus: 'PENDING'},
      {...card, id: 8, account: {...card.account, isActive: false}},
    ] as any, true);
    expect(options.map(({id, scope, tax, vat}) => ({id, scope, tax, vat}))).toEqual([
      {id: 4, scope: 'technical', tax: null, vat: null}, {id: 5, scope: 'annual', tax: null, vat: null},
    ]);
  });

  it('projects the scoped Bill and masked digits independently of linked and standalone expenses', () => {
    const bill = { id: 8, billName: 'סטודיו', usageType: 'business' };
    const invoice = { documentKind: 'EXPENSE_INVOICE', status: 'pending_review' };
    const view = summarizeHome([
      { externalTransactionId: 'card', homeBill: bill, source: { sourceType: 'CREDIT_CARD', sourceName: '12345678', aspspCode: '10023' }, amount: -60 },
      { externalTransactionId: 'bank', homeBill: bill, source: { sourceType: 'BANK_ACCOUNT', sourceName: '12341001-ILS' }, amount: -50 },
      { externalTransactionId: 'other', billId: 9, amount: -10 },
    ] as any, [
      { ...invoice, id: 1 }, { ...invoice, id: 2, matchedTransactionId: 7 },
      { ...invoice, id: 3, status: 'approved' }, { ...invoice, id: 4, status: 'rejected' },
      { ...invoice, id: 5, documentKind: 'ANNUAL_DOCUMENT' },
      { ...invoice, id: 6, pairedWithDocumentId: 7, documentType: 'invoice_receipt_pair' },
      { ...invoice, id: 7, pairedWithDocumentId: 6, status: 'paired' },
    ] as any);
    expect(view.rows.map(r => r.account?.id)).toEqual([8, 8, undefined]);
    expect(view.rows[0]).toMatchObject({ lastFour: '5678', providerCode: '10023',
      account: { id: 8, name: 'סטודיו', usage: 'business' } });
    expect(view.rows[1].lastFour).toBe('1001');
    expect(view.documents.filter(d => d.standaloneExpense).map(d => d.id)).toEqual([1, 3, 6]);
    expect(view.rows).toHaveLength(3);
  });

  it('exposes a distinct shekel fee without its stale purchase currency', () => {
    const shared = { currency: 'ILS', originalAmount: 13.8, originalCurrency: 'EUR' };
    const overview = summarizeHome([
      { ...shared, merchantName: 'עמלת עסקאות מט"ח בחו"ל', amount: -1.47 },
      { ...shared, merchantName: 'GOOGLE*WORKSPACE', amount: -48.86 },
    ] as any, []);
    expect(overview.rows[0]).toMatchObject({
      amount: -1.47, ils: -1.47, originalAmount: null, originalCurrency: null, cardFxFee: true,
    });
    expect(overview.rows[1]).toMatchObject({
      amount: -48.86, originalAmount: 13.8, originalCurrency: 'EUR', cardFxFee: false,
    });
  });

  it('allows owners with AI access and keeps delegated and impersonation boundaries', async () => {
    const admin = { ...req, user: { role: 'agent' }, isAdminImpersonation: true };
    const aiDenied = jest.fn().mockResolvedValue(false);
    const aiAllowed = jest.fn().mockResolvedValue(true);
    await expect(betaEligible(ordinary, req, aiDenied)).resolves.toBe(false);
    await expect(betaEligible(ordinary, req, aiAllowed)).resolves.toBe(true);
    aiAllowed.mockClear();
    await expect(betaEligible(demo, req, aiDenied)).resolves.toBe(true);
    await expect(betaEligible({ ...ordinary, role: ['ADMIN'] }, req, aiDenied)).resolves.toBe(true);
    await expect(betaEligible(ordinary, admin, aiAllowed)).resolves.toBe(false);
    await expect(betaEligible(demo, admin, aiDenied)).resolves.toBe(true);
    await expect(betaEligible(demo, { ...admin, isDelegatedAccess: true }, aiAllowed)).resolves.toBe(false);
    expect(aiAllowed).not.toHaveBeenCalled();
  });

  it('rejects an unowned target before catalog access, writes or file moves', async () => {
    const ctx = { uid: 'demo', banking: true, expenses: true, business: {businessType:'exempt'} };
    const controller = Object.assign(Object.create(HomeBetaController.prototype), {
      read: jest.fn().mockResolvedValue({ctx, result: {rows:[{id:'tx',billId:2,editable:true,kind:'business'}]}}),
      db: {getRepository: (entity:any) => ({
        findOne: jest.fn().mockResolvedValue(entity === User ? demo : null)
      }), transaction: jest.fn()},
      catalogContext:{forUser:jest.fn()}, drive:{moveFile:jest.fn()},
    });
    await expect(controller.classify(req,{business:'123',targetBusiness:'999',id:'tx'})).rejects.toMatchObject({status:403});
    await expect(controller.classificationOptions(req,'999')).rejects.toMatchObject({status:403});
    expect(controller.catalogContext.forUser).not.toHaveBeenCalled();
    expect(controller.db.transaction).not.toHaveBeenCalled();
    expect(controller.drive.moveFile).not.toHaveBeenCalled();
  });

  it('serves the AI-only owner overview without opening bank or expense actions', async () => {
    const db = {
      getRepository: jest.fn((entity) => {
        if (entity === User) return { findOne: async () => ({ ...ordinary, index: 1, hasOpenBanking: true }) };
        if (entity === Business) return { findOne: async () => ({ id: 4, businessNumber: '123' }) };
        throw new Error('An AI-only owner must not load bank or expense rows');
      }),
      query: jest.fn().mockResolvedValue([]),
    };
    const billing = { hasModuleAccess: jest.fn(async (_, module) => module === ModuleName.AI) };
    const shared = { isRepresentedByAccountant: jest.fn().mockResolvedValue(false) };
    const controller = new HomeBetaController(db as any, shared as any, billing as any, null, null, null, null, null, null, null);
    await expect(controller.overview(req, '123', '2026-11')).resolves.toMatchObject({
      banking: false, expenses: false, rows: [], documents: [], calculation: null,
    });
    await expect(controller.enter(req, '123')).rejects.toMatchObject({ status: 403 });
    expect(billing.hasModuleAccess).toHaveBeenCalledWith('demo', ModuleName.AI, false, false);
  });
  it('requires the owner and expense access to preview an imported email file', async () => {
    const getImportedEmailFile = jest.fn().mockResolvedValue({ contentType: 'application/pdf', filename: 'test.pdf', buffer: Buffer.from('test') });
    const controller = new HomeBetaController(null, null, null, { getImportedEmailFile } as any, null, null, null, null, null, null);
    const scope = jest.spyOn(controller as any, 'scope').mockResolvedValue({ uid: 'demo', expenses: false });
    const response = { setHeader: jest.fn(), send: jest.fn() };
    await expect(controller.viewMailFile(req, '123', 7, response as any)).rejects.toMatchObject({ status: 403 });
    await expect(controller.viewMailFile({ ...req, isDelegatedAccess: true }, '123', 7, response as any))
      .rejects.toMatchObject({ status: 403 });
    expect(getImportedEmailFile).not.toHaveBeenCalled();
    scope.mockResolvedValue({ uid: 'demo', expenses: true });
    await controller.viewMailFile(req, '123', 7, response as any);
    expect(getImportedEmailFile).toHaveBeenCalledWith('demo', '123', 7);
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(response.send).toHaveBeenCalledWith(Buffer.from('test'));
  });

  it('counts a retained match when the document is dated outside the displayed bank period', async () => {
    function query(rows: unknown[]) {
      const builder = {
        leftJoinAndSelect: jest.fn(), leftJoinAndMapOne: jest.fn(), leftJoin: jest.fn(),
        select: jest.fn(), where: jest.fn(), andWhere: jest.fn(), orderBy: jest.fn(), addOrderBy: jest.fn(),
        getMany: jest.fn().mockResolvedValue(rows),
      };
      for (const method of Object.entries(builder).filter(([name]) => name !== 'getMany').map(([, method]) => method))
        method.mockReturnValue(builder);
      return builder;
    }
    const tx = query([{
      externalTransactionId: 'pay', category: 'חשמל', amount: -100, transactionDate: '2026-11-01',
      slim: { id: 10, isRecognized: true, matchedDocumentId: 7 },
    }]);
    const docs = query([{ id: 7, matchedTransactionId: 10, date: '2026-10-31' }]);
    const db = {
      getRepository: jest.fn(entity => entity === FullTransactionCache ? { createQueryBuilder: () => tx }
        : entity === ExtractedDocument ? { createQueryBuilder: () => docs } : { findOne: async () => null }),
      query: jest.fn().mockResolvedValue([]),
    };
    const controller = new HomeBetaController(db as any, null, null, null, null, null, null, null, null, null);
    const business = {businessType: undefined as string};
    jest.spyOn(controller as any, 'scope').mockResolvedValue({
      uid: 'demo', owner: { index: 1, hasOpenBanking: true }, business, keys: ['demo', 1], banking: true, expenses: true,
    });
    await expect(controller.overview(req, '123', '2026-11')).resolves.toMatchObject({ linked: 1, missing: 0 });
    expect(docs.andWhere).toHaveBeenCalledWith(expect.stringContaining('OR d.id IN (:...linkedIds) OR d.pairedWithDocumentId IN'), expect.objectContaining({ linkedIds: [7] }));
    await expect(controller.overview(req, '123', '2026M11')).rejects.toMatchObject({status:400});
    business.businessType = 'EXEMPT';
    await expect(controller.overview(req, '123', '2026-11')).rejects.toMatchObject({status:400});
    const range = {from:'2026-11-01', until:'2026-12-01'};
    const snapshot = await (controller as any).read(req, '123', '2026M11');
    expect(snapshot.range).toEqual(range);
    expect(snapshot.result.linked).toBe(1);
    await expect((controller as any).read(req,'123','intro')).rejects.toMatchObject({status:400});
    const session={session_key:'key',business_number:'123',state:'running',first_day:'2026-10-01',
      last_day:'2026-12-27',run_ids:['11111111-1111-1111-1111-111111111111'],live_save:1};
    db.query.mockResolvedValueOnce([session]);
    const live=await (controller as any).read(req,'123','intro',true,'foreign');
    expect(live.range).toEqual({from:'2026-10-01',until:'2026-12-28'});
    expect(live.onboarding).toMatchObject({key:'key',saving:true});
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('FROM email_import_runs'),['demo',session.run_ids[0]]);
    db.query.mockResolvedValueOnce([session]);
    await expect(controller.acknowledge(req,{business:'123',key:'key'})).rejects.toMatchObject({status:409});
    db.query.mockResolvedValueOnce([{...session,live_save:0,state:'completed'}]).mockResolvedValueOnce({affectedRows:1});
    await expect(controller.acknowledge(req,{business:'123',key:'key'})).resolves.toEqual({ok:true});
    await expect(controller.acknowledge({...req,isDelegatedAccess:true},{business:'123',key:'key'})).rejects.toMatchObject({status:403});
    expect(tx.andWhere).toHaveBeenCalledWith('c.transactionDate>=:from AND c.transactionDate<:until', range);
    expect(docs.andWhere).toHaveBeenCalledWith(expect.stringContaining('d.date>=:from AND d.date<:until'),
      expect.objectContaining({...range, linkedIds:[7]}));
  });

  it('separates exempt calendar months across leap days and year boundaries', () => {
    expect(homePeriod('2024M01',true)).toEqual({from:'2024-01-01',until:'2024-02-01'});
    expect(homePeriod('2024M02',true)).toEqual({from:'2024-02-01',until:'2024-03-01'});
    expect(homePeriod('2026M12',true)).toEqual({from:'2026-12-01',until:'2027-01-01'});
    expect(homePeriod('2026',true)).toEqual(homePeriod('2026'));
    for (const key of ['2026M00','2026M13','2026M1','2026-01','2026M02 ']) {
      expect(() => homePeriod(key,true)).toThrow();
    }
  });

  it('uses the whole calendar year for annual dashboard selections', () => {
    expect(homePeriod('2024')).toEqual({ from: '2024-01-01', until: '2025-01-01' });
    for (const key of ['202', '2026-00', '2026-13', '2026-01-01', '2026 ', '2100']) {
      expect(() => homePeriod(key)).toThrow();
    }
  });

  it('uses exclusive end of calendar pairs across years', () => {
    expect(homePeriod('2026-11')).toEqual({ from: '2026-11-01', until: '2027-01-01' });
    expect(() => homePeriod('2026-12')).toThrow();
  });
  it('requires uploaded evidence even for physical documents', () => {
    const p = { category: 'work', amount: -10, slim: { id: 1, isRecognized: true, matchedDocumentId: 7 } };
    const data = summarizeHome(
      [
        p,
        { ...p, slim: { id: 2, isRecognized: true, hasPhysicalDocument: true } },
        { ...p, slim: { id: 3, isRecognized: true } },
        { ...p, sub: { isPrivate: true } },
        { ...p, amount: 10 },
        { ...p, slim: { ...p.slim, id: 4 } },
      ] as any,
      [{ id: 7, matchedTransactionId: 1 }] as any,
    );
    expect(data).toMatchObject({ businessCount: 4, linked: 1, missing: 3, total: 40 });
    expect(data.rows[5]).toMatchObject({ documentId: null, evidence: 'missing' });
  });

  it('exempts income and bank fees from missing evidence while keeping fees in business totals', () => {
    const fee = { category: 'bank', amount: -10,
      sub: { isPrivate: false, account: { code: '61100' } } };
    const data = summarizeHome([
      fee,
      { category: 'office', amount: -20, slim: { id: 1, isRecognized: true } },
      { amount: 334 },
    ] as any, []);
    expect(data).toMatchObject({ businessCount: 2, total: 30, missing: 1, notRequired: 1 });
    expect(data.rows.map(row => row.evidence)).toEqual(['not-required', 'missing', 'not-required']);
  });

  it('keeps missing evidence actionable for approved and reported payments', () => {
    const payment = { category: 'work', amount: -10 };
    const data = summarizeHome([
      { ...payment, slim: { id: 1, isRecognized: true, confirmed: true, taxPercent: 75 } },
      { ...payment, slim: { id: 2, isRecognized: true, isLocked: true, vatReportingDate: '10/2026' } },
      { ...payment, slim: { id: 3, reviewDisposition: 'annual', isLocked: true, annualReportingYear: 2026 } },
    ] as any, []);
    expect(data.missing).toBe(2);
    expect(data.rows).toMatchObject([
      { evidence: 'missing', editable: false, readOnlyReason: 'approved', taxPercent: 75 },
      { evidence: 'missing', editable: false, readOnlyReason: 'reported', canAttachDocument: true },
      { evidence: 'missing', editable: false, readOnlyReason: 'reported', canAttachDocument: true, annual: true },
    ]);
    const attached = summarizeHome([
      { ...payment, slim: { id: 1, isRecognized: true, confirmed: true } },
    ] as any, [{ id: 7, matchedTransactionId: 1, status: 'attached' }] as any);
    expect(attached.rows[0]).toMatchObject({
      evidence: 'linked', editable: false, documentId: null, documentIds: [7],
    });
  });
  it('distinguishes annual classification and manual routing from other blocked rows', () => {
    const base = { amount: -12, category: 'test', reportScope: 'annual' };
    const result = summarizeHome([
      base,
      { ...base, slim: { reportScope: 'pnl', reviewDisposition: 'annual' } },
      { ...base, slim: { reportScope: 'technical' } },
      { ...base, slim: { reportScope: 'pnl', reviewDisposition: 'deferred' } },
      { ...base, amount: 12, slim: { reportScope: 'annual' } },
    ] as any, []);
    expect(result.rows.map(r => r.annual)).toEqual([true, true, false, false, true]);
    expect(result.rows[4].kind).toBe('income');
    expect(result.rows.map(r => r.editable)).toEqual([true, true, true, false, true]);
    expect(result.rows[2]).toMatchObject({ technical: true, kind: 'other', evidence: 'not-required' });
    expect(result.businessCount).toBe(0);
  });

  it.each(['annual', 'technical'])('keeps closed %s payments read-only', reportScope => {
    const rows = [{isLocked: true}, {confirmed: true}, {slim: {isLocked: true}},
      {slim: {confirmed: true}}, {slim: {isRejected: true}}].map(flags => ({amount: -20, reportScope, ...flags}));
    expect(summarizeHome(rows as any, []).rows.every(row => !row.editable)).toBe(true);
  });

  it('requires no document for private miscellaneous while business miscellaneous still needs one', () => {
    const misc = { amount: -22.99, category: 'שונות', subCategory: 'שונות', sub: { isPrivate: false } };
    const overview = summarizeHome([
      { ...misc, slim: { id: 1, privateOverride: true } },
      { ...misc, slim: { id: 2, isRecognized: true } },
    ] as any, []);
    expect(overview.rows.map(row => [row.kind, row.evidence])).toEqual([
      ['private', 'not-required'], ['business', 'missing'],
    ]);
    expect(overview).toMatchObject({ businessCount: 1, total: 22.99, missing: 1 });
  });

  it('uses a saved private override for one payment without changing others in its category', () => {
    const sharedCategory = { category: 'דיור והוצאות הבית', subCategory: 'חשמל', sub: { id: 5, isPrivate: false } };
    const overview = summarizeHome([
      { ...sharedCategory, amount: -342, slim: { id: 1, privateOverride: true, isRecognized: false } },
      { ...sharedCategory, amount: -206.04, slim: { id: 2, privateOverride: false, isRecognized: true } },
    ] as any, []);
    expect(overview.rows.map(row => [row.kind, row.evidence])).toEqual([
      ['private', 'missing'],
      ['business', 'missing'],
    ]);
    expect(overview).toMatchObject({ businessCount: 1, total: 206.04, missing: 1 });
  });
  const payment = {
    externalTransactionId: 'one', amount: -118, category: 'transport', subCategory: 'fuel',
    slim: { id: 1, isRecognized: true, matchedDocumentId: 7 },
    sub: { id: 30, category: { name: 'transport' }, name: 'fuel', approvalStatus: 'APPROVED', isPrivate: false,
      account: { id: 40, isActive: true, sectionId: 9, reportScope: 'pnl', type: 'expense', recognitionType: 'RECOGNIZED', vatPercent: 50, taxPercent: 50 } },
  };
  const missing = { ...payment, externalTransactionId: 'two', slim: { id: 2, isRecognized: true } };
  const doc = { id: 7, documentType: 'tax_invoice_receipt', documentKind: 'EXPENSE_INVOICE', matchedTransactionId: 1,
    status: 'pending_review', vat: '18', amount: '118', currency: 'ILS' };
  function project(payments: any[], docs: any[], showVat = true, rules = new Map(), period = '2026-11', catalog: any[] = []) {
    return calculateHome(payments, summarizeHome(payments, docs).rows, docs, period, showVat, rules, catalog);
  }
  it('uses the transaction year for the onboarding period with either SQL date representation', () => {
    for (const transactionDate of ['2026-11-04', new Date('2026-11-04T00:00:00Z')]) {
      expect(project([{ ...missing, transactionDate }], [], true, new Map(), 'intro').estimated)
        .toEqual({ vat: 9, tax: 54.5 });
    }
  });
  it('excludes missing, private and income rows from the document estimate', () => {
    const c = project([payment, missing, { ...missing, externalTransactionId: 'income', amount: 30 },
      { ...missing, externalTransactionId: 'private', sub: { isPrivate: true } }],
      [{ ...doc, vat: '12' }]);
    expect(c.documented).toEqual({ vat: 6, tax: 56 });
    expect(c.estimated).toEqual({ vat: 9, tax: 54.5 });
    expect(c.amounts).toEqual({ vat: 15, tax: 110.5 });
    expect(c.categories[0].gross).toBe(118);
    expect(project([missing], []).amounts.vat).toBe(9);
    expect(project([payment, missing], [doc], false).amounts).toEqual({ vat: null, tax: 118 });
  });
  it('reserves ambiguous payments and replaces the estimate with actual evidence', () => {
    const tx = { ...missing, transactionDate: '2026-11-04' };
    const pending = { ...doc, matchedTransactionId: null, date: '2026-11-01', amount: '117',
      vat: '12', category: 'transport', subCategory: 'fuel' };
    const other = { ...tx, externalTransactionId: 'three', slim: { id: 3, isRecognized: true } };
    const result = project([tx, other], [pending], true, new Map(), '2026-11', [payment.sub]);
    expect(result.estimateIds).toEqual([]);
    expect(result.amounts).toEqual({ vat: 6, tax: 55.5 });
    expect(project([{ ...tx, transactionDate: '2026-11-05' }], [pending]).estimateIds).toEqual(['two']);
    expect(project([tx], [{ ...pending, date: '2026-11-20', amount: '118', driveFileId: 'manual' }]).estimateCount).toBe(0);
    expect(project([tx, tx], []).estimateCount).toBe(1);
    const linked = project([{ ...tx, slim: { ...tx.slim, matchedDocumentId: 7 } }],
      [{ ...pending, matchedTransactionId: 2 }]);
    expect(linked.estimateCount).toBe(0);
    expect(linked.documented).toEqual(result.amounts);
    expect(linked.amounts).toEqual(linked.documented);
  });
  const office = { ...payment.sub, name: 'הוצאות משרד', category: { name: 'עסק' },
    account: { ...payment.sub.account, vatPercent: 100, taxPercent: 100 } };
  const purchases = [23, 24].map(day => ({ ...missing, externalTransactionId: 'purchase-' + day,
    transactionDate: '2026-11-' + day, amount: -349.95, currency: 'ILS', category: 'עסק', subCategory: office.name,
    slim: { id: day, isRecognized: true }, sub: office }));
  const pendingOffice = { ...doc, matchedTransactionId: null, date: '2026-11-23', amount: '349.95',
    vat: '53.38', vatTaxableBase: '296.57', vatExemptAmount: '0', driveFileId: 'file', supplier: 'קרביץ' };
  it('projects one pending document across two equal payments and replaces it on linking and approval', () => {
    const amounts = { vat: 53.38, tax: 296.57 };
    const before = project(purchases, [pendingOffice], true, new Map(), '2026-11', [office]);
    expect(before).toMatchObject({ amounts, estimated: amounts, estimateCount: 1, excluded: 0,
      estimateIds: ['purchase-23', 'purchase-24'], documented: { vat: null, tax: null } });
    expect(before.categories[0].lines).toMatchObject([{source: 'estimate', amounts}]);
    const linked = { ...pendingOffice, matchedTransactionId: 23 };
    const paid = [{ ...purchases[0], slim: { ...purchases[0].slim, matchedDocumentId: 7 } }, purchases[1]];
    for (const evidence of [linked, { ...linked, status: 'approved', confirmedExpenseId: 9,
      expense: { id: 9, approvalStatus: 'APPROVED', documentVatAmount: 53.38, totalVatPayable: 53.38, totalTaxPayable: 296.57 } }]) {
      expect(project(paid, [evidence])).toMatchObject({documented: amounts, estimated: amounts,
        amounts: {vat: 106.76, tax: 593.14}, estimateIds: ['purchase-24'], estimateCount: 1});
    }
  });

  it('uses actual pending document VAT, separates missing purchases and handles exemptions and zero', () => {
    const different = { ...pendingOffice, vat: '18', vatTaxableBase: '100', vatExemptAmount: '231.95' };
    expect(project([...purchases, missing], [different])).toMatchObject({
      amounts: {vat: 27, tax: 386.45}, estimated: {vat: 27, tax: 386.45}, estimateCount: 2,
    });
    expect(project(purchases, [pendingOffice], false).estimated).toEqual({vat: null, tax: 349.95});
    expect(project(purchases, [{...pendingOffice, documentType:'receipt', vat:null}]).estimated)
      .toEqual({vat: 0, tax: 349.95});
    expect(project(purchases, [{...pendingOffice, documentType:'invoice'}]).estimated)
      .toEqual({vat: 53.38, tax: 0});
  });

  it('leaves competing, incomplete or inconsistent pending links unpriced', () => {
    const rule = {category:'עסק', subCategory:office.name, vat:0, tax:100};
    for (const view of [
      project(purchases, [pendingOffice, {...pendingOffice, id:8}]),
      project(purchases, [{...pendingOffice, vat:null}]),
      project(purchases, [pendingOffice], true, new Map([['transaction:24', rule]])),
      project([purchases[0], {...purchases[1], isLocked:true}], [pendingOffice]),
      project([purchases[0], {...purchases[1], sub:null}], [pendingOffice]),
    ]) expect(view).toMatchObject({estimated:{vat:null,tax:null}, estimateCount:0, estimateIds:[]});
  });

  it('uses item rates, preserves agorot and skips incomplete links and missing FX', () => {
    const rules = new Map([['transaction:2', { category: 'transport', subCategory: 'fuel', vat: 25, tax: 34 }]]);
    expect(project([missing], [], true, rules).estimated).toEqual({ vat: 4.5, tax: 38.59 });
    expect(project([payment], []).estimateCount).toBe(0);
    expect(project([{ ...missing, currency: 'USD' }], []).estimateCount).toBe(0);
    expect(project([{ ...missing, vatPercent: 0, taxPercent: 75 }], []).estimated).toEqual({ vat: 0, tax: 88.5 });
  });
  it('counts standalone invoices for VAT, receipts for tax, a linked pair once and no rejected evidence', () => {
    const invoice = { ...doc, documentType: 'invoice', category:'transport', subCategory:'fuel', matchedTransactionId:null };
    const receipt = { ...invoice, id:8, documentType:'receipt',vat:null };
    expect(project([], [invoice],true,new Map(),'2026-11',[payment.sub]).amounts).toEqual({vat:9,tax:0});
    expect(project([], [receipt],true,new Map(),'2026-11',[payment.sub]).amounts).toEqual({vat:0,tax:59});
    expect(project([payment],[{...doc, documentType:'invoice_receipt_pair',pairedWithDocumentId:8},
      {...invoice,id:8,status:'paired',pairedWithDocumentId:7}]).amounts).toEqual({vat:9,tax:54.5});
    const rejected = {...doc, status:'rejected', rejectionReason:'duplicate'};
    expect(project([payment],[rejected]).amounts).toEqual({vat:null,tax:null});
    expect(summarizeHome([payment] as any,[rejected] as any)).toMatchObject({
      rejected:1,missing:0,documents:[{rejectionReason:'duplicate',linkable:false}]});
  });
  it('leaves unsupported amounts out and preserves zero as a real value', () => {
    for (const d of [{ ...doc, vat: null }, { ...doc, vat: 500 }]) {
      expect(project([payment], [d]).excluded).toBe(1);
    }
    expect(project([payment], [{ ...doc, vat: 0 }]).amounts.vat).toBe(0);
    expect(project([payment], [{ ...doc, currency: 'USD' }]).excluded).toBe(1);
  });
  const fuel = { ...payment.sub, id: 55, account: { ...payment.sub.account, vatPercent: 25, taxPercent: 34 } };
  const insurance = { ...payment.sub, id: 56, name: 'insurance' };
  const custom = { category: 'transport', subCategory: 'fuel', vat: 66.67, tax: 0 };
  it('applies effective defaults across periods without crossing siblings, exceptions or posted snapshots', () => {
    const rules = new Map([['transaction:2', custom]]);
    const insured = { ...missing, subCategory: 'insurance', externalTransactionId: 'three',
      slim: { ...missing.slim, id: 3 } };
    for (const period of ['2025-01', '2026-11', '2027-03']) {
      const result = project([payment, { ...missing, slim:{...missing.slim,matchedDocumentId:8} },
        {...insured,slim:{...insured.slim,matchedDocumentId:9}}], [doc,{...doc,id:8,matchedTransactionId:2},{...doc,id:9,matchedTransactionId:3}], true, rules, period, [fuel, insurance]);
      expect(result.categories.map(c => c.name)).toEqual(['fuel', 'insurance']);
      expect(result.categories[0].lines[0].amounts).toEqual({ vat: 4.5, tax: 38.59 });
      expect(result.categories[0].lines[1].amounts).toEqual({ vat: 12, tax: 0 });
      expect(result.categories[1].amounts).toEqual({ vat: 9, tax: 54.5 });
    }
    for (const approvedByUserId of ['owner', 'accountant']) {
      const expense = { id: 1, approvedByUserId, documentVatAmount: 18, approvalStatus: 'APPROVED',
        totalVatPayable: 6, totalTaxPayable: 75, vatPercentSnapshot: 33.33, taxPercentSnapshot: 67 };
      const posted = project([payment], [{ ...doc, status: 'approved', expense }], true, rules, '2026-11', [fuel]);
      expect(posted.amounts).toEqual({ vat: 6, tax: 75 });
      expect(posted.categories[0].editable).toBe(false);
    }
  });

  function writer() {
    const tx = { ...missing.slim, externalTransactionId: 'two', category: 'transport', subCategory: 'fuel', businessNumber: 'A' };
    const document = { ...doc, category: 'transport', subCategory: 'fuel', matchedTransactionId: null };
    const linked = { ...document, id: 8, matchedTransactionId:2 };
    const documents = [linked, document];
    const focus = { ...missing, slim: { ...tx, matchedDocumentId:8 } };
    const view = project([focus], documents, true, new Map(), '2026-11', [fuel, insurance]);
    const records: any = { Business: { id: 1 }, SlimTransaction: focus.slim, ExtractedDocument: document,
      FullTransactionCache: { id: 20, businessNumber: 'A' } };
    const update = jest.fn();
    const manager: any = { query: jest.fn(), getRepository: (entity: any) =>
      ({ findOne: async (opts:any) => entity.name === 'ExtractedDocument' && opts.where.id===8 ? linked : records[entity.name], update }) };
    const catalog: any = { getMergedExpenseCatalog: async () => [fuel, insurance],
      resolveSubCategory: async () => ({ subCategory: insurance, ...insurance.account }),
      buildScope: jest.fn().mockReturnValue({ chartOwnerKey: 'CLIENT_A' }),
      findOrCreateVariantAccount: jest.fn().mockResolvedValue({ id: 99 }), repointSubCategoryAccount: jest.fn() };
    const ctx = { uid: 'owner', owner: { index: 1 }, business: { id: 1 } };
    const context = { userId: 'owner', businessNumber: 'A' };
    const group = view.categories[0];
    const save = (props: any) => saveHomeRule(manager, catalog, context, ctx, {
      target: group.lines[0].target, subId: fuel.id, business: 'A', period: '2026-11', vat: 66.67, tax: 0, ...props,
    }, view, [focus as any], documents as any);
    return { records, manager, update, catalog, save, group, view };
  }

  it('repoints only the selected client subcategory and refuses stale or out of scope selections', async () => {
    const { save, manager, catalog, group } = writer();
    for (const invalid of [{ tax: -1 }, { tax: 100.01 }, { vat: 5.123 }, { vat: '25' }, { subId: 99 },
      { business: 'B' }, { target: 'unknown' }, { target: group.target, subId: insurance.id }])
      await expect(save(invalid)).rejects.toThrow();
    await save({target: group.target});
    expect(catalog.findOrCreateVariantAccount).toHaveBeenCalledWith({ chartOwnerKey: 'CLIENT_A' },
      expect.objectContaining({ vatPercent: 66.67, taxPercent: 0 }), 'fuel', fuel.account, 'transport', true);
    expect(catalog.repointSubCategoryAccount).toHaveBeenCalledWith(fuel.id, 99, expect.objectContaining({businessNumber: 'A'}));
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('isolates one item, supports reassignment and clears the exception without changing a rule', async () => {
    const { save, manager, update, catalog } = writer();
    await save({});
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO home_beta_item_override'),
      ['owner', 'A', 'transaction', 2, 'transport', 'fuel', 66.67, 0]);
    expect(update).not.toHaveBeenCalled();
    await save({ subId: insurance.id, reset: true });
    expect(update).toHaveBeenCalledWith({ id: 2, userId: 'owner' },
      expect.objectContaining({ subCategoryId: insurance.id, classificationRuleId: null, classificationType: 'ONE_TIME' }));
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('DELETE'), ['owner', 'A', 'transaction', 2]);
    expect(catalog.repointSubCategoryAccount).not.toHaveBeenCalled();
  });

  it('rechecks approved, reported and locked sources before any item change', async () => {
    const { save, manager, records, update, view } = writer();
    records.SlimTransaction.isLocked = true;
    await expect(save({})).rejects.toThrow();
    records.SlimTransaction.isLocked = false;
    records.Expense = { id: 50, isReported: true };
    await expect(save({})).rejects.toThrow();
    records.Expense = null;
    records.ExtractedDocument.status = 'approved';
    await expect(save({target: view.standalone[0].target})).rejects.toThrow();
    expect(manager.query).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('includes standalone documents in totals and loads decimal exceptions into the approval preview', async () => {
    const { save, manager, update, view } = writer();
    expect(view.categories[0].lines.length).toBe(2);
    await save({ target: view.standalone[0].target, subId: insurance.id });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({id: 7}), expect.objectContaining({subCategory: 'insurance'}));
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('INSERT'),
      ['owner', 'A', 'document', 7, 'transport', 'insurance', 66.67, 0]);
    manager.query.mockResolvedValue([{ ...custom, kind: 'document', id: 7, subCategory: 'insurance', vat: '66.67' },
      { ...custom, kind: 'transaction', id: 2 }]);
    const overrides = await loadItemOverrides(manager, 'owner', 'A', [2], [7]);
    const c = { status: 'READY', categoryName: 'transport', vatPercent: 25, taxPercent: 34 };
    const rows: any[] = [{ type: 'doc_only', document: { documentId: 7 }, classification: { ...c, subCategoryName: 'insurance' } },
      { type: 'tx_only', transaction: { slimTransactionId: 2 }, classification: { ...c, subCategoryName: 'fuel' } },
      { type: 'tx_only', transaction: { slimTransactionId: 2 }, classification: { ...c, subCategoryName: 'insurance' } }];
    applyReviewOverrides(overrides, rows);
    expect(rows.map(r => r.classification.vatPercent)).toEqual([66.67, 66.67, 25]);
    expect(rows[0].classification.taxPercent).toBe(0);
  });
  it('reruns intake matching for the authenticated dashboard owner across periods and businesses', async () => {
    const scope = jest.fn().mockResolvedValue({ uid: 'demo', banking: true, expenses: true });
    const matchPendingDocuments = jest.fn().mockResolvedValue(2);
    const self = { scope, matching: { matchPendingDocuments } } as any;
    const ownRequest = { user: { ...req.user, actorFirebaseId: 'demo' } };

    await expect(HomeBetaController.prototype.rematch.call(self, ownRequest, 'a')).resolves.toEqual({ paired: 2 });
    expect(scope).toHaveBeenCalledWith(ownRequest, 'a');
    expect(matchPendingDocuments).toHaveBeenCalledWith('demo');
  });

  it('blocks matching through delegated or impersonated access and without both modules', async () => {
    const scope = jest.fn().mockResolvedValue({ uid: 'demo', banking: true, expenses: false });
    const matchPendingDocuments = jest.fn();
    const self = { scope, matching: { matchPendingDocuments } } as any;
    const ownRequest = { user: { ...req.user, actorFirebaseId: 'demo' } };

    for (const request of [
      { ...ownRequest, isDelegatedAccess: true },
      { ...ownRequest, isAdminImpersonation: true },
      { user: { ...ownRequest.user, actorFirebaseId: 'different-owner' } },
    ]) {
      await expect(HomeBetaController.prototype.rematch.call(self, request, 'a')).rejects.toMatchObject({ status: 403 });
    }
    expect(scope).not.toHaveBeenCalled();
    await expect(HomeBetaController.prototype.rematch.call(self, ownRequest, 'a')).rejects.toMatchObject({ status: 403 });
    expect(matchPendingDocuments).not.toHaveBeenCalled();
  });

  it.each(['2026-11','2026M11'])('scopes matching to the displayed unresolved documents and payments in %s', async period => {
    const matchPendingDocuments = jest.fn();
    const self: any = {
      matching: { matchPendingDocuments },
      read: async () => ({
        ctx: { banking: true, expenses: true, uid: 'demo', owner: { index: 2 } },
        range: homePeriod(period,period.includes('M')),
        eligible: [
          { id: 4, currency: 'ILS', status: 'pending_review' },
          { id: 7, status: 'approved' },
        ],
        result: {
          rows: [
            { id: 'business', canAttachDocument:true, transactionId: 3, kind: 'business', editable: true, evidence: 'missing', ils: 1 },
            { id: 'locked', canAttachDocument:true, transactionId: 2, kind: 'business', editable: false, evidence: 'missing', ils: 1 },
             { id:'cache', canAttachDocument:true, transactionId:null, kind:'unclassified', editable:true, evidence:'missing' },
            { id:'donation', canAttachDocument:true, transactionId:7, kind:'other', annual:true, editable:true, evidence:'missing' },
            { id:'private', canAttachDocument:true, transactionId: 9, kind: 'private', editable: true, evidence: 'missing', ils: 1 },
          ],
        },
      }),
    };
    await HomeBetaController.prototype.match.call(self, req, { business: 'a', period });
    expect(matchPendingDocuments).toHaveBeenCalledWith('demo', {
      businessNumber:'a',
      home:{documents:new Set([4]),payments:new Set(['business','private','donation','cache'])},
    });
  });

  it('resolves a cache-only upload strictly within the Home selection before queuing it',async()=>{
    const cache={externalTransactionId:'cache',userId:'owner',billId:null,amount:-40,businessNumber:'a'};
    const row=summarizeHome([cache as any],[]).rows[0];
    const manager={findOne:jest.fn().mockResolvedValueOnce(cache).mockResolvedValue(null),
      save:jest.fn().mockResolvedValue({id:51,businessNumber:'a'})};
    const self:any={read:async()=>({ctx:{uid:'owner',banking:true,expenses:true},result:{rows:[row]}}),
      db:{transaction:fn=>fn(manager)},review:{uploadDocAndLinkToTx:jest.fn()}};
    const file={originalname:'receipt.pdf',buffer:Buffer.from('PDF'),mimetype:'application/pdf'};
    const upload=(key:string)=>HomeBetaController.prototype.upload.call(self,{user:{firebaseId:'owner'}},'a','2026M11',0,file,key);
    await expect(upload('other')).rejects.toMatchObject({status:403});
    expect(manager.save).not.toHaveBeenCalled();
    await upload('cache');
    expect(self.review.uploadDocAndLinkToTx).toHaveBeenCalledWith('owner','a',51,file,'owner',true);
  });
  it('never treats an unknown FX conversion as shekels', () => {
    expect(
      summarizeHome(
        [{ amount: -11, currency: 'USD', category: 'software', slim: { isRecognized: true } }] as any,
        [],
      ).total,
    ).toBeNull();
  });
  it('does not authorize an expense by trusting a different business header', async () => {
    const users = {
      findOne: jest.fn().mockResolvedValue(demo),
      query: jest.fn().mockResolvedValue([{ businessNumber: 'restricted' }]),
    };
    const request = {
      ...req,
      params: { id: 2 },
      body: { businessNumber: 'self' },
      user: { ...req.user, businessNumber: 'self' },
    };
    expect(await homePreparationOnly(users as any, request, 'approvePendingExpense')).toBe(true);
    expect(await homePreparationOnly(users as any, request, 'approveMatched')).toBe(false);
    expect(await homePreparationOnly(users as any, request, 'saveTransToExpenses')).toBe(true);
  });
  it('rejects changing management when represented', async () => {
    const self: any = { scope: async () => ({ represented: true }) };
    await expect(
      HomeBetaController.prototype.choose.call(self, req, { business: 'a', mode: 'self' }),
    ).rejects.toThrow();
  });
  it('requires separate explicit confirmation of a current external package', async () => {
    const query = jest.fn();
    const self: any = {
      db: { query },
      read: async () => ({
        ctx: { keys: ['demo', 1], mode: 'external' },
        eligible: [{}],
        result: { version: 'v2' },
      }),
    };
    const confirm = (version: string, confirmed: boolean) =>
      HomeBetaController.prototype.delivered.call(self, req, {
        business: 'a',
        period: '2026-11',
        version,
        confirmed,
      });
    await expect(confirm('v1', true)).rejects.toThrow();
    await expect(confirm('v2', false)).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
    await confirm('v2', true);
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('excludes the entire original if a sibling document is outside the export', () => {
    const docs = [
      { id: 1, driveFileId: 'mixed' },
      { id: 2, driveFileId: 'clean' },
    ];
    expect(safeHomeFiles(docs, [...docs, { id: 3, driveFileId: 'mixed' }])).toEqual({
      eligible: [docs[1]],
      excludedFiles: 1,
    });
    expect(safeHomeFiles(docs, []).eligible).toEqual([]);
  });
  it('downloads shared source files once and includes only documents in the zip', async () => {
    const download = jest.fn().mockResolvedValue({ buffer: Buffer.from('fixture'), filename: '../../x.pdf' });
    const doc = { driveFileId: 'file', supplier: '../store', id: 5, date: '2026-11-01' };
    const bytes = await buildHomeZip([doc, { ...doc, id: 6 }] as any, download);
    expect(download).toHaveBeenCalledTimes(1);
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
    const entries = new AdmZip(bytes).getEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].entryName).toMatch(/^מסמכים ללא תנועה\/[^/]+\.pdf$/);
    expect(bytes.includes(Buffer.from('../store'))).toBe(false);
  });
});

describe('dashboard ZIP', () => {
  const previous = process.env.DB_DATABASE;
  beforeAll(() => { process.env.DB_DATABASE = 'keepintax-dev'; });
  afterAll(() => {
    if (previous === undefined) delete process.env.DB_DATABASE;
    else process.env.DB_DATABASE = previous;
  });
  function scenario(key: 'exempt' | 'licensed' = 'licensed') {
    const uid = 'onboarding-demo-' + key + '-v1';
    const identity = ONBOARDING_IDENTITIES[key];
    const bn = identity.id;
    const root = {
      id: 'owner:' + uid, owner_uid: uid, fixture_key: key, business_number: bn, generation: 3,
      payload: { syntheticOpenBanking: true, fixtureVersion: 1, webinarMonth:'2026-12', webinarGeneration:3 },
    };
    const fixtures = webinar(root).documents.slice(-2);
    const selected = fixtures.map((d,i) => ({
      id: i + 1, driveFileId: fileKey(root,d.fixtureId), supplier:d.supplier,
      date:d.documentDate, matchedTransactionId: i ? null : 12,
    }));
    const ctx = {uid, owner:{email:identity.email}, represented:false, business:{businessType:key.toUpperCase()}};
    const request = {user:{firebaseId:uid,actorFirebaseId:uid},isAdminImpersonation:false};
    const manager = {
      query: async (sql:string) => sql === 'SELECT DATABASE() db' ? [{db:'keepintax-dev'}] : [root],
      findOne: async (entity:any) => entity === User ? {...identity, index:7, role:['REGULAR']}
        : {businessNumber:bn, businessType:key.toUpperCase(), proprietorRole:'PRIMARY'},
      find: jest.fn().mockResolvedValue(selected.map(d => ({...d}))),
    };
    const drive = jest.fn().mockResolvedValue({buffer:Buffer.from('original'),filename:'receipt.jpg'});
    const controller = Object.assign(Object.create(HomeBetaController.prototype), {
      db:{transaction: (work:any) => work(manager)}, files:{getExtractedDocumentFile:drive},
      read: async (_request, _bn, period) => ({
        ctx, eligible:selected, range:homePeriod(period,key === 'exempt'), result:{version:'current',rows:[]},
      }),
    });
    const response = {attachment:jest.fn().mockReturnThis(),type:jest.fn().mockReturnThis(),send:jest.fn()};
    const run = (version='current', business: string=bn, period=key === 'exempt' ? '2026M11' : '2026-11') =>
      controller.export(request, business, period, version, response);
    return {ctx, request, manager, selected, fixtures, drive, response, run, controller, root};
  }

  it('provides only the active webinar month on initial owner reads', async () => {
    const {controller,request,root,ctx} = scenario('exempt');
    const overview = (initial?:string) => controller.overview(request,root.business_number,'2026M11',undefined,initial);
    root.payload.webinarMonth = '2025-07';
    expect((await overview('1')).initialMonth).toBe('2025-07');
    expect((await overview()).initialMonth).toBeUndefined();
    root.generation++;
    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T22:30:00Z'));
    try {
      expect((await overview('1')).initialMonth).toBe('2027-01');
    } finally {
      jest.useRealTimers();
    }
    ctx.uid = 'ordinary';
    ctx.owner.email = ordinary.email;
    expect(await overview('1')).toMatchObject({initialMonth: undefined, hideUnassigned: false});
  });

  it.each(['licensed','exempt'] as const)('exports only collected PDFs for %s without Drive', async key => {
    const {run,drive,response,fixtures} = scenario(key);
    await run();
    expect(drive).not.toHaveBeenCalled();
    expect(response.attachment).toHaveBeenCalledWith(key === 'exempt'
      ? 'מסמכים נובמבר 2026.zip' : 'מסמכים נובמבר–דצמבר 2026.zip');
    const entries = new AdmZip(response.send.mock.calls[0][0]).getEntries();
    expect(entries).toHaveLength(2);
    for (const [i, folder] of ['מסמכים משויכים','מסמכים ללא תנועה'].entries()) {
      const entry = entries.find(e => e.entryName.startsWith(folder + '/'));
      expect(entry.entryName).toMatch(/\.pdf$/);
      expect(entry.getData().equals(await syntheticReceiptPdf(fixtures[i]))).toBe(true);
    }
  });

  it('uses the original files for ordinary users and names the ZIP for the selected year', async () => {
    const {ctx,request,run,drive,selected,response} = scenario();
    ctx.uid = request.user.firebaseId = request.user.actorFirebaseId = 'ordinary';
    selected[0].driveFileId = 'original-file';
    selected.pop();
    await run('current','123','2026');
    expect(response.attachment).toHaveBeenCalledWith('מסמכים 2026.zip');
    expect(homeZipName(homePeriod('2026-01'))).toBe('מסמכים ינואר–פברואר 2026.zip');
    expect(drive).toHaveBeenCalledWith('ordinary','123',1);
    const entries = new AdmZip(response.send.mock.calls[0][0]).getEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].entryName).toMatch(/^מסמכים משויכים\/.*\.jpg$/);
    expect(entries[0].getData().toString()).toBe('original');
  });

  it('rejects stale, foreign and uncollected documents without falling back to Drive', async () => {
    const {manager,run,selected,drive,response,request} = scenario();
    const original = selected[0].driveFileId;
    for (const key of [original.replace(':3:',':2:'),original.replace('licensed','exempt'),'another-file']) {
      selected[0].driveFileId = key;
      manager.find.mockResolvedValueOnce(selected);
      await expect(run()).rejects.toMatchObject({status:409});
    }
    selected[0].driveFileId = original;
    manager.find.mockResolvedValueOnce([]);
    await expect(run()).rejects.toMatchObject({status:409});
    await expect(run('current','wrong-business')).rejects.toMatchObject({status:403});
    request.isAdminImpersonation = true;
    await expect(run()).rejects.toMatchObject({status:403});
    expect(drive).not.toHaveBeenCalled();
    expect(response.send).not.toHaveBeenCalled();
  });

  it('refuses represented, outdated and empty ZIP requests before loading files', async () => {
    const {ctx,run,selected,manager,drive} = scenario();
    ctx.represented = true;
    await expect(run()).rejects.toMatchObject({status:403});
    ctx.represented = false;
    await expect(run('old')).rejects.toMatchObject({status:409});
    selected.length = 0;
    await expect(run()).rejects.toMatchObject({status:409});
    expect(manager.find).not.toHaveBeenCalled();
    expect(drive).not.toHaveBeenCalled();
  });
});
