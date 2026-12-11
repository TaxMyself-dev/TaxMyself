'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = readFileSync(require.resolve('./check-agent-image.cjs'), 'utf8');
const dockerfile = readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8');
const { checkAgentBuildContext } = require('./check-agent-build-context.cjs');

test('preflight follows transitive shared imports and supports copied directories', t => {
  const fs = require('node:fs');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'agent-context-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const folder of ['agent/src', 'agent/backend', 'src/shared']) {
    fs.mkdirSync(path.join(root, folder), { recursive: true });
  }
  fs.writeFileSync(path.join(root, 'agent/src/main.ts'), "import '../../src/shared/policy';");
  fs.writeFileSync(path.join(root, 'src/shared/policy.ts'), "export { value } from './values';");
  fs.writeFileSync(path.join(root, 'src/shared/values.ts'), 'export const value = 1;');
  const prefix = 'FROM base AS agent-build\n';
  const suffix = '\nRUN npm run build\nFROM base AS production\n';
  assert.throws(() => checkAgentBuildContext(root,
    prefix + 'COPY src/shared/policy.ts /usr/src/app/src/shared/policy.ts' + suffix),
  /missing COPY for src\/shared\/values.ts/);
  assert.deepEqual(checkAgentBuildContext(root,
    prefix + 'COPY src/shared /usr/src/app/src/shared' + suffix),
  ['src/shared/policy.ts', 'src/shared/values.ts']);
});

test('all shared agent imports are included in the production build stage', () => {
  assert.ok(checkAgentBuildContext(path.join(__dirname, '..')).includes('src/documents/gmail-document-policy.ts'));
});

test('preflight rejects the original missing policy before any cloud build', () => {
  const broken = dockerfile.replace(/^COPY src\/documents\/gmail-document-policy.ts .*\r?\n/m, '');
  assert.throws(() => checkAgentBuildContext(path.join(__dirname, '..'), broken), /missing COPY for src\/documents\/gmail-document-policy.ts/);
});

test('preflight rejects another missing shared module', () => {
  const broken = dockerfile.replace(/^COPY src\/agent-harness\/agent-model.config.ts .*\r?\n/m, '');
  assert.throws(() => checkAgentBuildContext(path.join(__dirname, '..'), broken), /missing COPY for src\/agent-harness\/agent-model.config.ts/);
});

test('preflight rejects missing transitive performance probe before cloud build', () => {
  const broken = dockerfile.replace(/^COPY src\/shared\/performance-probe.ts .*\r?\n/m, '');
  assert.throws(() => checkAgentBuildContext(path.join(__dirname, '..'), broken), /missing COPY for src\/shared\/performance-probe.ts/);
});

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
