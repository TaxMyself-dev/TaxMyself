import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { campaigns } from '../src/data/watch.mjs';

const origin = 'https://keepintax.co.il';
const slugs = campaigns.map(c => c.slug);
assert.equal(new Set(slugs).size, slugs.length);
assert.ok(slugs.includes(''));
for (const { slug, video, flyer } of campaigns) {
  if (slug) assert.match(slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  const path = slug ? '/watch/' + slug + '/' : '/watch/';
  const html = readFileSync('dist' + path + 'index.html', 'utf8');
  const head = html.split('</head>')[0];
  assert.deepEqual([...head.matchAll(/property="og:image" content="([^"]+)"/g)].map(m => m[1]), [origin + flyer]);
  assert.ok(head.includes('property="og:url" content="' + origin + path + '"'));
  assert.ok(html.match(/<video [^>]+>/)?.[0].includes('src="' + video + '"'));
  assert.doesNotMatch(html, /tinyurl|chatgpt\.site|http-equiv="refresh"|<iframe/i);
  for (const href of ['tel:+972545401296', 'https://wa.me/972552610838', 'https://app.keepintax.co.il/register']) {
    assert.ok(html.includes('href="' + href + '"'));
  }
  for (const media of [video, flyer]) {
    assert.ok(media.startsWith('/media/watch/'));
    assert.ok(readFileSync('dist' + media).equals(readFileSync('public' + media)));
  }
}
console.log('Verified watch pages:', campaigns.length);
