// Run from landing after npm run build.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = file => readFileSync('dist/' + file, 'utf8');
const base = 'https://keepintax.co.il/';
const urls = new Set([...read('sitemap-0.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]));
const titles = new Set();
const descriptions = new Set();
const paths = ['', 'calculators/', ...['expense', 'national-insurance', 'study-fund', 'pension'].map(slug => 'calculators/' + slug + '/')];

for (const path of paths) {
  const html = read(path + 'index.html');
  const head = html.split('</head>')[0];
  const url = base + path;
  assert.ok(urls.has(url), url);
  const one = pattern => {
    const matches = [...head.matchAll(pattern)];
    assert.equal(matches.length, 1, url + ' ' + pattern);
    return matches[0][1];
  };
  const meta = key => one(new RegExp('<meta (?:property|name)="' + key + '" content="([^"]+)"', 'g'));
  const title = one(/<title>([^<]+)<\/title>/g);
  const description = meta('description');
  titles.add(title);
  descriptions.add(description);
  assert.match(title, /קיפאינטקס/);
  assert.match(title, /KeepInTax/);
  if (path) assert.match(title, /2026/);
  assert.equal(one(/<link rel="canonical" href="([^"]+)"/g), url);
  assert.equal(meta('og:url'), url);
  const image = meta('og:image');
  assert.ok(image.startsWith(base) && existsSync('dist/' + image.slice(base.length)));
  for (const prefix of ['og:', 'twitter:']) {
    assert.equal(meta(prefix + 'title'), title);
    assert.equal(meta(prefix + 'description'), description);
    assert.equal(meta(prefix + 'image'), image);
  }
  if (path) {
    assert.doesNotMatch(head, /"FAQPage"/);
    continue;
  }
  const graph = JSON.parse(one(/<script type="application\/ld\+json">([^<]+)<\/script>/g))['@graph'];
  for (const type of ['WebSite', 'Organization']) {
    const brand = graph.find(item => item['@type'] === type);
    assert.equal(brand.url, base);
    assert.equal(brand.name, 'KeepInTax');
    assert.ok(brand.alternateName.includes('קיפאינטקס'));
  }
  const questions = graph.find(item => item['@type'] === 'FAQPage').mainEntity;
  assert.equal(questions.length, (html.match(/<details\b[^>]*class="faq__item/g) ?? []).length);
  for (const q of questions) {
    assert.ok(html.split('</head>')[1].includes(q.name));
    assert.ok(html.split('</head>')[1].includes(q.acceptedAnswer.text));
  }
}
assert.equal(titles.size, paths.length);
assert.equal(descriptions.size, paths.length);
console.log('Search and sharing metadata verified on ' + paths.length + ' public pages.');
