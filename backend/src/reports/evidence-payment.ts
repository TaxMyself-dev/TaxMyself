import { EntityManager, IsNull, Not } from 'typeorm';
import { ExpenseApprovalStatus, ExpenseReportScope } from '../enum';
import { Expense } from '../expenses/expenses.entity';
import { FullTransactionCache as Cache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction as Slim } from '../transactions/slim-transaction.entity';

// Annual routing is a destination for reporting, not a rejection of evidence.
export function openForEvidence(s?: Slim) {
  return !s?.isRejected && (!s?.reviewDisposition || s.reviewDisposition === 'annual');
}

export function availableForMatch(c: Cache, s?: Slim) {
  return openForEvidence(s) && Number(c.amount) < 0 &&
    (s?.reviewDisposition === 'annual' || (s?.reportScope ?? c.reportScope) !== ExpenseReportScope.TECHNICAL) &&
    !c.privateOverride && !c.confirmed && !c.isLocked &&
    !s?.privateOverride && !s?.confirmed && !s?.isLocked && !s?.matchedDocumentId && !s?.hasPhysicalDocument;
}

// Create only on a write, under the cache/identity locks. Preserve any existing
// cache classification without inferring recognition from an attached receipt.
export function evidenceIdentity(c: Cache, businessNumber: string) {
  return {
    userId: c.userId, externalTransactionId: c.externalTransactionId, ...(businessNumber ? {businessNumber} : {}),
    billId: c.billId, sourceRecordId: c.sourceRecordId,
    classificationType: c.classificationType ?? null, classificationSource: c.classificationSource ?? null,
    category: c.category ?? '', subCategory: c.subCategory ?? '', subCategoryId: c.subCategoryId,
    reportScope: c.reportScope, privateOverride: c.privateOverride, isRecognized: c.isRecognized,
    taxPercent: c.taxPercent, vatPercent: c.vatPercent,
  };
}

export async function protectedExpense(manager: EntityManager, userId: string, externalTransactionId: string,
  businessNumber: string, ...documents: number[]) {
  const sources = [{ userId, externalTransactionId }, ...documents.filter(Boolean)
    .map(sourceDocumentId => ({userId,businessNumber,sourceDocumentId}))];
  return manager.findOne(Expense,{where:sources.flatMap(source => [
    {...source,isReported:true},{...source,approvedAt:Not(IsNull())},{...source,approvalStatus:ExpenseApprovalStatus.APPROVED},
  ]),lock:{mode:'pessimistic_write'}});
}
