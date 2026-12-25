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
    assert.doesNotMatch(read(join(dist, file)), /webinarTitle|thanksTitle|\/webinar\/2026/);
  }
}
const html = read('../backend/src/assets/webinars/2026.html');
assert.deepEqual([...html.matchAll(/data-slide="(\d+)"/g)].map(m => Number(m[1])), Array.from({length:18}, (_,i) => i));
assert.doesNotMatch(html, /(?:src|href)="\/(?:_astro|logo)|url\(\/?assets\//);
assert.match(html, /thanksTitle/);
console.log('Four public calculators and a separate 18-slide private deck verified.');
