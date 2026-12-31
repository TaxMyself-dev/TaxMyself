import { DataSource, IsNull } from 'typeorm';
import { merchantScore } from '../reports/merchant-score';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { AnalysisJob, AnalysisOutcome } from './document-ai.types';

// The model cannot create this candidate directly. The agent has already
// validated the provisional invoice. Only the owner-scoped host can promote it.
export async function confirmCurrency(
  db: DataSource,
  job: AnalysisJob,
  outcome: AnalysisOutcome,
): Promise<AnalysisOutcome> {
  const row = outcome.ilsCandidate;
  if (
    !row ||
    job.purpose !== 'DOCUMENT' ||
    job.provider !== 'openai' ||
    outcome.invoices !== null ||
    outcome.technicalCode !== 'DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED' ||
    row.currency !== 'ILS' ||
    row.currency_source !== 'inferred' ||
    !row.supplier ||
    !row.date ||
    !Number.isFinite(row.amount) ||
    row.amount <= 0
  )
    return outcome;

  const day = new Date(row.date + 'T00:00:00');
  const common = {
    userId: job.owner,
    businessNumber: job.business,
    amount: -row.amount,
  };
  const matches = await db.getRepository(FullTransactionCache).find({
    where: [
      { ...common, purchaseDate: day },
      { ...common, purchaseDate: IsNull(), transactionDate: day },
    ],
    select: [
      'userId',
      'businessNumber',
      'merchantName',
      'currency',
      'originalCurrency',
      'originalAmount',
      'confirmed',
      'isLocked',
      'privateOverride',
      'installmentNumber',
    ],
    take: 2,
  });
  const [tx] = matches;
  if (
    matches.length !== 1 ||
    tx.userId !== job.owner ||
    tx.businessNumber !== job.business ||
    tx.currency !== 'ILS' ||
    (tx.originalCurrency != null && tx.originalCurrency !== 'ILS') ||
    (tx.originalAmount != null &&
      Math.abs(Number(tx.originalAmount)) !== row.amount) ||
    tx.confirmed ||
    tx.isLocked ||
    tx.privateOverride ||
    tx.installmentNumber > 1 ||
    merchantScore(row.supplier, tx.merchantName) < 2
  )
    return outcome;

  const invoices = [
    { ...row, currency_evidence: 'issuer_vat_and_transaction' },
  ];
  return {
    ...outcome,
    invoices,
    technicalCode: undefined,
    intakeDecision: 'accounting',
    rawResponse: JSON.stringify({ decision: 'accounting', invoices }),
  };
}
