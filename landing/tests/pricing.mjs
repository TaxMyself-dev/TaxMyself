// Run after building landing. Compare only the regular plans, never the offer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(file, 'utf8');
const home = read('dist/index.html');
const pricing = home.match(/<section[^>]+id="pricing"[^>]*>[\s\S]*?<\/section>/)[0];
const deck = read('../backend/src/assets/webinars/2026.html');
const regular = deck.match(/<section[^>]*aria-labelledby="pricingTitle"[\s\S]*?<table\b[^>]*>[\s\S]*?<\/table>/)[0];
const clean = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const rows = html => [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map(m =>
  [...m[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)].map(cell => clean(cell[1])));
const actual = rows(pricing);
assert.equal(actual.length, 13);
assert.deepEqual(actual.slice(1), rows(regular).slice(1));
assert.deepEqual(actual[0].slice(1), ['Start', 'Smart', 'Pro']);
const cards = [...pricing.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)].map(m => m[0]);
assert.equal(cards.length, 3);
const prices = [...regular.matchAll(/data-price="(\d+)"/g)].map(m => m[1]);
assert.deepEqual(prices, ['69', '109', '169']);
for (const [index, card] of cards.entries()) {
  assert.ok(card.includes('href="https://app.keepintax.co.il/register"'));
  assert.equal(card.includes('pricing-card--featured'), index === 1);
  assert.ok(clean(card).includes('KeepInTax ' + actual[0][index + 1] + ' ' + prices[index] + ' ₪ לחודש'));
  assert.deepEqual([...card.matchAll(/<dd\b[^>]*>([^<]+)<\/dd>/g)].map(m => m[1]),
    actual.slice(1, 4).map(r => r[index + 1]));
}
assert.match(clean(pricing), /בתשלום נפרד עוסק פטור ₪ 180 לחודש עוסק מורשה ₪ 400 לחודש המחירים לפני מע״מ/);
assert.doesNotMatch(clean(pricing), /וובינר|חודש חינם|הנחה|בקטנה|עצמאי בעצמי|ליווי מלא|\b(49|79|119)\b/);
console.log('3 public plans, 12 comparison rows, 2 fees and 3 registration links verified.');
