/** Add one named synthetic purchase without resetting any tester work. */
import 'reflect-metadata';
import 'dotenv/config';
import { resolve } from 'path';
import { DataSource } from 'typeorm';
import { User } from '../src/users/user.entity';
import { Business } from '../src/business/business.entity';
import { FullTransactionCache } from '../src/transactions/full-transaction-cache.entity';
import { SlimTransaction } from '../src/transactions/slim-transaction.entity';
import { ExtractedDocument } from '../src/documents/extracted-document.entity';
import { GoogleDriveService } from '../src/google-drive/google-drive.service';
import { expenseReviewSamples } from '../src/demo-data/expense-review-scenarios';
import { reviewFileName, reviewSamplePdf, seedOcrReviewRows } from '../src/demo-data/ocr-review-demo.fixture';
import { BusinessType } from '../src/enum';

async function main() {
  if (process.env.DB_DATABASE !== 'keepintax-dev' || !process.argv.includes('--apply')) throw new Error('DEV_APPLY_REQUIRED');
  const ds = new DataSource({ type: 'mysql', host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
    username: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: 'keepintax-dev',
    entities: [resolve(__dirname, '../src/**/*.entity.ts')], synchronize: false, logging: false, timezone: 'Z' });
  await ds.initialize();
  try {
    const user = await ds.getRepository(User).findOneByOrFail({ email: 'demo+ocr-test@taxmyself.local' });
    const business = await ds.getRepository(Business).findOneByOrFail({ businessNumber: '312345678', firebaseId: user.firebaseId });
    if (!user.hasOpenBanking || business.businessType !== BusinessType.LICENSED || !business.driveProcessedFolderId) throw new Error('DEMO_CONTEXT_MISMATCH');
    const sample = expenseReviewSamples(true, BusinessType.LICENSED).find(s => s.key === '01-computer-january')!;
    const filename = reviewFileName(business.businessNumber, sample);
    const externalId = 'demo-review-312345678-2026-01-computer-january';
    const existing = await ds.getRepository(ExtractedDocument).findOneBy({ userId: user.index, businessNumber: business.businessNumber, driveFileName: filename });
    if (!existing) {
      const template = await ds.getRepository(FullTransactionCache).findOneOrFail({ where: { userId: user.firebaseId, businessNumber: business.businessNumber } });
      if (!template.billId || !template.sourceRecordId) throw new Error('BANK_SOURCE_REQUIRED');
      const drive = new GoogleDriveService();
      const fileId = await drive.uploadFile(business.driveProcessedFolderId, filename, await reviewSamplePdf(business.businessNumber, sample), 'application/pdf');
      try {
        await ds.transaction(async manager => {
          const already = await manager.findOne(FullTransactionCache, { where: { userId: user.firebaseId, externalTransactionId: externalId } });
          if (already) throw new Error('PARTIAL_DEMO_PURCHASE_EXISTS');
          await manager.save(FullTransactionCache, { userId: user.firebaseId, externalTransactionId: externalId,
            businessNumber: business.businessNumber, billId: template.billId, billName: template.billName,
            sourceRecordId: template.sourceRecordId, paymentIdentifier: template.paymentIdentifier,
            merchantName: sample.supplier, transactionDate: new Date(sample.date + 'T00:00:00Z'),
            paymentDate: new Date(sample.date + 'T00:00:00Z'), amount: -sample.amount, currency: 'ILS',
            note: sample.description, confirmed: false, isLocked: false });
          await seedOcrReviewRows(manager, user, business, new Map([[filename, fileId]]), [sample]);
        });
      } catch (error) { await drive.deleteFile(fileId); throw error; }
    }
    const doc = await ds.getRepository(ExtractedDocument).findOneByOrFail({ userId: user.index, businessNumber: business.businessNumber, driveFileName: filename });
    const slim = await ds.getRepository(SlimTransaction).findOneByOrFail({ userId: user.firebaseId, matchedDocumentId: doc.id });
    const cache = await ds.getRepository(FullTransactionCache).findOneByOrFail({ userId: user.firebaseId, externalTransactionId: slim.externalTransactionId });
    console.log(JSON.stringify({ businessNumber: business.businessNumber, supplier: doc.supplier, date: doc.date,
      amount: doc.amount, status: doc.status, documentId: doc.id, transactionId: slim.id, confirmed: slim.confirmed,
      taxPercent: slim.taxPercent, vatPercent: slim.vatPercent, depreciationPercent: slim.reductionPercent,
      cacheAmount: cache.amount, filePresent: !!doc.driveFileId }));
  } finally { await ds.destroy(); }
}
main().catch(error => { console.error(error.code || error.message || 'DEMO_PURCHASE_FAILED'); process.exitCode = 1; });
