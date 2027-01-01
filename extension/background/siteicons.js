/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Site icons: each service's own favicon, taken from its tab once the page
 * has loaded and cached on this device (storage.local, never synced), so the
 * sidebar can show it without bundling anyone's logo. A custom icon still wins.
 */

export const MAX_ICON_BYTES = 128 * 1024;
/** A page icon at least this large is kept over the tab's (usually 16–32 px) favicon. */
const SHARP = 48;
const KEY = 'siteIcons';

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * @param browser  needs storage.local
 * @param opts.fetch  fetch(url, init); called without credentials
 */
export function createSiteIcons(browser, { fetch = globalThis.fetch, log = console.warn } = {}) {
  // serviceId -> { from: the address it came from, size: its declared size (0 unknown), data: a data: URL }
  let icons = {};
  // serviceId -> the last candidate list tried, so a page load with the same icons fetches nothing
  const tried = new Map();

  async function load() {
    icons = (await browser.storage.local.get(KEY))[KEY] ?? {};
  }

  const save = () => browser.storage.local.set({ [KEY]: icons });

  async function read(url) {
    if (url.startsWith('data:')) {
      return /^data:image\/[a-z0-9.+-]+[;,]/i.test(url) && url.length <= MAX_ICON_BYTES * 1.4 ? url : null;
    }
    if (!/^https?:\/\//i.test(url)) return null;
    try {
      const res = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
      if (!res.ok) return null;
      const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (!type.startsWith('image/')) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length === 0 || bytes.length > MAX_ICON_BYTES) return null;
      return `data:${type};base64,${toBase64(bytes)}`;
    } catch (e) {
      log('foyer: site icon not fetched', url, e);
      return null;
    }
  }

  async function keep(serviceId, from, size, data) {
    icons[serviceId] = { from, size, data };
    await save();
    return true;
  }

  /** Takes the tab's favicon for a service, unless a sharp page icon is kept. Resolves true if the stored icon changed. */
  async function capture(serviceId, url) {
    const had = icons[serviceId];
    if (!serviceId || !url || had?.from === url || (had?.size ?? 0) >= SHARP) return false;
    const data = await read(url);
    return data ? keep(serviceId, url, 0, data) : false;
  }

  /**
   * Takes the largest of the page's icons ({ href, size } from the content
   * script) that can be read. Resolves true if the stored icon changed.
   */
  async function captureFromPage(serviceId, candidates) {
    if (!serviceId || !Array.isArray(candidates)) return false;
    const list = candidates
      .filter((c) => c && typeof c.href === 'string' && /^(https?|data):/i.test(c.href) && Number.isFinite(c.size))
      .sort((a, b) => b.size - a.size)
      .slice(0, 8);
    const key = JSON.stringify(list);
    if (tried.get(serviceId) === key) return false;
    tried.set(serviceId, key);
    const had = icons[serviceId];
    for (const c of list) {
      if (had && c.size <= (had.size ?? 0)) return false; // nothing larger than what is kept
      const data = await read(c.href);
      if (data) return keep(serviceId, c.href, c.size, data);
    }
    return false;
  }

  /** Drops icons of services not in `ids`. Resolves true if any went. */
  async function prune(ids) {
    const keep = new Set(ids);
    const gone = Object.keys(icons).filter((id) => !keep.has(id));
    if (!gone.length) return false;
    for (const id of gone) delete icons[id];
    await save();
    return true;
  }

  /** serviceId -> data: URL */
  function all() {
    return Object.fromEntries(Object.entries(icons).map(([id, v]) => [id, v.data]));
  }

  return { load, capture, captureFromPage, prune, all };
}
