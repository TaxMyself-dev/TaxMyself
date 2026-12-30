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
  assert.equal(video,'/watch/expenses/video.mp4');
  assert.equal(flyer,'/watch/expenses/flyer.png');
  for (const media of ['/media/watch/expenses-v13.mp4','/media/watch/expenses-v5.png']) {
    assert.ok(media.startsWith('/media/watch/'));
    assert.ok(readFileSync('dist' + media).equals(readFileSync('public' + media)));
  }
}
console.log('Verified watch pages:', campaigns.length);

// An unfurl or a pause/resume cycle must never add a second view.
const { runInNewContext } = await import('node:vm');
const { randomUUID } = await import('node:crypto');
const hosting = JSON.parse(readFileSync('../firebase.json','utf8')).hosting;
const landing = hosting.find(site => site.target === 'landing');
assert.ok(landing.rewrites.some(rule=>rule.source==='/watch/**' && rule.run?.serviceId && rule.run.region));
assert.ok(!hosting.find(site=>site.target==='app').rewrites.some(rule=>rule.source==='/watch/**'));
const root = readFileSync('dist/watch/index.html','utf8');
assert.match(root,/data-campaign="expenses"/);
assert.match(root,/src="\/media\/watch\/plays.js"/);
const player = Object.assign(new EventTarget(),{dataset:{campaign:'expenses'}});
const calls = [];
runInNewContext(readFileSync('dist/media/watch/plays.js','utf8'),{
  document:{querySelector:()=>player}, crypto:{randomUUID},
  fetch:async (url,init)=>{calls.push([url,init]);return {status:204}}
});
player.dispatchEvent(new Event('loadedmetadata'));
assert.equal(calls.length,0);
for(const event of ['playing','pause','playing']) player.dispatchEvent(new Event(event));
assert.equal(calls.length,1);
assert.equal(calls[0][0],'/watch/expenses/plays');
assert.equal(calls[0][1].method,'POST');
assert.match(JSON.parse(calls[0][1].body).play,/^[a-f0-9]{32}$/);
console.log('Hosting routing and playback counting verified.');
