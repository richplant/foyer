/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Site icons: each service's own icon, taken from its pages once they have
 * loaded and cached on this device (storage.local, never synced), so the
 * sidebar can show it without bundling anyone's logo. A custom icon still wins.
 *
 * The page's largest declared icon is preferred over the tab's favicon, which
 * is usually 16–32 px. Each icon remembers the site (registrable domain) it
 * came from and the service's configured site (`base`). An icon from the
 * configured site is kept over any from another site (so a service moving
 * between two sites doesn't flip its icon); otherwise an icon from another
 * site replaces it whatever its size. prune() drops it when the service's
 * address moves to another site.
 */

export const MAX_ICON_BYTES = 128 * 1024;
/** A page icon at least this large is kept over the tab's favicon. */
const SHARP = 48;
/** Stored icons are shrunk to fit this square: twice the largest tile, for HiDPI screens. */
export const STORED_PX = 112;
const KEY = 'siteIcons';

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Shrinks a data: image to fit STORED_PX square, as PNG. Resolves the input
 * unchanged when it is already small enough or cannot be decoded here (some
 * SVGs), or where there is no OffscreenCanvas (tests).
 */
export async function shrinkImage(dataUrl, log = console.warn) {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return dataUrl;
  try {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const scale = Math.min(1, STORED_PX / Math.max(bitmap.width, bitmap.height));
    if (scale === 1) return dataUrl;
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    return `data:image/png;base64,${toBase64(png)}`;
  } catch (e) {
    log('foyer: site icon kept at full size', e);
    return dataUrl;
  }
}

/**
 * @param browser  needs storage.local
 * @param opts.fetch  fetch(url, init); called without credentials
 * @param opts.shrink  (dataUrl) => Promise<dataUrl>, to make a stored icon smaller
 */
export function createSiteIcons(browser, { fetch = globalThis.fetch, log = console.warn, shrink = (d) => shrinkImage(d, log) } = {}) {
  // serviceId -> { from: the address it came from, size: its declared size (0 unknown), site, base, data: a data: URL }
  let icons = {};
  // serviceId -> the last candidate list settled, so a page load with the same icons fetches nothing
  const tried = new Map();

  async function load() {
    icons = (await browser.storage.local.get(KEY))[KEY] ?? {};
  }

  const save = () => browser.storage.local.set({ [KEY]: icons });

  /**
   * Reads an icon. Resolves { data } on success, { retry: true } when it
   * might work later (a network error, 408, 429 or a 5xx), and {} when it
   * won't (another 4xx, not an image, too large).
   */
  async function read(url) {
    let data = null;
    if (url.startsWith('data:')) {
      data = /^data:image\/[a-z0-9.+-]+[;,]/i.test(url) && url.length <= MAX_ICON_BYTES * 1.4 ? url : null;
    } else if (/^https?:\/\//i.test(url)) {
      try {
        const res = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
        if (res.status >= 500 || res.status === 408 || res.status === 429) return { retry: true };
        const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
        if (res.ok && type.startsWith('image/')) {
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (bytes.length > 0 && bytes.length <= MAX_ICON_BYTES) data = `data:${type};base64,${toBase64(bytes)}`;
        }
      } catch (e) {
        log('foyer: site icon not fetched', url, e);
        return { retry: true };
      }
    }
    return data ? { data: await shrink(data) } : {};
  }

  /** False if the kept icon came from the configured site and `site` is another one. */
  const mayTake = (serviceId, site, base) => {
    const had = icons[serviceId];
    return !had || had.site === site || had.site !== (had.base ?? base);
  };

  async function keep(serviceId, from, size, site, base, data) {
    icons[serviceId] = { from, size, site, base, data };
    await save();
    return true;
  }

  /**
   * Takes the tab's favicon for a service, from a page on `site` (the service's
   * configured site being `base`), unless a sharp page icon from the same site
   * is kept. Resolves true if the stored icon changed.
   */
  async function capture(serviceId, url, site, base = site) {
    if (!serviceId || !url || !mayTake(serviceId, site, base)) return false;
    const had = icons[serviceId];
    if (had && had.site === site && (had.from === url || (had.size ?? 0) >= SHARP)) return false;
    const { data } = await read(url);
    return data ? keep(serviceId, url, 0, site, base, data) : false;
  }

  /**
   * Takes the largest of the page's icons ({ href, size } from the content
   * script, on a page on `site`; the service's configured site is `base`) that
   * can be read. Resolves true if the stored icon changed.
   */
  async function captureFromPage(serviceId, candidates, site, base = site) {
    if (!serviceId || !Array.isArray(candidates) || !mayTake(serviceId, site, base)) return false;
    const list = candidates
      .filter((c) => c && typeof c.href === 'string' && /^(https?|data):/i.test(c.href) && Number.isFinite(c.size))
      .sort((a, b) => b.size - a.size)
      .slice(0, 8);
    const key = JSON.stringify([site, list]);
    if (tried.get(serviceId) === key) return false;
    const had = icons[serviceId]?.site === site ? icons[serviceId] : null;
    let retry = false;
    for (const c of list) {
      if (had && (c.href === had.from || c.size < (had.size ?? 0))) break; // nothing better than what is kept
      const result = await read(c.href);
      if (result.data) {
        tried.set(serviceId, key);
        return keep(serviceId, c.href, c.size, site, base, result.data);
      }
      retry ||= Boolean(result.retry);
    }
    // Settled unless a fetch might work later (network error, 5xx): then it is tried again on the next page load.
    if (!retry) tried.set(serviceId, key);
    return false;
  }

  /**
   * Keeps only icons of the services in `sites` (serviceId -> configured site)
   * whose configured site is unchanged. Resolves true if any went.
   */
  async function prune(sites) {
    const gone = Object.keys(icons).filter((id) => !(id in sites) || (icons[id].base ?? icons[id].site) !== sites[id]);
    if (!gone.length) return false;
    for (const id of gone) { delete icons[id]; tried.delete(id); }
    await save();
    return true;
  }

  /** serviceId -> data: URL */
  function all() {
    return Object.fromEntries(Object.entries(icons).map(([id, v]) => [id, v.data]));
  }

  return { load, capture, captureFromPage, prune, all };
}
