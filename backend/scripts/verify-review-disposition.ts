/** Dev-only regression against one synthetic payment; ALWAYS rolls back. */
import 'reflect-metadata';
import 'dotenv/config';
import { resolve } from 'path';
import { strict as assert } from 'assert';
import { DataSource } from 'typeorm';
import { DocumentsService } from '../src/documents/documents.service';
import { ReportReviewService } from '../src/reports/report-review.service';
import { TransactionProcessingService } from '../src/transactions/transaction-processing.service';
import { User } from '../src/users/user.entity';
import { SlimTransaction } from '../src/transactions/slim-transaction.entity';
import { ExtractedDocument, ExtractedDocStatus } from '../src/documents/extracted-document.entity';
import { ArchiveDocumentClassification } from '../src/enum';

async function main() {
  if (process.env.DB_DATABASE !== 'keepintax-dev') throw new Error('DEV_ONLY');
  const ds = new DataSource({ type: 'mysql', host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
    username: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: 'keepintax-dev',
    entities: [resolve(__dirname, '../src/**/*.entity.ts')], synchronize: false, logging: false, timezone: 'Z' });
  await ds.initialize();
  const qr = ds.createQueryRunner();
  try {
    await qr.startTransaction();
    const repo = <T>(entity: any): any => qr.manager.getRepository(entity);
    const user = await repo(User).findOneByOrFail({ email: 'demo+ocr-test@taxmyself.local' });
    const doc = await repo(ExtractedDocument).findOneByOrFail({ userId: user.index, businessNumber: '312345678', driveFileName: 'DEMO-2026-312345678-01-computer-january.pdf' });
    const slim = await repo(SlimTransaction).findOneByOrFail({ userId: user.firebaseId, matchedDocumentId: doc.id });
    assert.equal(slim.confirmed, false);
    const documents: any = Object.assign(Object.create(DocumentsService.prototype), {
      userRepo: repo(User), extractedDocRepo: repo(ExtractedDocument), slimTransactionRepo: repo(SlimTransaction),
    });
    const review: any = Object.assign(Object.create(ReportReviewService.prototype), { slimRepo: repo(SlimTransaction) });
    const processor: any = Object.assign(Object.create(TransactionProcessingService.prototype), { slimRepo: repo(SlimTransaction) });
    const visible = async () => (await review.loadTransactionsInRange(user.firebaseId, '312345678', { to: new Date('2026-12-31') })).some((r: any) => r.slim.id === slim.id);
    for (const disposition of ['deferred', 'annual']) {
      await repo(ExtractedDocument).update(doc.id, { status: ExtractedDocStatus.PENDING_REVIEW, matchedTransactionId: slim.id });
      await repo(SlimTransaction).update(slim.id, { matchedDocumentId: doc.id, reviewDisposition: null, reviewDispositionDocumentId: null });
      assert(await visible());
      if (disposition === 'annual') await documents.fileDocumentAsAnnual(user.firebaseId, doc.id);
      else await documents.archiveDocument(user.firebaseId, doc.id);
      assert.equal(await visible(), false);
      assert.equal((await repo(SlimTransaction).findOneByOrFail({ id: slim.id })).reviewDisposition, disposition);
      // Simulate classification refresh trying to reset every decision column.
      await processor.upsertSlimTransactions([{ userId: slim.userId, externalTransactionId: slim.externalTransactionId,
        billId: slim.billId, classificationType: slim.classificationType, category: slim.category, subCategory: slim.subCategory,
        isRecognized: true, reviewDisposition: null, reviewDispositionDocumentId: null }]);
      assert.equal(await visible(), false, 'Refresh resurrected payment');
      await documents.reclassifyArchivedDocument(user.firebaseId, doc.id, ArchiveDocumentClassification.PENDING);
      assert(await visible(), 'Explicit archive classification did not release payment');
      assert.equal((await repo(ExtractedDocument).findOneByOrFail({ id: doc.id })).status, ExtractedDocStatus.PENDING_REVIEW);
    }
    console.log(JSON.stringify({ database: 'keepintax-dev', deferred: 'passed', annual: 'passed', refreshPreservesDecision: 'passed', explicitReclassification: 'passed', changes: 'rolled back' }));
  } finally {
    if (qr.isTransactionActive) await qr.rollbackTransaction();
    await qr.release(); await ds.destroy();
  }
}
main().catch(error => { console.error(error.code || error.message || 'DISPOSITION_VERIFY_FAILED'); process.exitCode = 1; });
