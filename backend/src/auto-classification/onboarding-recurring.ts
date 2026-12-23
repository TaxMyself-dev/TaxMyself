import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';

import { hasDebitCardEvidence } from '../transactions/card-charge';

export function recurringCharge(row: FullTransactionCache, answer?: string) {
  if (hasDebitCardEvidence(row.merchantName, row.note)) return null;
  const amount = -Number(row.amount);
  const date = new Date(row.transactionDate);
  const note = row.note;
  if (answer || !row.billId || !row.merchantName || !note?.trim() || note.length > 255 ||
      !(amount > 0 && amount <= 99_999_999.99) || Number(amount.toFixed(2)) !== amount ||
      !Number.isFinite(date.getTime())) return;
  return {
    key: JSON.stringify([row.billId, row.merchantName, note, amount]),
    month: date.toISOString().slice(0, 7),
    constraints: { commentPattern: note, commentMatchType: 'equals' as const, minAbsSum: amount, maxAbsSum: amount },
  };
}
