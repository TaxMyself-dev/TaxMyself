import { studyFund, pension } from '../../../frontend/src/app/shared/calculators/annual';
import { webinarAmount } from './amount';
const el = (id) => document.getElementById(id);
const money = (n) =>
  '\u2066₪\u00a0' + new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2 }).format(n) + '\u2069';
const studyIncome = el('studyIncome');
function refreshStudy() {
  const income = webinarAmount.read(studyIncome);
  const valid = studyIncome.validity.valid && Number.isFinite(income);
  el('studyError').hidden = valid;
  el('deductionValue').textContent = valid ? money(studyFund(income).deduction) : '—';
  el('gainsValue').textContent = money(studyFund(income).gainsLimit);
}
if (studyIncome) {
  studyIncome.addEventListener('input', refreshStudy);
  refreshStudy();
}
const pensionIncome = el('pensionIncome');
function refreshPension() {
  const income = webinarAmount.read(pensionIncome),
    valid = pensionIncome.validity.valid && Number.isFinite(income) && income >= 0;
  el('pensionError').hidden = valid;
  const { mandatory, target, deductible, creditBase, credit } = pension(income);
  el('pensionDeduct').textContent = valid ? money(deductible) : '—';
  el('pensionCreditBase').textContent = valid ? money(creditBase) : '—';
  el('pensionCredit').textContent = valid ? money(credit) : '—';
  el('mandatoryValue').textContent = valid ? money(mandatory) : '—';
  el('pensionTarget').textContent = valid ? money(target) : '—';
}
if (pensionIncome) {
  pensionIncome.addEventListener('input', refreshPension);
  refreshPension();
}
