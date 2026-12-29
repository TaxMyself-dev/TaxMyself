import { dismissedPairs, recordDecision } from '../reports/evidence-decisions';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { recordMembership, sharedInvoices, withoutSharedInvoice } from './installment-evidence';
import { loadMerchantScorer } from '../reports/merchant-score';

const socketPath = process.env.INSTALLMENT_TEST_SOCKET;
(socketPath ? describe : describe.skip)('isolated installment evidence schema', () => {
  let db: DataSource;
  const purchase = { sourceRecordId: 5, merchantName: 'Insurance', purchaseDate: new Date('2026-12-01'),
    originalAmount: 2061, originalCurrency: 'ILS', installmentCount: 4, amount: -515.25 };
  const rows = [1, 2, 3].map(i => ({ ...purchase, externalTransactionId: 't'+i, installmentNumber: i }));
  const lookup = () => sharedInvoices(db, 'A', 'biz', [2, 3]);
  beforeAll(async () => {
    if (!/^\/tmp\/[\w.-]+\/mysqlTest\/test\.sock$/.test(socketPath)) throw Error('Disposable socket required');
    const options = {type:'mysql' as const, username:'root',extra:{socketPath},synchronize:false};
    const bootstrap = await new DataSource({...options,database:'mysql'}).initialize();
    try {
      const [check] = await bootstrap.query('SELECT @@datadir AS dir, @@skip_networking AS isolated');
      if (!check.isolated || check.dir !== socketPath.replace('test.sock','')) throw Error('Requires isolated server');
      await bootstrap.query('CREATE DATABASE IF NOT EXISTS installment_test');
    } finally { await bootstrap.destroy(); }
    db = await new DataSource({...options,database:'installment_test'}).initialize();
    const ddl = readFileSync(join(__dirname,'../../../docs/features/installment-evidence.sql'),'utf8');
    await db.query(ddl);
    await db.query(ddl);
    await db.query(readFileSync(join(__dirname,'../../../docs/features/link-history.sql'),'utf8'));
    const decisions = readFileSync(join(__dirname,'../../../docs/features/evidence-decisions.sql'),'utf8');
    await db.query(decisions);
    await db.query(decisions);
    await db.query('CREATE TABLE IF NOT EXISTS user (\`index\` int, firebaseId varchar(50))');
    await db.query('CREATE TABLE IF NOT EXISTS extracted_document (id int, user_id int, business_number varchar(50) COLLATE utf8mb4_unicode_ci, matched_transaction_id int, deleted_at datetime, status varchar(50), amount decimal(10,2),currency varchar(3), supplier varchar(50), match_status varchar(20))');
    await db.query('CREATE TABLE IF NOT EXISTS slim_transactions (id int,userId varchar(50),businessNumber varchar(50), externalTransactionId varchar(50), matched_document_id int, isRejected boolean, reviewDisposition varchar(10))');
    await db.query('CREATE TABLE IF NOT EXISTS full_transactions_cache (userId varchar(50),externalTransactionId varchar(50),installmentNumber int,amount decimal(10,2),originalAmount decimal(10,2),originalCurrency varchar(3),merchantName varchar(50),businessNumber varchar(50))');
  });
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => {
    for (const table of ['evidence_link_events','evidence_decisions','card_installment_members','user','extracted_document','slim_transactions','full_transactions_cache']) await db.query('DELETE FROM '+table);
    await db.query("INSERT INTO user VALUES(10,'A'),(20,'B')");
    await db.query("INSERT INTO extracted_document VALUES(99,10,'biz',1,NULL,'pending_review',2061,'ILS','ins','manual_link')");
    for (const i of [1,2,3]) {
      await db.query("INSERT INTO slim_transactions VALUES(?,'A','biz',?,?,0,NULL)",[i,'t'+i,i===1?99:null]);
      await db.query("INSERT INTO full_transactions_cache VALUES('A',?,?,-515.25,2061,'ILS','Insurance','biz')",['t'+i,i]);
    }
    await recordMembership(db,'A',rows.slice(0,2));
  });
  it('rolls back decisions atomically and retains only the exact rejected pair across refresh',async()=>{
    await expect(db.transaction(async m=>{
      await recordDecision(m,'A','biz',1,99,'accept','אישור');
      throw Error('second update failed');
    })).rejects.toThrow('second update failed');
    expect(await db.query('SELECT * FROM evidence_decisions')).toHaveLength(0);
    await db.transaction(m=>recordDecision(m,'A','biz',1,99,'dismiss','נדחה'));
    await expect(db.transaction(m=>recordDecision(m,'A','biz',1,99,'auto','stale'))).rejects.toThrow();
    await db.transaction(m=>recordDecision(m,'A','biz',2,99,'auto','אוטומטי'));
    expect(await dismissedPairs(db,'A',[99])).toEqual(new Set(['1:99']));
    expect(await dismissedPairs(db,'a',[99])).toEqual(new Set());
    expect(await dismissedPairs(db,'A',[98])).toEqual(new Set());
  });
  it('includes later payments after rotation, preserves one accounting row and revokes on unlink', async () => {
    expect(await lookup()).toEqual(new Map([[2,99]]));
    expect((await loadMerchantScorer(db,'A'))('biz','ins','Insurance')).toBe(4);
    await db.query("DELETE FROM full_transactions_cache WHERE installmentNumber=1");
    await db.query("UPDATE extracted_document SET status='approved'");
    await recordMembership(db,'A',rows.slice(2));
    await recordMembership(db,'A',rows.slice(2));
    expect(await lookup()).toEqual(new Map([[2,99],[3,99]]));
    const open = await db.query('SELECT slim.id FROM slim_transactions slim JOIN full_transactions_cache cache ON cache.externalTransactionId=slim.externalTransactionId WHERE '+withoutSharedInvoice);
    expect(open).toHaveLength(0);
    await db.query('UPDATE slim_transactions SET matched_document_id=NULL');
    expect(await lookup()).toEqual(new Map());
  });
  it('uses legacy ILS defaults and stops sharing after a corrected first charge', async () => {
    await db.query('UPDATE extracted_document SET currency=NULL');
    expect(await lookup()).toEqual(new Map([[2,99]]));
    expect((await sharedInvoices(db,'a','biz',[2])).size).toBe(0);
    expect((await sharedInvoices(db,'A','Biz',[2])).size).toBe(0);
    await db.query('UPDATE full_transactions_cache SET installmentNumber=NULL WHERE installmentNumber=1');
    expect(await lookup()).toEqual(new Map());
  });
  it('rejects stale, cross-owner, cross-business and duplicate positions',async()=>{
    expect((await sharedInvoices(db,'B','biz',[2])).size).toBe(0);
    expect((await sharedInvoices(db,'A','elsewhere',[2])).size).toBe(0);
    await db.query("UPDATE extracted_document SET user_id=20");
    expect((await lookup()).size).toBe(0);
    await db.query('UPDATE extracted_document SET user_id=10');
    await recordMembership(db,'A',[{...rows[0],externalTransactionId:'another'}]);
    expect((await lookup()).size).toBe(0);
  });
  it('rolls back a failed import and refuses a conflicting provider key',async()=>{
    await expect(db.transaction(async m => {
      await recordMembership(m,'A',[rows[2]]);
      throw Error('abort');
    })).rejects.toThrow('abort');
    await recordMembership(db,'A',[{...rows[2],installmentSeriesKey:'different'}]);
    expect(await lookup()).toEqual(new Map([[2,99]]));
  });
});
