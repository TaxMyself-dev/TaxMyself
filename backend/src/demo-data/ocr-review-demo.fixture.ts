import { EntityManager } from 'typeorm';
import { BusinessType, DocumentKind, ExpenseReportScope, RecognitionType, RecordSource } from 'src/enum';
import { SubCategory } from 'src/bookkeeping/sub-category.entity';
import { ExtractedDocument, ExtractedDocStatus, ExtractedDocumentType } from 'src/documents/extracted-document.entity';
import { FullTransactionCache } from 'src/transactions/full-transaction-cache.entity';
import { SlimTransaction } from 'src/transactions/slim-transaction.entity';
import { Source } from 'src/transactions/source.entity';
import { ClassificationType } from 'src/transactions/enums/classification-type.enum';
import type { User } from 'src/users/user.entity';
import type { Business } from 'src/business/business.entity';
import { expenseReviewSamples, ReviewSample } from './expense-review-scenarios';
import PDFDocument = require('pdfkit');

/** Synthetic attachments, with the true total even when the OCR fixture omits it. */
export async function reviewSamplePdf(businessNumber: string, sample: ReviewSample): Promise<Buffer> {
  const pdf = new PDFDocument({ size: 'A4', margin: 52 });
  const chunks: Buffer[] = [];
  pdf.on('data', chunk => chunks.push(chunk));
  const result = new Promise<Buffer>((resolve, reject) => {
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });
  pdf.fontSize(22).fillColor('#a12323').text('DEMO ONLY - NOT A TAX DOCUMENT').moveDown();
  pdf.fontSize(14).fillColor('#19354b').text('Synthetic expense review fixture').moveDown();
  pdf.fontSize(12).text(`Business: ${businessNumber}`)
    .text(`Document: REVIEW-${businessNumber}-${sample.key}`)
    .text(`Date: ${sample.date}`).text(`Scenario: ${sample.scenario}`)
    .text(`Supplier: ${sample.supplierEnglish}`).moveDown()
    .text(sample.descriptionEnglish).moveDown()
    .text(`Total: ${sample.currency} ${sample.amount.toFixed(2)}`).moveDown()
    .text('Development data only. No real transaction, payment or tax claim.')
    .text(sample.scenario === 'extraction-error' ? 'The extraction intentionally omits the total. Edit the review row to repair it.' : '')
    .text(sample.scenario === 'foreign' ? 'Fixture conversion is synthetic, not a historical exchange rate.' : '');
  pdf.end();
  return result;
}

export const reviewFileName = (businessNumber: string, sample: ReviewSample) => `DEMO-2026-${businessNumber}-${sample.key}.pdf`;

/** The caller owns uploads and the enclosing DB transaction. */
export async function seedOcrReviewRows(
  manager: EntityManager,
  user: Pick<User, 'index' | 'firebaseId' | 'hasOpenBanking'>,
  business: Pick<Business, 'businessNumber' | 'businessType'>,
  files: ReadonlyMap<string, string>,
  selectedSamples?: readonly ReviewSample[],
): Promise<void> {
  const samples = selectedSamples ?? expenseReviewSamples(user.hasOpenBanking, business.businessType);
  const businessNumber = business.businessNumber;
  for (const sample of samples.filter(s => s.document)) {
    if (!files.get(reviewFileName(businessNumber, sample))) throw new Error(`Missing review demo file: ${sample.key}`);
  }
  const subcategories = new Map<string, SubCategory>();
  for (const sample of samples) {
    const categoryKey = `${sample.category}/${sample.subCategory}`;
    if (!subcategories.has(categoryKey)) {
      const sub = await manager.findOneOrFail(SubCategory, {
        where: { chartOwnerKey: 'SYSTEM', isActive: true, name: sample.subCategory, category: { name: sample.category } },
        relations: { account: true },
      });
      if (sample.scenario === 'private' ? !sub.isPrivate : (!sub.account?.isActive || sub.isPrivate || sub.account.recognitionType !== RecognitionType.RECOGNIZED)) {
        throw new Error(`Invalid review demo catalog: ${sample.subCategory}`);
      }
      subcategories.set(categoryKey, sub);
    }
  }
  for (const sample of samples) {
    const sub = subcategories.get(`${sample.category}/${sample.subCategory}`)!;
    const classification = {
      category: sample.category, subCategory: sample.subCategory, subCategoryId: sub.id,
      vatPercent: business.businessType === BusinessType.EXEMPT ? 0 : Math.round(Number(sub.account?.vatPercent ?? 0)),
      taxPercent: Math.round(Number(sub.account?.taxPercent ?? 0)), reductionPercent: Number(sub.account?.reductionPercent ?? 0),
      isEquipment: sub.account?.isEquipment ?? false, isRecognized: !sub.isPrivate,
      classificationType: ClassificationType.ONE_TIME, reportScope: sub.account?.reportScope ?? ExpenseReportScope.PNL, confirmed: false,
    };
    let slim: SlimTransaction | undefined;
    if (sample.bank) {
      const cache = await manager.findOneOrFail(FullTransactionCache, {
        where: { userId: user.firebaseId, businessNumber, merchantName: sample.supplier, transactionDate: new Date(`${sample.date}T00:00:00Z`), confirmed: false },
      });
      if (cache.billId == null || !cache.paymentIdentifier) throw new Error(`Missing bank source: ${sample.key}`);
      const source = await manager.findOneOrFail(Source, { where: { userId: user.firebaseId, sourceName: cache.paymentIdentifier, bill: { id: cache.billId } } });
      slim = await manager.save(SlimTransaction, {
        ...classification, userId: user.firebaseId, businessNumber, externalTransactionId: cache.externalTransactionId,
        billId: cache.billId, sourceRecordId: source.id,
        hasPhysicalDocument: sample.scenario === 'physical-document',
        isRejected: sample.scenario === 'rejected',
      });
      await manager.update(FullTransactionCache, { id: cache.id, userId: user.firebaseId }, { ...classification, sourceRecordId: source.id, note: sample.description });
    }
    if (!sample.document) continue;
    const classified = sample.scenario !== 'unclassified';
    const amount = sample.scenario === 'extraction-error' ? null : sample.amount.toFixed(2);
    const rate = sample.currency === 'USD' ? 3.5 : 4;
    const fileName = reviewFileName(businessNumber, sample);
    const document = await manager.save(ExtractedDocument, {
      userId: user.index, businessNumber, driveFileId: files.get(fileName)!, driveFileName: fileName,
      supplier: sample.supplier, month: sample.date.slice(0, 7), date: sample.date, amount,
      invoiceNumber: `REVIEW-${businessNumber}-${sample.key}`, currency: sample.currency,
      ilsAmount: sample.currency === 'ILS' ? null : (sample.amount * rate).toFixed(2),
      fxRateToIls: sample.currency === 'ILS' ? null : rate.toFixed(6),
      ...(classified && { category: classification.category, subCategory: classification.subCategory, subCategoryId: sub.id,
        vatPercent: String(classification.vatPercent), taxPercent: String(classification.taxPercent) }),
      documentType: ExtractedDocumentType.TAX_INVOICE_RECEIPT, documentKind: DocumentKind.EXPENSE_INVOICE,
      description: sample.description,
      status: ExtractedDocStatus.PENDING_REVIEW, source: RecordSource.DRIVE, uploadDate: new Date(`${sample.date}T12:00:00Z`),
      matchedTransactionId: slim?.id ?? null, matchStatus: slim ? 'manual_link' : null,
    });
    if (slim) await manager.update(SlimTransaction, { id: slim.id, userId: user.firebaseId }, { matchedDocumentId: document.id });
  }
}
