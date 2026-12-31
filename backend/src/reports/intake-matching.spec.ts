import { Business } from '../business/business.entity';
import { emailRoutingNote } from '../email-intake/email-routing.policy';
import { DocumentKind } from '../enum';
import { ExtractedDocument, ExtractedDocStatus } from '../documents/extracted-document.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { User } from '../users/user.entity';
import { MatchingService } from './matching.service';

function fixture(recognized = true, crossBusiness = false) {
  const date = new Date('2026-12-20');
  const doc = {
    id: 10, userId: 100, businessNumber: 'business-a', driveFileId: 'drive-file',
    status: ExtractedDocStatus.PENDING_REVIEW, documentKind: DocumentKind.EXPENSE_INVOICE,
    date, amount: 100, currency: 'ILS',
  };
  const transaction = (id: number, externalTransactionId: string, amount: number) =>
    ({ id, userId: 'owner', externalTransactionId, amount, currency: 'ILS', transactionDate: date, billId: null });
  const other = transaction(1, 'other', -100);
  const preferred = transaction(2, 'preferred', -100.5);
  const classification = { id: 20, businessNumber: crossBusiness ? 'business-b' : 'business-a',
    externalTransactionId: (crossBusiness ? other : preferred).externalTransactionId, isRecognized: true };
  const docs = { find: jest.fn().mockResolvedValue([doc]), findOne: jest.fn().mockResolvedValue(doc), update: jest.fn() };
  const cache = { find: jest.fn().mockResolvedValue(recognized ? [other, preferred] : [other]),
    findOne: jest.fn().mockImplementation(({ where }) =>
      where.externalTransactionId === preferred.externalTransactionId ? preferred : other) };
  const slims = { find: jest.fn().mockResolvedValue(recognized && !crossBusiness ? [classification] : []),
    findOne: jest.fn().mockImplementation(({ where }) =>
      recognized && where.externalTransactionId === classification.externalTransactionId ? classification : null),
    update: jest.fn(), create: jest.fn().mockImplementation(value => value), save: jest.fn().mockResolvedValue({ id: 30 }) };
  const user = { findOne: jest.fn().mockResolvedValue({ index: 100, hasOpenBanking: true }) };
  const getRepository = entity => new Map<any, any>([
    [User, user], [ExtractedDocument, docs], [FullTransactionCache, cache], [SlimTransaction, slims],
  ]).get(entity);
  const query = jest.fn().mockResolvedValue([]);
  let parent = 'business-a';
  const drive = {
    getIntakeFileMetadata: jest.fn(async () => ({ parents: [parent] })),
    moveFile: jest.fn(async (_id: string, _from: string, to: string) => { parent = to; }),
  };
  const qb = { select: () => qb, where: () => qb, setLock: () => qb, getMany: async () => [doc] };
  Object.assign(docs, { createQueryBuilder: () => qb });
  const manager = {
    getRepository, query,
    findOne: jest.fn(async (entity, { where }) => entity === Business
      ? { businessNumber: where.businessNumber, driveProcessedFolderId: where.businessNumber } : null),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const db = { query: jest.fn().mockResolvedValue([]), getRepository, transaction: jest.fn(fn => fn(manager)) };
  return { docs, cache, slims, query, manager, drive, db, matcher: new MatchingService(docs as any, slims as any, cache as any, db as any, drive as any) };
}

describe('automatic intake matching', () => {
  it('matches the receipt once when the new file is the invoice and both describe one charge', async () => {
    const {matcher,docs,slims}=fixture();
    const receipt=await docs.findOne();
    Object.assign(receipt,{supplier:'Anthropic',invoiceNumber:'X-13',documentType:'receipt',date:'2026-12-20'});
    const invoice={...receipt,id:11,documentType:'invoice',driveFileId:'late-invoice'};
    const rows=[invoice,receipt];
    const manager={
      findOne:async()=>({firebaseId:'owner'}),find:async()=>rows,query:async()=>[],
      update:async (_,id,patch)=>Object.assign(rows.find(d=>d.id===id),patch),
    };
    Object.assign(docs,{manager:{transaction:fn=>fn(manager)}});
    docs.find.mockImplementation(async()=>rows.filter(d=>d.status===ExtractedDocStatus.PENDING_REVIEW));
    expect(await matcher.matchPendingDocuments('owner',{businessNumber:'business-a',driveFileId:'late-invoice'})).toBe(1);
    expect(invoice.status).toBe(ExtractedDocStatus.PAIRED);
    expect(receipt.pairedWithDocumentId).toBe(11);
    expect(slims.update).toHaveBeenCalledTimes(1);
    expect(slims.update).toHaveBeenCalledWith(20,expect.objectContaining({matchedDocumentId:10}));
  });

  it('stops at the first fitting same-business recognized expense', async () => {
    const { matcher, docs, slims } = fixture();
    const score = jest.spyOn(matcher as any, 'intakeStrength');
    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(1);
    expect(docs.update).toHaveBeenCalledWith(10, { matchedTransactionId: 20, matchStatus: 'matched' });
    expect(slims.findOne).toHaveBeenCalledTimes(1);
    expect(score.mock.calls.map(([, candidate]) => (candidate as FullTransactionCache).externalTransactionId))
      .toEqual(['preferred', 'preferred']);
    expect(slims.save).not.toHaveBeenCalled();
  });

  it('links a cache-only transaction without assigning it a business or category', async () => {
    const { matcher, docs, slims, cache } = fixture(false);
    await expect(matcher.matchPendingDocuments('owner', { businessNumber: 'business-a', driveFileId: 'drive-file' })).resolves.toBe(1);
    expect(cache.find).toHaveBeenCalledWith(expect.objectContaining({ where: [
      expect.objectContaining({ userId: 'owner', transactionDate: expect.anything() }),
      expect.objectContaining({ userId: 'owner', purchaseDate: expect.anything(), installmentNumber: 1 }),
    ] }));
    expect(slims.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner', category: '', billId: null, classificationType: null }));
    expect(slims.create.mock.calls[0][0]).not.toHaveProperty('businessNumber');
    expect(docs.update).toHaveBeenCalledWith(10, { matchedTransactionId: 30, matchStatus: 'matched' });
  });

  it('links a fallback transaction in another business without changing its classification', async () => {
    const { matcher, docs, slims, manager, drive } = fixture(true, true);
    const previous = { source: 'AI', initialBusiness: 'mailbox', finalBusiness: 'business-a' };
    Object.assign(await docs.findOne(), { emailRouting: previous });
    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(1);
    expect(drive.moveFile).toHaveBeenCalledWith('drive-file', 'business-a', 'business-b');
    expect(manager.update).toHaveBeenCalledWith(ExtractedDocument, { id: 10, userId: 100, businessNumber: 'business-a' },
      expect.objectContaining({ businessNumber: 'business-b', subCategoryId: null,
        emailRouting: expect.objectContaining({ source: 'TRANSACTION', previous, transactionId: 20 }) }));
    expect(emailRoutingNote(manager.update.mock.calls[0][2].emailRouting)).toBe('שויך לעסק לפי התנועה המותאמת');
    expect(docs.update).toHaveBeenCalledWith(10, { matchedTransactionId: 20, matchStatus: 'matched' });
    expect(slims.update).toHaveBeenCalledWith(20, { matchedDocumentId: 10 });
  });

  it('restores the Drive parent when a later transfer write fails', async () => {
    const { matcher, manager, drive, slims } = fixture(true, true);
    manager.update.mockRejectedValueOnce(new Error('write failed'));
    await expect(matcher.matchPendingDocuments('owner')).rejects.toThrow('write failed');
    expect(drive.moveFile.mock.calls).toEqual([
      ['drive-file', 'business-a', 'business-b'], ['drive-file', 'business-b', 'business-a'],
    ]);
    expect(slims.update).not.toHaveBeenCalled();
  });

  it('leaves an unowned destination unlinked', async () => {
    const { matcher, manager, drive, slims } = fixture(true, true);
    manager.findOne.mockResolvedValue(null);
    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(0);
    expect(drive.moveFile).not.toHaveBeenCalled();
    expect(slims.update).not.toHaveBeenCalled();
  });

  it('preserves existing links on either side when matching is rerun', async () => {
    const { matcher, docs, slims } = fixture();
    slims.findOne.mockResolvedValueOnce({ id: 20, matchedDocumentId: 9 });

    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(1);
    expect(slims.update).toHaveBeenCalledTimes(1);
    expect(slims.update).toHaveBeenCalledWith(30, { matchedDocumentId: 10 });
    expect(docs.update).toHaveBeenCalledWith(10, { matchedTransactionId: 30, matchStatus: 'matched' });

    const document = await docs.findOne();
    docs.findOne.mockResolvedValue({ ...document, matchedTransactionId: 30 });
    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(0);
    expect(docs.update).toHaveBeenCalledTimes(1);
    expect(slims.update).toHaveBeenCalledTimes(1);
  });

  it('leaves pending documents alone with an empty cache', async () => {
    const { matcher, docs, cache } = fixture();
    cache.find.mockResolvedValue([]);
    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(0);
    expect(docs.update).not.toHaveBeenCalled();
  });

  it('waits for an explicit upload-to-transaction link to finish', async () => {
    const { matcher, docs, query } = fixture(false);
    query.mockResolvedValue([{ found: 1 }]);
    await expect(matcher.matchPendingDocuments('owner')).resolves.toBe(0);
    expect(docs.update).not.toHaveBeenCalled();
  });

  it('does not let database order decide between invoices or charges',async()=>{
    const {matcher,docs,cache,slims}=fixture(false);
    const doc=await docs.findOne();
    const [charge]=await cache.find();
    docs.find.mockResolvedValue([doc, {...doc,id:11}]);
    expect(await matcher.matchPendingDocuments('owner')).toBe(0);
    docs.find.mockResolvedValue([doc]);
    cache.find.mockResolvedValue([charge, {...charge,externalTransactionId:'extra'}]);
    expect(await matcher.matchPendingDocuments('owner')).toBe(0);
    expect(slims.update).not.toHaveBeenCalled();
  });

  it('selects an exact later charge and stops if its rank changed under lock',async()=>{
    const {matcher,cache,slims}=fixture(false);
    const [exact]=await cache.find();
    const near={...exact,externalTransactionId:'extra',transactionDate:new Date('2026-12-19'),amount:-100.85};
    cache.find.mockResolvedValue([near,exact]);
    cache.findOne.mockResolvedValueOnce({...exact,amount:-100.25});
    expect(await matcher.matchPendingDocuments('owner')).toBe(0);
    expect(await matcher.matchPendingDocuments('owner')).toBe(1);
    expect(slims.create).toHaveBeenCalledWith(expect.objectContaining({externalTransactionId:exact.externalTransactionId}));
  });

  it('ranks a bilingual invoice 13 days away above same-day charges and records the explanation',async()=>{
    const {matcher,docs,cache,slims,query}=fixture(false);
    const d=await docs.findOne();
    Object.assign(d,{documentType:'invoice',supplier:'Ituran',date:new Date('2026-12-07')});
    const [correct]=await cache.find();
    correct.merchantName='איתוראן';
    cache.find.mockResolvedValue([{...correct,externalTransactionId:'fuel',merchantName:'fuel',transactionDate:d.date},correct]);
    expect(await matcher.matchPendingDocuments('owner')).toBe(1);
    expect(slims.create).toHaveBeenCalledWith(expect.objectContaining({externalTransactionId:correct.externalTransactionId}));
    expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO evidence_decisions'),
      ['owner','business-a',30,10,'auto',expect.stringContaining('13')]);
  });
  it('keeps competing recurring charges and a competing invoice outside a file sync for review',async()=>{
    const {matcher,docs,cache,slims}=fixture(false);
    const d=await docs.findOne();
    Object.assign(d,{documentType:'invoice',supplier:'Ituran',date:new Date('2026-12-07')});
    const [correct]=await cache.find();
    correct.merchantName='איתוראן';
    cache.find.mockResolvedValue([correct,{...correct,externalTransactionId:'next',transactionDate:new Date('2027-01-20')}]);
    expect(await matcher.matchPendingDocuments('owner')).toBe(0);
    cache.find.mockResolvedValue([correct]);
    docs.find.mockResolvedValue([d,{...d,id:77,driveFileId:'another',date:new Date('2026-11-22')}]);
    expect(await matcher.matchPendingDocuments('owner',{businessNumber:'business-a',driveFileId:'drive-file'})).toBe(0);
    expect(slims.update).not.toHaveBeenCalled();
  });
  it('does not re-offer or automatically claim a dismissed charge on sync',async()=>{
    const {matcher,db,cache,docs}=fixture();
    const [,preferred]=await cache.find();
    cache.find.mockResolvedValue([preferred]);
    db.query.mockImplementation(async sql=>sql.includes('evidence_decisions')?[{transaction_id:20,document_id:10}]:[]);
    expect(await matcher.matchPendingDocuments('owner')).toBe(0);
    expect(docs.update).not.toHaveBeenCalled();
  });
  it.each([[20,10,0],[20,99,1],[99,10,1]])(
    'rechecks a concurrent unlink of %i/%i at write time (expected links: %i)',async(oldTx,oldDoc,expected)=>{
    const {matcher,query,docs,cache,slims}=fixture();
    const [,preferred]=await cache.find();
    cache.find.mockResolvedValue([preferred]);
    // The candidate list predates the unlink. Only the locking read sees it.
    query.mockImplementation(async(sql:string,keys:unknown[])=>{
      if (!sql.startsWith('SELECT') || !sql.includes('evidence_link_events')) return [];
      expect(sql).toContain('FOR UPDATE');
      expect(keys).toEqual(['owner',20,10]);
      return oldTx===20 && oldDoc===10 ? [{action:'unlink'}] : [];
    });
    expect(await matcher.matchPendingDocuments('owner')).toBe(expected);
    expect(docs.update).toHaveBeenCalledTimes(expected);
    expect(slims.update).toHaveBeenCalledTimes(expected);
  });


  it.each([[{reviewDisposition:'annual'},1],[{reportScope:'annual'},1],[{privateOverride:true},0],
    [{reviewDisposition:'deferred'},0],[{hasPhysicalDocument:true},0],[{isLocked:true},0]] as const)(
    'matches evidence independently of recognition while respecting %j',async(flags,expected)=>{
      const {matcher,slims,cache,docs}=fixture();
      const [,preferred]=await cache.find();
      cache.find.mockResolvedValue([preferred]);
      const [slim]=await slims.find();
      Object.assign(slim,{isRecognized:false},flags);
      expect(await matcher.matchPendingDocuments('owner')).toBe(expected);
      expect(docs.update).toHaveBeenCalledTimes(expected);
      if(expected) expect(slims.update).toHaveBeenCalledWith(20,{matchedDocumentId:10});
    });
  it('never writes outside a scoped Home rematch or over an approved expense',async()=>{
    const {matcher,manager,docs}=fixture();
    const pairing = jest.spyOn(matcher['pairing'], 'pairInvoicesAndReceiptsForBusiness');
    const home={documents:new Set([10]),payments:new Set(['not-visible'])};
    expect(await matcher.matchPendingDocuments('owner',{businessNumber:'business-a',home})).toBe(0);
    expect(pairing).toHaveBeenCalledWith(expect.any(Number), 'business-a', expect.objectContaining({documents:[10]}));
    manager.findOne.mockResolvedValue({isReported:true} as any);
    expect(await matcher.matchPendingDocuments('owner')).toBe(0);
    expect(docs.update).not.toHaveBeenCalled();
  });
});

it('does not auto-link the sole same-day construction charge to Ituran',async()=>{
  const {matcher,docs,cache}=fixture(false);
  const [invoice]=await docs.find();
  Object.assign(invoice,{supplier:'Ituran',amount:'58.15',documentType:'invoice'});
  const [charge]=await cache.find();
  Object.assign(charge,{amount:-58.15,merchantName:'חומרי בניין'});
  expect(await matcher.matchPendingDocuments('owner')).toBe(0);
  expect(docs.update).not.toHaveBeenCalled();
  charge.merchantName='איתוראן';
  expect(await matcher.matchPendingDocuments('owner')).toBe(1);
});

it('dispatches a sync delta even with no open documents, then skips unchanged cache replacement',async()=>{
  const {matcher,docs,db}=fixture(false);
  docs.find.mockResolvedValue([]);
  let version;
  const scans=jest.fn();
  db.query.mockImplementation(async (sql,args)=>{
    if(sql.startsWith('SELECT input_key'))return version?[version]:[];
    if(sql.startsWith('INSERT INTO evidence_input_versions')){
      const [[,input_key,version_key]]=args[0];
      version={input_key,version_key};
    }
    if(sql.includes('JOIN extracted_document'))scans(args[2]);
    return [];
  });
  const sync=(id:number)=>matcher.matchPendingDocuments('owner',{payments:[{
    externalTransactionId:'ituran',merchantName:'איתוראן',amount:-58.15,transactionDate:new Date('2026-11-26'),id,
  }]});
  await sync(1);
  await sync(88);
  expect(scans.mock.calls).toEqual([[['ituran']]]);
});
