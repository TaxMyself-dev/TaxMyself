import { loadMerchantScorer, merchantKey, merchantScore } from './merchant-score';

const { DatabaseSync } = require('node:sqlite');

describe('merchant evidence', () => {
  it.each([
    ['סונול ישראל בע״מ','Sonol'], ['כביש 6','דרך ארץ הייווייז'], ['סלופארק','Cello'],
    ['ITURAN Ltd.', 'איתוראן איתור ושליטה בע"מ הוראות קב'],
    ['Ayalon Insurance', 'איילון רכב חובה'],
    ['איילון חברה לביטוח בע״מ', 'איילון רכב חובה'],
    ['Bezeq', 'בזק'], ['Partner', 'פרטנר תקשורת'], ['Cellcom', 'סלקום ישראל'],
    ['Shufersal', 'שופרסל'], ['El Al Israel Airlines LTD', 'אל על'],
    ['iCount.co.il', 'איי קאונט'], ['Rami Levy', 'רמי לוי שיווק השקמה'],
  ])('recognises %s and %s in either direction', (a, b) => {
    expect(merchantScore(a, b)).toBe(2);
    expect(merchantScore(b, a)).toBe(2);
  });

  it('preserves boundaries and ignores punctuation, casing, niqqud and billing suffixes', () => {
    expect(merchantScore('Cafe–Central Ltd.', 'CAFE CENTRAL')).toBe(3);
    expect(merchantScore('שָׁלוֹם בע״מ', 'שלום הוראת קבע')).toBe(3);
    expect(merchantScore('Cafe Central', 'CafeCentral')).toBe(0);
  });

  it('weakly matches an unknown cross-script name only on a complete consonant sequence', () => {
    expect(merchantScore('ברקת', 'Bareket')).toBe(0); // Hebrew label too short
    expect(merchantScore('ברקת טק', 'Bareket Tech')).toBe(0);
    expect(merchantScore('ברקת טק', 'Bareket Tek')).toBe(1);
    expect(merchantScore('Bareket Tek', 'ברקת טק')).toBe(1);
    expect(merchantScore('ברקת טק', 'Bareket Tek 2')).toBe(0);
  });

  it.each([
    ['Ituran', 'חומרי בניין'], ['ITURAN', 'איתוראן שירותי תיקון'],
    ['EL AL', 'אל עלי'], ['בזק', 'bezeq international'], ['MAX', 'Maxim'],
    ['לא ידוע', 'לא ידוע'], ['---', ''], ['1234', '1234'], ['פז', 'פז'],
    [null, 'Ayalon'], [undefined, undefined],
  ])('keeps unrelated or weak labels neutral: %s, %s', (a, b) => {
    expect(merchantScore(a, b)).toBe(0);
  });
});

describe('scoped manual evidence', () => {
  let db: any;
  const snapshot = (owner = 'owner') => loadMerchantScorer({
    query: jest.fn(async (sql, params) => db.prepare(sql).all(...params)),
  }, owner);
  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE evidence_link_events (id INTEGER PRIMARY KEY, owner_uid TEXT, business_number TEXT, transaction_id INT,
        document_id INT, action TEXT, supplier_key TEXT, merchant_key TEXT, reason TEXT);
      CREATE TABLE user (\`index\` INT, firebaseId TEXT COLLATE NOCASE);
      CREATE TABLE extracted_document (id INT, user_id INT, business_number TEXT, supplier TEXT,
        matched_transaction_id INT, match_status TEXT, status TEXT, deleted_at TEXT);
      CREATE TABLE slim_transactions (id INT, userId TEXT, businessNumber TEXT, externalTransactionId TEXT,
        matched_document_id INT, isRejected INT, reviewDisposition TEXT);
      CREATE TABLE full_transactions_cache (userId TEXT, externalTransactionId TEXT, businessNumber TEXT, merchantName TEXT);
      INSERT INTO user VALUES(1, 'owner');
      INSERT INTO extracted_document VALUES (5,1,'A','North Star',10,'manual_link','pending_review',NULL);
      INSERT INTO slim_transactions VALUES (10,'owner','A','tx',5,0,NULL);
      INSERT INTO full_transactions_cache VALUES ('owner','tx','A','NS billing');
    `);
  });
  afterEach(() => db.close());

  it('reuses an explicit manual link only in that account and business', async () => {
    const score = await snapshot();
    expect(score('A', 'North Star Ltd', 'ns-billing')).toBe(4);
    expect(score('B', 'North Star', 'NS billing')).toBe(0);
    expect(score.conflicts('A','Other brand','NS billing')).toBe(true);
    expect(score.conflicts('B','Other brand','NS billing')).toBe(false);
    expect(score.conflicts('A',null,'NS billing')).toBe(false);
    expect((await snapshot('OWNER'))('A', 'North Star', 'NS billing')).toBe(0);
    db.exec("UPDATE extracted_document SET status='approved'");
    expect((await snapshot())('A', 'North Star', 'NS billing')).toBe(4);
  });

  it.each([
    "UPDATE extracted_document SET match_status='matched'",
    "UPDATE extracted_document SET status='rejected'",
    "UPDATE extracted_document SET deleted_at='2026-01-01'",
    "UPDATE slim_transactions SET isRejected=1",
    "UPDATE slim_transactions SET reviewDisposition='annual'",
    "UPDATE slim_transactions SET matched_document_id=NULL",
    "UPDATE slim_transactions SET businessNumber='B'",
    "UPDATE full_transactions_cache SET businessNumber='B'",
    "UPDATE slim_transactions SET userId='other'",
    "UPDATE full_transactions_cache SET userId='other'",
    'DELETE FROM full_transactions_cache',
  ])('discards automatic, stale or out-of-scope evidence after %s', async sql => {
    db.exec(sql);
    expect((await snapshot())('A', 'North Star', 'NS billing')).toBe(0);
  });

  it('does not learn ambiguous payment processors or bind across conflicting tax IDs', async () => {
    db.exec(`
      INSERT INTO extracted_document VALUES (6,1,'A','Another vendor',11,'manual_link','approved',NULL);
      INSERT INTO slim_transactions VALUES (11,'owner','A','other',6,0,NULL);
      INSERT INTO full_transactions_cache VALUES ('owner','other','A','NS billing');
    `);
    const score = await snapshot();
    expect(score('A', 'North Star', 'NS billing')).toBe(0);
    expect(score('A', 'Another vendor', 'NS billing')).toBe(0);
    expect(score('A', 'Foo', 'Foo', {supplierId:'100', merchantTaxId:'200'})).toBe(0);
    expect(score('A', 'Foo', 'Bar', {supplierId:'IE 12-345', merchantTaxId:'ie12345'})).toBe(4);
  });

  const details = {days:0, gap:0, installment:false};
  function event(action:string,reason:string,id:number,tx=10) {
    db.prepare('INSERT INTO evidence_link_events (owner_uid,business_number,transaction_id,document_id,action,supplier_key,merchant_key,reason) VALUES(?,?,?,?,?,?,?,?)')
      .run('owner','A',tx,id,action,merchantKey('owner','A','North Star'),merchantKey('owner','A','NS billing'),reason);
  }
  it('keeps a corrected alias after cache rotation, but only for a still-valid lesson',async()=>{
    db.exec('DELETE FROM full_transactions_cache');
    event('manual','',5);
    expect((await snapshot())('A','North Star','NS billing')).toBe(4);
    expect((await snapshot())('B','North Star','NS billing')).toBe(0);
    expect((await snapshot('OWNER'))('A','North Star','NS billing')).toBe(0);
    db.exec("UPDATE extracted_document SET supplier='Other'");
    expect((await snapshot())('A','Other','NS billing')).toBe(0);
    db.exec("UPDATE extracted_document SET supplier='North Star'");
    event('unlink','date',5);
    expect((await snapshot())('A','North Star','NS billing')).toBe(0);
    event('undo','',5);
    expect((await snapshot())('A','North Star','NS billing')).toBe(4);
    db.exec('UPDATE slim_transactions SET matched_document_id=NULL');
    expect((await snapshot())('A','North Star','NS billing')).toBe(0);
  });
  it('learns from distinct dismissed recommendations only for the affected business and gap', async()=>{
    const similar={...details,days:10};
    event('dismiss','date',101);
    expect((await snapshot()).needsReview('A','North Star','NS billing',similar)).toBe(false);
    event('dismiss','date',102);
    const score=await snapshot();
    expect(score.needsReview('A','North Star','NS billing',similar)).toBe(true);
    expect(score.needsReview('A','North Star','NS billing',details)).toBe(false);
    expect(score.needsReview('B','North Star','NS billing',similar)).toBe(false);
    event('manual','',102);
    expect((await snapshot()).needsReview('A','North Star','NS billing',similar)).toBe(false);
  });
  it.each(['supplier','date','amount','installment','duplicate','other'])('keeps %s feedback narrowly scoped',async reason=>{
    const similar = {days:12,gap:10,installment:true};
    event('unlink',reason,1);
    event('unlink',reason,1,11);
    expect((await snapshot()).needsReview('A','North Star','NS billing',similar)).toBe(false);
    event('unlink',reason,2);
    const score=await snapshot();
    expect(score.needsReview('A','North Star','NS billing',similar)).toBe(!['duplicate','other'].includes(reason));
    expect(score.needsReview('A','North Star','NS billing',details)).toBe(reason==='supplier');
    expect(score.needsReview('B','North Star','NS billing',similar)).toBe(false);
    expect(score.needsReview('A','Other','NS billing',similar)).toBe(false);
    expect((await snapshot('OWNER')).needsReview('A','North Star','NS billing',similar)).toBe(false);
    event('undo','',2);
    expect((await snapshot()).needsReview('A','North Star','NS billing',similar)).toBe(false);
  });
});
