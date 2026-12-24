const byId = (id) => document.getElementById(id);
const labels = [
  'פתיחה',
  'תוכן הוובינר',
  'מה זו הוצאה מוכרת?',
  'עוסק פטור מול מורשה',
  'מחשבון הוצאה מוכרת',
  'מה קורה להוצאה בדרך לדוח?',
  'איך KeepInTax עוזרת לאתר מה חסר?',
  'חבילות ומחירים',
  'הטבת סוף השנה',
  'טיפים לסוף השנה',
  'ביטוח לאומי לפי רווח חודשי',
  'שכירים וגם עצמאים',
  'מחשבון ביטוח לאומי',
  'קרן השתלמות',
  'קרן פנסיה',
  'איך אתם עובדים היום?',
  'דוגמת המסמך שנשכח',
  'בדיקת חיובים',
  'סגירת שנה',
  'סיום',
];
let index = 0;
document
  .querySelectorAll('[data-goto]')
  .forEach((b) => b.addEventListener('click', () => go(Number(b.dataset.goto))));
const progress = document.querySelector('.progress');
labels.forEach((label, i) => {
  const b = document.createElement('button');
  b.textContent = i + 1;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', () => go(i));
  progress.append(b);
});
function go(next) {
  index = Math.min(labels.length - 1, Math.max(0, next));
  document.querySelectorAll('[data-slide]').forEach((el) => (el.hidden = Number(el.dataset.slide) !== index));
  byId('previous').disabled = index === 0;
  byId('next').disabled = index === labels.length - 1;
  byId('slideLabel').textContent = labels[index];
  progress.querySelectorAll('button').forEach((b, i) => {
    if (i === index) b.setAttribute('aria-current', 'step');
    else b.removeAttribute('aria-current');
  });
  window.scrollTo({ top: 0, behavior: 'instant' });
}
byId('previous').addEventListener('click', () => go(index - 1));
byId('next').addEventListener('click', () => go(index + 1));
async function full() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    byId('fullscreen').textContent = 'אפשר להשתמש ב־F11';
  }
}
byId('fullscreen').addEventListener('click', full);
document.addEventListener(
  'fullscreenchange',
  () => (byId('fullscreen').textContent = document.fullscreenElement ? 'יציאה ממסך מלא' : 'מסך מלא'),
);
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.target.closest('input,select,textarea,summary')) return;
  if (e.key === 'ArrowLeft' || e.key === 'PageDown') {
    e.preventDefault();
    go(index + 1);
  }
  if (e.key === 'ArrowRight' || e.key === 'PageUp') {
    e.preventDefault();
    go(index - 1);
  }
});
byId('revealDocument').addEventListener('click', () => {
  byId('documentDetails').hidden = false;
  byId('revealDocument').hidden = true;
  byId('revealDocument').setAttribute('aria-expanded', 'true');
  byId('storyStatus').textContent = 'נמצא מסמך — עכשיו בודקים התאמה';
  byId('storyStatus').classList.add('found');
  document.querySelector('.mail-story').classList.add('is-found');
});
go(0);
