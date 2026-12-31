import { evidenceRank } from './evidence-rank';
import { auditEvidence } from './evidence-audit';
import { summarizeHome } from './home-beta.model';
import { seriesDigest } from '../transactions/installment-evidence';

const doc = {id:1, date:'2026-11-26', currency:'ILS', amount:58.15, supplier:'Ituran', businessNumber:'biz',
  status:'pending_review', matchStatus:'matched', matchedTransactionId:2};
const wrong = {id:2, date:'2026-11-25', amount:-59, merchantName:'חומרי בניין', matchedDocumentId:1, businessNumber:'biz'};
const exact = {id:3, date:doc.date, amount:-58.15, merchantName:'איתוראן איתור ושליטה בע"מ הוראות קב', businessNumber:'biz'};
const policy = {...doc, supplier:'Ayalon', amount:2061};
const card = { ...exact, merchantName:'איילון רכב חובה', originalAmount:2061, originalCurrency:'ILS', amount:-515.25,
  purchaseDate:new Date(doc.date), sourceRecordId:7, date:'2027-01-04', installmentNumber:1, installmentCount:4 };
describe('rank and audit',()=>{
  it('prefers exact merchant, amount and day independently of query order',()=>{
    expect(evidenceRank(doc,exact)).toBeGreaterThan(evidenceRank(doc,wrong));
    const plain = {...doc,supplier:null};
    expect(evidenceRank(plain,exact)).toBeGreaterThan(evidenceRank(plain,wrong));
    expect(evidenceRank(plain,exact)).toBeGreaterThan(evidenceRank(plain,{...exact,date:wrong.date}));
    expect(evidenceRank(doc,exact)).toBeGreaterThan(evidenceRank(doc,{...exact,merchantName:'unknown'}));
    expect(evidenceRank(plain,exact)).toBeGreaterThan(evidenceRank(plain,{...exact,amount:-58.16}));
  });
  it('never rescues an out-of-window charge with a matching name',()=>{
    expect(evidenceRank(doc,{...exact,date:'2026-09-26'})).toBe(0);
    expect(evidenceRank(doc,{...exact,amount:-59.16})).toBe(0);
    expect(evidenceRank(doc,{...exact,date:'2026-11-23',amount:-59.15})).toBeGreaterThan(0);
  });
  it('uses full original amount and purchase date once, even for uneven payments',()=>{
    expect(evidenceRank(policy,card)).toBeGreaterThan(0);
    expect(evidenceRank(policy,{...card,amount:-490})).toBeGreaterThan(0);
    for (const change of [{installmentNumber:2},{originalAmount:2060},{purchaseDate:null},{amount:515.25},{originalCurrency:'USD'}])
      expect(evidenceRank(policy,{...card,...change})).toBe(0);
  });
  it('does not merge different sources, purchases or conflicting keys',()=>{
    const key = seriesDigest(card);
    expect(key).toBeTruthy();
    expect(seriesDigest({...card, installmentNumber:2,amount:-490})).toEqual(key);
    for(const change of [{sourceRecordId:99},{installmentSeriesKey:'different'},{originalAmount:2100},{merchantName:'other'},{purchaseDate:null}])
      expect(seriesDigest({...card,...change})).not.toEqual(key);
  });
  it('shows one document on two payments with a single accounting link',()=>{
    const payments = [1,2].map(i=>({...card, category:'auto', installmentNumber:i, externalTransactionId:'p'+i,
      slim:{id:i,isRecognized:true,matchedDocumentId:i===1?1:null},seriesDocumentId:i===2?1:null}));
    const view = summarizeHome(payments as any,[{...policy,matchedTransactionId:1}] as any);
    expect(view.rows.map(r=>r.documentIds)).toEqual([[1],[1]]);
    expect(view.rows.map(r=>r.documentId)).toEqual([1,null]);
    expect(view.total).toBe(1030.5);
    expect(view.documents).toHaveLength(1);
  });
  it('reports historical candidates without changing records or replacing manual/approved links',()=>{
    const snapshot = {owner:'one',documents:[doc],charges:[wrong,exact]};
    const before = JSON.stringify(snapshot);
    expect(auditEvidence(snapshot).links).toEqual([{documentId:1,currentId:2,suggestedId:3,reason:'stronger_candidate'}]);
    expect(JSON.stringify(snapshot)).toBe(before);
    for(const change of [{matchStatus:'manual_link'},{confirmedExpenseId:14},{status:'approved'}])
      expect(auditEvidence({...snapshot,documents:[{...doc,...change}]}).links).toEqual([]);
    expect(auditEvidence({...snapshot,charges:[wrong,exact,{...exact,id:8}]}).links[0].suggestedId).toBeNull();
    expect(auditEvidence({...snapshot,charges:[{...card,note:'{"dealDescription":"עסקה בתשלומים. תשלום 1 מ- 4"}',installmentNumber:null}]}).installments).toHaveLength(1);
  });
  it('surfaces unlinked distant candidates for offline review while respecting dismissed pairs',()=>{
    const snapshot = {owner:'one',documents:[{...doc,documentType:'invoice',matchStatus:null,matchedTransactionId:null}],
      charges:[{...exact,date:'2026-12-09'},{...exact,id:5,privateOverride:true}]};
    expect(auditEvidence(snapshot).unlinked).toEqual([{documentId:1,candidateIds:[3],reason:'review_unlinked'}]);
    expect(auditEvidence({...snapshot,dismissed:[{transactionId:3,documentId:1}]}).unlinked).toEqual([]);
  });
});
