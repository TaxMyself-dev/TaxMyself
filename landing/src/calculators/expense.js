import { calculateExpenseSavings } from '../../../frontend/src/app/shared/calculators/expense-savings';
import { webinarAmount } from './amount';
if (document.getElementById('expenses')) {
  const byId = (id) => document.getElementById(id);
  const money = (n) =>
    '\u2066₪\u00a0' + new Intl.NumberFormat('he-IL', { maximumFractionDigits: 0 }).format(n) + '\u2069';

  const root = byId('expenses').closest('.expense-demo');
  const amount = byId('expenses'),
    range = byId('expenseRange');
  const businesses = root.querySelectorAll('[data-business]');
  let businessType = 'authorized';
  const controls = Array.from(root.querySelectorAll('.rate-control'), (panel) => {
    const field = panel.querySelector('input[type=text]'),
      slider = panel.querySelector('input[type=range]'),
      buttons = panel.querySelectorAll('[data-rate]');
    function choose(value) {
      webinarAmount.set(field, value);
      render();
    }
    field.addEventListener('focus', () => field.select());
    field.addEventListener('input', render);
    slider.addEventListener('input', () => choose(slider.value));
    buttons.forEach((button) => button.addEventListener('click', () => choose(button.dataset.rate)));
    return { field, slider, buttons };
  });
  function render() {
    const expenses = webinarAmount.read(amount);
    const valid = Number.isFinite(expenses);
    amount.setAttribute('aria-invalid', String(!valid));
    if (valid) range.value = String(expenses);
    let error = valid ? '' : 'הזינו סכום בין 0 ל־100,000 ₪.';
    const rates = {};
    for (const { field, slider, buttons } of controls) {
      const value = webinarAmount.read(field);
      const ok = Number.isFinite(value);
      field.setAttribute('aria-invalid', String(!ok));
      if (!ok) error ||= field.labels[0].textContent + ' — בחרו שיעור בין 0% ל־' + slider.max + '%.';
      else {
        rates[field.id] = value;
        slider.value = String(Math.round(value));
        slider.setAttribute('aria-valuetext', value + '%');
      }
      slider.style.setProperty('--fill', (slider.value / slider.max) * 100 + '%');
      buttons.forEach((button) =>
        button.setAttribute('aria-pressed', String(Number(button.dataset.rate) === value)),
      );
    }
    byId('calcError').textContent = error;
    businesses.forEach((button) =>
      button.setAttribute('aria-pressed', String(button.dataset.business === businessType)),
    );
    const result = error
      ? null
      : calculateExpenseSavings({ businessType, expenses, ...rates, vatEligible: true });
    for (const id of ['deductible', 'total', 'tax', 'insurance', 'vat'])
      byId(id).textContent = result ? money(result[id]) : '—';
    byId('percent').textContent = result ? result.savingsPercent.toFixed(1) + '% מסכום ההוצאה' : '—';
  }
  businesses.forEach((button) =>
    button.addEventListener('click', () => {
      businessType = button.dataset.business;
      render();
    }),
  );
  amount.addEventListener('input', render);
  range.addEventListener('input', () => {
    webinarAmount.set(amount, range.value);
    render();
  });
  byId('reset').addEventListener('click', () => {
    businessType = 'authorized';
    webinarAmount.set(amount, amount.defaultValue);
    controls.forEach(({ field }) => webinarAmount.set(field, field.defaultValue));
    render();
  });
  render();
}
