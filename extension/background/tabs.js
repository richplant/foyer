/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Keeps exactly one pinned tab per service, each in its own container.
 * Tabs in pop-up windows (sign-in and meeting windows) are never touched.
 */
const FIREFOX_COLOURS = [['red', 0], ['orange', 30], ['yellow', 55], ['green', 120], ['turquoise', 175], ['blue', 215], ['purple', 275], ['pink', 325]];

/** Nearest Firefox container colour to a #rrggbb colour. */
export function containerColour(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? '');
  if (!m) return 'toolbar';
  const [r, g, b] = m.slice(1).map((x) => Number.parseInt(x, 16) / 255);
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min;
  if (d < 0.08) return 'toolbar';
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const dist = (a) => Math.min(Math.abs(a - h), 360 - Math.abs(a - h));
  return FIREFOX_COLOURS.reduce((best, c) => (dist(c[1]) < dist(best[1]) ? c : best))[0];
}

export const containerName = (service) => `Foyer · ${service.name}`;

/** How long a container outlives its service when the service disappeared through sync, not by a deletion here. */
export const ORPHAN_GRACE_MS = 7 * 24 * 3600 * 1000;

const isWebUrl = (url) => { try { return ['https:', 'http:'].includes(new URL(url).protocol); } catch { return false; } };

async function mainWindowId(browser) {
  const [w] = await browser.windows.getAll({ windowTypes: ['normal'] });
  return w?.id;
}

/**
 * Containers hold the services' logins, so they are removed only when the
 * service was deleted on this device (`removeIds`). A service missing for any
 * other reason (sync still arriving, an emptied sync store, a deletion on
 * another device) keeps its container, with its tab closed, for
 * ORPHAN_GRACE_MS, and is removed after that only while the config is
 * `complete`.
 *
 * @param previous {[serviceId]: {tabId, cookieStoreId}} from the last run, used to prefer the same tab.
 * @returns {[serviceId]: {tabId, cookieStoreId}}
 */
export async function reconcile(config, browser, store, previous = {}, { removeIds = [], complete = false, now = Date.now() } = {}) {
  const { containers: saved = {}, orphans: savedOrphans = {} } = await store.get(['containers', 'orphans']);
  const containers = { ...saved };
  const orphans = {};
  const identities = new Map((await browser.contextualIdentities.query({})).map((i) => [i.cookieStoreId, i]));
  const serviceIds = new Set(config.services.map((s) => s.id));
  const removeNow = new Set(removeIds);
  const popupWindows = async () => new Set((await browser.windows.getAll({ windowTypes: ['popup'] })).map((w) => w.id));

  for (const [serviceId, cookieStoreId] of Object.entries(containers)) {
    if (serviceIds.has(serviceId)) continue;
    const since = savedOrphans[serviceId] ?? now;
    if (removeNow.has(serviceId) || (complete && now - since > ORPHAN_GRACE_MS)) {
      if (identities.has(cookieStoreId)) await browser.contextualIdentities.remove(cookieStoreId);
      delete containers[serviceId];
      continue;
    }
    orphans[serviceId] = since;
    const popups = await popupWindows();
    const stray = (await browser.tabs.query({ cookieStoreId })).filter((t) => !popups.has(t.windowId)).map((t) => t.id);
    if (stray.length) await browser.tabs.remove(stray);
  }

  for (const service of config.services) {
    const section = config.sections.find((s) => s.id === service.sectionId);
    const wanted = { name: containerName(service), color: containerColour(section?.colour), icon: 'circle' };
    const existing = identities.get(containers[service.id]);
    if (!existing) {
      containers[service.id] = (await browser.contextualIdentities.create(wanted)).cookieStoreId;
    } else if (existing.name !== wanted.name || existing.color !== wanted.color) {
      await browser.contextualIdentities.update(existing.cookieStoreId, wanted);
    }
  }
  await store.set({ containers, orphans });

  const popups = await popupWindows();
  const tabs = (await browser.tabs.query({})).filter((t) => !popups.has(t.windowId));
  const windowId = await mainWindowId(browser);
  const mapping = {};
  for (const service of config.services) {
    if (!isWebUrl(service.url)) continue;
    const cookieStoreId = containers[service.id];
    const own = tabs.filter((t) => t.cookieStoreId === cookieStoreId);
    own.sort((a, b) => (b.id === previous[service.id]?.tabId) - (a.id === previous[service.id]?.tabId)
      || (b.pinned - a.pinned) || (a.index - b.index));
    let keep = own[0];
    if (own.length > 1) await browser.tabs.remove(own.slice(1).map((t) => t.id));
    if (!keep) keep = await browser.tabs.create({ cookieStoreId, url: service.url, pinned: true, active: false, windowId });
    else if (!keep.pinned) await browser.tabs.update(keep.id, { pinned: true });
    mapping[service.id] = { tabId: keep.id, cookieStoreId };
  }
  return mapping;
}
