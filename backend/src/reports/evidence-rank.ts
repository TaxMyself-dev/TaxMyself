import { isCardFxFee } from '../transactions/utils/card-fx-fee';
import { merchantScore } from './merchant-score';

type Amount = number | string;
type Day = Date | string;
export interface EvidenceDocument {
  amount: Amount; date: Day; currency?: string; ilsAmount?: Amount;
  supplier?: string; supplierId?: string; businessNumber?: string;
}
export interface EvidenceCharge {
  amount: Amount; currency?: string; merchantName?: string; originalAmount?: Amount;
  originalCurrency?: string; ilsAmount?: Amount; transactionDate?: Day; date?: Day;
  installmentNumber?: number; installmentCount?: number; purchaseDate?: Day;
}
export const toleranceDays = 3;
const cents = (n: Amount) => Math.round(Math.abs(Number(n)) * 100);
const day = (date: Day) => new Date(date).getTime() / 86_400_000;

// Only the first installment can own the full invoice. Other payments
// expose it as evidence through the same series, never as new expenses.
export function evidenceFit(doc: EvidenceDocument, tx: EvidenceCharge) {
  const currency = doc.currency || 'ILS';
  const installment = tx.installmentCount > 1;
  if (doc.amount == null || !doc.date || !Number.isFinite(Number(doc.amount))) return null;
  if (installment && (tx.installmentNumber !== 1 || !tx.purchaseDate || Number(tx.amount) >= 0)) return null;
  const date = installment ? tx.purchaseDate : tx.transactionDate ?? tx.date;
  if (!date) return null;
  const days = Math.abs(Math.round(day(doc.date) - day(date)));
  if (!(days <= toleranceDays)) return null;
  if ((currency !== 'ILS' || installment) && isCardFxFee(tx.merchantName)) return null;
  if (installment || currency !== 'ILS') {
    const original = tx.originalCurrency === currency && tx.originalAmount != null
      ? tx.originalAmount : !installment && tx.currency === currency ? tx.amount : null;
    if (original != null) {
      return cents(original) === cents(doc.amount) && cents(original) > 0
        ? { strength: 2, gap: 0, days } : null;
    }
    if (installment) return null;
  }
  const source = currency === 'ILS' ? doc.amount : doc.ilsAmount;
  const paid = !tx.currency || tx.currency === 'ILS' ? tx.amount : tx.ilsAmount;
  if (source == null || paid == null || Number(source) < 0) return null;
  const gap = Math.abs(cents(source) - cents(paid));
  return gap <= 100 ? { strength: 1, gap, days } : null;
}

export type NameScore = (business: string, supplier: string, merchant: string, ids?: { supplierId?: string }) => number;
export function evidenceRank(doc: EvidenceDocument, tx: EvidenceCharge,
  scorer: NameScore = (_, supplier, merchant) => merchantScore(supplier, merchant), business = doc.businessNumber): number {
  const fit = evidenceFit(doc, tx);
  if (!fit) return 0;
  const name = scorer(business, doc.supplier, tx.merchantName, { supplierId: doc.supplierId });
  // Lexicographic order. A weak phonetic hint only breaks equal amount/date ties.
  return fit.strength * 100000 + (name >= 2 ? name * 10000 : 0)
    + (100 - fit.gap) * 10 + (toleranceDays - fit.days) * 2 + (name === 1 ? 1 : 0);
}
