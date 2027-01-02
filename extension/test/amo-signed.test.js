// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { makeJwt, findVersion, fetchSigned } from '../../scripts/amo-signed.mjs';

const GUID = 'foyer@richplant.github.io';
const API = `https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(GUID)}/versions/`;
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, arrayBuffer: async () => new ArrayBuffer(0) });
const version = (v, status, url = `https://addons.mozilla.org/firefox/downloads/file/1/foyer-${v}.xpi`) => ({ version: v, file: { status, url } });
const noSleep = async () => {};

/** A fake AMO: `pages` is what the versions list answers, one call at a time (the last repeats). */
function amo(answers, { file = new Uint8Array([80, 75]) } = {}) {
  const calls = [];
  let i = 0;
  const fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), auth: opts.headers?.Authorization ?? null });
    if (String(url).includes('/downloads/') || String(url).startsWith('https://cdn.example/')) {
      return { ok: true, status: 200, arrayBuffer: async () => file.buffer };
    }
    const a = answers[Math.min(i, answers.length - 1)];
    i += 1;
    if (a instanceof Error) throw a;
    return typeof a === 'function' ? a(String(url)) : a;
  };
  return { fetch, calls };
}

test('the token is an HS256 JWT with the API key as issuer and at most five minutes of life', () => {
  const token = makeJwt('user:1:2', 'secret', 1_800_000_000, 'abc');
  const [h, p, s] = token.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'HS256', typ: 'JWT' });
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(claims.iss, 'user:1:2');
  assert.equal(claims.jti, 'abc');
  assert.equal(claims.iat, 1_800_000_000);
  assert.ok(claims.exp > claims.iat && claims.exp - claims.iat <= 300);
  assert.equal(s, createHmac('sha256', 'secret').update(`${h}.${p}`).digest('base64url'));
});

test('finds a signed version on a later page of the list, unlisted ones included', async () => {
  const { fetch, calls } = amo([
    json(200, { results: [version('0.2.0', 'public')], next: `${API}?filter=all_with_unlisted&page=2` }),
    json(200, { results: [version('0.3.0', 'public')], next: null }),
  ]);
  const found = await findVersion({ fetch, auth: () => 'JWT t', guid: GUID, version: '0.3.0' });
  assert.equal(found.status, 'signed');
  assert.match(found.url, /foyer-0\.3\.0\.xpi$/);
  assert.match(calls[0].url, /filter=all_with_unlisted/);
  assert.equal(calls[0].auth, 'JWT t');
});

test('a version Mozilla does not have, or an add-on it has never seen, is missing', async () => {
  let { fetch } = amo([json(200, { results: [version('0.2.0', 'public')], next: null })]);
  assert.equal((await findVersion({ fetch, auth: () => 'JWT t', guid: GUID, version: '0.3.0' })).status, 'missing');
  ({ fetch } = amo([json(404, { detail: 'Not found.' })]));
  assert.equal((await findVersion({ fetch, auth: () => 'JWT t', guid: GUID, version: '0.3.0' })).status, 'missing');
});

test('a version still in review is waited for, through dropped connections, then downloaded', async () => {
  const { fetch, calls } = amo([
    json(200, { results: [version('0.3.0', 'unreviewed')], next: null }),
    new TypeError('fetch failed'),
    json(502, {}),
    json(200, { results: [version('0.3.0', 'public')], next: null }),
  ]);
  const written = [];
  const result = await fetchSigned({ fetch, auth: () => 'JWT t', guid: GUID, version: '0.3.0', waitMs: 60_000, intervalMs: 1, sleep: noSleep, now: (() => { let t = 0; return () => (t += 1); })(), write: (bytes) => written.push(bytes) });
  assert.equal(result, 'downloaded');
  assert.equal(written.length, 1);
  assert.deepEqual([...written[0]], [80, 75]);
  assert.equal(calls.at(-1).auth, 'JWT t', 'the download from addons.mozilla.org is authenticated, as unlisted files need');
});

test('a missing version is reported without downloading anything', async () => {
  const { fetch } = amo([json(200, { results: [], next: null })]);
  const written = [];
  assert.equal(await fetchSigned({ fetch, auth: () => 'JWT t', guid: GUID, version: '0.3.0', waitMs: 0, sleep: noSleep, write: (b) => written.push(b) }), 'missing');
  assert.equal(written.length, 0);
});

test('a rejected version fails instead of waiting', async () => {
  const { fetch } = amo([json(200, { results: [version('0.3.0', 'disabled')], next: null })]);
  await assert.rejects(fetchSigned({ fetch, auth: () => 'JWT t', guid: GUID, version: '0.3.0', waitMs: 60_000, sleep: noSleep, write: () => {} }), /rejected|disabled/);
});

test('waiting gives up after the time allowed', async () => {
  const { fetch } = amo([json(200, { results: [version('0.3.0', 'unreviewed')], next: null })]);
  let t = 0;
  await assert.rejects(fetchSigned({ fetch, auth: () => 'JWT t', guid: GUID, version: '0.3.0', waitMs: 10, intervalMs: 5, sleep: async (ms) => { t += ms; }, now: () => t, write: () => {} }), /not signed within/);
});

test('the key is never sent to a download host other than addons.mozilla.org', async () => {
  const { fetch, calls } = amo([json(200, { results: [version('0.3.0', 'public', 'https://cdn.example/foyer.xpi')], next: null })]);
  await fetchSigned({ fetch, auth: () => 'JWT t', guid: GUID, version: '0.3.0', waitMs: 0, sleep: noSleep, write: () => {} });
  assert.equal(calls.at(-1).url, 'https://cdn.example/foyer.xpi');
  assert.equal(calls.at(-1).auth, null);
});

test('a list page pointing away from the API is not followed with the key', async () => {
  const { fetch } = amo([json(200, { results: [], next: 'https://evil.example/versions/?page=2' })]);
  await assert.rejects(findVersion({ fetch, auth: () => 'JWT t', guid: GUID, version: '0.3.0' }), /unexpected/);
});
