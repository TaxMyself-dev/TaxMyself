import { loadMerchantScorer, merchantScore } from './merchant-score';

const { DatabaseSync } = require('node:sqlite');

describe('merchant evidence', () => {
  it.each([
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
});
