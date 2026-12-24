import { calculateExpenseSavings } from '../../../frontend/src/app/shared/calculators/expense-savings';
import { webinarAmount } from './amount';
if (document.getElementById('expenses')) {
  const byId = (id) => document.getElementById(id);
  const money = (n) =>
    '\u2066₪\u00a0' + new Intl.NumberFormat('he-IL', { maximumFractionDigits: 0 }).format(n) + '\u2069';
  let state;
  function defaults() {
    return {
      businessType: 'authorized',
      expenses: 1180,
      taxPercent: 20,
      insurancePercent: Number(byId('insurancePercent').defaultValue),
      vatEligible: true,
      items: [{ amount: 1180, taxRecognition: 100, vatRecognition: 100 }],
      lastSaving: null,
    };
  }
  function scaledItems() {
    const sum = state.items.reduce((s, i) => s + i.amount, 0);
    return state.items.map((i) => ({ ...i, amount: sum ? (i.amount * state.expenses) / sum : 0 }));
  }
  function result() {
    return calculateExpenseSavings({ ...state, items: scaledItems() });
  }
  function readInput(id, max) {
    const el = byId(id),
      n = webinarAmount.read(el);
    const valid = Number.isFinite(n) && n >= 0 && n <= max;
    el.setAttribute('aria-invalid', String(!valid));
    return valid ? n : null;
  }
  function render() {
    const r = result();
    for (const field of ['deductible', 'total', 'tax', 'insurance', 'vat'])
      byId(field).textContent = money(r[field]);
    byId('percent').textContent =
      new Intl.NumberFormat('he-IL', { maximumFractionDigits: 1 }).format(r.savingsPercent) +
      '% מסכום ההוצאות בדוגמה';
    document
      .querySelectorAll('[data-business]')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.business === state.businessType)));
    const list = byId('items');
    list.replaceChildren();
    scaledItems().forEach((item, i) => {
      const li = document.createElement('li'),
        label = document.createElement('span'),
        small = document.createElement('small'),
        value = document.createElement('b');
      label.textContent = 'הוצאה ' + (i + 1);
      small.textContent =
        item.taxRecognition +
        '% הכרה למס · ' +
        (state.businessType === 'exempt' ? 0 : item.vatRecognition) +
        '% מהמע״מ לקיזוז';
      label.append(small);
      value.textContent = money(item.amount);
      value.className = 'number';
      li.append(label, value);
      list.append(li);
    });
    byId('delta').textContent =
      state.lastSaving === null
        ? 'מה יקרה אם נמצא עוד מסמך?'
        : 'ההוצאה שנוספה שינתה את האומדן ב־' + money(state.lastSaving);
    byId('openExpense').disabled = state.expenses >= 100000;
  }
  function inputs() {
    webinarAmount.set(byId('expenses'), state.expenses);
    byId('expenseRange').value = state.expenses;
    byId('taxPercent').value = state.taxPercent;
    byId('insurancePercent').value = state.insurancePercent;
  }
  function updateInput(field, max) {
    const value = readInput(field, max);
    if (value === null) {
      byId('calcError').textContent =
        'הזינו מספר בין 0 ל־' + max.toLocaleString('en-US') + '. התוצאה עדיין מבוססת על הנתון התקין האחרון.';
      return;
    }
    state[field] = value;
    state.lastSaving = null;
    if (field === 'expenses') {
      byId('expenseRange').value = value;
      if (state.items.reduce((s, i) => s + i.amount, 0) === 0 && value > 0)
        state.items = [
          {
            amount: value,
            taxRecognition: 100,
            vatRecognition: state.businessType === 'authorized' ? 100 : 0,
          },
        ];
    }
    byId('calcError').textContent = '';
    render();
  }
  [
    ['expenses', 100000],
    ['taxPercent', 50],
    ['insurancePercent', 18],
  ].forEach(([field, max]) => byId(field).addEventListener('input', () => updateInput(field, max)));
  byId('expenseRange').addEventListener('input', () => {
    webinarAmount.set(byId('expenses'), byId('expenseRange').value);
    updateInput('expenses', 100000);
  });
  document.querySelectorAll('[data-business]').forEach((b) =>
    b.addEventListener('click', () => {
      state.businessType = b.dataset.business;
      state.lastSaving = null;
      render();
    }),
  );
  byId('reset').addEventListener('click', () => {
    state = defaults();
    inputs();
    byId('calcError').textContent = '';
    document.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
    render();
  });
  const dialog = byId('expenseDialog');
  byId('openExpense').addEventListener('click', () => {
    byId('newAmount').max = (100000 - state.expenses).toFixed(2);
    webinarAmount.set(byId('newAmount'), Math.min(1180, 100000 - state.expenses).toFixed(2));
    byId('newTaxRecognition').value = 100;
    byId('newVatRecognition').value = state.businessType === 'authorized' ? 100 : 0;
    byId('newVatRecognition').disabled = state.businessType === 'exempt';
    byId('vatHint').textContent =
      state.businessType === 'exempt'
        ? 'בדוגמת עוסק פטור רכיב קיזוז המע״מ הוא 0.'
        : 'אין מע״מ שניתן לקזז? בחרו 0%. האחוז חל על המע״מ הכלול בסכום.';
    byId('formError').textContent = '';
    dialog.showModal();
    byId('newAmount').focus();
    byId('newAmount').select();
  });
  byId('cancelExpense').addEventListener('click', () => dialog.close());
  byId('expenseForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const amount = webinarAmount.read(byId('newAmount')),
      taxRecognition = byId('newTaxRecognition').valueAsNumber,
      vatRecognition = state.businessType === 'exempt' ? 0 : byId('newVatRecognition').valueAsNumber;
    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      state.expenses + amount > 100000 ||
      ![taxRecognition, vatRecognition].every((n) => Number.isFinite(n) && n >= 0 && n <= 100)
    ) {
      byId('formError').textContent = 'בדקו סכום חיובי ואחוזי הכרה בין 0 ל־100.';
      return;
    }
    const before = result().total;
    state.items = [...scaledItems().filter((i) => i.amount > 0), { amount, taxRecognition, vatRecognition }];
    state.expenses = Math.round((state.expenses + amount) * 100) / 100;
    state.lastSaving = result().total - before;
    inputs();
    render();
    dialog.close();
  });
  state = defaults();
  inputs();
  render();
}
