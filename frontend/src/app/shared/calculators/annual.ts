import { calculateGuideInsurance } from './national-insurance';

export function annualInsurance(profit: number, salary: number, hours: number) {
  const m = calculateGuideInsurance(profit / 12, salary / 12, hours);
  // Round once after summing the unrounded bands for twelve identical months.
  const annual = (n: number) => n * 12;
  const total = annual(m.lowerBase*m.lowerRate + m.upperBase*m.upperRate + m.minimumTopUp);
  return { ...m, profit, salary, adjustment: annual(m.adjustment), minimumTopUp: annual(m.minimumTopUp),
    base: annual(m.base), lowerBase: annual(m.lowerBase), upperBase: annual(m.upperBase),
    reducedRemaining: annual(m.reducedRemaining), capRemaining: annual(m.capRemaining),
    total: Math.round(total*100)/100 };
}

export function studyFund(income: number) {
  return { deduction: Math.min(13203, income * 0.045), gainsLimit: 20566 };
}

export function pension(income: number) {
  const half = 82614;
  const mandatory = Math.min(income, half)*0.0445 + Math.max(0, Math.min(income, half*2)-half)*0.1255;
  const base = Math.min(income,232800);
  const deductible = base*0.11;
  const creditBase = base*0.055;
  return { mandatory, target: deductible+creditBase, deductible, creditBase, credit: creditBase*0.35 };
}
