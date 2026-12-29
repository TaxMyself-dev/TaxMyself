import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ExtractedDocument as Doc } from '../documents/extracted-document.entity';
import { Expense } from '../expenses/expenses.entity';
import { SlimTransaction as Slim } from '../transactions/slim-transaction.entity';
import { FullTransactionCache as Cache } from '../transactions/full-transaction-cache.entity';
import { HomeBetaController } from './home-beta.controller';
import { summarizeHome } from './home-beta.model';
import { changeLink, checkUnlink } from './home-unlink';
import { assessEvidence } from './evidence-rank';

const input:any={businessNumber:'biz',transactionId:6,documentId:11,reason:'supplier'};
const req:any={user:{role:'user',firebaseId:'u',actorFirebaseId:'u'}};
function fixture() {
  const slim:any={id:6,userId:'u',businessNumber:'biz',externalTransactionId:'p',matchedDocumentId:11,isRecognized:true};
  const doc:any={id:11,userId:8,businessNumber:'biz',documentKind:'EXPENSE_INVOICE',status:'pending_review',
    matchedTransactionId:6,matchStatus:'matched',date:'2026-11-26',supplier:'Ituran',amount:58.15,currency:'ILS'};
  const charge:any={userId:'u',externalTransactionId:'p',merchantName:'Hardware',transactionDate:'2026-11-25',
    category:'work',currency:'ILS',amount:-59};
  const partner:any={...doc,id:12,pairedWithDocumentId:11,status:'paired',matchedTransactionId:null};
  const manager:any={query:jest.fn().mockResolvedValue([]),update:jest.fn().mockResolvedValue({affected:1}),
    findOne:jest.fn(async (entity,{where})=>entity===Slim?slim:entity===Cache?charge:entity===Doc?where.id===11?doc:partner:null)};
  const run=(data:any=input)=>changeLink(manager,'u',8,data,false);
  return {slim,doc,charge,partner,manager,run};
}
describe('unlink evidence without rejecting either row',()=>{
  it.each([null,undefined,'',' ',false,'unknown',{},['date']])('requires an explicit valid reason (%p)',async reason=>{
    const {run,manager}=fixture();
    await expect(run({...input,reason})).rejects.toThrow('יש לבחור סיבה');
    expect(manager.findOne).not.toHaveBeenCalled();
    expect(manager.query).not.toHaveBeenCalled();
  });
  it.each(['supplier','date','amount','installment','duplicate','other'])('records %s, note optional, preserves files and classification',async reason=>{
    const {run,manager}=fixture();
    const res=await run({...input,reason});
    expect(res).toMatchObject({ok:true,undoSeconds:10,undoToken:expect.any(String)});
    const event=manager.query.mock.calls.find(([sql])=>sql.includes('undo_hash'))[1];
    expect(event.slice(0,7)).toEqual(['u','biz',6,11,'unlink',reason,null]);
    expect(event[8]).toBe('matched');
    expect(event[9]).not.toEqual(res.undoToken);
    expect(manager.update).toHaveBeenCalledTimes(2);
    expect(manager.update).toHaveBeenCalledWith(Doc,expect.objectContaining({id:11,userId:8,businessNumber:'biz',matchedTransactionId:6}),
      {matchedTransactionId:null,matchStatus:null});
    expect(manager.update).toHaveBeenCalledWith(Slim,expect.objectContaining({id:6,userId:'u',businessNumber:'biz',matchedDocumentId:11}),
      {matchedDocumentId:null});
  });
  it('keeps feedback notes bounded and validates ids and undo tokens',()=>{
    for(const changes of [{note:'x'.repeat(501)},{note:123},{documentId:0},{transactionId:-1},{businessNumber:' '}])
      expect(()=>checkUnlink({...input,...changes},false)).toThrow(BadRequestException);
    expect(()=>checkUnlink({...input,undoToken:'abc'},true)).toThrow(BadRequestException);
  });
  it.each(['approved','reported','locked','moved','other user','other document','partner approved','broken pair','confirmed cache','rejected'])('protects %s',async state=>{
    const {run,manager,slim,doc,partner,charge}=fixture();
    if(state==='approved') doc.confirmedExpenseId=88;
    if(state==='reported') {
      const lookup=manager.findOne.getMockImplementation();
      manager.findOne.mockImplementation((entity,opt)=>entity===Expense?{isReported:true}:lookup(entity,opt));
    }
    if(state==='locked') slim.isLocked=true;
    if(state==='moved') doc.businessNumber='another';
    if(state==='other user') slim.userId='U';
    if(state==='other document') slim.matchedDocumentId=13;
    if(state==='partner approved'){doc.pairedWithDocumentId=12;partner.confirmedExpenseId=4;}
    if(state==='broken pair'){doc.pairedWithDocumentId=12;partner.pairedWithDocumentId=77;}
    if(state==='confirmed cache')charge.confirmed=true;
    if(state==='rejected')slim.isRejected=true;
    await expect(run()).rejects.toThrow(ConflictException);
    expect(manager.update).not.toHaveBeenCalled();
  });
  it('clears a partner payment pointer while preserving the invoice/receipt pair',async()=>{
    const {run,manager,doc,partner}=fixture();
    doc.pairedWithDocumentId=12;partner.matchedTransactionId=6;
    await run();
    expect(manager.update).toHaveBeenCalledWith(Doc,expect.objectContaining({id:12}),{matchedTransactionId:null});
  });
  it('shows the action only on an editable primary, with a reference on later payments',()=>{
    const {charge,doc,slim}=fixture();
    const rows=summarizeHome([{...charge,slim},{...charge,slim:{...slim,id:7,matchedDocumentId:null},
      installmentNumber:2,seriesDocumentId:11},{...charge,slim,isLocked:true}],[doc]).rows;
    expect(rows.map(r=>r.canUnlink)).toEqual([true,false,false]);
    expect(rows[1].sharedFromTransactionId).toBe(6);
  });
  it('leaves a similar candidate for manual review when the feedback rule fires',()=>{
    const {charge,doc}=fixture();
    const score=Object.assign(()=>3,{needsReview:()=>true});
    expect(assessEvidence(doc,charge,score,'biz')).toMatchObject({auto:false,score:expect.any(Number)});
  });
  it('enforces direct owner and both modules on both actions',async()=>{
    const self:any=Object.create(HomeBetaController.prototype);
    self.scope=jest.fn().mockResolvedValue({banking:true,expenses:false});
    for(const method of ['unlink','undoUnlink']){
      const body={...input,undoToken:'11111111-1111-4111-8111-111111111111'};
      for(const extra of [{isDelegatedAccess:true},{isAdminImpersonation:true},{user:{...req.user,actorFirebaseId:'other'}}])
        await expect(self[method]({...req,...extra},body)).rejects.toThrow(ForbiddenException);
      await expect(self[method](req,body)).rejects.toThrow(ForbiddenException);
    }
    expect(self.scope).toHaveBeenCalledTimes(2);
  });
});
