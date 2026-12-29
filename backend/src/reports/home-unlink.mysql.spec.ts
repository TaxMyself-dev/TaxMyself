import { DataSource, EntityManager, EntitySchema } from 'typeorm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { changeLink } from './home-unlink';
import { dismissedPairs, recordManualLink } from './evidence-decisions';
import { hasUnresolvedUnlink } from './link-history';
import { loadMerchantScorer } from './merchant-score';

const socketPath=process.env.INSTALLMENT_TEST_SOCKET;
(socketPath ? describe : describe.skip)('unlink on isolated MySQL',()=>{
  let db:DataSource;
  const id={type:Number,primary:true}, str={type:String,nullable:true}, num={type:Number,nullable:true}, flag={type:Boolean,default:false};
  const schema=(name:string,tableName:string,columns:any)=>new EntitySchema({name,tableName,columns});
  const vars={businessNumber:'biz',transactionId:7,documentId:9,reason:'supplier' as const};
  const identity={id:7,userId:'owner',businessNumber:'biz',externalTransactionId:'p'};
  const doc={id:9,userId:3,businessNumber:'biz',documentKind:'EXPENSE_INVOICE',date:'2026-11-26',supplier:'Ituran',
    status:'pending_review',matchedTransactionId:7,matchStatus:'matched',amount:58.15,currency:'ILS',driveFileId:'file'};
  const charge={...identity,merchantName:'Hardware',transactionDate:'2026-11-25',amount:-59,currency:'ILS'};
  beforeAll(async()=>{
    if (!/^\/tmp\/[\w.-]+\/mysqlTest\/test\.sock$/.test(socketPath)) throw Error('Disposable socket required');
    const cfg={type:'mysql' as const,username:'root',extra:{socketPath},synchronize:false};
    const boot=await new DataSource({...cfg,database:'mysql'}).initialize();
    try{
      const [check]=await boot.query('SELECT @@datadir dir,@@skip_networking isolated');
      if (!check.isolated || check.dir!==socketPath.replace('test.sock','')) throw Error('Requires isolated server');
      await boot.query('CREATE DATABASE IF NOT EXISTS home_unlink_test');
    } finally {await boot.destroy();}
    db=await new DataSource({...cfg,database:'home_unlink_test',entities:[
      schema('User','user',{index:id,firebaseId:str}),
      schema('ExtractedDocument','extracted_document',{id,userId:{...num,name:'user_id'},businessNumber:{...str,name:'business_number'},
        status:str,deletedAt:{...str,name:'deleted_at'},documentKind:str,matchedTransactionId:{...num,name:'matched_transaction_id'},
        matchStatus:{...str,name:'match_status'},amount:{type:'double'},supplier:str,date:str,driveFileId:str,currency:str}),
      schema('SlimTransaction','slim_transactions',{id,userId:str,businessNumber:str,externalTransactionId:str,
        matchedDocumentId:{...num,name:'matched_document_id'},isRejected:flag,reviewDisposition:str}),
      schema('FullTransactionCache','full_transactions_cache',{id,userId:str,businessNumber:str,externalTransactionId:str,
        merchantName:str,transactionDate:str,amount:{type:'double'},currency:str}),
      schema('Expense','expense',{id,userId:str,businessNumber:str,externalTransactionId:str,sourceDocumentId:num,
        isReported:flag,approvedAt:str,approvalStatus:str}),
    ]}).initialize();
    await db.synchronize();
    for(const file of ['link-history','evidence-decisions']) await db.query(readFileSync(join(__dirname,'../../../docs/features/'+file+'.sql'),'utf8'));
  });
  afterAll(async()=>{if(db?.isInitialized)await db.destroy();});
  beforeEach(async()=>{
    for(const table of ['evidence_decisions','evidence_link_events','user','slim_transactions','full_transactions_cache','extracted_document','expense'])
      await db.query('DELETE FROM '+table);
    await db.getRepository('User').insert({index:3,firebaseId:'owner'});
    await db.getRepository('ExtractedDocument').insert(doc);
    await db.getRepository('SlimTransaction').insert({...identity,matchedDocumentId:9});
    await db.getRepository('FullTransactionCache').insert(charge);
  });
  const state=()=>db.query('SELECT d.matched_transaction_id tx,s.matched_document_id doc,d.match_status source,d.status FROM extracted_document d JOIN slim_transactions s ON s.id=7 WHERE d.id=9');
  // Map production class references to minimal test schemas by name. All
  // WHERE conditions, locks, writes and rollback use the real transaction.
  const fixtureManager=(m:EntityManager)=>({
    query:m.query.bind(m),
    findOne:(entity,options)=>m.findOne(typeof entity==='function'?entity.name:entity,options),
    update:(entity,where,values)=>m.update(typeof entity==='function'?entity.name:entity,where,values),
  } as EntityManager);
  const detach=()=>db.transaction(m=>changeLink(fixtureManager(m),'owner',3,vars,false));
  const restore=(undoToken:string)=>db.transaction(m=>changeLink(fixtureManager(m),'owner',3,{...vars,undoToken},true));
  it('keeps a reciprocal audit trail, blocks only the detached pair, then restores exactly once',async()=>{
    const {undoToken}=await detach();
    expect(await state()).toEqual([{tx:null,doc:null,source:null,status:'pending_review'}]);
    expect(await dismissedPairs(db,'owner',[9])).toEqual(new Set(['7:9']));
    expect(await hasUnresolvedUnlink(db.manager,'owner',7,9)).toBe(true);
    expect(await hasUnresolvedUnlink(db.manager,'owner',7,10)).toBe(false);
    expect(await hasUnresolvedUnlink(db.manager,'owner',8,9)).toBe(false);
    await restore(undoToken);
    expect(await state()).toEqual([{tx:7,doc:9,source:'matched',status:'pending_review'}]);
    expect(await dismissedPairs(db,'owner',[9])).toEqual(new Set());
    await expect(restore(undoToken)).rejects.toThrow();
    expect(await db.query('SELECT action FROM evidence_link_events ORDER BY id')).toEqual([{action:'unlink'},{action:'undo'}]);
  });
  it('preserves the recorded reason of an older link without fabricating its original score',async()=>{
    await db.query("INSERT INTO evidence_decisions(owner_uid,business_number,transaction_id,document_id,decision,reason) VALUES('owner','biz',7,9,'auto','original')");
    await detach();
    expect(await db.query('SELECT action,reason,score FROM evidence_link_events ORDER BY id')).toEqual([
      {action:'auto',reason:'original',score:null},{action:'unlink',reason:'supplier',score:null}]);
  });
  it('refuses undo when a payment was changed and retains an explicit manual correction',async()=>{
    const {undoToken}=await detach();
    await db.query('UPDATE full_transactions_cache SET amount=-58.15,merchantName=?',['Tracker']);
    await expect(restore(undoToken)).rejects.toThrow();
    await db.transaction(async m=>{
      await recordManualLink(m,'owner','biz',7,doc as any,{merchantName:'Tracker'});
      await m.query("UPDATE extracted_document SET matched_transaction_id=7,match_status='manual_link'");
      await m.query('UPDATE slim_transactions SET matched_document_id=9');
    });
    expect(await dismissedPairs(db,'owner',[9])).toEqual(new Set());
    expect((await loadMerchantScorer(db,'owner'))('biz','Ituran','Tracker')).toBe(4);
    await db.query('DELETE FROM full_transactions_cache');
    expect((await loadMerchantScorer(db,'owner'))('biz','Ituran','Tracker')).toBe(4);
  });
  it('serializes two simultaneous attempts and rolls back all changes when a later step fails',async()=>{
    await expect(db.transaction(async m=>{await changeLink(fixtureManager(m),'owner',3,vars,false);throw Error('abort');})).rejects.toThrow('abort');
    expect(await state()).toEqual([{tx:7,doc:9,source:'matched',status:'pending_review'}]);
    expect(await db.query('SELECT * FROM evidence_link_events')).toHaveLength(0);
    expect(await db.query('SELECT * FROM evidence_decisions')).toHaveLength(0);
    const results=await Promise.allSettled([detach(),detach()]);
    expect(results.map(r=>r.status).sort()).toEqual(['fulfilled','rejected']);
    expect(await db.query('SELECT * FROM evidence_link_events')).toHaveLength(1);
  });
});
