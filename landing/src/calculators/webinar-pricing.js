const root = document.querySelector('.pricing-slide');
// Preview only. Fixed representation fees are illustrative pending confirmation.
const plans = ['Start', 'Smart', 'Pro'];
const subs = [
  [29, 69, 99],
  [29, 159, 199],
];
const fees = [160, 290];
const line = (n) => '₪ ' + n;
const price = (n) => '<bdi dir="ltr">' + line(n) + '</bdi>';
const select = (n) => root.querySelector('input[name="' + n + '"]:checked');
const articles = Array.from(root.querySelectorAll('article'));
function render() {
  const type = Number(select('type').value) / 2,
    full = select('service').value === '1';
  root.querySelector('#support').hidden = full;
  root.querySelector('#rep').hidden = !full;
  root.querySelector('#draft').hidden = !full;
  root.querySelectorAll('.vat-row').forEach((e) => (e.hidden = !type || full));
  root.querySelector('#fee').textContent = line(fees[type]);
  root.querySelector('#reports').textContent = type
    ? 'הגשת דוחות מע״מ ודיווחי מקדמות'
    : 'דיווחי מקדמות לפי הצורך';
  articles.forEach((a, k) => {
    const sub = subs[type][k],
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
    block.innerHTML =
      '<strong dir="ltr">' +
      line(full ? sub + fee : sub) +
      '</strong><small>לחודש</small>' +
      (full ? '<p>מנוי ' + price(sub) + ' + ייצוג ' + price(fee) + '</p>' : '');
    a.querySelector('button').onclick = () => {
      const d = root.querySelector('dialog');
      d.querySelector('h3').textContent = 'KeepInTax ' + plans[k];
      d.querySelector('p').textContent =
        ['type', 'service'].map((n) => select(n).nextElementSibling.textContent).join(' · ') +
        '\nמנוי KeepInTax ⁦' +
        line(sub) +
        '⁩' +
        (full ? '\nשכר רואה חשבון משוער ⁦' + line(fee) + '⁩\nסה״כ ⁦' + line(sub + fee) + '⁩' : '') +
        ' לחודש לפני מע״מ';
      d.showModal();
    };
  });
}
root.addEventListener('change', render);
render();
