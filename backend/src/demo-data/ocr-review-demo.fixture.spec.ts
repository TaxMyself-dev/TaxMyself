import { EntityManager } from 'typeorm';
import { BusinessType, FamilyStatus, RecognitionType } from 'src/enum';
import { ExtractedDocument, ExtractedDocStatus, ExtractedDocumentType } from 'src/documents/extracted-document.entity';
import { FullTransactionCache } from 'src/transactions/full-transaction-cache.entity';
import { SlimTransaction } from 'src/transactions/slim-transaction.entity';
import { SubCategory } from 'src/bookkeeping/sub-category.entity';
import { SYSTEM_SUB_CATEGORIES } from 'src/bookkeeping/catalog.seed';
import { CHART_ACCOUNTS } from 'src/bookkeeping/chart.seed';
import { reviewFileName, seedOcrReviewRows, reviewSamplePdf } from './ocr-review-demo.fixture';
import { expenseReviewSamples } from './expense-review-scenarios';
import { expenseReviewProfile } from './profiles/expense-review-profile.factory';
import { reviewDocumentAmounts, reviewDocumentNumber } from './review-sample-document';

describe('2026 expense approval fixtures', () => {
  const businessNumber = '123';
  const files = new Map([...expenseReviewSamples(false), ...expenseReviewSamples(true)].map(s => [reviewFileName(businessNumber, s), `file-${s.key}`]));
  const setup = (realCatalog = false) => {
    let id = 0;
    return {
      findOneOrFail: jest.fn(async (entity, { where }) => {
        if (entity === SubCategory && realCatalog) {
          const seed = SYSTEM_SUB_CATEGORIES.find(s => s.name === where.name && s.category === where.category.name);
          if (!seed) throw new Error(`Missing catalog pair: ${where.category.name}/${where.name}`);
          return { id: ++id, isPrivate: !!seed.isPrivate, account: CHART_ACCOUNTS.find(a => a.code === seed.accountCode) ?? null };
        }
        if (entity === SubCategory) return { id: ++id, isPrivate: where.name === 'סופרמרקט', account: where.name === 'סופרמרקט' ? null : { isActive: true, recognitionType: RecognitionType.RECOGNIZED, vatPercent: 66.67, taxPercent: 45, reductionPercent: 0, isEquipment: false } };
        if (entity === FullTransactionCache) return { id: ++id, userId: where.userId, businessNumber: where.businessNumber, externalTransactionId: `tx-${id}`, billId: 1, paymentIdentifier: 'bank', merchantName: where.merchantName, transactionDate: where.transactionDate, amount: -118, currency: 'ILS' };
        return { id: 1 };
      }),
      save: jest.fn(async (_entity, row) => ({ id: ++id, ...row })),
      update: jest.fn(async (_entity, _where, _row) => ({ affected: 1 })),
    };
  };

  it.each([true, false])('builds all months with the expected evidence and intentional failures; banking=%s', async banking => {
    const m = setup();
    await seedOcrReviewRows(m as unknown as EntityManager, { index: 7, firebaseId: 'demo', hasOpenBanking: banking }, { businessNumber, businessType: BusinessType.LICENSED }, files);
    const rows = (entity: unknown) => m.save.mock.calls.filter(([e]) => e === entity).map(([, row]) => row);
    const docs = rows(ExtractedDocument);
    const tx = rows(SlimTransaction);
    expect(docs).toHaveLength(banking ? 93 : 96);
    expect(tx).toHaveLength(banking ? 85 : 0);
    expect(new Set(docs.map(d => d.month)).size).toBe(12);
    expect(docs.every(d => d.status === ExtractedDocStatus.PENDING_REVIEW && d.businessNumber === businessNumber && d.userId === 7)).toBe(true);
    expect(docs.filter(d => d.amount == null)).toHaveLength(2);
    expect(docs.filter(d => d.subCategoryId == null)).toHaveLength(2);
    expect(docs.filter(d => d.currency !== 'ILS' && Number(d.ilsAmount) > 0)).toHaveLength(banking ? 6 : 12);
    expect(docs.filter(d => d.matchedTransactionId)).toHaveLength(banking ? 61 : 0);
    expect(tx.filter(t => t.hasPhysicalDocument)).toHaveLength(banking ? 6 : 0);
    expect(tx.filter(t => !t.isRecognized)).toHaveLength(banking ? 12 : 0);
    expect(tx.filter(t => t.isRejected)).toHaveLength(banking ? 2 : 0);
    expect(tx.every(t => !t.confirmed)).toBe(true);
    expect(m.update.mock.calls.filter(([entity]) => entity === SlimTransaction)).toHaveLength(banking ? 61 : 0);
    if (!banking) expect(m.findOneOrFail.mock.calls.some(([e]) => e === FullTransactionCache)).toBe(false);
  });

  it.each<[boolean, BusinessType]>([
    [true, BusinessType.LICENSED], [true, BusinessType.EXEMPT], [false, BusinessType.LICENSED],
  ])('seeds all review scenarios using the real SYSTEM catalog; banking=%s, business=%s', async (banking, businessType) => {
    const m = setup(true);
    await seedOcrReviewRows(m as unknown as EntityManager,
      { index: 7, firebaseId: 'demo', hasOpenBanking: banking },
      { businessNumber, businessType }, files);
    expect(m.save.mock.calls.some(([entity]) => entity === ExtractedDocument)).toBe(true);
  });

  it('seeds exempt businesses with zero VAT recognition', async () => {
    const m = setup();
    await seedOcrReviewRows(m as unknown as EntityManager, { index: 7, firebaseId: 'demo', hasOpenBanking: true }, { businessNumber, businessType: BusinessType.EXEMPT }, files);
    const classified = m.save.mock.calls.map(([, row]) => row).filter(row => row.subCategoryId);
    expect(classified.every(row => Number(row.vatPercent) === 0)).toBe(true);
  });

  it('fails before writes when an attachment is missing', async () => {
    const m = setup();
    await expect(seedOcrReviewRows(m as unknown as EntityManager, { index: 7, firebaseId: 'demo', hasOpenBanking: true }, { businessNumber, businessType: BusinessType.LICENSED }, new Map())).rejects.toThrow('Missing review demo file');
    expect(m.save).not.toHaveBeenCalled();
  });

  it('provides isolated businesses and no bank graph for the document user', () => {
    const bank = expenseReviewProfile(true), docs = expenseReviewProfile(false);
    expect(bank.email).toBe('demo+ocr-test@taxmyself.local');
    expect(new Set([...bank.businesses, ...docs.businesses].map(b => b.businessNumber)).size).toBe(3);
    expect(bank.businesses.map(b => b.businessType)).toEqual([BusinessType.LICENSED, BusinessType.EXEMPT]);
    expect(docs.businesses.map(b => b.businessType)).toEqual([BusinessType.LICENSED]);
    expect(bank.user.familyStatus).toBe(FamilyStatus.MARRIED);
    expect(bank.spouse?.fName).toBe('יעל');
    expect(docs.user.familyStatus).toBe(FamilyStatus.SINGLE);
    expect(docs.spouse).toBeUndefined();
    expect(bank.transactions).toHaveLength(181);
    expect(docs.bills).toEqual([]);
    expect(docs.transactions).toEqual([]);
    expect(docs.hasOpenBanking).toBe(false);
  });

  it('tells distinct stories with recurring rent, seasonal electricity, household shopping and one-off assets', () => {
    const electrician = expenseReviewSamples(true);
    const artist = expenseReviewSamples(true, BusinessType.EXEMPT);
    const designer = expenseReviewSamples(false);
    for (const rows of [electrician, artist, designer]) {
      expect(new Set(rows.map(s => s.key)).size).toBe(rows.length);
      expect(rows.filter(s => s.subCategory === 'שכירות משרד')).toHaveLength(12);
      expect(rows.filter(s => s.subCategory === 'חשמל')).toHaveLength(6);
      expect(new Set(rows.filter(s => s.subCategory === 'חשמל').map(s => s.amount)).size).toBeGreaterThan(3);
      expect(rows.filter(s => s.subCategory === 'מחשב')).toHaveLength(rows === electrician ? 2 : 1);
      expect(rows.filter(s => s.subCategory === 'מחשב')[0].recurring).toBe(false);
      expect(rows.every(s => s.description && s.descriptionEnglish && s.supplierEnglish)).toBe(true);
    }
    expect(electrician.some(s => s.supplier === 'חשמל ישיר')).toBe(true);
    expect(artist.some(s => s.supplier === 'ארטא — חומרי יצירה')).toBe(true);
    expect(designer.some(s => s.supplier === 'Adobe Creative Cloud')).toBe(true);
    expect(electrician.filter(s => s.scenario === 'private').every(s => s.bank && !s.document)).toBe(true);
    expect(designer.every(s => !s.bank && s.document)).toBe(true);
  });

  it('generates an actual downloadable PDF', async () => {
    const pdf = await reviewSamplePdf(businessNumber, expenseReviewSamples(false)[0]);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it('leaves six bank payments per business without slim classifications or documents', async () => {
    for (const businessType of [BusinessType.LICENSED, BusinessType.EXEMPT]) {
      const payments = expenseReviewSamples(true, businessType).filter(s => s.scenario === 'unclassified-transaction');
      expect(payments).toHaveLength(6);
      expect(payments.every(s => s.bank && !s.document && !s.category && !s.subCategory)).toBe(true);
      const m = setup(true);
      await seedOcrReviewRows(m as unknown as EntityManager,
        { index: 7, firebaseId: 'demo', hasOpenBanking: true }, { businessNumber, businessType }, new Map(), payments);
      expect(m.save).not.toHaveBeenCalled();
      expect(m.update).not.toHaveBeenCalled();
      expect(m.findOneOrFail).not.toHaveBeenCalled();
      const profile = expenseReviewProfile(true);
      const business = profile.businesses.find(b => b.businessType === businessType)!;
      for (const sample of payments) expect(profile.transactions).toContainEqual(expect.objectContaining({
        businessNumberRef: business.businessNumber, merchantName: sample.supplier,
        transactionDate: sample.date, amount: -sample.amount,
      }));
    }
  });

  it('persists the PDF source totals, foreign receipt types and deliberate unknown extraction values', async () => {
    const m = setup(true);
    await seedOcrReviewRows(m as unknown as EntityManager,
      { index: 7, firebaseId: 'demo', hasOpenBanking: true },
      { businessNumber, businessType: BusinessType.LICENSED }, files);
    const docs = m.save.mock.calls.filter(([entity]) => entity === ExtractedDocument).map(([, row]) => row);
    const samples = expenseReviewSamples(true).filter(s => s.document);
    for (const sample of samples) {
      const doc = docs.find(d => d.driveFileName === reviewFileName(businessNumber, sample));
      const amounts = reviewDocumentAmounts(sample);
      expect(Math.round((amounts.vatTaxableBase + amounts.vatExemptAmount + amounts.vat) * 100)).toBe(Math.round(sample.amount * 100));
      expect(doc.invoiceNumber).toBe(reviewDocumentNumber(businessNumber, sample));
      for (const field of ['amount', 'vat', 'vatTaxableBase', 'vatExemptAmount', 'amountBeforeVat'] as const) {
        expect(doc[field]).toBe(sample.scenario === 'extraction-error' ? null : amounts[field].toFixed(2));
      }
    }
    const foreign = docs.filter(d => d.currency !== 'ILS');
    expect(new Set(foreign.map(d => d.currency))).toEqual(new Set(['USD', 'EUR']));
    expect(foreign.every(d => d.documentType === ExtractedDocumentType.RECEIPT && d.vat === '0.00' && d.vatTaxableBase === '0.00')).toBe(true);
    expect(docs.some(d => d.documentType === ExtractedDocumentType.INVOICE)).toBe(true);
    expect(docs.some(d => Number(d.vatTaxableBase) > 0 && Number(d.vatExemptAmount) > 0)).toBe(true);
  });

  it('uses matching document numbers for duplicate uploads', () => {
    const samples = expenseReviewSamples(true);
    const a = samples.find(s => s.key === '05-courier-duplicate-a')!;
    const b = samples.find(s => s.key === '05-courier-duplicate-b')!;
    expect(reviewDocumentNumber(businessNumber, a)).toBe(reviewDocumentNumber(businessNumber, b));
    expect(reviewDocumentAmounts(a)).toEqual(reviewDocumentAmounts(b));
  });
});
