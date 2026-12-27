const root = document.querySelector('.pricing-slide');
// Webinar preview only. Representation is billed separately.
const line = (n) => '₪ ' + n;
const articles = Array.from(root.querySelectorAll('article'));
articles.forEach((a, k) => {
  const sub = a.dataset.price;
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
    d.querySelector('h3').textContent = a.querySelector('h3').textContent;
    d.querySelector('p').textContent = 'מנוי ⁦' + line(sub) + '⁩ לחודש לפני מע״מ. ייצוג מלא בתשלום נפרד.';
    d.showModal();
  };
});

// Reuse the rendered quotas and features from the corresponding regular plan.
document.querySelectorAll('.webinar-offer [data-plan]').forEach((offer) => {
  const card = articles.find((article) => article.classList.contains(offer.dataset.plan));
  if (!card) return;
  card.querySelectorAll('.limits, .highlights').forEach((list) => offer.append(list.cloneNode(true)));
});
