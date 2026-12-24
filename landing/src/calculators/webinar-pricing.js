const root = document.querySelector('.pricing-slide');
// Webinar preview only. Representation is billed separately.
const plans = ['Start', 'Smart', 'Pro'];
const subs = [39, 79, 109];
const fees = [180, 400];
const line = (n) => '₪ ' + n;
const select = (n) => root.querySelector('input[name="' + n + '"]:checked');
const articles = Array.from(root.querySelectorAll('article'));
function render() {
  const type = Number(select('type').value) / 2,
    full = select('service').value === '1';
  root.querySelector('#support').hidden = full;
  root.querySelector('#rep').hidden = !full;
  root.querySelectorAll('.vat-row').forEach((e) => (e.hidden = !type || full));
  root.querySelector('#fee').textContent = line(fees[type]);
  root.querySelector('#reports').textContent = type
    ? 'הגשת דוחות מע״מ ודיווחי מקדמות'
    : 'דיווחי מקדמות לפי הצורך';
  articles.forEach((a, k) => {
    const sub = subs[k],
      fee = fees[type];
    const block = a.querySelector('.prices');
    const rows = root.querySelector('table').rows;
    a.querySelector('.limits').innerHTML = [1, 2, 3]
      .map(
        (r) =>
          '<div><dt>' +
          ['', 'עסקים', 'מסמכים<br>להפקה', 'חשבוניות<br>לפענוח'][r] +
          '</dt><dd>' +
          rows[r].cells[k + 1].textContent +
          '</dd></div>',
      )
      .join('');
    block.innerHTML = '<strong dir="ltr">' + line(sub) + '</strong><small>לחודש</small>';
    a.querySelector('button').onclick = () => {
      const d = root.querySelector('dialog');
      d.querySelector('h3').textContent = 'KeepInTax ' + plans[k];
      d.querySelector('p').textContent =
        ['type', 'service'].map((n) => select(n).nextElementSibling.textContent).join(' · ') +
        '\nמנוי KeepInTax ⁦' +
        line(sub) +
        '⁩' +
        (full ? '\nייצוג בתשלום נפרד לרואה החשבון ⁦' + line(fee) + '⁩\nסה״כ ⁦' + line(sub + fee) + '⁩' : '') +
        ' לחודש לפני מע״מ';
      d.showModal();
    };
  });
}
root.addEventListener('change', render);
render();
