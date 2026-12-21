'use strict';
const { setTimeout: sleep } = require('node:timers/promises');
// Read-only monitoring only. Never wrap AI generation or a mutating request.
async function getWith429Retry(url, init = {}, ports = {}) {
  if (init.method && init.method !== 'GET') throw Error('MONITOR_GET_ONLY');
  const fetch = ports.fetch || globalThis.fetch;
  const wait = ports.sleep || ((ms, signal) => sleep(ms, undefined, { signal }));
  for (let attempt = 0; attempt < 4; attempt++) {
    init.signal?.throwIfAborted();
    const response = await fetch(url, { ...init, method: 'GET' });
    if (response.status !== 429 || attempt === 3) return response;
    const header = response.headers.get('retry-after');
    const seconds = header === null ? NaN : Number(header);
    const date = header === null ? NaN : Date.parse(header);
    const advised = Number.isFinite(seconds) ? seconds * 1000 : date - Date.now();
    // If the server asks for longer than our monitoring budget, let the outer
    // poll decide when to try again; do not retry earlier than requested.
    if (Number.isFinite(advised) && advised > 20000) return response;
    const delay = Number.isFinite(advised) && advised >= 0
      ? advised : 1000 * 2 ** attempt;
    await response.body?.cancel();
    await wait(delay, init.signal);
  }
}
module.exports = { getWith429Retry };
