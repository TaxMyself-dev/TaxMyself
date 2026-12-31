import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
// The API now renders both the root and named pages, including sharing metadata.
// Static files take precedence over Firebase rewrites, so a stale index breaks edits.
assert.ok(!existsSync('dist/watch/index.html'));
for (const file of ['expenses-v13.mp4','expenses-v5.png','player.css','plays.js']) {
  const media='/media/watch/'+file;
  assert.ok(readFileSync('dist'+media).equals(readFileSync('public'+media)));
}
// An unfurl or a pause/resume cycle must never add a second view.
const { runInNewContext } = await import('node:vm');
const { randomUUID } = await import('node:crypto');
const hosting = JSON.parse(readFileSync('../firebase.json','utf8')).hosting;
const landing = hosting.find(site => site.target === 'landing');
assert.ok(landing.rewrites.some(rule=>rule.source==='/watch/**' && rule.run?.serviceId && rule.run.region));
assert.ok(!hosting.find(site=>site.target==='app').rewrites.some(rule=>rule.source==='/watch/**'));
assert.deepEqual(landing.rewrites.find(rule=>rule.source==='/watch')?.run,
  landing.rewrites.find(rule=>rule.source==='/watch/**').run);
assert.ok(!hosting.find(site=>site.target==='app').rewrites.some(rule=>rule.source==='/watch'));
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
