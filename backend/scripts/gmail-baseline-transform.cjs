// Test only. Use the historical scanner with the current synthetic fixture.
// Force --no-cache when selecting this transformer.
const { execFileSync } = require('node:child_process');
const { relative, resolve } = require('node:path');
const ts = require('ts-jest').default.createTransformer({ isolatedModules: true });
const root = resolve(__dirname, '..');
const baseline = 'ebb79640e9b911ea7dedbfa132b71e42982eddda';
const before = new Set([
  'email-intake/email-intake-runs.service.ts',
  'email-intake/email-intake.storage.ts',
  'email-intake/email-intake.store.ts',
  'email-intake/email-processing-wake.ts',
  'integrations/providers/composio-gmail.provider.ts',
  'integrations/providers/email-provider.error.ts',
  'integrations/providers/email-provider.ts',
  'integrations/providers/gmail-message-batch.ts',
  'integrations/services/composio-client.service.ts',
  'integrations/services/gmail-reader.service.ts',
]);
module.exports = {
  process(source, filename, options) {
    const path = relative(resolve(root, 'src'), filename).replaceAll('\\', '/');
    if (before.has(path)) {
      source = execFileSync('git', ['show', baseline + ':backend/src/' + path],
        { cwd: root, encoding: 'utf8' });
    }
    return ts.process(source, filename, options);
  },
};
