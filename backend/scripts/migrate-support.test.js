const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertDevelopmentTarget } = require('./migrate-support');
test('requires explicit apply flag and exact dev database', () => {
  assert.doesNotThrow(() => assertDevelopmentTarget({ DB_DATABASE: 'keepintax-dev' }, ['--apply-dev']));
  for (const name of ['keepintax-prod', 'keepintax_prodcopy', 'keepintax-dev-copy', '', undefined]) {
    assert.throws(() => assertDevelopmentTarget({ DB_DATABASE: name }, ['--apply-dev']));
  }
  assert.throws(() => assertDevelopmentTarget({ DB_DATABASE: 'keepintax-dev' }, []));
  assert.throws(() => assertDevelopmentTarget({ DB_DATABASE: 'keepintax-dev', NODE_ENV: 'production' }, ['--apply-dev']));
});
