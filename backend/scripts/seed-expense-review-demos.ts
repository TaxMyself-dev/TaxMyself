/** Dev-only, explicit rebuild of the two expense-review demos; preserves existing Firebase identities. */
import 'reflect-metadata';
import 'dotenv/config';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import * as admin from 'firebase-admin';
import { resolve } from 'path';
import { DemoDataModule } from '../src/demo-data/demo-data.module';
import { DemoDataService } from '../src/demo-data/demo-data.service';
import { ReportsModule } from '../src/reports/reports.module';
import { ReportReviewService } from '../src/reports/report-review.service';
import { GoogleDriveService } from '../src/google-drive/google-drive.service';
import { UsersService } from '../src/users/users.service';
import { User } from '../src/users/user.entity';
import { Business } from '../src/business/business.entity';
import { ExtractedDocument } from '../src/documents/extracted-document.entity';
import { FullTransactionCache } from '../src/transactions/full-transaction-cache.entity';
import { SlimTransaction } from '../src/transactions/slim-transaction.entity';
import { Source } from '../src/transactions/source.entity';
import { TransactionProcessingService } from '../src/transactions/transaction-processing.service';
import { expenseReviewProfile } from '../src/demo-data/profiles/expense-review-profile.factory';
import { expenseReviewSamples } from '../src/demo-data/expense-review-scenarios';

process.env.DISABLE_SYNCHRONIZE = 'true';
process.env.SKIP_BOOT_SEED = 'true';
if (process.env.DB_DATABASE !== 'keepintax-dev') throw new Error('Only keepintax-dev is allowed');
const apply = process.argv.includes('--apply');
if (!apply && !process.argv.includes('--verify')) throw new Error('Specify --apply or --verify');
// No HTTP, AppModule, scheduler or live banking workers.
@Module({ imports: [TypeOrmModule.forRoot({ type: 'mysql', host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306), username: process.env.DB_USERNAME, password: process.env.DB_PASSWORD,
  database: 'keepintax-dev', entities: [resolve(__dirname, '../src/**/*.entity.ts')], autoLoadEntities: true,
  synchronize: false, timezone: 'Z', logging: false }), DemoDataModule, ReportsModule] })
class SeedModule {}

const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
async function main() {
  admin.initializeApp({ credential: admin.credential.cert({ projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n').replace(/^"|"$/g, '') }),
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET });
  const app = await NestFactory.createApplicationContext(SeedModule, { logger: ['error', 'warn'] });
  try {
    const ds = app.get(DataSource);
    assert((await ds.query('SELECT DATABASE() db'))[0].db === 'keepintax-dev', 'Wrong database');
    const demo = app.get(DemoDataService);
    const profiles = [expenseReviewProfile(true), expenseReviewProfile(false)];
    // Validate every owner before any write. Do not claim an orphan Firebase account.
    for (const profile of profiles) {
      const user = await ds.getRepository(User).findOne({ where: { email: profile.email } });
      const numbers = profile.businesses.map(b => b.businessNumber);
      const collisions = await ds.getRepository(Business).find({ where: { businessNumber: In(numbers) } });
      assert(collisions.every(b => user && b.firebaseId === user.firebaseId), `Business ownership conflict: ${profile.id}`);
      if (user) {
        const auth = await admin.auth().getUser(user.firebaseId);
        assert(auth.email === profile.email && user.id === profile.user.id, 'Demo identity mismatch');
        const owned = await ds.getRepository(Business).find({ where: { firebaseId: user.firebaseId } });
        // The documents profile used to include this spouse business. Only this
        // named legacy business may be removed when rebuilding it as a single.
        const allowed = apply && profile.id === 'expense-review-documents' ? [...numbers, '900000035'] : numbers;
        assert(owned.every(b => allowed.includes(b.businessNumber)), 'Unexpected business on demo user');
      } else if (apply) {
        let exists = false;
        try { await admin.auth().getUserByEmail(profile.email); exists = true; }
        catch (e: any) { if (e.code !== 'auth/user-not-found') throw e; }
        assert(!exists, `Firebase account exists without a dev row: ${profile.id}`);
      }
    }
    for (const profile of profiles) {
      let user = await ds.getRepository(User).findOne({ where: { email: profile.email } });
      if (apply) {
        console.log(`Preparing ${profile.id}`);
        if (!user) {
          await demo.seedProfile(profile.id);
        } else {
          // Retain auth UID/password/session. Rebuild only this explicitly named demo's DB graph.
          const uid = user.firebaseId;
          await ds.transaction(async manager => {
            await manager.query('SET FOREIGN_KEY_CHECKS = 0');
            try {
              await (demo as any).purgeUserData(manager, uid, {});
              await (demo as any).seedUserAndData(manager, uid, profile, profile);
            } finally { await manager.query('SET FOREIGN_KEY_CHECKS = 1'); }
          });
          await app.get(UsersService).ensureTrialSubscription(uid);
          await (demo as any).provisionDriveAndSamplesForProfile(uid, profile);
        }
        user = await ds.getRepository(User).findOneOrFail({ where: { email: profile.email } });
      }
      assert(user, `Missing demo: ${profile.id}`);
      const businesses = await ds.getRepository(Business).find({ where: { firebaseId: user!.firebaseId } });
      assert(businesses.length === profile.businesses.length, 'Unexpected business count');
      assert(user!.familyStatus === profile.user.familyStatus, 'Wrong family status');
      assert(profile.spouse ? user!.spouseId === profile.spouse.id : !user!.spouseId, 'Unexpected spouse identity');
      const cache = await ds.getRepository(FullTransactionCache).count({ where: { userId: user!.firebaseId } });
      const sources = await ds.getRepository(Source).count({ where: { userId: user!.firebaseId } });
      assert(cache === profile.transactions.length, 'Unexpected cache count');
      assert(sources === (profile.hasOpenBanking ? 2 : 0), 'Unexpected bank-source count');
      for (const business of businesses) {
        const samples = expenseReviewSamples(profile.hasOpenBanking, business.businessType);
        const countScenario = (name: string) => samples.filter(s => s.scenario === name).length;
        const expectedDocuments = samples.filter(s => s.document).length;
        const expectedTransactions = samples.filter(s => s.bank && s.scenario !== 'unclassified-transaction').length;
        const expectedMatched = samples.filter(s => s.bank && s.document).length;
        const docs = await ds.getRepository(ExtractedDocument).find({ where: { userId: user!.index, businessNumber: business.businessNumber } });
        const tx = await ds.getRepository(SlimTransaction).find({ where: { userId: user!.firebaseId, businessNumber: business.businessNumber } });
        assert(docs.length === expectedDocuments && new Set(docs.map(d => d.month)).size === 12, 'Missing 2026 documents');
        assert(tx.length === expectedTransactions, 'Missing review transactions');
        assert(tx.every(t => !t.confirmed), 'Transactions must await approval');
        assert(tx.filter(t => !t.isRecognized).length === countScenario('private'), 'Missing private shopping');
        assert(tx.filter(t => t.isRejected).length === countScenario('rejected'), 'Missing rejected shopping');
        const unclassifiedPayments = await app.get(TransactionProcessingService).getTransactionsToClassify(
          user!.firebaseId, new Date('2026-01-01T00:00:00Z'), new Date('2026-12-31T23:59:59Z'), business.businessNumber);
        assert(unclassifiedPayments.length === countScenario('unclassified-transaction'), 'Missing unclassified bank payments');
        assert(docs.filter(d => d.amount == null).length === countScenario('extraction-error'), 'Missing extraction-error cases');
        assert(docs.filter(d => d.subCategoryId == null).length === countScenario('unclassified'), 'Missing classification cases');
        const preview = await app.get(ReportReviewService).getReportPreview(user!.firebaseId, business.businessNumber,
          { from: new Date('2026-01-01T00:00:00Z'), to: new Date('2026-12-31T23:59:59Z') }, { readOnly: true });
        const counts = preview.rows.reduce((acc, row) => { acc[row.type] = (acc[row.type] || 0) + 1; return acc; }, {} as Record<string, number>);
        assert(preview.mode === (profile.hasOpenBanking ? 'with_banking' : 'documents_only'), 'Wrong preview mode');
        assert(preview.rows.length === samples.filter(s => !['private', 'rejected', 'unclassified-transaction'].includes(s.scenario)).length, 'Wrong visible review-row count');
        assert((counts.matched || 0) === expectedMatched, 'Missing matched rows');
        const unclassified = preview.rows.filter(row => row.classification.status === 'UNCLASSIFIED').length;
        const extractionErrors = preview.rows.filter(row => row.type !== 'tx_only' && row.document.extractionStatus === 'issue').length;
        const physicalDocuments = preview.rows.filter(row => row.type === 'tx_only' && row.transaction.hasPhysicalDocument).length;
        assert(unclassified === countScenario('unclassified'), 'Missing unclassified review cases');
        assert(extractionErrors === countScenario('extraction-error'), 'Missing visible extraction errors');
        assert(physicalDocuments === countScenario('physical-document'), 'Missing physical-document declarations');
        assert(preview.rows.every(row => row.classification.status === 'READY' || row.classification.status === 'UNCLASSIFIED'), 'Unexpected catalog mapping failures');
        const pdf = await app.get(GoogleDriveService).downloadFile(docs[0].driveFileId);
        assert(pdf.subarray(0, 5).toString() === '%PDF-', 'Document preview file is inaccessible');
        console.log(JSON.stringify({ email: profile.email, business: business.businessName, businessType: business.businessType,
          mode: preview.mode, documents: docs.length, transactions: tx.length, reviewRows: preview.rows.length, counts,
          unclassified, unclassifiedPayments: unclassifiedPayments.length, extractionErrors, physicalDocuments, pdfAccessible: true }));
      }
    }
  } finally { await app.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
