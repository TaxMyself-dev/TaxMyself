const { DatabaseSync } = require('node:sqlite');
import { ExtractedDocStatus, ExtractedDocument as Doc } from '../documents/extracted-document.entity';
import { DocumentKind } from '../enum';
import { SlimTransaction as Slim } from '../transactions/slim-transaction.entity';
import { FullTransactionCache as Cache } from '../transactions/full-transaction-cache.entity';
import { merchantScore } from './merchant-score';
import { correctEvidence } from './evidence-correction';
import { discover, documentChange, paymentChange, processChanges } from './evidence-delta';

const invoice: any = {
  id: 11,
  userId: 7,
  businessNumber: 'biz',
  supplier: 'Ituran',
  amount: '58.15',
  date: '2026-11-26',
  currency: 'ILS',
  documentKind: DocumentKind.EXPENSE_INVOICE,
  documentType: 'invoice',
  status: ExtractedDocStatus.PENDING_REVIEW,
  driveFileId: 'file',
};
const payment: any = {
  userId: 'u',
  businessNumber: 'biz',
  externalTransactionId: 'right',
  merchantName: 'איתוראן',
  transactionDate: '2026-11-26',
  amount: -58.15,
  currency: 'ILS',
};

function scenario(late: 'payment' | 'document' = 'payment') {
  const tx = late === 'payment';
  const p = { externalId: 'right', documentId: 11, oldPayment: tx ? 21 : null, oldDocument: tx ? null : 12 };
  const newSlim: any = {
    userId: 'u',
    businessNumber: 'biz',
    externalTransactionId: 'right',
    id: 22,
    matchedDocumentId: tx ? null : 12,
  };
  const oldSlim: any = tx
    ? { ...newSlim, id: 21, externalTransactionId: 'wrong', matchedDocumentId: 11 }
    : newSlim;
  const doc: any = { ...invoice };
  const prior = tx ? doc : { ...doc, id: 12, supplier: 'חומרי בניין' };
  Object.assign(prior, { matchStatus: 'matched', matchedTransactionId: oldSlim.id });
  const before = tx
    ? { ...payment, externalTransactionId: 'wrong', merchantName: 'חומרי בניין', amount: -59 }
    : payment;
  const state = {
    decision: 'auto',
    action: 'auto',
    dismiss: false,
    unlink: false,
    expense: false,
    explicit: false,
  };
  const competitors: any[] = [];
  const manager: any = {
    findOne: jest.fn(async (entity, { where }) => {
      if (entity === Slim) return where.id === 21 ? oldSlim : newSlim;
      if (entity === Doc) return where.id === 12 ? prior : doc;
      if (entity === Cache) return where.externalTransactionId === 'wrong' ? before : payment;
      return state.expense ? {} : null;
    }),
    find: jest.fn(async (entity) => (entity === Cache ? [payment, before, ...competitors] : [prior, doc])),
    query: jest.fn(async (sql, args) => {
      if (sql.includes('SELECT decision'))
        return [
          {
            decision:
              args[2] === oldSlim.id && args[3] === prior.id ? state.decision : state.dismiss ? 'dismiss' : null,
          },
        ];
      if (sql.includes('SELECT action'))
        return [{ action: sql.includes("action<>'dismiss'") ? (state.unlink ? 'unlink' : null) : state.action }];
      if (sql.includes('document_processing_jobs') && state.explicit) return [{}];
      return [];
    }),
    update: jest.fn(async (entity, id, values) => {
      const rows = entity === Doc ? [doc, prior] : [oldSlim, newSlim];
      Object.assign(
        rows.find((r) => r.id === id),
        values,
      );
      return { affected: 1 };
    }),
  };
  const run = () => correctEvidence(manager, 'u', 7, p, (_, a, b) => merchantScore(a, b));
  return { manager, state, newSlim, oldSlim, doc, prior, before, competitors, run };
}

describe('Ituran synthetic correction under locks', () => {
  it.each(['payment', 'document'] as const)(
    'moves a weak automatic pair for a late %s and frees the other side',
    async (late) => {
      const f = scenario(late);
      expect(await f.run()).toBe(true);
      expect(f.newSlim.matchedDocumentId).toBe(11);
      expect(f.doc.matchedTransactionId).toBe(22);
      if (late === 'payment') expect(f.oldSlim.matchedDocumentId).toBeNull();
      else expect(f.prior.matchedTransactionId).toBeNull();
      const event = f.manager.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO evidence_link_events'));
      expect(event[1][8]).toBe(late === 'payment' ? '21:11' : '22:12');
      expect(await f.run()).toBe(false);
    },
  );
  it.each([
    { action: 'manual' },
    { action: 'undo' },
    { decision: 'accept' },
    { decision: undefined },
    { action: undefined },
    { dismiss: true },
    { unlink: true },
    { expense: true },
    { explicit: true },
  ])('protects %j', async (patch) => {
    const f = scenario();
    Object.assign(f.state, patch);
    expect(await f.run()).toBe(false);
    expect(f.manager.update).not.toHaveBeenCalled();
  });
  it.each([
    { confirmed: true },
    { isLocked: true },
    { privateOverride: true },
    { isRejected: true },
    { hasPhysicalDocument: true },
    { userId: 'other' },
    { businessNumber: 'other' },
    { matchedDocumentId: 1234 },
  ])('rechecks stale payment %j', async (patch) => {
    const f = scenario();
    Object.assign(f.oldSlim, patch);
    expect(await f.run()).toBe(false);
    expect(f.manager.update).not.toHaveBeenCalled();
  });
  it.each([
    { matchStatus: 'manual_link' },
    { matchedTransactionId: 777 },
    { confirmedExpenseId: 3 },
    { pairedWithDocumentId: 40 },
    { amount: '58.16' },
    { supplier: 'unknown' },
    { deletedAt: new Date() },
    { userId: 91 },
    { currency: 'USD' },
  ])('rechecks document %j', async (patch) => {
    const f = scenario();
    Object.assign(f.doc, patch);
    expect(await f.run()).toBe(false);
    expect(f.manager.update).not.toHaveBeenCalled();
  });
  it('never displaces a strong brand or breaks ties', async () => {
    const f = scenario();
    f.before.merchantName = 'Ituran';
    expect(await f.run()).toBe(false);
    const g = scenario();
    g.competitors.push({ ...payment, externalTransactionId: 'third' });
    expect(await g.run()).toBe(false);
  });
});

it('finds only affected pairs with real joins in either direction', async () => {
  const sql = new DatabaseSync(':memory:');
  sql.function('DATEDIFF', (a, b) => (Date.parse(String(a)) - Date.parse(String(b))) / 86400000);
  sql.exec(`
    CREATE TABLE extracted_document(id,user_id,amount,date,status,matched_transaction_id,match_status,deleted_at,confirmed_expense_id);
    CREATE TABLE full_transactions_cache(userId,externalTransactionId,amount,originalAmount,transactionDate,purchaseDate,installmentCount);
    CREATE TABLE slim_transactions(userId,externalTransactionId,matched_document_id);
    INSERT INTO extracted_document VALUES(11,7,58.15,'2026-11-26','pending_review',21,'matched',NULL,NULL),
      (12,7,58.15,'2026-11-26','pending_review',NULL,NULL,NULL,NULL),
      (13,8,58.15,'2026-11-26','pending_review',21,'matched',NULL,NULL);
    INSERT INTO full_transactions_cache VALUES('u','right',-58.15,NULL,'2026-11-26',NULL,NULL),
      ('u','busy',-58.15,NULL,'2026-11-26',NULL,NULL),('other','right',-58.15,NULL,'2026-11-26',NULL,NULL);
    INSERT INTO slim_transactions VALUES('u','busy',17);`);
  const db: any = { query: (q, args) => sql.prepare(q).all(...args.flat()) };
  expect(await discover(db, 'u', 7, [paymentChange('u', payment)])).toEqual([
    { documentId: 11, externalId: 'right', oldPayment: 21, oldDocument: null },
  ]);
  expect(await discover(db, 'u', 7, [documentChange('u', { ...invoice, id: 12 })])).toEqual([
    { documentId: 12, externalId: 'busy', oldPayment: null, oldDocument: 17 },
  ]);
  sql.close();
});

it('daily cache recreation does zero discovery or linked-row work for 1500 unchanged payments', async () => {
  const saved = new Map();
  const scans: any[] = [];
  const db: any = {
    query: async (sql, args) => {
      if (sql.startsWith('SELECT 1 FROM full_transactions_cache')) return [{}];
      if (sql.startsWith('SELECT input_key'))
        return args[1].map((input_key) => ({ input_key, version_key: saved.get(input_key) }));
      if (sql.startsWith('INSERT INTO evidence_input_versions')) {
        for (const [, key, value] of args[0]) saved.set(key, value);
        return [];
      }
      scans.push(args[2]);
      return [{ documentId: 11 }];
    },
  };
  const correct = jest.fn().mockResolvedValue(false);
  const rows = Array.from({ length: 1500 }, (_, i) => ({ ...payment, externalTransactionId: 'p' + i, id: i }));
  const run = () =>
    processChanges(db, 'u', 7, [...rows.map((p) => paymentChange('u', p)), documentChange('u', invoice)], correct);
  await run();
  expect(scans.length).toBeGreaterThan(0);
  scans.length = 0;
  correct.mockClear();
  for (const row of rows) {
    row.id += 1500;
    row.amount = '-58.15';
    row.transactionDate = new Date(row.transactionDate);
  }
  await run();
  expect(scans).toEqual([]);
  expect(correct).not.toHaveBeenCalled();
  rows[17].amount = -50;
  rows[1133].merchantName = 'updated';
  await run();
  expect(scans).toEqual([['p17'], ['p1133']]);
  expect(JSON.stringify([...saved])).not.toContain('איתוראן');
});

it('does not acknowledge a late document during eviction or a failed write', async () => {
  const input = documentChange('u', invoice);
  let ready = false;
  const db: any = {
    query: jest.fn(async (sql) => {
      if (sql.startsWith('SELECT 1 FROM full_transactions_cache')) return ready ? [{}] : [];
      if (sql.includes('JOIN extracted_document')) return [{ documentId: 11 }];
      return [];
    }),
  };
  const correct = jest.fn().mockRejectedValueOnce(new Error('rollback')).mockResolvedValue(true);
  const run = () => processChanges(db, 'u', 7, [input], correct);
  expect(await run()).toBe(0);
  expect(correct).not.toHaveBeenCalled();
  ready = true;
  await expect(run()).rejects.toThrow('rollback');
  expect(db.query.mock.calls.some(([sql]) => sql.startsWith('INSERT'))).toBe(false);
  expect(await run()).toBe(1);
  expect(db.query.mock.calls.filter(([sql]) => sql.startsWith('INSERT'))).toHaveLength(1);
});
