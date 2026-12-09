'use strict';
// Offline process-boundary regressions. No credentials, DB, AI or external HTTP.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
function loadTransport() {
  if (process.env.QA_TASK_TRANSPORT_MODULE) return require(process.env.QA_TASK_TRANSPORT_MODULE).GoogleHttpTaskTransport;
  const filename = path.join(root, 'src/cloud-tasks/google-task-transport.ts');
  const ts = require('typescript'), Module = require('node:module');
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
  const mod = new Module(filename, module); mod.filename = filename; mod.paths = Module._nodeModulePaths(path.dirname(filename));
  mod._compile(compiled.outputText, filename); return mod.exports.GoogleHttpTaskTransport;
}
async function child(mode) {
  const http = require('node:http'), https = require('node:https');
  const deny = () => { throw Error('EXTERNAL_NETWORK_FORBIDDEN'); };
  // SDK auth is replaced below; forbid all HTTP except the explicit loopback adapter.
  const originalRequest = http.request;
  http.request = (url, ...args) => { if (new URL(typeof url === 'string' ? url : url.href).hostname !== '127.0.0.1') return deny(); return originalRequest(url, ...args); };
  https.request = deny; globalThis.fetch = deny;
  const {google} = require('googleapis');
  const {pathToFileURL} = require('node:url');
  const vendor = await import(pathToFileURL(require.resolve('node-fetch', {paths:[path.dirname(require.resolve('googleapis-common'))]})).href);
  const abort = new AbortController(); let wire = 0, fetchCalls = 0, payload;
  const task = {name:'projects/qa/locations/qa/queues/qa/tasks/fixture',httpRequest:{body:'fixture'}};
  const server = http.createServer(async(req,res) => {
    wire++; const chunks=[]; for await(const chunk of req) chunks.push(chunk);
    payload=JSON.parse(Buffer.concat(chunks).toString());
    assert.deepEqual(payload,{task}); assert.match(req.headers['content-type'],/^application\/json/);
    if(mode==='during_wire'){abort.abort();return;}
    res.writeHead(mode==='http409'?409:200,{'Content-Type':'application/json'});
    res.end(JSON.stringify(mode==='http409'?{error:{status:'ALREADY_EXISTS'}}:{name:task.name}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const client=new google.auth.OAuth2();
  client.getRequestMetadataAsync=async()=>{if(mode==='late_token')abort.abort();return{headers:new Headers()};};
  client.transporter.defaults.fetchImplementation=async(_url,options)=>{
    fetchCalls++;if(mode==='lazy_fetch')abort.abort();
    return vendor.default('http://127.0.0.1:'+server.address().port,options);
  };
  const FakeAuth=class{async getClient(){if(mode==='before_client')abort.abort();return client;}};
  google.auth.GoogleAuth=FakeAuth;assert.equal(google.auth.GoogleAuth,FakeAuth);
  let error,success=false;
  try{await new (loadTransport())().create('projects/qa/locations/qa/queues/qa',task,{signal:abort.signal,timeoutMs:500});success=true;}
  catch(e){error=e;}
  finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  await new Promise(resolve=>setTimeout(resolve,30));
  if(mode==='success'){assert(success);assert.equal(wire,1);assert.deepEqual(payload,{task});}
  else{assert(!success);assert(error);}
  if(['before_client','late_token'].includes(mode)){assert.equal(wire,0);assert.equal(fetchCalls,0);assert.equal(error.message,'TASK_ENQUEUE_ABORTED');}
  if(mode==='lazy_fetch'){assert.equal(wire,0);assert.equal(fetchCalls,1);}
  if(mode==='during_wire'){assert.equal(wire,1);assert.equal(fetchCalls,1);}
  if(mode==='http409'){assert.equal(error.response.status,409);assert.equal(wire,1);assert.equal(fetchCalls,1);}
  console.log(JSON.stringify({mode,processSurvived:true,wire,fetchCalls,success,rejected:!!error}));
}
if(process.argv[2]==='--case')child(process.argv[3]).catch(error=>{console.error(error);process.exitCode=1;});
else{
  const test=require('node:test');
  for(const mode of ['before_client','late_token','lazy_fetch','during_wire','success','http409'])test('Google task process survives '+mode,()=>{
    const r=spawnSync(process.execPath,[__filename,'--case',mode],{encoding:'utf8',windowsHide:true,timeout:45000,env:process.env});
    assert.equal(r.status,0,JSON.stringify({mode,status:r.status,signal:r.signal,error:r.error?.code,stdout:r.stdout,stderr:r.stderr}));
    assert.match(r.stdout,/"processSurvived":true/);
  });
}
