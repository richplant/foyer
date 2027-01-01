/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSiteIcons, shrinkImage, MAX_ICON_BYTES, STORED_PX } from '../background/siteicons.js';

function storage() {
  const data = {};
  return { data, local: { get: async (k) => ({ [k]: data[k] }), set: async (o) => { Object.assign(data, o); } } };
}
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
function fakeFetch(map) {
  const calls = [];
  const f = async (url, opts) => {
    calls.push({ url, opts });
    const r = map[url];
    if (!r) throw new Error('network');
    return { ok: r.ok ?? true, headers: { get: (h) => (h.toLowerCase() === 'content-type' ? r.type : null) }, arrayBuffer: async () => r.body.buffer };
  };
  f.calls = calls;
  return f;
}

test('a site icon is fetched without cookies and kept as a data URL', async () => {
  const s = storage();
  const fetch = fakeFetch({ 'https://a.example/favicon.png': { type: 'image/png', body: png } });
  const icons = createSiteIcons({ storage: s }, { fetch, log: () => {} });
  await icons.load();
  assert.equal(await icons.capture('svc1', 'https://a.example/favicon.png'), true);
  assert.equal(fetch.calls[0].opts.credentials, 'omit');
  assert.match(icons.all().svc1, /^data:image\/png;base64,/);
  assert.deepEqual(Object.keys(s.data.siteIcons), ['svc1']);
  // The same address again does nothing.
  assert.equal(await icons.capture('svc1', 'https://a.example/favicon.png'), false);
  assert.equal(fetch.calls.length, 1);
});

test('a data: image is kept as it is', async () => {
  const icons = createSiteIcons({ storage: storage() }, { fetch: fakeFetch({}), log: () => {} });
  await icons.load();
  assert.equal(await icons.capture('svc1', 'data:image/svg+xml;base64,PHN2Zy8+'), true);
  assert.equal(icons.all().svc1, 'data:image/svg+xml;base64,PHN2Zy8+');
});

test('anything that is not a small image is ignored', async () => {
  const big = new Uint8Array(MAX_ICON_BYTES + 1);
  const fetch = fakeFetch({
    'https://a.example/page': { type: 'text/html', body: png },
    'https://a.example/big.png': { type: 'image/png', body: big },
    'https://a.example/404.png': { type: 'image/png', body: png, ok: false },
  });
  const logged = [];
  const icons = createSiteIcons({ storage: storage() }, { fetch, log: (...a) => logged.push(a) });
  await icons.load();
  for (const url of ['https://a.example/page', 'https://a.example/big.png', 'https://a.example/404.png', 'https://a.example/offline.png', 'chrome://branding/icon.png', 'data:text/html,<b>x</b>']) {
    assert.equal(await icons.capture('svc1', url), false, url);
  }
  assert.equal(icons.all().svc1, undefined);
  assert.ok(logged.length >= 1, 'a failed fetch is logged');
});

test('a 429 or 408 is tried again, like a 5xx', async () => {
  let status = 429;
  const calls = [];
  const f = async (url) => { calls.push(url); return { ok: false, status, headers: { get: () => 'text/html' }, arrayBuffer: async () => png.buffer }; };
  const icons = createSiteIcons({ storage: storage() }, { fetch: f, log: () => {} });
  await icons.load();
  const list = [{ href: 'https://a.example/t.png', size: 180 }];
  await icons.captureFromPage('svc1', list, 'a.example');
  status = 408;
  await icons.captureFromPage('svc1', list, 'a.example');
  await icons.captureFromPage('svc1', list, 'a.example');
  assert.equal(calls.length, 3);
});

test('icons of services that no longer exist are dropped, and the cache survives a restart', async () => {
  const s = storage();
  const first = createSiteIcons({ storage: s }, { fetch: fakeFetch({}), log: () => {} });
  await first.load();
  await first.capture('keep', 'data:image/png;base64,AA==');
  await first.capture('gone', 'data:image/png;base64,AQ==');
  assert.equal(await first.prune({ keep: undefined }), true);
  const second = createSiteIcons({ storage: s }, { fetch: fakeFetch({}), log: () => {} });
  await second.load();
  assert.deepEqual(Object.keys(second.all()), ['keep']);
});

test('the largest icon the page offers is taken, and the tab favicon does not replace it', async () => {
  const s = storage();
  const fetch = fakeFetch({
    'https://a.example/touch.png': { type: 'image/png', body: png },
    'https://a.example/favicon.ico': { type: 'image/x-icon', body: png },
  });
  const icons = createSiteIcons({ storage: s }, { fetch, log: () => {} });
  await icons.load();
  const candidates = [{ href: 'https://a.example/small.png', size: 16 }, { href: 'https://a.example/broken.png', size: 512 }, { href: 'https://a.example/touch.png', size: 180 }];
  assert.equal(await icons.captureFromPage('svc1', candidates), true);
  assert.deepEqual(fetch.calls.map((c) => c.url), ['https://a.example/broken.png', 'https://a.example/touch.png'], 'largest first; a failure falls through to the next');
  const kept = icons.all().svc1;
  assert.equal(await icons.capture('svc1', 'https://a.example/favicon.ico'), false, 'a larger page icon stays');
  assert.equal(icons.all().svc1, kept);
  // The same candidates again fetch nothing.
  assert.equal(await icons.captureFromPage('svc1', candidates), false);
  assert.equal(fetch.calls.length, 2);
});

test('a page with only small icons leaves the tab favicon in charge', async () => {
  const fetch = fakeFetch({ 'https://a.example/f16.png': { type: 'image/png', body: png }, 'https://a.example/tab.png': { type: 'image/png', body: png } });
  const icons = createSiteIcons({ storage: storage() }, { fetch, log: () => {} });
  await icons.load();
  assert.equal(await icons.captureFromPage('svc1', [{ href: 'https://a.example/f16.png', size: 16 }]), true);
  assert.equal(await icons.capture('svc1', 'https://a.example/tab.png'), true, 'a small page icon may be replaced');
});

test('bad candidate lists are ignored', async () => {
  const icons = createSiteIcons({ storage: storage() }, { fetch: fakeFetch({}), log: () => {} });
  await icons.load();
  for (const bad of [null, 'x', [{ href: 42 }], [{ href: 'javascript:alert(1)', size: 999 }]]) assert.equal(await icons.captureFromPage('svc1', bad), false);
});

test('an icon from another site replaces the kept one, whatever its size; prune drops icons whose site changed', async () => {
  const fetch = fakeFetch({ 'https://idp.example/touch.png': { type: 'image/png', body: png }, 'https://app.example/f.png': { type: 'image/png', body: png }, 'https://learned.example/f.png': { type: 'image/png', body: png } });
  const icons = createSiteIcons({ storage: storage() }, { fetch, log: () => {} });
  await icons.load();
  await icons.captureFromPage('svc1', [{ href: 'https://idp.example/touch.png', size: 180 }], 'idp.example', 'app.example');
  assert.equal(await icons.capture('svc1', 'https://app.example/f.png', 'app.example', 'app.example'), true, 'a page on another site replaces it');
  assert.equal(await icons.prune({ svc1: 'app.example' }), false);
  await icons.capture('svc2', 'https://learned.example/f.png', 'learned.example', 'app.example');
  assert.equal(await icons.prune({ svc1: 'app.example', svc2: 'app.example' }), false, 'an icon from the site the service settled on stays');
  assert.equal(await icons.prune({ svc1: 'elsewhere.example', svc2: 'app.example' }), true, 'the service\'s address moved to another site');
  assert.deepEqual(Object.keys(icons.all()), ['svc2']);
});

test('a candidate list where every fetch failed is tried again next time', async () => {
  let up = false;
  const f = async (url) => { if (!up) throw new Error('offline'); return { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => png.buffer }; };
  const icons = createSiteIcons({ storage: storage() }, { fetch: f, log: () => {} });
  await icons.load();
  const list = [{ href: 'https://a.example/t.png', size: 180 }];
  assert.equal(await icons.captureFromPage('svc1', list, 'a.example'), false);
  up = true;
  assert.equal(await icons.captureFromPage('svc1', list, 'a.example'), true);
});

test('a new icon of the same size at a new address replaces the kept one', async () => {
  const fetch = fakeFetch({ 'https://a.example/old.png': { type: 'image/png', body: png }, 'https://a.example/new.png': { type: 'image/png', body: png } });
  const icons = createSiteIcons({ storage: storage() }, { fetch, log: () => {} });
  await icons.load();
  await icons.captureFromPage('svc1', [{ href: 'https://a.example/old.png', size: 180 }], 'a.example');
  assert.equal(await icons.captureFromPage('svc1', [{ href: 'https://a.example/new.png', size: 180 }], 'a.example'), true);
});

test('icons are shrunk before they are kept', async () => {
  const fetch = fakeFetch({ 'https://a.example/t.png': { type: 'image/png', body: png } });
  const shrunk = [];
  const shrink = async (dataUrl) => { shrunk.push(dataUrl); return 'data:image/png;base64,c21hbGw='; };
  const icons = createSiteIcons({ storage: storage() }, { fetch, shrink, log: () => {} });
  await icons.load();
  await icons.captureFromPage('svc1', [{ href: 'https://a.example/t.png', size: 180 }], 'a.example');
  assert.equal(shrunk.length, 1);
  assert.equal(icons.all().svc1, 'data:image/png;base64,c21hbGw=');
});

test('a list whose icons are missing or not images is settled; only network errors and 5xx are retried', async () => {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    if (url.endsWith('404.png')) return { ok: false, status: 404, headers: { get: () => 'text/html' }, arrayBuffer: async () => png.buffer };
    if (url.endsWith('503.png')) return { ok: false, status: 503, headers: { get: () => 'text/html' }, arrayBuffer: async () => png.buffer };
    return { ok: true, status: 200, headers: { get: () => 'text/html' }, arrayBuffer: async () => png.buffer };
  };
  const icons = createSiteIcons({ storage: storage() }, { fetch: f, log: () => {} });
  await icons.load();
  const lasting = [{ href: 'https://a.example/404.png', size: 180 }, { href: 'https://a.example/page.png', size: 32 }];
  await icons.captureFromPage('svc1', lasting, 'a.example');
  await icons.captureFromPage('svc1', lasting, 'a.example');
  assert.equal(calls.length, 2, 'not fetched again');
  const passing = [{ href: 'https://a.example/503.png', size: 180 }];
  await icons.captureFromPage('svc2', passing, 'a.example');
  await icons.captureFromPage('svc2', passing, 'a.example');
  assert.equal(calls.length, 4, 'a 5xx is tried again');
});

function withCanvas(width, height, { fail = false } = {}) {
  const saved = { OffscreenCanvas: globalThis.OffscreenCanvas, createImageBitmap: globalThis.createImageBitmap, fetch: globalThis.fetch };
  const drawn = [];
  globalThis.fetch = async () => ({ blob: async () => 'blob' });
  globalThis.createImageBitmap = async () => { if (fail) throw new Error('cannot decode'); return { width, height }; };
  globalThis.OffscreenCanvas = class {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() { return { drawImage: (_, x, y, w, h) => drawn.push([w, h]) }; }
    async convertToBlob() { return { arrayBuffer: async () => new Uint8Array([7, 7]).buffer }; }
  };
  return { drawn, restore: () => Object.assign(globalThis, saved) };
}

test('shrinkImage scales a large icon to fit the stored size, keeping its shape', async () => {
  const c = withCanvas(360, 180);
  try {
    assert.equal(await shrinkImage('data:image/png;base64,AA=='), 'data:image/png;base64,Bwc=');
    assert.deepEqual(c.drawn, [[STORED_PX, STORED_PX / 2]]);
  } finally { c.restore(); }
});

test('shrinkImage keeps a small icon, and one it cannot decode, as it is', async () => {
  const small = withCanvas(64, 64);
  try { assert.equal(await shrinkImage('data:image/png;base64,AA=='), 'data:image/png;base64,AA=='); } finally { small.restore(); }
  const broken = withCanvas(0, 0, { fail: true });
  const logged = [];
  try { assert.equal(await shrinkImage('data:image/svg+xml;base64,AA==', (...a) => logged.push(a)), 'data:image/svg+xml;base64,AA=='); } finally { broken.restore(); }
  assert.equal(logged.length, 1, 'a failure is logged');
});

test('an icon from the service\'s configured site is not replaced by one from another site', async () => {
  const fetch = fakeFetch({ 'https://app.example/f.png': { type: 'image/png', body: png }, 'https://other.example/t.png': { type: 'image/png', body: png } });
  const icons = createSiteIcons({ storage: storage() }, { fetch, log: () => {} });
  await icons.load();
  await icons.capture('svc1', 'https://app.example/f.png', 'app.example', 'app.example');
  assert.equal(await icons.captureFromPage('svc1', [{ href: 'https://other.example/t.png', size: 180 }], 'other.example', 'app.example'), false);
  assert.equal(await icons.capture('svc1', 'https://other.example/t.png', 'other.example', 'app.example'), false);
  assert.equal(fetch.calls.length, 1, 'not even fetched');
});
