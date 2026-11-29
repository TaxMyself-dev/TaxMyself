'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = readFileSync(require.resolve('./check-agent-image.cjs'), 'utf8');
const dockerfile = readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8');

test('uses a legacy-Docker-compatible final image probe', () => {
  assert.match(dockerfile, /^RUN node scripts\/check-agent-image\.cjs$/m);
  assert.doesNotMatch(dockerfile, /^RUN\s+--network=/m);
});

test('agent build includes the shared Gmail policy at its imported path', () => {
  const stage = dockerfile.split('AS agent-build')[1].split(/^FROM /m)[0];
  const beforeBuild = stage.split('RUN npm run build')[0];
  const toolPath = 'agent/src/agent/tools/documents/analyze-document.ts';
  const tool = readFileSync(path.join(__dirname, '..', toolPath), 'utf8');
  const policyImport = tool.match(/from ["']([^"']*gmail-document-policy)["']/);
  assert.ok(policyImport, 'Document analysis must use the shared Gmail policy');
  const policyPath = path.posix.normalize(
    path.posix.join(path.posix.dirname(toolPath), `${policyImport[1]}.ts`),
  );
  assert.ok(readFileSync(path.join(__dirname, '..', policyPath), 'utf8').length);
  assert.ok(
    beforeBuild.split(/\r?\n/).includes(`COPY ${policyPath} /usr/src/app/${policyPath}`),
    `agent-build must copy ${policyPath} before bundling`,
  );
});

async function check(bundle, env = {}) {
  let result;
  let disposed = false;
  const context = {
    __dirname, console: { log() {}, error() {} },
    process: { env, exitCode: 0 }, setTimeout: () => 1, clearTimeout() {},
    require(name) {
      if (name === 'node:fs') return { existsSync: () => true };
      if (name.includes('agent-bundle-loader')) return {
        loadAgentBundle: async () => {
          result = bundle;
          if (bundle.disposeAppRuntime) bundle = { ...bundle, disposeAppRuntime: async () => { disposed = true; } };
          return bundle;
        },
      };
      return require(name);
    },
  };
  vm.runInNewContext(source, context);
  await new Promise(setImmediate);
  return { code: context.process.exitCode, disposed, result };
}

test('accepts both consumed exports and disposes without a request', async () => {
  const result = await check({ handleAgentHttpRequest() { throw Error('must not handle'); }, disposeAppRuntime() {} });
  assert.equal(result.code, 0);
  assert.equal(result.disposed, true);
});
for (const name of ['handleAgentHttpRequest', 'disposeAppRuntime']) {
  test(`rejects missing ${name}`, async () => {
    const bundle = { handleAgentHttpRequest() {}, disposeAppRuntime() {} };
    delete bundle[name];
    assert.equal((await check(bundle)).code, 1);
  });
}
test('rejects host bundle path override', async () => {
  await assert.rejects(check({}, { AGENT_BUNDLE_PATH: '/host/agent.mjs' }));
});
