import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const read = (path) => readFileSync(path, 'utf8');
const dist = 'dist';
assert.ok(!existsSync(join(dist, 'webinar')));
assert.ok(/<a[^>]*href="\/calculators\/"[^>]*>מחשבונים<\/a>/.test(read('dist/index.html')));
for (const slug of ['expense', 'national-insurance', 'study-fund', 'pension']) {
  assert.ok(read('dist/calculators/index.html').includes('href="/calculators/' + slug + '/"'));
  assert.ok(existsSync('dist/calculators/' + slug + '/index.html'));
}
for (const file of readdirSync(dist, { recursive: true })) {
  if (/\.(html|js|xml)$/.test(file)) {
    const content = read(join(dist, file));
    // Only the public WhatsApp link is shared with the private presenter deck.
    const checked = /^watch\/(?:[a-z0-9-]+\/)?index\.html$/.test(file.replaceAll('\\', '/'))
      ? content.replace('href="https://wa.me/972552610838"', '')
      : content;
    assert.doesNotMatch(checked, /webinarTitle|thanksTitle|972552610838|כבר מתחילים|\/webinar\/2026/);
  }
}
const html = read('../backend/src/assets/webinars/2026.html');
assert.deepEqual([...html.matchAll(/data-slide="(\d+)"/g)].map(m => Number(m[1])), Array.from({length:18}, (_,i) => i));
assert.doesNotMatch(html, /(?:src|href)="\/(?:_astro|logo)|url\(\/?assets\//);
assert.match(html, /thanksTitle/);
const slides = [...html.matchAll(/<section\b[^>]*data-slide="\d+"[^>]*>/g)];
const titles = slides.map(([tag]) => tag.match(/aria-labelledby="([^"]+)"/)?.[1]);
assert.deepEqual(titles, [
  'webinarTitle', 'tocTitle', 'tipsTitle',
  'niIntroTitle', 'niSalaryTitle', 'niHeading',
  'studyBenefits', 'studyHeading', 'pensionBenefits', 'pensionHeading',
  'expenseBasicsTitle', 'expenseEffectTitle', 'title1',
  'journeyTitle', 'solutionTitle', 'pricingTitle', 'offerTitle', 'thanksTitle',
]);
assert.deepEqual([...html.matchAll(/data-goto="(\d+)"/g)].map(([, index]) => titles[Number(index)]),
  ['tipsTitle', 'expenseBasicsTitle', 'journeyTitle', 'solutionTitle', 'pricingTitle']);
assert.match(html.slice(slides[14].index, slides[15].index), /href="https:\/\/app\.keepintax\.co\.il\/login"/);
assert.match(html.slice(slides[0].index, slides[1].index), /כבר מתחילים\.\.\./);
assert.match(html.slice(slides[16].index, slides[17].index), /href="https:\/\/wa\.me\/972552610838"/);
for (const calculator of [html.slice(slides[12].index, slides[13].index), read('dist/calculators/expense/index.html')]) {
  assert.match(calculator, /לפי הכנסה/);
  assert.match(calculator, /בחירה ידנית/);
  assert.match(calculator, /אומדן להמחשה בלבד ללא התחשבות בנקודות זיכוי/);
}
console.log('Four public calculators and a separate 18-slide private deck verified.');
