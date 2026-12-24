import { NI_2026 } from '../../../frontend/src/app/shared/calculators/national-insurance';
import { annualInsurance } from '../../../frontend/src/app/shared/calculators/annual';
import { webinarAmount } from './amount';
if (document.getElementById('niProfit')) {
  const get = (id) => document.getElementById(id);
  const formatNI = (n) =>
    '\u2066₪\u00a0' + new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2 }).format(n) + '\u2069';
  const profitField = get('niProfit'),
    hoursField = get('niHours'),
    salaryField = get('niSalary');
  const status = get('niStatus');
  let previousStatus;
  function showStatus(qualifies) {
    const changed = previousStatus !== undefined && previousStatus !== qualifies;
    if (!changed && !status.hidden) return;
    status.hidden = false;
    status.dataset.qualified = String(qualifies);
    status.textContent = qualifies ? 'עונה להגדרת עובד עצמאי' : 'לא עונה להגדרת עובד עצמאי';
    previousStatus = qualifies;
    if (changed && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      status.getAnimations().forEach((animation) => animation.cancel());
      status.animate(
        [{ transform: 'scale(.97)' }, { transform: 'scale(1.025)', offset: .42 }, { transform: 'scale(1)' }],
        { duration: 420, easing: 'ease-out' },
      );
    }
  }
  function refreshNI() {
    const p = webinarAmount.read(profitField),
      h = hoursField.valueAsNumber;
    const salary = webinarAmount.read(salaryField);
    const ok =
      salaryField.validity.valid &&
      Number.isFinite(salary) &&
      profitField.validity.valid &&
      hoursField.validity.valid &&
      Number.isFinite(p) &&
      Number.isFinite(h);
    get('niError').hidden = ok;
    const criteria = [
      h >= NI_2026.fullHours,
      p >= 12 * NI_2026.definitionIncome,
      h >= NI_2026.combinedHours && p >= 12 * NI_2026.combinedIncome,
    ];
    Array.from(get('niList').children).forEach((item, i) => item.classList.toggle('met', ok && criteria[i]));
    if (!ok) {
      status.hidden = true;
      get('niTotal').textContent = '—';
      for (const key of ['niCover', 'niBase', 'niRate', 'niDelta']) get(key).textContent = '';
      return;
    }
    const r = annualInsurance(p, salary, h),
      alone = annualInsurance(p, 0, h);
    showStatus(r.qualifies);
    get('niCover').textContent = r.qualifies
      ? ''
      : 'ההכנסה נחשבת להכנסה שלא מעבודה. אין כיסוי כעצמאי לפגיעה בעבודה או לדמי לידה בגין פעילות זו.';
    get('niTotal').textContent = formatNI(r.total);
    const diff = Math.round((r.total - alone.total) * 100) / 100;
    get('niDelta').textContent =
      salary === 0
        ? 'הוסיפו שכר כדי לראות את ההשפעה על התשלום השנתי.'
        : 'לשנה ללא משכורת ' +
          formatNI(alone.total) +
          ' · ' +
          (diff === 0
            ? 'אין שינוי בתשלום'
            : formatNI(Math.abs(diff)) + (diff > 0 ? ' יותר בשנה' : ' פחות בשנה'));
    const message = get('niBase'),
      rates = get('niRate');
    const percent = (n) =>
      new Intl.NumberFormat('he-IL', { style: 'percent', maximumFractionDigits: 2 })
        .format(n)
        .replace(/[\u200e\u200f]/g, '');
    const cents = (n) => Math.round(n * 100);
    const row = (label, base, rate, amount) =>
      '<tr><th scope="row">' +
      label +
      '</th><td>' +
      (base === null ? '—' : formatNI(base)) +
      '</td><td>' +
      (rate === null ? '—' : percent(rate)) +
      '</td><td>' +
      formatNI(amount / 100) +
      '</td></tr>';
    const low = cents(r.lowerBase * r.lowerRate);
    const subtotal = cents(r.lowerBase * r.lowerRate + r.upperBase * r.upperRate);
    let rows = '';
    if (!r.qualifies) rows += row('פטור', Math.min(p, 12 * NI_2026.exemptIncome), 0, 0);
    rows += row('מופחתת', r.lowerBase, r.lowerRate, low);
    rows += row('רגילה', r.upperBase, r.upperRate, subtotal - low);
    if (cents(r.total) > subtotal) rows += row('השלמה למינימום', null, null, cents(r.total) - subtotal);
    rates.innerHTML = rows;
    const info = [];
    if (!r.capRemaining) info.push('השכר הגיע לתקרת החיוב השנתית של \u2066₪\u00a0622,920\u2069.');
    else {
      if (r.minimumSelfApplied) info.push('בסיס המינימום לחיוב הוא \u2066₪\u00a041,304\u2069.');
      else if (r.qualifies)
        info.push('בסיס החיוב אחרי הפחתת 52% מדמי הביטוח הלאומי הוא ' + formatNI(r.base) + '.');
      else
        info.push(
          'פטור על \u2066₪\u00a041,304\u2069 הראשונים.' +
            (r.minimumTopUp > 0 ? ' חל מינימום שנתי של \u2066₪\u00a03,192\u2069.' : ''),
        );
      if (r.capRemaining === r.base) info.push('החיוב מוגבל לתקרה משותפת של \u2066₪\u00a0622,920\u2069.');
      else if (!salary) info.push('השיעור המופחת חל עד \u2066₪\u00a092,436\u2069 מבסיס החיוב.');
      else if (!r.reducedRemaining) info.push('השכר ניצל את כל המדרגה המופחתת.');
      else info.push('אחרי השכר נותרו במדרגה המופחתת ' + formatNI(r.reducedRemaining) + '.');
    }
    message.textContent = info.join('\n');
  }
  for (const field of [profitField, hoursField, salaryField]) field.addEventListener('input', refreshNI);

  refreshNI();
}
