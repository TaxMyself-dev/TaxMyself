const root = document.querySelector('.pricing-slide');
// Webinar preview only. Representation is billed separately.
const plans = ['Start', 'Smart', 'Pro'];
const subs = [39, 79, 109];
const line = (n) => '₪ ' + n;
const articles = Array.from(root.querySelectorAll('article'));
articles.forEach((a, k) => {
  const sub = subs[k];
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
    d.querySelector('p').textContent = 'מנוי ⁦' + line(sub) + '⁩ לחודש לפני מע״מ. ייצוג מלא בתשלום נפרד.';
    d.showModal();
  };
});
