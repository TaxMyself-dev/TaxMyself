import { linkHomeDocuments, protectHistory, classifyHome } from './home-beta.actions';
import { ExtractedDocument } from '../documents/extracted-document.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { Bill } from '../transactions/bill.entity';

describe('home beta writes', () => {
  const row: any = {
    id: 'tx',
    name: 'Shop',
    billId: 2,
    amount: -118,
    currency: 'ILS',
    transactionId: 1,
    category: 'work',
    subCategory: 'office',
    documentId: null,
  };
  const cache: any = { ...row, merchantName: 'Shop', businessNumber: 'A', externalTransactionId: 'tx' };
  const slim: any = { ...cache, id: 1, isRecognized: true };
  const doc: any = {
    id: 10,
    status: 'pending_review',
    documentType: 'invoice',
    businessNumber: 'A',
    supplierId: 'abc',
    amount: '118',
    vat: '18',
    currency: 'ILS',
    driveFileId: 'A',
    documentKind: 'EXPENSE_INVOICE',
  };
  const receipt = { ...doc, id: 11, documentType: 'receipt', vat: null };
  function fixture() {
    const manager: any = {
      update: jest.fn(),
      query: jest.fn().mockResolvedValue([]),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(async (entity, { where }) => {
        if (entity === FullTransactionCache) return cache;
        if (entity === SlimTransaction) return slim;
        if (entity === Bill) return { id: 2, businessNumber: 'A' };
        if (entity === ExtractedDocument && where.userId === 1 && where.businessNumber === 'A')
          return where.id === 10 ? doc : receipt;
        return null;
      }),
    };
    return manager;
  }
  it('moves an open income using the destination income catalog and rejects expense selections', async () => {
    const payment = { ...row, kind: 'income', amount: 334 };
    const income = { id: 7, name: 'benefit', category: { name: 'income' }, isPrivate: false };
    const catalog: any = {
      getMergedIncomeCatalog: jest.fn().mockResolvedValue([income]),
      getMergedExpenseCatalog: jest.fn(),
      resolveSubCategory: jest.fn().mockResolvedValue({ subCategory: income }),
    };
    const service: any = { classifyForHome: jest.fn().mockResolvedValue(undefined) };
    const context: any = { userId: 'owner', businessNumber: 'B' };
    const body = { id: row.id, business: 'A', targetBusiness: 'B', period: '2026-11',
      name: row.name, billId: row.billId, subId: 7, applyToMerchant: false, tax: null, vat: null,
      expectedCategory: row.category, expectedSubCategory: row.subCategory, expectedDocument: null };
    const manager = () => {
      const m = fixture();
      m.findOne.mockResolvedValueOnce({ ...cache, amount: 334 })
        .mockResolvedValueOnce(slim).mockResolvedValueOnce({ businessNumber: 'A' })
        .mockResolvedValueOnce(null).mockResolvedValueOnce({ ...slim, subCategoryId: 7, businessNumber: 'B' });
      return m;
    };
    await expect(classifyHome(manager(), service, catalog, context, 1, payment,
      { ...body, subId: 999 }, true)).rejects.toMatchObject({ status: 400 });
    expect(service.classifyForHome).not.toHaveBeenCalled();
    const m = manager();
    await classifyHome(m, service, catalog, context, 1, payment, body, true);
    expect(catalog.getMergedIncomeCatalog).toHaveBeenCalledWith(context);
    expect(catalog.getMergedExpenseCatalog).not.toHaveBeenCalled();
    expect(service.classifyForHome).toHaveBeenCalledWith(m, 'owner',
      expect.objectContaining({ businessNumber: 'B', subCategoryId: 7, selectionType: 'INCOME' }), undefined, 'A');
  });

  it('refuses conflicting invoice references even on a manual selection', async () => {
    const m=fixture();
    const find=m.findOne.getMockImplementation();
    m.findOne.mockImplementation(async (entity,opts)=>{
      const value=await find(entity,opts);
      return entity===ExtractedDocument && value ? {...value,invoiceNumber:String(value.id)} : value;
    });
    await expect(linkHomeDocuments(m,'owner',1,'A',row,[11,10])).rejects.toThrow('חשבונית וקבלה');
    expect(m.update).not.toHaveBeenCalled();
  });

  it('links the receipt as primary and keeps the original invoice and VAT', async () => {
    const m = fixture();
    await linkHomeDocuments(m, 'owner', 1, 'A', row, [11, 10]);
    expect(m.update).toHaveBeenCalledWith(
      ExtractedDocument,
      expect.objectContaining({ id: 10 }),
      expect.objectContaining({ status: 'paired', pairedWithDocumentId: 11 }),
    );
    expect(m.update).toHaveBeenCalledWith(
      ExtractedDocument,
      expect.objectContaining({ id: 11 }),
      expect.objectContaining({ documentType: 'invoice_receipt_pair', vat: '18', pairedWithDocumentId: 10 }),
    );
    expect(m.update).toHaveBeenCalledWith(
      SlimTransaction,
      { id: 1, userId: 'owner' },
      { matchedDocumentId: 11 },
    );
  });
  it.each([{ confirmed: true }, { isLocked: true }])(
    'links missing evidence without changing closed accounting fields (%j)',
    async (closed) => {
      const m = fixture();
      m.findOne.mockResolvedValueOnce({ ...cache, ...closed })
        .mockResolvedValueOnce({ ...slim, ...closed });
      await linkHomeDocuments(m, 'owner', 1, 'A', { ...row, editable: false }, [10]);
      expect(m.update).toHaveBeenCalledTimes(1);
      expect(m.update).toHaveBeenCalledWith(
        ExtractedDocument, { id: 10, userId: 1, businessNumber: 'A' },
        { status: 'attached', matchedTransactionId: 1, matchStatus: 'manual_link' },
      );
    },
  );
  it('rejects stale or foreign targets before writes', async () => {
    for (const changed of [{ ...cache, amount: -119 }]) {
      const m = fixture();
      m.findOne.mockResolvedValueOnce(changed);
      await expect(linkHomeDocuments(m, 'owner', 1, 'A', row, [10])).rejects.toThrow();
      expect(m.update).not.toHaveBeenCalled();
    }
    await expect(linkHomeDocuments(fixture(), 'owner', 2, 'A', row, [10])).rejects.toThrow();
  });
  it('excludes protected, one-time and other bill or business rows across prior dates', async () => {
    const m = fixture();
    m.find.mockResolvedValue([{ externalTransactionId: '4', approvalStatus: 'APPROVED' }]);
    m.query.mockResolvedValue([{ kind: 'transaction', id: 5, vat: 1, tax: 2 }]);
    const rows = [
      {},
      { billId: 3 },
      { businessNumber: 'B' },
      { merchantName: 'Other' },
      {},
      {},
      {},
      { isLocked: true },
      { amount: 118 },
    ].map((v, i) => ({ ...cache, ...v, externalTransactionId: String(i) }));
    const entries = new Map<string, any>([
      ['5', { id: 5 }],
      ['6', { id: 6, classificationType: 'ONE_TIME' }],
    ]);
    expect(await protectHistory(m, 'owner', 1, 'A', row)(rows, entries)).toEqual(
      new Set(['1', '2', '3', '4', '5', '6', '7', '8']),
    );
  });
  it('uses scoped catalog defaults for the rule and saves custom decimals only for the focused payment', async () => {
    const m = fixture(),
      service: any = { classifyForHome: jest.fn() };
    const sub = {
      id: 6,
      name: 'fuel',
      category: { name: 'car' },
      approvalStatus: 'APPROVED',
      isPrivate: false,
      account: {
        isActive: true,
        type: 'expense',
        sectionId: 2,
        reportScope: 'pnl',
        recognitionType: 'RECOGNIZED',
        taxPercent: 45,
        vatPercent: 66.67,
      },
    };
    const catalog: any = {
      getMergedExpenseCatalog: async () => [sub],
      resolveSubCategory: async () => ({ subCategory: sub, ...sub.account }),
    };
    m.findOne
      .mockResolvedValueOnce(cache)
      .mockResolvedValueOnce(slim)
      .mockResolvedValueOnce({ businessNumber: 'A' })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...slim, subCategoryId: 6 });
    await classifyHome(
      m,
      service,
      catalog,
      { userId: 'owner', businessNumber: 'A' } as any,
      1,
      row,
      {
        id: 'tx',
        business: 'A',
        period: '2026-11',
        subId: 6,
        applyToMerchant: true,
        tax: 60,
        vat: 25.12,
        expectedCategory: 'work',
        expectedSubCategory: 'office',
        expectedDocument: null,
        billId: 2,
        name: 'Shop',
      },
      true,
    );
    expect(service.classifyForHome).toHaveBeenCalledWith(
      m,
      'owner',
      expect.objectContaining({ vatPercent: 66.67, taxPercent: 45 }),
      expect.any(Function),
      'A',
    );
    expect(m.query).toHaveBeenCalledWith(expect.stringContaining('INSERT'), [
      'owner',
      'A',
      'transaction',
      1,
      'car',
      'fuel',
      25.12,
      60,
    ]);
  });
  const fuel = {
    id: 6, name: 'fuel', category: { name: 'vehicle' }, approvalStatus: 'APPROVED', isPrivate: false,
    account: { isActive: true, type: 'expense', sectionId: 2, reportScope: 'pnl',
      recognitionType: 'RECOGNIZED', taxPercent: 45, vatPercent: 66.67 },
  };
  const catalog: any = {
    getMergedExpenseCatalog: async () => [fuel],
    resolveSubCategory: async () => ({ subCategory: fuel, ...fuel.account }),
  };
  const body = {
    id:'tx',business:'A',period:'2026-11',subId:6,applyToMerchant:true,tax:null,vat:null,
    expectedCategory:'work',expectedSubCategory:'office',expectedDocument:null,billId:2,name:'Shop',
  };
  it.each([
    ['annual', null, 'technical'], ['technical', null, 'annual'], ['pnl', 'annual', 'pnl'],
    ['technical', null, 'pnl'], ['annual', null, 'pnl'], ['pnl', null, 'technical'],
  ])('reclassifies open %s routed %s to %s', async (scope, route, destination) => {
    const m = fixture();
    const service: any = { classifyForHome: jest.fn() };
    const target = destination === 'pnl' ? fuel : { ...fuel, account: { ...fuel.account,
      reportScope: destination, recognitionType: 'NOT_APPLICABLE', taxPercent: 0, vatPercent: 0 } };
    const options: any = { getMergedExpenseCatalog: async () => [target],
      resolveSubCategory: async () => ({ subCategory: target, ...target.account }) };
    m.findOne.mockReset().mockResolvedValueOnce(cache)
      .mockResolvedValueOnce({ ...slim, reportScope: scope, reviewDisposition: route })
      .mockResolvedValueOnce({ businessNumber: 'A' }).mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...slim, subCategoryId: 6, reportScope: destination });
    await classifyHome(m, service, options, { userId: 'owner', businessNumber: 'A' } as any, 1,
      { ...row, annual: route === 'annual' || scope === 'annual', technical: scope === 'technical' },
      { ...body, applyToMerchant: false }, true);
    expect(service.classifyForHome).toHaveBeenCalledWith(m, 'owner', expect.objectContaining({
      reportScope: destination, isRecognized: destination === 'pnl', privateOverride: false,
    }), undefined, 'A');
  });

  it.each([{confirmed: true}, {isLocked: true}, {isRejected: true}, {reviewDisposition: 'deferred'}])(
    'rechecks protection before writing an open technical row %j', async flags => {
      const m = fixture();
      m.findOne.mockResolvedValueOnce(cache).mockResolvedValueOnce({...slim, reportScope: 'technical', ...flags});
      const service: any = {classifyForHome: jest.fn()};
      await expect(classifyHome(m, service, catalog, {userId: 'owner', businessNumber: 'A'} as any,
        1, {...row, technical: true}, body, true)).rejects.toMatchObject({status: 409});
      expect(service.classifyForHome).not.toHaveBeenCalled();
    });

  it.each([false,true])('preserves the category and zeros recognition with private scope, recurring=%s', async applyToMerchant => {
    const m = fixture();
    const service: any = { classifyForHome: jest.fn() };
    m.findOne.mockResolvedValueOnce(cache).mockResolvedValueOnce(slim).mockResolvedValueOnce({ businessNumber:'A' })
      .mockResolvedValueOnce(null).mockResolvedValueOnce({...slim,subCategoryId:6,privateOverride:true});
    await classifyHome(m,service,catalog,{userId:'owner',businessNumber:'A'} as any,1,row,
      {...body,applyToMerchant,privateOverride:true},true);
    expect(service.classifyForHome.mock.calls[0][2]).toMatchObject({
      privateOverride:true, vatPercent:0,taxPercent:0,isRecognized:false,subCategory:'fuel',subCategoryId:6,
    });
    expect(!!service.classifyForHome.mock.calls[0][3]).toBe(applyToMerchant);
  });
  it('moves the focus pair and scopes backfill to the source business without other linked rows', async () => {
    const m = fixture(), transfer:any={move:jest.fn()}, service:any={classifyForHome:jest.fn()};
    const linked = {...row,documentId:11};
    const primary = {...receipt,documentType:'invoice_receipt_pair',matchedTransactionId:1,pairedWithDocumentId:10};
    const other = {...doc,status:'paired',pairedWithDocumentId:11};
    m.findOne.mockResolvedValueOnce(cache).mockResolvedValueOnce({...slim,matchedDocumentId:11})
      .mockResolvedValueOnce({businessNumber:'A'}).mockResolvedValueOnce(null)
      .mockResolvedValueOnce(primary).mockResolvedValueOnce(null)
      .mockResolvedValueOnce(other).mockResolvedValueOnce(null)
      .mockResolvedValueOnce({...slim,businessNumber:'B',subCategoryId:6,vatReportingDate:'11/2026'});
    await classifyHome(m,service,catalog,{userId:'owner',businessNumber:'B'} as any,1,linked,
      {...body,targetBusiness:'B',expectedDocument:11},true,transfer);
    expect(transfer.move).toHaveBeenCalledWith(m,'owner',1,'A','B',[primary,other]);
    expect(service.classifyForHome).toHaveBeenCalledWith(m,'owner',expect.objectContaining({businessNumber:'B'}),expect.any(Function),'A');
    for (const id of [10,11]) expect(m.update).toHaveBeenCalledWith(ExtractedDocument,
      {userId:1,businessNumber:'A',id},expect.objectContaining({businessNumber:'B',subCategoryId:6}));
    const rows = [{...cache,externalTransactionId:'open'},{...cache,externalTransactionId:'linked'}];
    const q:any={where:()=>q,setLock:()=>q,getMany:async()=>[primary]};
    m.getRepository=()=>({createQueryBuilder:()=>q});
    expect(await service.classifyForHome.mock.calls[0][3](rows,new Map([['linked',{...slim,matchedDocumentId:11}]])))
      .toEqual(new Set(['linked']));
  });
  it('does not move a private row across businesses or use another catalog', async () => {
    const m = fixture(), service:any={classifyForHome:jest.fn()};
    for (const businessNumber of ['A','B']) {
      await expect(classifyHome(m,service,catalog,{userId:'owner',businessNumber} as any,1,row,
        {...body,targetBusiness:'B',privateOverride:true},true)).rejects.toThrow();
    }
    expect(service.classifyForHome).not.toHaveBeenCalled();
  });

  it.each([{reviewDisposition:'annual'},{reportScope:'annual'},{privateOverride:true},{isRecognized:false}])(
    'explicit evidence links preserve classification %j',async fields=>{
      const m=fixture();
      m.findOne.mockResolvedValueOnce(cache).mockResolvedValueOnce({...slim,...fields});
      await linkHomeDocuments(m,'owner',1,'A',row,[10]);
      expect(m.update).toHaveBeenCalledWith(SlimTransaction,{id:1,userId:'owner'},{matchedDocumentId:10});
    });
  it('attaches to a cache-only charge without inventing a business category',async()=>{
    const m=fixture();
    m.findOne.mockResolvedValueOnce({...cache,userId:'owner',category:null,subCategory:null}).mockResolvedValueOnce(null);
    m.save=jest.fn().mockResolvedValue({id:44,businessNumber:'A'});
    await linkHomeDocuments(m,'owner',1,'A',{...row,transactionId:null,category:null,subCategory:null},[10]);
    expect(m.save).toHaveBeenCalledWith(SlimTransaction,expect.objectContaining({
      externalTransactionId:'tx',businessNumber:'A',category:'',classificationType:null,
    }));
    expect(m.update).toHaveBeenCalledWith(SlimTransaction,{id:44,userId:'owner'},{matchedDocumentId:10});
  });
});
