/** Linear teaching illustration, NOT a tax/NI assessment. See docs/marketing/expense-savings-slides.md. */
import { NI_2026 } from './national-insurance';

export const EXPENSE_VAT_RATE = 0.18;
export type ExpenseBusinessType = 'exempt' | 'authorized';
export interface ExpenseSavingsItem {
  amount: number;
  taxRecognition: number;
  vatRecognition: number;
}
export interface ExpenseSavingsInput {
  businessType: ExpenseBusinessType;
  expenses: number;
  taxPercent: number;
  insurancePercent: number;
  vatEligible: boolean;
  items?: ExpenseSavingsItem[];
}
const bounded = (n: number, max: number) => Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 0;
// The control supplies a combined NI + health rate. Only NI enters the 52% deduction.
function nationalInsurancePart(rate: number): number {
  const f = NI_2026;
  if (Math.abs(rate - (f.passiveLow + f.passiveHealth)) < 1e-10) return f.passiveLow;
  if (Math.abs(rate - (f.passiveHigh + f.passiveHealth)) < 1e-10) return f.passiveHigh;

  // For illustrative custom rates, interpolate the NI component between
  // zero and the two self-employed presets. No personal bracket is inferred.
  const low = f.selfLow + f.healthLow;
  const high = f.selfHigh + f.healthHigh;
  if (rate <= low) return rate * f.selfLow / low;
  return f.selfLow + (rate - low) / (high - low) * (f.selfHigh - f.selfLow);
}

export function calculateExpenseSavings(input: ExpenseSavingsInput) {
  const items = input.items ?? [{ amount: input.expenses, taxRecognition: 100, vatRecognition: 100 }];
  let expenses = 0, vat = 0, deductible = 0;
  for (const item of items) {
    const amount = bounded(item.amount, 1_000_000);
    const recoverableVat = input.businessType === 'authorized' && input.vatEligible
      ? amount * EXPENSE_VAT_RATE / (1 + EXPENSE_VAT_RATE) * bounded(item.vatRecognition, 100) / 100 : 0;
    expenses += amount;
    vat += recoverableVat;
    deductible += (amount - recoverableVat) * bounded(item.taxRecognition, 100) / 100;
  }
  // Illustration assumes sufficient taxable profit at the selected marginal rates.
  const combinedRate = bounded(input.insurancePercent, 18) / 100;
  // Within one band, a lower NI bill also reduces the deduction. Assume
  // contributions change in the same tax year. Solve D = B + 0.52 * NI(B).
  const reduction = deductible / (1 + NI_2026.deduction * nationalInsurancePart(combinedRate));
  const tax = reduction * bounded(input.taxPercent, 50) / 100;
  const insurance = reduction * combinedRate;
  const total = tax + insurance + vat;
  return { expenses, vat, deductible, reduction, tax, insurance, total,
    cost: expenses - total, savingsPercent: expenses ? total / expenses * 100 : 0 };
}
