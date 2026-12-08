import { EntityManager } from 'typeorm';
import { BusinessType, DocumentKind, ExpenseReportScope, RecognitionType, RecordSource } from 'src/enum';
import { SubCategory } from 'src/bookkeeping/sub-category.entity';
import { ExtractedDocument, ExtractedDocStatus } from 'src/documents/extracted-document.entity';
import { FullTransactionCache } from 'src/transactions/full-transaction-cache.entity';
import { SlimTransaction } from 'src/transactions/slim-transaction.entity';
import { Source } from 'src/transactions/source.entity';
import { ClassificationType } from 'src/transactions/enums/classification-type.enum';
import type { User } from 'src/users/user.entity';
import type { Business } from 'src/business/business.entity';
import { expenseReviewSamples, ReviewSample } from './expense-review-scenarios';
import { reviewDocumentAmounts, reviewDocumentNumber, reviewDocumentType } from './review-sample-document';
export { reviewSamplePdf } from './review-sample-document';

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
    if (sample.scenario === 'unclassified-transaction') continue;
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
    // The normal dashboard identifies unclassified payments by the absence of
    // a slim row. Their cache/source rows were already created by the profile.
    if (sample.scenario === 'unclassified-transaction') continue;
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
    const breakdown = reviewDocumentAmounts(sample);
    const rate = sample.currency === 'USD' ? 3.5 : 4;
    const fileName = reviewFileName(businessNumber, sample);
    const document = await manager.save(ExtractedDocument, {
      userId: user.index, businessNumber, driveFileId: files.get(fileName)!, driveFileName: fileName,
      supplier: sample.supplier, month: sample.date.slice(0, 7), date: sample.date, amount,
      invoiceNumber: reviewDocumentNumber(businessNumber, sample), currency: sample.currency,
      vat: amount == null ? null : breakdown.vat.toFixed(2),
      vatTaxableBase: amount == null ? null : breakdown.vatTaxableBase.toFixed(2),
      vatExemptAmount: amount == null ? null : breakdown.vatExemptAmount.toFixed(2),
      amountBeforeVat: amount == null ? null : breakdown.amountBeforeVat.toFixed(2),
      ilsAmount: sample.currency === 'ILS' ? null : (sample.amount * rate).toFixed(2),
      fxRateToIls: sample.currency === 'ILS' ? null : rate.toFixed(6),
      ...(classified && { category: classification.category, subCategory: classification.subCategory, subCategoryId: sub.id,
        vatPercent: String(classification.vatPercent), taxPercent: String(classification.taxPercent) }),
      documentType: reviewDocumentType(sample), documentKind: DocumentKind.EXPENSE_INVOICE,
      description: sample.description,
      status: ExtractedDocStatus.PENDING_REVIEW, source: RecordSource.DRIVE, uploadDate: new Date(`${sample.date}T12:00:00Z`),
      matchedTransactionId: slim?.id ?? null, matchStatus: slim ? 'manual_link' : null,
    });
    if (slim) await manager.update(SlimTransaction, { id: slim.id, userId: user.firebaseId }, { matchedDocumentId: document.id });
  }
}
