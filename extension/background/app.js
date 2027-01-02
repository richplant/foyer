/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The background: holds Foyer's state and wires the browser's events to the
 * modules beside it. Every change to the config or the tabs runs through one
 * queue, so a sync change, a closed tab and a settings save never interleave.
 */
import {
  validateConfig, createLocalState, workspacesVisible, createEmptyConfig, colourScheme, effectiveScheme, resolveScheme, pruneServiceSchemes,
} from '../lib/config.js';
import { getRule, evaluate, isStale } from '../lib/unread.js';
import { computeTotals, notificationsFor } from '../lib/totals.js';
import { loadConfig, saveConfig as writeConfig, saveGlobal as writeGlobal, onChanged } from './sync.js';
import { reconcile } from './tabs.js';
import { createNavigation } from './navigation.js';
import { createWindowControl } from './window.js';
import { createNative } from './native.js';
import { createSiteIcons } from './siteicons.js';
import { createScheme } from './scheme.js';
import { siteOf, iconPageAllowed } from '../lib/links.js';

const STALE_ALARM = 'foyer-stale';
const SETTINGS_TARGET_TTL_MS = 10_000; // how long a Settings target waits for the page to pick it up

export function createApp(browser, { timers = globalThis, now = () => Date.now(), log = console.warn, fetch = globalThis.fetch?.bind(globalThis), matchMedia = globalThis.matchMedia?.bind(globalThis) } = {}) {
  const siteIcons = createSiteIcons(browser, { fetch, log });
  const state = {
    config: null, icons: {}, items: {}, local: null, mapping: {}, complete: false, rejected: false,
    // Starts at a random point, so a page's revision from an earlier background run never matches.
    revision: crypto.getRandomValues(new Uint32Array(1))[0] * 1024,
    unread: {}, lastSignalAt: {}, baselined: new Set(), trayAvailable: null, startedAt: now(),
    settingsTarget: null, // where the Settings page should go when it opens: a new group, or a group's settings or add-service form
    dock: false, systemScheme: null, detectedScheme: null, // what the host last said: the dock capability and the desktop's scheme
  };
  let queue = Promise.resolve();
  let resolveReady;
  const ready = new Promise((r) => { resolveReady = r; });

  function enqueue(fn) {
    const run = queue.then(fn);
    queue = run.catch((e) => log('foyer: background task failed', e));
    return run;
  }

  async function idle() {
    let seen;
    do { seen = queue; await seen; } while (seen !== queue);
  }

  const serviceIdForTab = (tabId) => Object.keys(state.mapping).find((id) => state.mapping[id].tabId === tabId);
  /**
   * Where a service page's icons may come from: { site: the page's site, base: the
   * service's configured site }, or null for a sign-in page. A page on another site
   * is where the service has settled, and counts too.
   */
  const iconSite = (serviceId, pageUrl) => {
    const service = serviceId && serviceById(serviceId);
    const base = service && siteOf(service.url);
    const site = siteOf(pageUrl ?? '');
    return base && site && iconPageAllowed(pageUrl, service) ? { site, base } : null;
  };
  const serviceById = (id) => state.config?.services.find((s) => s.id === id);
  const serviceForCookieStore = (cookieStoreId) => {
    const id = Object.keys(state.mapping).find((k) => state.mapping[k].cookieStoreId === cookieStoreId);
    return id ? serviceById(id) : null;
  };

  const scheme = createScheme(browser, { log, matchMedia });
  const native = createNative(browser, { onMessage: onHostMessage, timers, log });
  const window = createWindowControl(browser, { trayAvailable: () => state.trayAvailable, sendHost: native.send, log });
  const navigation = createNavigation(browser, {
    serviceForCookieStore, isServiceTab: (tabId) => Boolean(serviceIdForTab(tabId)), sendHost: native.send, log,
    onRaise: (serviceId) => onHostMessage({ type: 'show', serviceId }),
  });

  function broadcast(message) {
    browser.runtime.sendMessage(message).catch(() => {}); // no sidebar open is fine
  }

  function totals() {
    return computeTotals(state.config, state.unread);
  }

  function publish() {
    native.send({ type: 'state', tray: totals().tray, workspaceCount: state.config.workspaces.length, notificationsEnabled: state.config.global.notificationsEnabled });
    broadcast({ type: 'changed' });
  }

  async function reconcileNow(removeIds = []) {
    state.mapping = await reconcile(state.config, browser, browser.storage.local, state.mapping, { removeIds, complete: state.complete, now: now() });
    for (const id of Object.keys(state.unread)) if (!state.mapping[id]) delete state.unread[id];
    publish();
  }

  async function reload() {
    const loaded = await loadConfig(browser);
    const { ok, errors } = validateConfig(loaded.config);
    state.items = loaded.items; // the diff base is what storage.sync really holds
    if (!ok) {
      // Never adopt an invalid config (another device, a damaged store): keep the last good one.
      log('foyer: synced config rejected', errors);
      state.complete = false;
      state.rejected = true;
      if (!state.config) { state.config = createEmptyConfig(); state.icons = loaded.icons; }
    } else {
      state.rejected = false;
      // Our own writes come back as storage changes: only a real change moves the revision.
      const changed = JSON.stringify(loaded.config) !== JSON.stringify(state.config) || JSON.stringify(loaded.icons) !== JSON.stringify(state.icons);
      state.config = loaded.config;
      if (changed) state.revision += 1;
      state.icons = loaded.icons;
      state.complete = !loaded.partial;
    }
    await reconcileNow();
    if (state.config && !state.rejected && state.complete) await pruneLocal();
    if (state.config && !state.rejected && state.complete) await siteIcons.prune(Object.fromEntries(state.config.services.map((x) => [x.id, siteOf(x.url)])));
  }

  /** Forgets per-computer choices for services that no longer exist. */
  async function pruneLocal() {
    const pruned = pruneServiceSchemes(state.local, state.config);
    if (pruned === state.local) return;
    state.local = pruned;
    await browser.storage.local.set({ local: state.local });
  }

  /**
   * `opts.baseRevision` (required from pages): the revision the page's view was
   * drawn from. A save based on an older view is refused, so a change that
   * arrived since (another device's new service) is never deleted by it.
   */
  function saveConfig(config, icons = state.icons, opts = {}) {
    return enqueue(async () => {
      if ('baseRevision' in opts && opts.baseRevision !== state.revision) throw new Error('config-changed');
      const { ok, errors } = validateConfig(config);
      if (!ok) throw new Error(`invalid-config: ${errors.join('; ')}`);
      // Writing over a synced config this version can't read would damage it for the device that wrote it.
      if (state.rejected) throw new Error(browser.i18n.getMessage('syncConfigRejected') || 'sync-config-rejected');
      state.items = await writeConfig(browser, state.items, config, icons, state.config);
      const kept = new Set(config.services.map((s) => s.id));
      const removed = (state.config?.services ?? []).filter((s) => !kept.has(s.id)).map((s) => s.id);
      state.config = config;
      state.icons = icons;
      state.revision += 1;
      await reconcileNow(removed);
      // The save is committed: a failing clean-up must not make it look failed.
      try {
        await pruneLocal();
        await applySchemes();
      } catch (e) {
        log('foyer: the clean-up after a save failed', e);
      }
    });
  }

  async function setLocal(patch) {
    state.local = { ...state.local, ...patch };
    await browser.storage.local.set({ local: state.local });
    broadcast({ type: 'changed' });
    if ('colourScheme' in patch || 'serviceScheme' in patch) await applySchemes();
  }

  /**
   * The window follows the global choice; pages follow the shown service's (its own, else the global).
   * One at a time, and the shown service is looked up inside the step, right before it is applied:
   * two quick switches can't finish out of order and leave the earlier service's choice set.
   */
  let schemeChain = Promise.resolve();
  function applySchemes() {
    const run = schemeChain.then(async () => {
      if (!state.local) return;
      const before = state.systemScheme ?? state.detectedScheme;
      state.detectedScheme = (await scheme.detect()) ?? state.detectedScheme;
      if ((state.systemScheme ?? state.detectedScheme) !== before) broadcast({ type: 'changed' });
      const id = await activeServiceId();
      await scheme.apply({ chrome: colourScheme(state.local), content: resolveScheme(effectiveScheme(state.local, id), state.systemScheme) });
    });
    schemeChain = run.catch(() => {});
    return run;
  }

  /** `queued`: the caller is itself a queued task, so it reconciles directly (enqueuing would wait on itself). */
  async function switchTo(serviceId, { queued = false } = {}) {
    await ready;
    const service = serviceById(serviceId);
    if (!service) return;
    const reconcileFirst = () => (queued ? reconcileNow() : enqueue(reconcileNow));
    if (!state.mapping[serviceId]) await reconcileFirst();
    try {
      await browser.tabs.update(state.mapping[serviceId].tabId, { active: true });
    } catch {
      await reconcileFirst();
      await browser.tabs.update(state.mapping[serviceId].tabId, { active: true });
    }
    const section = state.config.sections.find((s) => s.id === service.sectionId);
    await setLocal({
      currentWorkspaceId: section.workspaceId,
      lastServiceByWorkspace: { ...state.local.lastServiceByWorkspace, [section.workspaceId]: serviceId },
    });
  }

  async function onUnreadSignal(tabId, signals) {
    await ready;
    const id = serviceIdForTab(tabId);
    if (!id) return;
    const service = serviceById(id);
    const result = evaluate(getRule(service.type), signals ?? {});
    const before = state.unread[id];
    const after = { ...result, stale: false };
    state.unread = { ...state.unread, [id]: after };
    state.lastSignalAt[id] = now();
    // The first signal after a (re)load sets the baseline: starting Foyer must not raise a notification per service.
    const notes = state.baselined.has(id) ? notificationsFor(state.config, { [id]: before ?? { count: 0, dot: false } }, { [id]: after }) : [];
    state.baselined.add(id);
    publish();
    if (notes.length) native.send({ type: 'notify', items: notes.map((n) => ({ ...n, body: '' })) });
  }

  async function checkStale() {
    let changed = false;
    for (const [id, { tabId }] of Object.entries(state.mapping)) {
      let tab;
      try { tab = await browser.tabs.get(tabId); } catch { continue; }
      const stale = isStale(state.lastSignalAt[id] ?? state.startedAt, now(), tab.status === 'complete' && !tab.discarded);
      // A service that never reported (a broken page, a sign-in wall) gets an entry too: that's what stale is for.
      const u = state.unread[id] ?? { count: 0, dot: false, stale: false };
      if (u.stale !== stale) { state.unread = { ...state.unread, [id]: { ...u, stale } }; changed = true; }
    }
    if (changed) publish();
  }

  function onHostMessage(m) {
    switch (m?.type) {
      case 'trayAvailable': state.trayAvailable = Boolean(m.available); break;
      case 'hello':
        state.dock = m.dock === true;
        broadcast({ type: 'changed' });
        break;
      case 'colourScheme':
        state.systemScheme = m.scheme === 'light' || m.scheme === 'dark' ? m.scheme : null;
        broadcast({ type: 'changed' });
        ready.then(() => applySchemes()).catch((e) => log('foyer: applying the colour scheme failed', e));
        break;
      case 'show':
        (async () => { if (m.serviceId) await switchTo(m.serviceId); await window.show(); })().catch((e) => log('foyer: show failed', e));
        break;
      case 'toggle': window.toggle().catch((e) => log('foyer: toggle failed', e)); break;
      case 'setGlobal': {
        const patch = {};
        if (typeof m.muted === 'boolean') patch.muted = m.muted;
        if (typeof m.notificationsEnabled === 'boolean') patch.notificationsEnabled = m.notificationsEnabled;
        ready.then(() => enqueue(async () => {
          if (state.rejected) { log('foyer: setGlobal ignored while the synced config is rejected'); return; }
          state.config = { ...state.config, global: { ...state.config.global, ...patch } };
          state.revision += 1;
          state.items = await writeGlobal(browser, state.items, state.config);
          publish();
        })).catch((e) => log('foyer: setGlobal failed', e));
        break;
      }
      case 'quit':
        browser.windows.getAll({}).then((ws) => Promise.all(ws.map((w) => browser.windows.remove(w.id)))).catch((e) => log('foyer: quit failed', e));
        break;
      default: log('foyer: unknown host message', m?.type);
    }
  }

  /** At start: if the active tab isn't a service (a fresh profile's new-tab page), show the last-used or first service. */
  async function showAServiceIfNoneActive() {
    if (await activeServiceId()) return;
    const { config, local } = state;
    const workspaceId = local.currentWorkspaceId ?? config.workspaces[0]?.id;
    const byOrder = (a, b) => a.order - b.order;
    const sections = config.sections.filter((x) => x.workspaceId === workspaceId).sort(byOrder);
    const services = sections.flatMap((sec) => config.services.filter((x) => x.sectionId === sec.id).sort(byOrder));
    const last = local.lastServiceByWorkspace?.[workspaceId];
    const target = services.find((x) => x.id === last) ?? services[0];
    if (target) await switchTo(target.id, { queued: true });
  }

  async function activeServiceId() {
    const [w] = await browser.windows.getAll({ windowTypes: ['normal'] });
    if (!w) return null;
    const [tab] = await browser.tabs.query({ windowId: w.id, active: true });
    return (tab && serviceIdForTab(tab.id)) ?? null;
  }

  async function withServiceTab(serviceId, fn) {
    const m = state.mapping[serviceId];
    if (!m) return null;
    return (await fn(m.tabId)) ?? null;
  }

  /** Messages from Foyer's own pages (sidebar, settings) and from the content script in web pages. */
  async function onMessage(msg, sender) {
    if (sender?.id !== browser.runtime.id) throw new Error('not-allowed');
    // Foyer's own pages (sidebar, settings, even when open in a tab) have an extension URL; content scripts have the web page's.
    const fromPage = !(typeof sender.url === 'string' && sender.url.startsWith(browser.runtime.getURL('')));
    if (msg?.type === 'probeConfig' && fromPage) {
      await ready;
      const id = serviceIdForTab(sender.tab.id);
      if (!id) return null;
      const rule = getRule(serviceById(id).type);
      return { mode: rule.mode, dom: rule.dom ?? null };
    }
    if (msg?.type === 'unread' && fromPage) return onUnreadSignal(sender.tab.id, msg.signals);
    if (msg?.type === 'iconCandidates' && fromPage) {
      await ready;
      const id = serviceIdForTab(sender.tab?.id);
      const where = iconSite(id, sender.url);
      if (where) enqueue(async () => { if (await siteIcons.captureFromPage(id, msg.candidates, where.site, where.base)) broadcast({ type: 'changed' }); });
      return null;
    }
    if (fromPage) throw new Error('not-allowed');
    await ready;
    switch (msg?.type) {
      case 'getState':
        return { autostart: Boolean((await browser.storage.local.get('autostart')).autostart), activeServiceId: await activeServiceId(), config: state.config, icons: state.icons, local: state.local, totals: totals(), workspacesVisible: workspacesVisible(state.config), trayAvailable: state.trayAvailable, dock: state.dock, systemScheme: state.systemScheme ?? state.detectedScheme, revision: state.revision, siteIcons: siteIcons.all() };
      case 'switchTo': return switchTo(msg.serviceId);
      case 'openSettings': {
        // The Settings page picks the target up (takeSettingsTarget) once it is open: it may be loading, or already showing.
        const { kind, workspaceId, sectionId, id } = msg.target ?? {};
        if (['newSection', 'section', 'addService'].includes(kind)) state.settingsTarget = { kind, workspaceId, sectionId, id, at: now() };
        try {
          await browser.runtime.openOptionsPage();
        } catch (e) {
          state.settingsTarget = null; // the page never opened, so no later visit should act on this click
          throw e;
        }
        broadcast({ type: 'changed' });
        return null;
      }
      case 'takeSettingsTarget': {
        // Only a fresh target counts: one left over (say, from a click during first run, when Settings doesn't
        // take it) must not create a group on some later, ordinary visit.
        const target = state.settingsTarget;
        state.settingsTarget = null;
        if (!target || now() - target.at > SETTINGS_TARGET_TTL_MS) return null;
        const { at, ...rest } = target;
        return rest;
      }
      case 'saveConfig': return saveConfig(msg.config, msg.icons ?? state.icons, { baseRevision: msg.baseRevision });
      case 'setLocal': return setLocal(msg.patch ?? {});
      case 'setAutostart':
        await browser.storage.local.set({ autostart: Boolean(msg.enabled) });
        native.send({ type: 'autostart', enabled: Boolean(msg.enabled) });
        return null;
      case 'firstRunDone': await browser.storage.local.set({ firstRunDone: true }); return null;
      case 'reloadService': return withServiceTab(msg.serviceId, (tabId) => browser.tabs.reload(tabId));
      case 'goBack': return withServiceTab(msg.serviceId, (tabId) => browser.tabs.goBack(tabId));
      case 'currentUrl': return withServiceTab(msg.serviceId, async (tabId) => (await browser.tabs.get(tabId)).url);
      case 'openServiceExternally':
        return withServiceTab(msg.serviceId, async (tabId) => {
          native.send({ type: 'openExternal', url: (await browser.tabs.get(tabId)).url });
        });
      default: throw new Error(`unknown-message:${msg?.type}`);
    }
  }

  function start() {
    // Listeners are registered before anything is awaited, so no early event is missed.
    browser.runtime.onMessage.addListener((msg, sender) => onMessage(msg, sender));
    browser.webRequest.onBeforeRequest.addListener((d) => navigation.onBeforeRequest(d), { urls: ['<all_urls>'], types: ['main_frame'] }, ['blocking']);
    browser.tabs.onCreated.addListener((t) => navigation.onTabCreated(t));
    browser.windows.onCreated.addListener((w) => navigation.onWindowCreated(w));
    browser.windows.onRemoved.addListener((id) => navigation.onWindowRemoved(id));
    browser.tabs.onRemoved.addListener((tabId, info) => {
      navigation.onTabRemoved(tabId);
      if (!info?.isWindowClosing && serviceIdForTab(tabId)) enqueue(reconcileNow);
    });
    browser.tabs.onActivated.addListener(() => {
      broadcast({ type: 'changed' });
      ready.then(() => applySchemes()).catch((e) => log('foyer: applying the colour scheme failed', e));
    });
    browser.tabs.onUpdated.addListener((tabId, change, tab) => {
      if (change?.status === 'loading') { const id = serviceIdForTab(tabId); if (id) state.baselined.delete(id); }
      if (change?.favIconUrl) {
        const id = serviceIdForTab(tabId);
        const where = iconSite(id, tab?.url);
        if (where) enqueue(async () => { if (await siteIcons.capture(id, change.favIconUrl, where.site, where.base)) broadcast({ type: 'changed' }); });
      }
    });
    browser.alarms.onAlarm.addListener((a) => { if (a.name === STALE_ALARM) enqueue(checkStale); });
    onChanged(browser, () => enqueue(reload));
    native.connect();

    enqueue(async () => {
      try {
        state.detectedScheme = await scheme.detect(); // before anything sets an override
        scheme.watch(() => applySchemes().catch(() => {})); // the desktop changed, or we did: detect() tells which
        await navigation.init();
        await siteIcons.load();
        const { local } = await browser.storage.local.get('local');
        state.local = local ?? null;
        await reload();
      } catch (e) {
        log('foyer: start-up failed', e);
      } finally {
        // Whatever failed, answer messages: the sidebar and the host wait on `ready`.
        state.config ??= createEmptyConfig();
        state.local ??= createLocalState(state.config);
        browser.alarms.create(STALE_ALARM, { periodInMinutes: 1 });
        resolveReady();
      }
      const { firstRunDone } = await browser.storage.local.get('firstRunDone');
      await applySchemes().catch((e) => log('foyer: applying the colour scheme failed', e));
      if (!firstRunDone) await browser.tabs.create({ url: browser.runtime.getURL('settings/settings.html#firstrun'), active: true });
      else await showAServiceIfNoneActive();
    });
  }

  return {
    start, ready, idle, state, window, saveConfig, switchTo, onUnreadSignal, setLocal,
    reconcileNow: () => enqueue(reconcileNow),
  };
}
