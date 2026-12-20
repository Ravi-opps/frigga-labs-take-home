const test = require('node:test');
const assert = require('node:assert/strict');
const { runtime, validate } = require('./sandbox');
const { permitted } = require('./registry');

test('production refuses missing or ordinary Docker runtimes', () => {
  for (const WORKSPACE_RUNTIME of [undefined, '', 'runc', 'custom']) {
    assert.throws(() => runtime({ NODE_ENV: 'production', WORKSPACE_RUNTIME }));
  }
  assert.equal(runtime({ NODE_ENV: 'production', WORKSPACE_RUNTIME: 'runsc' }), 'runsc');
});
test('broker restricts paths to package metadata and tarballs', () => {
  for (const path of ['/is-number', '/@types%2fnode', '/@types/node/-/node-24.0.0.tgz']) {
    assert.ok(permitted(path));
  }
  for (const path of ['//example.com', 'https://example.com', '/-/whoami', '/foo?x', '/foo/../../bar',
    '/%2f', '/foo/-/../admin', '/foo#x', '/foo\n']) assert.ok(!permitted(path));
});
test('excluded and ambiguous workspace paths are rejected', () => {
  for (const path of ['.env', 'dir/.npmrc', '.git/config', 'lib/node_modules/a', '../secret', '/abs']) {
    assert.throws(() => validate(path));
  }
});
