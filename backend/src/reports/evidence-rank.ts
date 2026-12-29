import { normalizeSupplierName } from '../shared/supplier-identity.util';
import { isCardFxFee } from '../transactions/utils/card-fx-fee';
import { merchantScore } from './merchant-score';

type Amount = number | string;
type Day = Date | string;
export interface EvidenceDocument {
  amount: Amount; date: Day; currency?: string; ilsAmount?: Amount;
  supplier?: string; supplierId?: string; businessNumber?: string; documentType?: string;
}
export interface EvidenceCharge {
  amount: Amount; currency?: string; merchantName?: string; originalAmount?: Amount;
  originalCurrency?: string; ilsAmount?: Amount; transactionDate?: Day; date?: Day;
  installmentNumber?: number; installmentCount?: number; purchaseDate?: Day;
}
export const toleranceDays = 3;
export const maxEvidenceDays = 60;
const cents = (n: Amount) => Math.round(Math.abs(Number(n)) * 100);
const day = (date: Day) => new Date(date).getTime() / 86_400_000;

// Positive delay = document issued before payment. The receipt is the
// primary record of a paired invoice/receipt and carries the payment date.
function withinWindow(type: string | undefined, delay: number): boolean {
  switch (type) {
    case 'invoice': return delay >= -14 && delay <= maxEvidenceDays;
    case 'receipt':
    case 'invoice_receipt_pair': return delay >= -30 && delay <= 7;
    case 'tax_invoice_receipt': return delay >= -30 && delay <= 14;
    case 'insurance_policy':
    case 'license_fee':
    case undefined:
    case null: return Math.abs(delay) <= toleranceDays;
    default: return false;
  }
}

// Only the first installment can own the full invoice. Other payments
// expose it as evidence through the same series, never as new expenses.
export function evidenceFit(doc: EvidenceDocument, tx: EvidenceCharge) {
  const currency = doc.currency || 'ILS';
  const installment = tx.installmentCount > 1;
  if (!doc.date || !(Number(doc.amount) > 0) || !Number.isFinite(Number(doc.amount))
      || !(Number(tx.amount) < 0) || !Number.isFinite(Number(tx.amount)) || isCardFxFee(tx.merchantName)) return null;
  if (installment && (tx.installmentNumber !== 1 || !tx.purchaseDate)) return null;
  const date = installment ? tx.purchaseDate : tx.transactionDate ?? tx.date;
  if (!date) return null;
  const delay = Math.round(day(date) - day(doc.date));
  if (!withinWindow(doc.documentType, delay)) return null;
  const days = Math.abs(delay);
  if (installment || currency !== 'ILS') {
    const original = tx.originalCurrency === currency && tx.originalAmount != null
      ? tx.originalAmount : !installment && tx.currency === currency ? tx.amount : null;
    if (original != null) {
      return cents(original) === cents(doc.amount) && cents(original) > 0
        ? { strength: 2, gap: 0, days, converted: false } : null;
    }
    if (installment) return null;
  }
  const source = currency === 'ILS' ? doc.amount : doc.ilsAmount;
  const paid = !tx.currency || tx.currency === 'ILS' ? tx.amount : tx.ilsAmount;
  if (!(Number(source) > 0) || !(cents(paid) > 0)) return null;
  const converted = currency !== 'ILS' || (!!tx.currency && tx.currency !== 'ILS');
  const gap = Math.abs(cents(source) - cents(paid));
  if (days > toleranceDays && (converted || gap !== 0)) return null;
  return gap <= 100 ? { strength: 1, gap, days, converted } : null;
}

export type NameScore = {
  (business: string, supplier: string, merchant: string, ids?: { supplierId?: string }): number;
  needsReview?(business:string,supplier:string,merchant:string,details:{days:number;gap:number;installment:boolean}):boolean;
};
export interface EvidenceAssessment {
  score: number;
  days: number;
  auto: boolean;
  reason: string;
  recurringKey?: string;
  supplierKey?: string;
}

export function assessEvidence(doc: EvidenceDocument, tx: EvidenceCharge,
  scorer: NameScore = (_, supplier, merchant) => merchantScore(supplier, merchant),
  business = doc.businessNumber): EvidenceAssessment | null {
  const fit = evidenceFit(doc, tx);
  if (!fit) return null;
  const name = scorer(business, doc.supplier, tx.merchantName, { supplierId: doc.supplierId });
  // A distant amount alone would produce noisy recommendations for common prices.
  if (fit.days > toleranceDays && name < 1) return null;
  const held = scorer.needsReview?.(business, doc.supplier, tx.merchantName,
    {days:fit.days,gap:fit.gap,installment:tx.installmentCount>1});
  const auto = !held && (fit.days <= toleranceDays || name >= (fit.days > 30 ? 3 : 2));
  const amount = fit.converted ? 'הסכום לאחר המרה קרוב' : fit.gap ? 'הסכום קרוב' : 'הסכום תואם';
  const supplier = name >= 2 ? 'הספק תואם' : name === 1 ? 'שם הספק דומה' : 'זהות הספק לא אומתה';
  // Preserve the order of evidence across the whole 60-day window. One
  // cent beats any date difference. Phonetics only break amount/date ties.
  const score = fit.strength * 1_000_000 + (name >= 2 ? name * 100_000 : 0)
    + (100 - fit.gap) * 200 + (maxEvidenceDays - fit.days) * 2 + (name === 1 ? 1 : 0);
  const merchant = normalizeSupplierName(tx.merchantName);
  const supplierKey = name >= 2 && !fit.gap && !fit.converted
    ? JSON.stringify([normalizeSupplierName(doc.supplier), doc.currency || 'ILS', cents(doc.amount)]) : undefined;
  return {
    score, days: fit.days, auto, supplierKey, reason: supplier + ', ' + amount + (held ? ' · נדרשת בדיקה בעקבות תיקונים קודמים' : ''),
    recurringKey: merchant && !fit.gap && !fit.converted
      ? JSON.stringify([merchant, doc.currency || 'ILS', cents(doc.amount)]) : undefined,
  };
}

// Compare against all other eligible charges for this document AND competing
// documents for this charge. Ranking alone is not permission to make a link.
export function decideEvidence(best: EvidenceAssessment, others: EvidenceAssessment[]): boolean {
  if (!best.auto) return false;
  return !others.some(other =>
    best.score - other.score <= 2 ||
    (best.days > toleranceDays &&
      ((best.recurringKey && best.recurringKey === other.recurringKey) ||
       (best.supplierKey && best.supplierKey === other.supplierKey))));
}

export function evidenceRank(doc: EvidenceDocument, tx: EvidenceCharge,
  scorer?: NameScore, business = doc.businessNumber): number {
  return assessEvidence(doc, tx, scorer, business)?.score ?? 0;
}
