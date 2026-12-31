import { DataSource } from 'typeorm';
import { SubCategory } from '../bookkeeping/sub-category.entity';
import { Category } from '../bookkeeping/category.entity';
import { BookingAccount } from '../bookkeeping/account.entity';
import { AccountingSection } from '../bookkeeping/accounting-section.entity';
import { ConflictException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { ExtractedDocument as Doc, ExtractedDocStatus, ExtractedDocumentType } from '../documents/extracted-document.entity';
import { DocumentKind } from '../enum';
import { FullTransactionCache as Cache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction as Slim } from '../transactions/slim-transaction.entity';
import { HomeBetaController } from './home-beta.controller';
import { decideRecommendation, recommendation, withRecommendations } from './evidence-recommendations';
import { summarizeHome } from './home-beta.model';
import { merchantScore } from './merchant-score';

function sample() {
  const doc:any = {id:11,userId:4,businessNumber:'biz',documentKind:DocumentKind.EXPENSE_INVOICE,
    documentType:ExtractedDocumentType.INVOICE, status:ExtractedDocStatus.PENDING_REVIEW,driveFileId:'file',
    date:'2026-11-20',supplier:'Ituran',currency:'ILS',amount:'58.15'};
  const slim:any = {id:6,userId:'u',businessNumber:'biz',externalTransactionId:'p',isRecognized:true};
  const p:any = {slim,externalTransactionId:'p',category:'services',userId:'u',transactionDate:'2026-12-03',
    currency:'ILS',amount:'-58.15',merchantName:'איתוראן'};
  const fit = recommendation(doc,p,'biz',(_,a,b)=>merchantScore(a,b));
  const body:any = {businessNumber:'biz',transactionId:6,documentId:11,decision:'accept',token:fit.item.token};
  const manager:any = {
    query:jest.fn().mockResolvedValue([]),
    findOne:jest.fn(async (type,opts)=>type===Slim ? slim : type===Cache ? p :
      type===Doc && opts.where.id===doc.id ? doc : null),
    update:jest.fn().mockResolvedValue({affected:1}),
  };
  return {doc,p,slim,fit,body,manager,run:()=>decideRecommendation(manager,'u',4,body)};
}

describe('Home recommendations',()=>{
  it('generates scoped MySQL joins using physical invoice column names without connecting',async()=>{
    const db = new DataSource({type:'mysql',database:'test',entities:[Doc, SubCategory, Category, BookingAccount, AccountingSection]});
    await (db as any).buildMetadatas();
    const repo = db.getRepository(Doc);
    const query = repo.createQueryBuilder('d');
    jest.spyOn(repo,'createQueryBuilder').mockReturnValue(query);
    jest.spyOn(query,'getMany').mockResolvedValue([]);
    const {p}=sample();
    await withRecommendations(db,'u',4,'biz',summarizeHome([p],[]).rows,[p]);
    const sql = query.getSql();
    for(const field of ['drive_file_id','user_id','business_number','paired_with_document_id','matched_transaction_id']) {
      expect(sql).toContain('`invoice`.`'+field+'`');
    }
    expect(sql).not.toMatch(/\binvoice\.[a-z]/);
  });
  it('exposes one pair, honors prior invoice dismissal and rejects a lost partner',async()=>{
    const {doc,p,manager,body,run}=sample();
    Object.assign(doc,{documentType:ExtractedDocumentType.INVOICE_RECEIPT_PAIR,pairedWithDocumentId:10});
    const b:any={getMany:async()=>[doc]};
    for(const method of ['select','where','andWhere','leftJoin']) b[method]=jest.fn(()=>b);
    manager.getRepository=()=>({createQueryBuilder:()=>b});
    const read=async()=> (await withRecommendations(manager,'u',4,'biz',summarizeHome([p],[]).rows,[p]))[0] as any;
    expect((await read()).recommendations[0]).toMatchObject({days:13,invoiceId:10});
    doc.date="2026-10-03";
    expect((await read()).recommendations).toBeUndefined();
    doc.date=p.transactionDate;
    const row=await read();
    expect(row.recommendations).toEqual([expect.objectContaining({documentId:11,invoiceId:10})]);
    body.token=row.recommendations[0].token;
    await expect(run()).rejects.toBeInstanceOf(ConflictException);
    expect(manager.update).not.toHaveBeenCalled();
    manager.query.mockImplementation(async sql=>sql.includes('evidence_decisions')?[{transaction_id:6,document_id:10}]:[]);
    expect((await read()).recommendations).toBeUndefined();
  });
  it('ranks multiple outside-period documents without expanding export, writing or leaking dismissed pairs',async()=>{
    const {doc,p,manager}=sample();
    const rows=summarizeHome([p],[]).rows;
    const b:any={getMany:async()=>[doc,{...doc,id:12,date:'2026-11-30'},{...doc,id:13},{...doc,id:14,businessNumber:'other'}]};
    for(const method of ['select','where','andWhere','leftJoin']) b[method]=jest.fn(()=>b);
    manager.getRepository=()=>({createQueryBuilder:()=>b});
    manager.query.mockImplementation(async sql=>sql.includes('evidence_decisions')?[{transaction_id:6,document_id:13}]:[]);
    const [r]:any=await withRecommendations(manager,'u',4,'biz',rows,[p]);
    expect(r.recommendations.map(x=>x.documentId)).toEqual([12,11]);
    expect(r.recommendations[1]).toMatchObject({days:13,amount:58.15,hasFile:true,reason:expect.stringContaining("13 ימים")});
    expect(r.evidence).toBe('missing');
    expect(r.documentIds).toEqual([]);
    expect(manager.update).not.toHaveBeenCalled();
    expect(b.where.mock.calls[0][0]).toMatchObject({userId:4,businessNumber:'biz'});
    expect(manager.query.mock.calls.every(([sql])=>sql.trim().startsWith('SELECT'))).toBe(true);
  });
  it('confirms both locked rows as a manual lesson without creating an expense',async()=>{
    const {run,manager}=sample();
    expect(await run()).toEqual({ok:true});
    expect(manager.findOne.mock.calls.slice(0,3).every(([,o])=>o.lock.mode==='pessimistic_write')).toBe(true);
    expect(manager.update).toHaveBeenCalledWith(Doc,expect.objectContaining({id:11,userId:4,businessNumber:'biz'}),
      {matchedTransactionId:6,matchStatus:'manual_link'});
    expect(manager.update).toHaveBeenCalledWith(Slim,expect.objectContaining({id:6,userId:'u'}),{matchedDocumentId:11});
    expect(manager.update).toHaveBeenCalledTimes(2);
  });
  it('persists a dismissal without touching the transaction or document',async()=>{
    const {run,manager,body}=sample();
    body.decision='dismiss'; body.reason='date'; body.note='  תאריך אחר  ';
    await run();
    expect(manager.update).not.toHaveBeenCalled();
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO evidence_decisions'),
      ['u','biz',6,11,'dismiss',expect.stringContaining('13 ימים')]);
    const event=manager.query.mock.calls.find(([sql])=>sql.includes('INSERT INTO evidence_link_events'));
    expect(event[1].slice(0,8)).toEqual(['u','biz',6,11,'dismiss','date','תאריך אחר',expect.any(Number)]);
  });
  it.each([{}, {reason:' '},{reason:'bad'},{reason:'date',note:1},{reason:'other',note:'x'.repeat(501)}])('requires valid dismissal feedback before accessing the rows (%p)',async args=>{
    const {run,manager,body}=sample();
    Object.assign(body,{decision:'dismiss'},args);
    await expect(run()).rejects.toThrow(BadRequestException);
    expect(manager.findOne).not.toHaveBeenCalled();
    expect(manager.query).not.toHaveBeenCalled();
  });
  it('allows other without a note',async()=>{
    const {run,manager,body}=sample();
    Object.assign(body,{decision:'dismiss',reason:'other'});
    await expect(run()).resolves.toEqual({ok:true});
    expect(manager.update).not.toHaveBeenCalled();
  });
  it.each(['document','payment','locked','other business','already linked','rejected','private','explicit job','dismissed','token'])('rejects stale or invalid %s',async kind=>{
    const {run,manager,body,slim,p,doc}=sample();
    if(kind==='document') doc.date='2026-11-21';
    if(kind==='payment') p.transactionDate='2026-12-04';
    if(kind==='locked') slim.isLocked=true;
    if(kind==='other business') slim.businessNumber='else';
    if(kind==='already linked') doc.matchedTransactionId=2;
    if(kind==='rejected') slim.isRejected=true;
    if(kind==='private') slim.privateOverride=true;
    if(kind==='explicit job') manager.query.mockImplementation(async sql=>sql.includes('document_processing_jobs')?[{}]:[]);
    if(kind==='dismissed') manager.query.mockImplementation(async sql=>sql.includes('SELECT decision')?[{decision:'dismiss'}]:[]);
    if(kind==='token') body.token='0'.repeat(64);
    await expect(run()).rejects.toThrow(ConflictException);
    expect(manager.update).not.toHaveBeenCalled();
  });
  it('fails the transaction if the second guarded update loses its lock',async()=>{
    const {run,manager}=sample();
    manager.update.mockResolvedValueOnce({affected:1}).mockResolvedValueOnce({affected:0});
    await expect(run()).rejects.toThrow(ConflictException);
  });
  it('requires both modules and direct owner access, rejects malformed actions',async()=>{
    const {body}=sample();
    const req:any={user:{firebaseId:'u',actorFirebaseId:'u',role:'user'}};
    const scope=jest.fn().mockResolvedValue({banking:true,expenses:false});
    const call=(r,b)=>HomeBetaController.prototype.recommendation.call({scope},r,b);
    await expect(call({...req,isDelegatedAccess:true},body)).rejects.toThrow(ForbiddenException);
    await expect(call({...req,isAdminImpersonation:true},body)).rejects.toThrow(ForbiddenException);
    await expect(call(req,{...body,decision:'auto'})).rejects.toThrow(BadRequestException);
    await expect(call(req,{...body,documentId:-1})).rejects.toThrow(BadRequestException);
    expect(scope).not.toHaveBeenCalled();
    await expect(call(req,body)).rejects.toThrow(ForbiddenException);
  });

  it.each(['annual','routed','private','unclassified'])('recommends and accepts %s evidence without recognition',async kind=>{
    const {doc,p,slim,run,manager}=sample();
    slim.isRecognized=false;
    if (kind==='annual') slim.reportScope='annual';
    if (kind==='routed') slim.reviewDisposition='annual';
    if (kind==='private') p.sub={isPrivate:true};
    if (kind==='unclassified') p.category=null;
    const summary=summarizeHome([p],[]);
    expect(summary.businessCount).toBe(0);
    const b:any={getMany:async()=>[doc]};
    for(const method of ['select','where','andWhere','leftJoin']) b[method]=()=>b;
    manager.getRepository=()=>({createQueryBuilder:()=>b});
    const [row]:any=await withRecommendations(manager,'u',4,'biz',summary.rows,[p]);
    expect(row.recommendations[0].documentId).toBe(11);
    await expect(run()).resolves.toEqual({ok:true});
    expect(manager.update).toHaveBeenCalledWith(Slim,expect.anything(),{matchedDocumentId:11});
  });

  it.each(['accept','dismiss'])('creates an identity only on %s for a cache-only charge',async decision=>{
    const {doc,p,manager,body,run}=sample();
    Object.assign(p,{category:null,slim:null,businessNumber:'biz'});
    const fit=recommendation(doc,p,'biz',(_,a,b)=>merchantScore(a,b));
    Object.assign(body,{decision,reason:'date',transactionId:null,externalTransactionId:'p',token:fit.item.token});
    manager.findOne.mockResolvedValueOnce(null);
    manager.save=jest.fn().mockResolvedValue({id:71});
    await expect(run()).resolves.toEqual({ok:true});
    expect(manager.save).toHaveBeenCalledWith(Slim,expect.objectContaining({
      externalTransactionId:'p',businessNumber:'biz',category:'',classificationType:null,
    }));
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO evidence_decisions'),
      ['u','biz',71,11,decision,expect.any(String)]);
    expect(manager.update).toHaveBeenCalledTimes(decision==='accept'?2:0);
  });

  it.each(['owner','business','changed','approved','physical','deferred'])('blocks stale %s cache-only decisions',async kind=>{
    const {doc,p,manager,body,run,slim}=sample();
    Object.assign(p,{category:null,slim:null,businessNumber:'biz'});
    const fit=recommendation(doc,p,'biz',(_,a,b)=>merchantScore(a,b));
    Object.assign(body,{transactionId:null,externalTransactionId:'p',token:fit.item.token});
    if(kind==='owner') p.userId='foreign';
    if(kind==='business') p.businessNumber='foreign';
    if(kind==='approved') p.confirmed=true;
    if(kind==='physical') slim.hasPhysicalDocument=true;
    if(kind==='deferred') slim.reviewDisposition='deferred';
    if(!['changed','physical','deferred'].includes(kind)) manager.findOne.mockResolvedValueOnce(null);
    await expect(run()).rejects.toThrow(ConflictException);
    expect(manager.update).not.toHaveBeenCalled();
  });
});

it.each(['insurance_policy','license_fee','receipt'])('offers %s for review after 45 days',documentType=>{
  const {doc,p}=sample();
  const fit=recommendation({...doc,documentType},{...p,transactionDate:'2027-01-04'},'biz',(_,a,b)=>merchantScore(a,b));
  expect(fit.item.days).toBe(45);
});
