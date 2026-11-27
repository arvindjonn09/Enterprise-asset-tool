const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateServer, sameOrigin, rendererOptions } = require('./policy.cjs');

test('server configuration rejects unsafe schemes and embedded credentials', () => {
  for (const url of ['http://example.com', 'file:///C:/secret', 'javascript:alert(1)', 'https://user:password@example.com', 'https://example.com/path', 'https://example.com?token=secret', 'https://example.com/#secret']) {
    assert.throws(() => validateServer(url));
  }
  assert.equal(validateServer('https://assets.example.com/'), 'https://assets.example.com');
});
test('navigation compares parsed origins, including scheme and port', () => {
  const origin = 'https://assets.example.com';
  assert.equal(sameOrigin(origin + '/assets', origin), true);
  for (const url of ['https://assets.example.com.evil.test', 'https://assets.example.com@evil.test', 'http://assets.example.com', 'https://assets.example.com:8443', 'file:///C:/secret', 'invalid']) {
    assert.equal(sameOrigin(url, origin), false);
  }
});
test('remote renderer has no native bridge and uses the sandbox', () => {
  const settings = rendererOptions();
  assert.equal(settings.sandbox, true);
  assert.equal(settings.contextIsolation, true);
  assert.equal(settings.webSecurity, true);
  assert.equal(settings.nodeIntegration, false);
  assert.equal(settings.devTools, false);
  assert.equal(settings.webviewTag, false);
  assert.equal(settings.preload, undefined);
});
