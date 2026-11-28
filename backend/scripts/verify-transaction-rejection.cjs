'use strict';
// Uses the compiled services against one synthetic dev payment. Every write is
// inside a transaction that is always rolled back; no app, workers or sync boot.
const { resolve } = require('node:path');
const assert = require('node:assert/strict');
require('dotenv').config({ path: resolve(__dirname, '../.env'), quiet: true });
if (process.argv[2] !== '--database=keepintax-dev' || process.env.DB_DATABASE !== 'keepintax-dev') {
  throw new Error('DEV_TARGET_REQUIRED');
}
require('reflect-metadata');
require('tsconfig-paths').register({ baseUrl: resolve(__dirname, '../dist'), paths: { 'src/*': ['*'] } });
const { DataSource } = require('typeorm');
const { SlimTransaction } = require('../dist/transactions/slim-transaction.entity');
const { FullTransactionCache } = require('../dist/transactions/full-transaction-cache.entity');
const { User } = require('../dist/users/user.entity');
const { Business } = require('../dist/business/business.entity');
const { ReportReviewService } = require('../dist/reports/report-review.service');
const { TransactionProcessingService } = require('../dist/transactions/transaction-processing.service');
async function main() {
  const ds = new DataSource({ type: 'mysql', host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
    username: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: 'keepintax-dev',
    entities: [resolve(__dirname, '../dist/**/*.entity.js')], synchronize: false, logging: false, timezone: 'Z' });
  await ds.initialize();
  const qr = ds.createQueryRunner();
  try {
    assert.equal((await qr.query('SELECT DATABASE() db'))[0].db, 'keepintax-dev');
    await qr.startTransaction();
    const repo = entity => qr.manager.getRepository(entity);
    const user = await repo(User).findOneByOrFail({ email: 'demo+ocr-test@taxmyself.local' });
    const slim = await repo(SlimTransaction).findOne({ where: { userId: user.firebaseId, isRejected: false, confirmed: false },
      order: { id: 'ASC' }, lock: { mode: 'pessimistic_write' } });
    assert(slim && slim.externalTransactionId.startsWith('demo-'), 'Synthetic transaction required');
    const range = { from: new Date('2026-01-01'), to: new Date('2026-12-31') };
    const review = Object.assign(Object.create(ReportReviewService.prototype), {
      slimRepo: repo(SlimTransaction), cacheRepo: repo(FullTransactionCache), businessRepo: repo(Business),
      dataSource: { transaction: callback => callback(qr.manager) },
    });
    const processor = Object.assign(Object.create(TransactionProcessingService.prototype), {
      slimRepo: repo(SlimTransaction), cacheRepo: repo(FullTransactionCache),
      expensesService: { refreshPendingTransactionClassifications: async () => {} },
    });
    const visible = async () => (await review.loadTransactionsInRange(user.firebaseId, slim.businessNumber, range)).some(r => r.slim.id === slim.id);
    assert(await visible(), 'Seed payment must initially be eligible');
    await review.rejectTx(user.firebaseId, slim.businessNumber, slim.id);
    assert.equal(await visible(), false, 'Rejected payment leaked into review');
    const ledger = await processor.getPageTransactions(user.firebaseId, range.from, range.to, null, null, null, 'negative');
    assert(ledger.some(r => r.slimTransactionId === slim.id && r.isRejected === true), 'Ledger must preserve rejected payment and restore identity');
    await processor.upsertSlimTransactions([{ userId: user.firebaseId, externalTransactionId: slim.externalTransactionId,
      billId: slim.billId, classificationType: slim.classificationType, category: slim.category, subCategory: slim.subCategory,
      isRecognized: true, isRejected: false }]);
    assert.equal((await repo(SlimTransaction).findOneByOrFail({ id: slim.id })).isRejected, true, 'Classification reset rejection');
    await assert.rejects(review.loadTxPair(user.firebaseId, slim.businessNumber, slim.id));
    await review.restoreTx(user.firebaseId, slim.businessNumber, slim.id);
    assert(await visible(), 'Explicit restore did not restore eligibility');
    await repo(FullTransactionCache).delete({ userId: user.firebaseId, externalTransactionId: slim.externalTransactionId });
    assert.equal(await visible(), false, 'Missing cache must silently hide the payment');
    await assert.rejects(review.loadTxPair(user.firebaseId, slim.businessNumber, slim.id));
    console.log(JSON.stringify({ database: 'keepintax-dev', rejection: 'passed', classificationPreservesDecision: 'passed',
      ledgerRestoreIdentity: 'passed', restore: 'passed', missingCache: 'passed' }));
  } finally {
    if (qr.isTransactionActive) await qr.rollbackTransaction();
    await qr.release();
    await ds.destroy();
  }
}
main().catch(error => { console.error(error.code === 'ERR_ASSERTION' ? error.message : error.code || 'VERIFICATION_FAILED'); process.exitCode = 1; });
