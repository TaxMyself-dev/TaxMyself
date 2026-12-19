import { betaEligible, HomeBetaController } from './home-beta.controller';
import { homePeriod, summarizeHome, homeVat, safeHomeFiles } from './home-beta.model';
import { buildHomeZip } from './home-beta.zip';
import { homePreparationOnly } from '../guards/home-preparation';
import { DEMO_PROFILES } from '../demo-data/profiles';

const demo = { email: DEMO_PROFILES[0].email, role: ['REGULAR'] } as any;
const ordinary = { email: 'ordinary@example.invalid', role: ['REGULAR'] } as any;
const req = { user: { role: 'user', firebaseId: 'demo' } } as any;
describe('home beta', () => {
  it('isolates real users, admin impersonation and accountant access', () => {
    const admin = { ...req, user: { role: 'agent' }, isAdminImpersonation: true };
    expect(betaEligible(ordinary, req)).toBe(false);
    expect(betaEligible(demo, req)).toBe(true);
    expect(betaEligible({ ...ordinary, role: ['ADMIN'] }, req)).toBe(true);
    expect(betaEligible(ordinary, admin)).toBe(false);
    expect(betaEligible(demo, admin)).toBe(true);
    expect(betaEligible(demo, { ...admin, isDelegatedAccess: true })).toBe(false);
  });
  it('uses exclusive end of calendar pairs across years', () => {
    expect(homePeriod('2026-11')).toEqual({ from: '2026-11-01', until: '2027-01-01' });
    expect(() => homePeriod('2026-12')).toThrow();
  });
  it('counts only two-sided matches and keeps physical evidence distinct', () => {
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
    expect(data).toMatchObject({ businessCount: 4, linked: 1, missing: 1, paper: 1, total: 40 });
    expect(data.rows[5].documentId).toBeNull();
  });
  it('uses explicit VAT and a resolved card only, preferring approved snapshots', () => {
    const doc = {
      id: 7,
      documentKind: 'EXPENSE_INVOICE',
      matchedTransactionId: 1,
      status: 'pending_review',
      vat: '18',
      amount: '118',
      currency: 'ILS',
    };
    const p: any = {
      slim: { id: 1, matchedDocumentId: 7 },
      sub: { approvalStatus: 'APPROVED', account: { recognitionType: 'RECOGNIZED', vatPercent: 50 } },
    };
    expect(homeVat([doc as any], [p])).toEqual({ amount: 9, count: 1 });
    expect(homeVat([{ ...doc, vat: null } as any], [p]).amount).toBeNull();
    expect(
      homeVat(
        [
          {
            ...doc,
            status: 'approved',
            expense: { id: 1, documentVatAmount: 18, approvalStatus: 'APPROVED', totalVatPayable: 6 },
          } as any,
        ],
        [p],
      ).amount,
    ).toBe(6);
  });
  it('scopes matching to the displayed unresolved documents and payments', async () => {
    const matchDocumentsForBusiness = jest.fn();
    const self: any = {
      matching: { matchDocumentsForBusiness },
      read: async () => ({
        ctx: { banking: true, expenses: true, uid: 'demo', owner: { index: 2 } },
        eligible: [
          { id: 4, currency: 'ILS', status: 'pending_review' },
          { id: 7, status: 'approved' },
        ],
        result: {
          rows: [
            { transactionId: 3, editable: true, evidence: 'missing', ils: 1 },
            { transactionId: 2, editable: false, evidence: 'missing', ils: 1 },
          ],
        },
      }),
    };
    await HomeBetaController.prototype.match.call(self, req, { business: 'a', period: '2026-11' });
    expect(matchDocumentsForBusiness).toHaveBeenCalledWith('demo', 2, 'a', expect.anything(), {
      documents: [4],
      transactions: [3],
    });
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
  it('downloads shared source files once and includes workbook in the zip', async () => {
    const download = jest.fn().mockResolvedValue({ buffer: Buffer.from('fixture'), filename: '../../x.pdf' });
    const doc = { driveFileId: 'file', supplier: '../store', id: 5, date: '2026-11-01' };
    const bytes = await buildHomeZip([doc, { ...doc, id: 6 }] as any, [], download);
    expect(download).toHaveBeenCalledTimes(1);
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
    expect(bytes.includes(Buffer.from('ריכוז הוצאות.xlsx'))).toBe(true);
    expect(bytes.includes(Buffer.from('../store'))).toBe(false);
  });
});
