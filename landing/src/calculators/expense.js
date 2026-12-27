import { calculateExpenseSavings } from '../../../frontend/src/app/shared/calculators/expense-savings';
import {
  estimateByIncome,
  taxChoices,
  insuranceChoices,
} from '../../../frontend/src/app/shared/calculators/expense-income';
import { webinarAmount } from './amount';

const root = document.querySelector('.expense-demo');
if (root) init(root);
function init(root) {
  const field = (id) => root.querySelector('#' + id);
  const set = (id, value) => (field(id).textContent = value);
  const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  const money = (n) => '\u2066₪\u00a0' + format.format(n) + '\u2069';
  const state = { type: 'authorized', mode: 'income', period: 12, brackets: 14, ins: 18 };
  const income = { profit: 56400, salary: 0 };
  const groups = {
    type: ['exempt', 'authorized'],
    mode: ['income', 'manual'],
    period: [12, 1],
    brackets: taxChoices,
    ins: insuranceChoices,
  };
  function mark(id, value) {
    Array.from(field(id).children).forEach((button, i) =>
      button.setAttribute('aria-pressed', String(groups[id][i] === value))
    );
  }
  function showPeriod() {
    for (const id of Object.keys(income)) {
      field(id).max = String(1200000 / state.period);
      webinarAmount.set(field(id), Number((income[id] / state.period).toFixed(2)));
    }
    field('profitRange').max = 1200000 / state.period;
    field('profitRange').step = 1200 / state.period;
  }
  for (const [id, values] of Object.entries(groups)) {
    values.forEach((value, index) => {
      const button = field(id).children[index];
      button.addEventListener('click', () => {
        if (id === 'period' && !Object.values(income).every(Number.isFinite)) return;
        state[id] = value;
        if (id === 'period') showPeriod();
        render();
      });
    });
  }
  for (const id of ['expenses', 'profit', 'salary', 'hours']) {
    field(id).addEventListener('input', () => {
      if (id in income) income[id] = webinarAmount.read(field(id)) * state.period;
      render();
    });
  }
  for (const [slider, id] of [
    ['expenseRange', 'expenses'],
    ['profitRange', 'profit'],
  ]) {
    field(slider).addEventListener('input', () => {
      webinarAmount.set(field(id), field(slider).value);
      field(id).dispatchEvent(new Event('input'));
    });
  }
  function render() {
    const manual = state.mode === 'manual';
    field('auto').hidden = field('hoursBox').hidden = manual;
    field('ins').hidden = !manual;
    field('minimum').hidden = true;
    for (const id of Object.keys(groups)) mark(id, state[id]);
    for (const button of field('brackets').children) button.disabled = !manual;
    const expenses = webinarAmount.read(field('expenses'));
    const weeklyHours = field('hours').valueAsNumber;
    const validHours = Number.isFinite(weeklyHours) && field('hours').validity.valid;
    for (const id of ['expenses', 'profit', 'salary', 'hours']) {
      const input = field(id);
      input.setAttribute(
        'aria-invalid',
        String(id === 'hours' ? !validHours : !Number.isFinite(webinarAmount.read(input)))
      );
      if (id !== 'hours') input.style.setProperty('--w', Math.max(2, input.value.length + 0.6) + 'ch');
    }
    if (Number.isFinite(expenses)) field('expenseRange').value = expenses;
    if (Number.isFinite(income.profit)) field('profitRange').value = income.profit / state.period;
    const error = !Number.isFinite(expenses)
      ? 'הזינו סכום הוצאה בין 0 ל־100,000 ₪.'
      : !manual && !Object.values(income).every(Number.isFinite)
      ? 'הזינו רווח ושכר בין 0 ל־' + money(1200000 / state.period) + '.'
      : !manual && !validHours
      ? 'הזינו בין 0 ל־80 שעות בשבוע.'
      : '';
    set('calcError', error);
    const common = { expenses, businessType: state.type, vatEligible: true };
    const result = error
      ? null
      : manual
      ? calculateExpenseSavings({ ...common, taxPercent: state.brackets, insurancePercent: state.ins })
      : estimateByIncome({
          ...common,
          annualProfit: income.profit,
          annualSalary: income.salary,
          weeklyHours,
        });
    const taxRate = manual ? state.brackets : result?.taxPercent;
    const insuranceRate = manual ? state.ins : result?.insurancePercent;
    mark('brackets', taxRate);
    set('rate', taxRate == null ? '—' : taxRate + '%');
    set('ni', insuranceRate == null ? '—' : insuranceRate + '%');
    set(
      'desc',
      manual
        ? 'בחרו את שיעור המס שמתאים לכם'
        : result
        ? 'הכנסה חייבת משוערת ' +
          (state.period === 12 ? 'בחודש ' : 'בשנה ') +
          money(result.taxable / state.period)
        : ''
    );
    if (result?.minimum) {
      set('minimum', 'חל תשלום מינימלי של ' + money(result.minimum) + ' בחודש.');
      field('minimum').hidden = false;
    }
    set(
      'vatnote',
      state.type === 'authorized'
        ? 'בהנחת קיזוז מלא של מע״מ בשיעור 18%'
        : 'לעוסק פטור סכום ההוצאה כולל את המע״מ.'
    );
    for (const id of ['deductible', 'tax', 'insurance', 'vat', 'total', 'cost'])
      set(id, result ? money(result[id]) : '—');
    set('portion', result ? result.savingsPercent.toFixed(1) + '% מסכום ההוצאה' : '—');
  }
  showPeriod();
  render();
}
