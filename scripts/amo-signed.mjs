#!/usr/bin/env node
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Fetches a version of the extension that Mozilla already has, so a release
// that is run again does not upload it a second time (Mozilla refuses a
// version number it has seen). A version still in review is waited for,
// riding out dropped connections.
// Usage: amo-signed.mjs <guid> <version> <out.xpi> [--wait-ms N]
// Needs WEB_EXT_API_KEY and WEB_EXT_API_SECRET (the same keys web-ext uses).
// Exits 0 when the signed file was written, 3 when Mozilla has no such
// version (so it must be uploaded), 1 on any other failure.

import { createHmac, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const API_ORIGIN = 'https://addons.mozilla.org';
const MISSING = 3;
/** Each request's limit: a connection Mozilla accepts but never answers counts as a failed try. */
const REQUEST_TIMEOUT_MS = 60_000;

/** An AMO API token: HS256, the API key as issuer, valid for one minute (AMO allows up to five). */
export function makeJwt(key, secret, nowSeconds, jti = randomUUID()) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ iss: key, jti, iat: nowSeconds, exp: nowSeconds + 60 })}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

class Transient extends Error {}

/** The version as Mozilla has it: {status: 'missing'} or {status: 'signed'|'unreviewed'|'disabled'|…, url}. */
export async function findVersion({ fetch, auth, guid, version }) {
  let url = `${API_ORIGIN}/api/v5/addons/addon/${encodeURIComponent(guid)}/versions/?filter=all_with_unlisted&page_size=50`;
  while (url) {
    if (new URL(url).origin !== API_ORIGIN) throw new Error(`unexpected page address from Mozilla: ${url}`);
    let response;
    try {
      response = await fetch(url, { headers: { Authorization: auth(), Accept: 'application/json' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (e) {
      throw new Transient(`asking Mozilla failed: ${e.message}`);
    }
    if (response.status === 404) return { status: 'missing' };
    if (response.status >= 500) throw new Transient(`Mozilla answered ${response.status}`);
    if (!response.ok) {
      const detail = await response.json().then(JSON.stringify, () => '(no details)');
      throw new Error(`Mozilla answered ${response.status}: ${detail}`);
    }
    let page;
    try {
      page = await response.json();
    } catch (e) {
      throw new Transient(`reading Mozilla's answer failed: ${e.message}`);
    }
    const found = page.results.find((v) => v.version === version);
    if (found) return { status: found.file?.status === 'public' ? 'signed' : String(found.file?.status), url: found.file?.url ?? null };
    url = page.next;
  }
  return { status: 'missing' };
}

/** Tries before giving up when Mozilla has not answered once: it is down, not slow to sign. */
const TRIES_BEFORE_ANY_ANSWER = 4;

async function download({ fetch, auth, url }) {
  const headers = new URL(url).origin === API_ORIGIN ? { Authorization: auth() } : {};
  let response;
  let bytes;
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (response.ok) bytes = new Uint8Array(await response.arrayBuffer()); // a drop mid-file is a failed try too
  } catch (e) {
    throw new Transient(`downloading the signed file failed: ${e.message}`);
  }
  if (response.status >= 500) throw new Transient(`downloading the signed file failed: ${response.status}`);
  if (!response.ok) throw new Error(`downloading the signed file failed: ${response.status}`);
  return bytes;
}

/** Writes the signed file when Mozilla has the version, waiting for its review if needed. Returns 'downloaded' or 'missing'. */
export async function fetchSigned({ fetch, auth, guid, version, write, waitMs = 0, intervalMs = 15_000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, log = () => {} }) {
  const deadline = now() + waitMs;
  let answered = false;
  let tries = 0;
  let lastError = null;
  for (;;) {
    tries += 1;
    try {
      const found = await findVersion({ fetch, auth, guid, version });
      answered = true;
      if (found.status === 'missing') return 'missing';
      if (found.status === 'signed') {
        write(await download({ fetch, auth, url: found.url }));
        return 'downloaded';
      }
      if (found.status === 'disabled') {
        throw new Error(`Mozilla rejected extension ${version} (file status: disabled), and it keeps the number: bump the extension version in extension/manifest.json`);
      }
      log(`extension ${version} is ${found.status} at Mozilla; waiting`);
    } catch (e) {
      if (!(e instanceof Transient)) throw e;
      lastError = e;
      if (!answered && tries >= TRIES_BEFORE_ANY_ANSWER) throw new Error(`${e.message}, ${tries} times`);
      log(`${e.message}; trying again`);
    }
    if (now() >= deadline) {
      throw new Error(`extension ${version} was not signed within ${Math.round(waitMs / 1000)} s${lastError ? ` (last error: ${lastError.message})` : ''}`);
    }
    await sleep(intervalMs);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const waitAt = args.indexOf('--wait-ms');
  const waitMs = waitAt >= 0 ? Number(args.splice(waitAt, 2)[1]) : 0;
  const [guid, version, out] = args;
  const { WEB_EXT_API_KEY: key, WEB_EXT_API_SECRET: secret } = process.env;
  if (!out || !key || !secret || !Number.isFinite(waitMs)) {
    console.error('usage: amo-signed.mjs <guid> <version> <out.xpi> [--wait-ms N], with WEB_EXT_API_KEY and WEB_EXT_API_SECRET set');
    process.exit(2);
  }
  try {
    const result = await fetchSigned({
      fetch: globalThis.fetch, guid, version, waitMs,
      auth: () => `JWT ${makeJwt(key, secret, Math.floor(Date.now() / 1000))}`,
      write: (bytes) => writeFileSync(out, bytes),
      log: (m) => console.log(m),
    });
    console.log(result === 'downloaded' ? `extension ${version}: signed file from Mozilla written to ${out}` : `extension ${version}: Mozilla does not have it`);
    process.exit(result === 'downloaded' ? 0 : MISSING);
  } catch (e) {
    console.error(`::error::${e.message}`);
    process.exit(1);
  }
}
