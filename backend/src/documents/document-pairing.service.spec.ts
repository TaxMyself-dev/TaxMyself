import { DocumentPairingService, pairingStrength } from './document-pairing.service';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { User } from '../users/user.entity';

function setup() {
  const invoice: any = {id:1, userId:4, businessNumber:'biz', supplier:'Anthropic, PBC',
    date:'2026-12-29', currency:'USD', amount:'20.00', invoiceNumber:'INV-13',
    driveFileId:'inv', documentType:'invoice', vat:'0.00', status:'pending_review'};
  const receipt: any = {...invoice, id:2, documentType:'receipt', driveFileId:'rec', invoiceNumber:' inv-13 '};
  const rows = [invoice, receipt];
  const slim: any = {id:8, matchedDocumentId:1};
  const manager = {
    findOne: jest.fn(async entity => entity === User ? {firebaseId:'u'} : slim),
    find: jest.fn(async () => rows), query: jest.fn().mockResolvedValue([]),
    update: jest.fn(async (entity,id,patch) => Object.assign(entity === SlimTransaction ? slim : rows.find(d=>d.id===id),patch)),
  };
  const repo: any = {find:jest.fn(async()=>rows.filter(d=>!d.pairedWithDocumentId)),manager:{transaction:fn=>fn(manager)}};
  const service = new DocumentPairingService(repo);
  return {invoice,receipt,slim,rows,manager,run:(scope?)=>service.pairInvoicesAndReceiptsForBusiness(4,'biz',scope)};
}

describe('invoice and receipt pairing',()=>{
  it('uses the receipt as the only candidate even when the invoice file arrived last',async()=>{
    const {run,invoice,receipt,manager}=setup();
    expect((await run({driveFileId:'inv'})).primaryIds).toEqual([2]);
    expect(invoice).toMatchObject({status:'paired',pairedWithDocumentId:2});
    expect(receipt).toMatchObject({documentType:'invoice_receipt_pair',pairedWithDocumentId:1});
    expect((await run()).paired).toBe(0);
    expect(manager.update).toHaveBeenCalledTimes(2);
  });
  it.each([1,2])('keeps a prior link on side %i and its manual status',async id=>{
    const {run,invoice,receipt,slim}=setup();
    slim.matchedDocumentId=id;
    Object.assign(id===1?invoice:receipt,{matchedTransactionId:8,matchStatus:'manual_link'});
    expect((await run()).paired).toBe(1);
    expect(slim.matchedDocumentId).toBe(2);
    expect(receipt).toMatchObject({matchedTransactionId:8,matchStatus:'manual_link'});
    expect(invoice.matchedTransactionId).toBeNull();
  });
  it('skips ambiguous candidates, locked links, explicit jobs and out-of-scope files',async()=>{
    const {run,rows,invoice,manager,slim}=setup();
    rows.push({...invoice,id:3});
    await run();
    rows.pop();
    await run({documents:[1]});
    await run({driveFileId:'other'});
    manager.query.mockResolvedValueOnce([{}]);
    await run();
    Object.assign(invoice,{matchedTransactionId:8,matchStatus:'matched'});
    slim.isLocked=true;
    await run();
    expect(manager.update).not.toHaveBeenCalled();
  });
  it('never falls back across conflicting references, currencies, suppliers, amounts or ownership',()=>{
    const {invoice,receipt}=setup();
    for (const patch of [{invoiceNumber:'INV-12'},{currency:'EUR'},{supplier:'Other'},{amount:'21'},
      {businessNumber:'elsewhere'},{userId:5}]) expect(pairingStrength(invoice,{...receipt,...patch})).toBe(0);
    expect(pairingStrength(invoice,{...receipt,invoiceNumber:null})).toBe(1);
    expect(pairingStrength(invoice,{...receipt,invoiceNumber:null,date:'2026-12-25'})).toBe(0);
  });
});
