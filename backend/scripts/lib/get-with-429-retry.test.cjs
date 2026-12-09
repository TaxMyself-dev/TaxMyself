'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const http = require('node:http');
const { getWith429Retry } = require('./get-with-429-retry.cjs');
test('recovers from two actual upstream HTTP 429 responses', async () => {
  let calls = 0; const delays = [];
  const server = http.createServer((req,res) => {
    calls++; assert.equal(req.method, 'GET');
    res.writeHead(calls < 3 ? 429 : 200, {'retry-after':'0'}); res.end(calls < 3 ? 'busy' : 'ready');
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  try {
    const response = await getWith429Retry('http://127.0.0.1:'+server.address().port, {}, {sleep:async ms => delays.push(ms)});
    assert.equal(await response.text(),'ready'); assert.equal(calls,3); assert.deepEqual(delays,[0,0]);
  } finally { await new Promise(resolve=>server.close(resolve)); }
});
test('bounds persistent 429s and releases discarded bodies', async () => {
  let calls=0,cancelled=0; const delays=[];
  const response=()=>({status:429,headers:new Headers({'retry-after':'2'}),body:{cancel:async()=>cancelled++}});
  const result=await getWith429Retry('https://offline.invalid',{}, {fetch:async()=>{calls++;return response();},sleep:async ms=>delays.push(ms)});
  assert.equal(result.status,429); assert.equal(calls,4); assert.equal(cancelled,3); assert.deepEqual(delays,[2000,2000,2000]);
});
test('does not replay non-429, network failures or POST, and honors cancellation', async () => {
  let calls=0; const fetch=async()=>{calls++;return new Response('',{status:503});};
  assert.equal((await getWith429Retry('https://offline.invalid',{}, {fetch})).status,503); assert.equal(calls,1);
  await assert.rejects(getWith429Retry('https://offline.invalid',{method:'POST'},{fetch}),/MONITOR_GET_ONLY/); assert.equal(calls,1);
  await assert.rejects(getWith429Retry('https://offline.invalid',{}, {fetch:async()=>{throw Error('network');}}),/network/);
  const controller=new AbortController();controller.abort();
  await assert.rejects(getWith429Retry('https://offline.invalid',{signal:controller.signal},{fetch}),{name:'AbortError'});assert.equal(calls,1);
});
test('backs off without a valid Retry-After and stops on abort during waiting',async()=>{
  const delays=[];let calls=0;const controller=new AbortController();
  const response=()=>new Response('',{status:429});
  await assert.rejects(getWith429Retry('https://offline.invalid',{signal:controller.signal},{fetch:async()=>{calls++;return response();},sleep:async ms=>{delays.push(ms);controller.abort();}}),{name:'AbortError'});
  assert.equal(calls,1);assert.deepEqual(delays,[1000]);
});
test('repair retry policy is bounded and does not change task dispatch capacity',()=>{
  assert.deepEqual(require('../document-ai-repair-retry.json'),{retryCount:3,maxRetryDuration:'45s',minBackoffDuration:'5s',maxBackoffDuration:'20s',maxDoublings:2});
});

test('does not retry earlier than a long Retry-After',async()=>{let calls=0;const response=new Response('',{status:429,headers:{'retry-after':'999'}});assert.equal(await getWith429Retry('https://offline.invalid',{}, {fetch:async()=>{calls++;return response;},sleep:async()=>{throw Error('unexpected wait');}}),response);assert.equal(calls,1);});
