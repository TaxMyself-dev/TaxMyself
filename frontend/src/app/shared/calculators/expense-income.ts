import { calculateExpenseSavings, type ExpenseBusinessType } from './expense-savings';
import { calculateGuideInsurance } from './national-insurance';

// Monthly thresholds, including surtax on earned income, April 2026 table.
// https://www.gov.il/BlobFolder/reports/press-income-tax-brackets/he/SalaryDataDetails_tax_bracket_2026.pdf
const bands = [
  [7010, 10],
  [10060, 14],
  [19000, 20],
  [25100, 31],
  [46690, 35],
  [60130, 47],
  [Infinity, 50],
] as const;
export const taxChoices = [0, ...bands.map(([, rate]) => rate)];

function annualTax(income: number) {
  let tax = 0,
    lower = 0;
  if (income <= 0) return { tax, rate: 0 };
  for (const [monthly, rate] of bands) {
    const limit = monthly * 12;
    tax += ((Math.min(income, limit) - lower) * rate) / 100;
    if (income <= limit) return { tax, rate };
    lower = limit;
  }
  throw new RangeError('Invalid annual income');
}

interface IncomeExample {
  businessType: ExpenseBusinessType;
  expenses: number;
  annualProfit: number;
  annualSalary: number;
  weeklyHours: number;
}

export function estimateByIncome({
  businessType,
  expenses,
  annualProfit,
  annualSalary,
  weeklyHours,
}: IncomeExample) {
  const { vat, deductible } = calculateExpenseSavings({
    businessType,
    expenses,
    vatEligible: true,
    taxPercent: 0,
    insurancePercent: 0,
  });
  // Hold status fixed across one purchase, spreading annual profit over 12 months.
  function assess(profit: number, status?: boolean) {
    const ni = calculateGuideInsurance(profit / 12, annualSalary / 12, weeklyHours, status);
    const taxable = profit + annualSalary - 12 * ni.adjustment;
    const bill = 12 * (ni.lowerBase * ni.lowerRate + ni.upperBase * ni.upperRate + ni.minimumTopUp);
    return { ni, taxable, bill, ...annualTax(taxable) };
  }
  const before = assess(annualProfit);
  const after = assess(Math.max(0, annualProfit - deductible), before.ni.qualifies);
  const tax = before.tax - after.tax;
  const insurance = Math.max(0, before.bill - after.bill);
  const total = tax + insurance + vat;
  const { ni } = before;
  // A minimum bill may cancel the saving without changing the statutory band.
  const rate = ni.base >= ni.capRemaining || !ni.base ? 0 : ni.upperBase ? ni.upperRate : ni.lowerRate;
  return {
    vat,
    deductible,
    tax,
    insurance,
    total,
    cost: expenses - total,
    savingsPercent: expenses ? (100 * total) / expenses : 0,
    taxable: before.taxable,
    taxPercent: before.rate,
    insurancePercent: Math.round(rate * 10000) / 100,
    minimum: ni.minimumTopUp > 0 || ni.minimumSelfApplied ? ni.total : null,
  };
}
export const insuranceChoices = [0, 7.7, 12.09, 12.17, 18];
