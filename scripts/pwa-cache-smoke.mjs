import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import sharp from 'sharp';
import manifest from '../src/app/manifest.ts';

const install = manifest();
assert.equal(install.display, 'standalone');
assert.equal(install.prefer_related_applications, false);
for (const size of [192, 512]) {
  const icon = install.icons.find(({ sizes }) => sizes === size + 'x' + size);
  assert.ok(icon, 'The manifest must declare a ' + size + 'px icon');
  const image = await sharp(await readFile(new URL('../public' + icon.src, import.meta.url))).metadata();
  assert.equal(image.width, size);
  assert.equal(image.height, size);
  assert.equal(image.format, 'png');
}

// In-memory worker and network only. No browser profile or application server is opened.
const origin = 'https://assets.example.test';
const key = request => new URL(typeof request === 'string' ? request : request.url, origin).href;
const protectedResponse = () => new Response('signed-in data');
const cachesByName = new Map([
  ['assethalo-v3', new Map([[key('/admin'), protectedResponse()]])],
  ['asset-management-v2', new Map([[key('/api/operations'), protectedResponse()]])],
  ['asset-management-static-v4', new Map([[key('/manifest.webmanifest'), new Response('old manifest')]])],
  ['unrelated-cache', new Map()],
]);
const handlers = new Map();
const fetches = [];
let offline = false;
let claimed = false;
const self = {
  location: { origin },
  addEventListener: (name, handler) => handlers.set(name, handler),
  skipWaiting: async () => {},
  clients: { claim: async () => { claimed = true; } },
};
const caches = {
  keys: async () => [...cachesByName.keys()],
  delete: async name => cachesByName.delete(name),
  open: async name => {
    if (!cachesByName.has(name)) cachesByName.set(name, new Map());
    const entries = cachesByName.get(name);
    return {
      match: async request => entries.get(key(request))?.clone(),
      put: async (request, response) => entries.set(key(request), response),
    };
  },
};
const fetch = async request => {
  fetches.push({ url: request.url, credentials: request.credentials });
  if (offline) throw new TypeError('Offline');
  return new Response(request.url.endsWith('/offline.html') ? 'generic offline page' : 'network response');
};
const worker = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
runInNewContext(worker, { URL, Request, Response, caches, fetch, self });

const handle = (name, detail = {}) => {
  let result;
  const capture = operation => { result = operation; };
  handlers.get(name)?.({ ...detail, waitUntil: capture, respondWith: capture });
  return result;
};
const request = (pathname, mode = 'cors') => {
  const result = new Request(new URL(pathname, origin));
  Object.defineProperty(result, 'mode', { value: mode });
  return result;
};
const open = (pathname, mode) => handle('fetch', { request: request(pathname, mode) });

await handle('install');
await handle('activate');
assert.equal(claimed, true);
assert.deepEqual([...cachesByName.keys()].sort(), ['asset-management-static-v5', 'unrelated-cache']);
assert.equal(open('/manifest.webmanifest'), undefined, 'Let the browser retrieve the current install manifest');
assert.equal(await (await open('/admin', 'navigate')).text(), 'network response');
assert.equal(open('/api/operations?offlineScope=fixture'), undefined);
assert.equal(open('/api/stocktake-photos?stocktakeId=fixture'), undefined);
assert.equal(open('/api/assets'), undefined);
assert.equal(open('/icon-private'), undefined);
assert.equal(open('/_next/static/chunk.js?token=fixture'), undefined);
assert.equal(open('https://other.example.test/_next/static/chunk.js'), undefined);
assert.equal(handle('message', { data: { type: 'CACHE_URLS', urls: ['/admin'] } }), undefined);

await open('/_next/static/chunk.js');
const requestsBeforeCacheHit = fetches.length;
assert.equal(await (await open('/_next/static/chunk.js')).text(), 'network response');
assert.equal(fetches.length, requestsBeforeCacheHit);
assert.equal(fetches.find(entry => entry.url.endsWith('/chunk.js')).credentials, 'omit');
assert.equal(fetches.find(entry => entry.url.endsWith('/offline.html')).credentials, 'omit');
assert.deepEqual([...cachesByName.get('asset-management-static-v5').keys()].sort(), [key('/_next/static/chunk.js'), key('/offline.css'), key('/offline.html')]);

offline = true;
assert.equal(await (await open('/admin', 'navigate')).text(), 'generic offline page');
assert.equal(await (await open('/stocktakes/fixture', 'navigate')).text(), 'generic offline page');
assert.equal(await (await open('/_next/static/chunk.js')).text(), 'network response');
cachesByName.get('asset-management-static-v5').delete(key('/offline.html'));
await handle('install');
assert.equal((await open('/admin', 'navigate')).status, 503);
console.log('Public-only PWA caching, legacy cleanup and generic offline navigation passed.');
