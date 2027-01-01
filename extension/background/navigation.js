/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Sends links that leave a service to the system's default browser (through
 * the host), and turns new tabs a service opens into pop-up windows in the
 * same container. Decisions come from lib/links.js.
 */
import { classify } from '../lib/links.js';
import { getRule } from '../lib/unread.js';

/** The host relaunches Firefox with this address and the tray's XDG activation token, which brings the window forward on Wayland; `.invalid` never resolves. */
export const RAISE_PREFIX = 'https://foyer.invalid/raise';

export function createNavigation(browser, { serviceForCookieStore, isServiceTab, sendHost, onRaise = () => {}, log = console.warn }) {
  const children = new Set();
  const popupWindows = new Set();

  function openOutside(url) {
    const scheme = url.slice(0, url.indexOf(':') + 1).toLowerCase();
    if (!['http:', 'https:', 'mailto:', 'tel:'].includes(scheme)) { log('foyer: refusing to open', scheme); return; }
    // Without the host there is no way out; a Foyer pop-up in the default container beats losing the link.
    if (!sendHost({ type: 'openExternal', url })) {
      browser.windows.create({ type: 'popup', url }).catch((e) => log('foyer: fallback pop-up failed', e));
    }
  }

  function onBeforeRequest(details) {
    if (details.type !== 'main_frame' || details.tabId < 0) return {};
    // Only the host's relaunch counts: a top-level load in the default container with no page behind it.
    const isRaise = details.url === RAISE_PREFIX || details.url.startsWith(`${RAISE_PREFIX}?`);
    if (isRaise && !details.originUrl && (details.cookieStoreId ?? 'firefox-default') === 'firefox-default' && !isServiceTab(details.tabId)) {
      const serviceId = new URL(details.url).searchParams.get('service');
      browser.tabs.remove(details.tabId).catch(() => {});
      onRaise(serviceId || null);
      return { cancel: true };
    }
    const service = serviceForCookieStore(details.cookieStoreId);
    if (!service) return {};
    const verdict = classify(details.url, service, getRule(service.type));
    if (children.has(details.tabId)) {
      children.delete(details.tabId);
      if (verdict === 'external') openOutside(details.url);
      else browser.windows.create({ type: 'popup', cookieStoreId: details.cookieStoreId, url: details.url }).catch((e) => log('foyer: pop-up failed', e));
      browser.tabs.remove(details.tabId).catch(() => {});
      return { cancel: true };
    }
    if (verdict === 'inside') return {};
    openOutside(details.url);
    return { cancel: true };
  }

  function onTabCreated(tab) {
    if (tab.openerTabId === undefined || popupWindows.has(tab.windowId)) return;
    if (isServiceTab(tab.openerTabId)) children.add(tab.id);
  }

  function onWindowCreated(w) { if (w.type === 'popup') popupWindows.add(w.id); }
  function onWindowRemoved(id) { popupWindows.delete(id); }
  function onTabRemoved(tabId) { children.delete(tabId); }

  async function init() {
    for (const w of await browser.windows.getAll({ windowTypes: ['popup'] })) popupWindows.add(w.id);
  }

  return { onBeforeRequest, onTabCreated, onWindowCreated, onWindowRemoved, onTabRemoved, init };
}
