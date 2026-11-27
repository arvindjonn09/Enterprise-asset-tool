const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const context = vm.createContext({ URL, Request, process: { env: { NODE_ENV: 'production', ASSETS_HTTP_ORIGINS: 'http://10.0.0.15:3210,http://127.0.0.1:3210' } } });
vm.runInContext(stripTypeScriptTypes(fs.readFileSync(require('node:path').join(__dirname, '../src/lib/http/http-deployment.ts'), 'utf8').replace(/export /g, '')), context);
function secure(url, headers = {}) {
  context.request = new Request(url, { headers });
  return vm.runInContext('useSecureCookies(request)', context);
}
assert.equal(secure('http://10.0.0.15:3210/login'), false);
assert.equal(secure('http://127.0.0.1:3210/login'), false);
assert.equal(secure('https://10.0.0.15:3210/login'), true);
assert.equal(secure('http://10.0.0.15:3210/login', { 'x-forwarded-proto': 'https' }), true);
assert.equal(secure('http://10.0.0.16:3210/login'), true);
assert.equal(secure('http://10.0.0.15:8080/login'), true);
assert.equal(secure('http://example.com/login'), true);
context.process.env.ASSETS_HTTP_ORIGINS = 'http://example.com';
assert.equal(secure('http://example.com/login'), true);
context.process.env.ASSETS_HTTP_ORIGINS = '';
assert.equal(secure('http://10.0.0.15:3210/login'), true);
console.log('Private HTTP allowlist, HTTPS, port/host isolation, and secure defaults passed.');
