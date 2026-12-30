import { DocumentKind, ExpenseReportScope } from '../enum';
import { ExtractedDocument, ExtractedDocStatus } from '../documents/extracted-document.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { MatchingService } from './matching.service';

describe('automatic matching of analyzed email', () => {
  function setup(amounts: number[], original?: number, feeIndex = -1) {
    const doc = {
      id: 11, date: '2026-11-10', amount: original ?? 118, currency: original == null ? 'ILS' : 'USD', status: ExtractedDocStatus.PENDING_REVIEW,
      documentKind: DocumentKind.EXPENSE_INVOICE, matchedTransactionId: null,
    };
    const slim = { id: feeIndex === 0 && amounts.length > 1 ? 42 : 41, isRecognized: true, reportScope: ExpenseReportScope.PNL, matchedDocumentId: null };
    const freshCache = { amount: -118, currency: 'ILS', transactionDate: '2026-11-11', originalAmount: original, originalCurrency: 'USD' };
    const makeQuery = () => {
      const query = { select: jest.fn(), where: jest.fn(), andWhere: jest.fn(), orderBy: jest.fn(),
        addOrderBy: jest.fn(), innerJoin: jest.fn(), getMany: jest.fn(), getRawMany: jest.fn() };
      for (const method of [query.select, query.where, query.andWhere, query.orderBy, query.addOrderBy, query.innerJoin])
        method.mockReturnValue(query);
      return query;
    };
    const docsQuery = makeQuery(), transactionsQuery = makeQuery();
    docsQuery.getMany.mockResolvedValue([doc]);
    transactionsQuery.getRawMany.mockResolvedValue(amounts.map((amount, index) => ({
      slimId: 41 + index, amount: -Math.abs(amount), date: new Date('2026-11-11'), currency: 'ILS',
      originalAmount: original, originalCurrency: 'USD',
      merchantName: index === feeIndex ? 'עמלת עסקאות מט"ח בחו"ל' : 'Merchant',
    })));
    const docs = { find: jest.fn().mockResolvedValue([]), createQueryBuilder: () => docsQuery, findOne: jest.fn().mockResolvedValue(doc), update: jest.fn() };
    const transactions = { createQueryBuilder: () => transactionsQuery,
      findOne: jest.fn().mockResolvedValue(slim), update: jest.fn() };
    const cache = { findOne: jest.fn().mockResolvedValue(freshCache) };
    const query = jest.fn().mockResolvedValue([]);
    const db = { query: jest.fn().mockResolvedValue([]), transaction: jest.fn(async fn => fn({ query, getRepository: entity =>
      entity === ExtractedDocument ? docs : entity === SlimTransaction ? transactions : entity === FullTransactionCache ? cache : null,
    })) };
    const matcher = new MatchingService(docs as any, transactions as any, cache as any, db as any);
    const match = () => matcher.matchDocumentsForBusiness('owner', 1, '123',
      { from: new Date('2026-11-07'), to: new Date('2026-11-13T23:59:59Z') },
      { documents: [11], automaticEmail: true });
    return { match, docs, transactions, db, query, freshCache, doc, transactionsQuery, docsQuery };
  }

  it('writes both links for one candidate without approving the document', async () => {
    const { match, docs, transactions } = setup([118]);
    await expect(match()).resolves.toMatchObject({ paired: 1 });
    expect(docs.update).toHaveBeenCalledWith({ id: 11 }, { matchedTransactionId: 41, matchStatus: 'matched' });
    expect(transactions.update).toHaveBeenCalledWith({ id: 41 }, { matchedDocumentId: 11 });
  });

  it('prefers the exact amount over a near match', async () => {
    const { match, docs } = setup([118, 118.5]);
    await expect(match()).resolves.toMatchObject({ paired: 1 });
    expect(docs.update).toHaveBeenCalledWith({id:11}, {matchedTransactionId:41, matchStatus:'matched'});
  });

  it('leaves equally close results unlinked', async () => {
    const { match, db } = setup([117.5, 118.5]);
    await expect(match()).resolves.toMatchObject({ paired: 0 });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('links a dollar invoice to a shekel charge by its original amount without an FX quote', async () => {
    const { match } = setup([118], 32.01);
    await expect(match()).resolves.toMatchObject({ paired: 1 });
  });

  it('keeps two identical dollar charges available for manual linking', async () => {
    const { match, db } = setup([118, 118], 32.01);
    await expect(match()).resolves.toMatchObject({ paired: 0 });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('chooses the purchase when an old fee row carries the same original amount', async () => {
    const { match, transactions } = setup([1.47, 118], 32.01, 0);
    await expect(match()).resolves.toMatchObject({ paired: 1 });
    expect(transactions.update).toHaveBeenCalledWith({ id: 42 }, { matchedDocumentId: 11 });
  });

  it('rejects a changed original amount during the write recheck', async () => {
    const { match, freshCache } = setup([118], 32.01);
    freshCache.originalAmount = 32.02;
    await expect(match()).resolves.toMatchObject({ paired: 0 });
  });

  it('rechecks the cached amount before writing the link', async () => {
    const { match, docs, freshCache } = setup([118]);
    freshCache.amount = -240;
    await expect(match()).resolves.toMatchObject({ paired: 0 });
    expect(docs.update).not.toHaveBeenCalled();
  });

  it('does not take a weak nearby charge when a stronger rival falls beyond the selected period',async()=>{
    const {match,doc,transactionsQuery,db}=setup([118]);
    Object.assign(doc,{documentType:'invoice',supplier:'Ituran'});
    transactionsQuery.getRawMany.mockResolvedValue([
      {slimId:41,amount:-118,date:'2026-11-11',merchantName:'תחנת דלק'},
      {slimId:42,amount:-118,date:'2026-11-23',merchantName:'איתוראן'},
    ]);
    expect(await match()).toMatchObject({paired:0});
    expect(db.transaction).not.toHaveBeenCalled();
  });
  it('does not automatically relink a dismissed pair in report review',async()=>{
    const {match,db}=setup([118]);
    db.query.mockImplementation(async sql=>sql.includes('evidence_decisions')?[{transaction_id:41,document_id:11}]:[]);
    expect(await match()).toMatchObject({paired:0});
    expect(db.transaction).not.toHaveBeenCalled();
  });
  it.each([[41,11,0],[41,99,1],[99,11,1]])(
    'rechecks a concurrent unlink of %i/%i at write time (expected links: %i)',async(oldTx,oldDoc,expected)=>{
    const {match,docs,transactions,query}=setup([118]);
    // The candidate list predates the unlink. Only the locking read sees it.
    query.mockImplementation(async(sql:string,keys:unknown[])=>{
      if (!sql.startsWith('SELECT') || !sql.includes('evidence_link_events')) return [];
      expect(sql).toContain('FOR UPDATE');
      expect(keys).toEqual(['owner',41,11]);
      return oldTx===41 && oldDoc===11 ? [{action:'unlink'}] : [];
    });
    expect((await match()).paired).toBe(expected);
    expect(docs.update).toHaveBeenCalledTimes(expected);
    expect(transactions.update).toHaveBeenCalledTimes(expected);
  });

});
