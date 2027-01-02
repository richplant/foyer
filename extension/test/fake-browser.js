/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * A small in-memory stand-in for the WebExtension `browser` object: just the
 * parts Foyer's background uses, with the behaviour that matters (containers,
 * tabs in windows, storage areas with onChanged, a native port).
 * `b._` exposes the state and helpers for tests.
 */
const clone = (v) => (v === undefined ? v : structuredClone(v));
const tick = () => new Promise((r) => setTimeout(r, 0));

function event() {
  const listeners = [];
  return {
    addListener: (f) => listeners.push(f),
    removeListener: (f) => { const i = listeners.indexOf(f); if (i >= 0) listeners.splice(i, 1); },
    hasListener: (f) => listeners.includes(f),
    fire: (...args) => listeners.map((f) => f(...args)),
    listeners,
  };
}

export function createFakeBrowser() {
  let nextTab = 1; let nextWin = 1; let nextCtx = 1;
  const identities = [];
  const windows = [];
  const tabs = [];
  const areas = { local: {}, sync: {} };
  const ports = [];
  const sidebarMessages = [];
  const b = {};

  b.storage = { onChanged: event() };
  for (const name of ['local', 'sync']) {
    const data = areas[name];
    b.storage[name] = {
      async get(keys) {
        if (keys === null || keys === undefined) return clone(data);
        const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
        const out = Array.isArray(keys) || typeof keys === 'string' ? {} : clone(keys);
        for (const k of list) if (k in data) out[k] = clone(data[k]);
        return out;
      },
      async set(obj) {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) { changes[k] = { oldValue: clone(data[k]), newValue: clone(v) }; data[k] = clone(v); }
        b.storage.onChanged.fire(changes, name);
      },
      async remove(keys) {
        const changes = {};
        for (const k of typeof keys === 'string' ? [keys] : keys) { if (k in data) { changes[k] = { oldValue: data[k] }; delete data[k]; } }
        if (Object.keys(changes).length) b.storage.onChanged.fire(changes, name);
      },
    };
  }

  b.contextualIdentities = {
    async query() { return clone(identities); },
    async get(id) { const i = identities.find((x) => x.cookieStoreId === id); if (!i) throw new Error('no identity'); return clone(i); },
    async create(d) { const i = { cookieStoreId: `firefox-container-${nextCtx++}`, ...d }; identities.push(i); return clone(i); },
    async update(id, d) { const i = identities.find((x) => x.cookieStoreId === id); Object.assign(i, d); return clone(i); },
    async remove(id) {
      const at = identities.findIndex((x) => x.cookieStoreId === id);
      if (at >= 0) identities.splice(at, 1);
      for (const t of tabs.filter((x) => x.cookieStoreId === id)) await b.tabs.remove(t.id);
    },
  };

  function addWindow(props = {}) {
    const w = { id: nextWin++, type: 'normal', state: 'normal', focused: true, ...props };
    windows.push(w);
    return w;
  }
  function addTab(props = {}) {
    const windowId = props.windowId ?? windows.find((w) => w.type === 'normal').id;
    const t = {
      id: nextTab++, windowId, cookieStoreId: 'firefox-default', url: 'about:blank', pinned: false, active: false,
      status: 'complete', discarded: false, index: tabs.filter((x) => x.windowId === windowId).length, ...props,
    };
    tabs.push(t);
    return t;
  }

  b.windows = {
    WINDOW_ID_NONE: -1,
    async getAll({ windowTypes } = {}) { return clone(windows.filter((w) => !windowTypes || windowTypes.includes(w.type))); },
    async get(id) { const w = windows.find((x) => x.id === id); if (!w) throw new Error('no window'); return clone(w); },
    async create({ type = 'normal', cookieStoreId, url } = {}) {
      const w = addWindow({ type });
      b.windows.onCreated.fire(clone(w));
      const t = addTab({ windowId: w.id, cookieStoreId: cookieStoreId ?? 'firefox-default', url: url ?? 'about:blank', active: true });
      b.tabs.onCreated.fire(clone(t));
      return { ...clone(w), tabs: [clone(t)] };
    },
    async update(id, info) { const w = windows.find((x) => x.id === id); Object.assign(w, info); return clone(w); },
    async remove(id) {
      for (const t of tabs.filter((x) => x.windowId === id)) { tabs.splice(tabs.indexOf(t), 1); b.tabs.onRemoved.fire(t.id, { windowId: id, isWindowClosing: true }); }
      windows.splice(windows.findIndex((w) => w.id === id), 1);
      b.windows.onRemoved.fire(id);
    },
    onCreated: event(), onRemoved: event(), onFocusChanged: event(),
  };

  b.tabs = {
    async query(q = {}) {
      return clone(tabs.filter((t) => Object.entries(q).every(([k, v]) => t[k] === v)));
    },
    async get(id) { const t = tabs.find((x) => x.id === id); if (!t) throw new Error(`no tab ${id}`); return clone(t); },
    async create(p) {
      const t = addTab({ ...p, windowId: p.windowId ?? windows.find((w) => w.type === 'normal').id });
      b.tabs.onCreated.fire(clone(t));
      return clone(t);
    },
    async update(id, info) {
      const t = tabs.find((x) => x.id === id);
      if (!t) throw new Error(`no tab ${id}`);
      if (info.active) for (const o of tabs.filter((x) => x.windowId === t.windowId)) o.active = false;
      Object.assign(t, info);
      if (info.active) b.tabs.onActivated.fire({ tabId: t.id, windowId: t.windowId });
      return clone(t);
    },
    async remove(ids) {
      for (const id of Array.isArray(ids) ? ids : [ids]) {
        const at = tabs.findIndex((x) => x.id === id);
        if (at < 0) continue;
        const [t] = tabs.splice(at, 1);
        await tick();
        b.tabs.onRemoved.fire(id, { windowId: t.windowId, isWindowClosing: false });
      }
    },
    async reload(id) { const t = tabs.find((x) => x.id === id); t.reloaded = (t.reloaded ?? 0) + 1; },
    async goBack(id) { const t = tabs.find((x) => x.id === id); t.wentBack = (t.wentBack ?? 0) + 1; },
    onCreated: event(), onRemoved: event(), onUpdated: event(), onActivated: event(),
  };

  b.runtime = {
    id: 'foyer@richplant.github.io',
    getURL: (path = '') => `moz-extension://00000000-0000-4000-8000-000000000000/${path}`,
    openOptionsPage: async () => {},
    onMessage: event(),
    async sendMessage(m) { sidebarMessages.push(clone(m)); },
    connectNative(name) {
      const port = {
        name, sent: [], error: null, onMessage: event(), onDisconnect: event(),
        postMessage(m) { if (port.closed) throw new Error('port closed'); port.sent.push(clone(m)); },
        disconnect() { port.closed = true; },
      };
      ports.push(port);
      return port;
    },
  };
  b.theme = {
    calls: [],
    async update(theme) { b.theme.calls.push({ update: clone(theme) }); },
    async reset() { b.theme.calls.push({ reset: true }); },
  };
  b.browserSettings = {
    overrideContentColorScheme: {
      calls: [], value: 'system', // what Firefox has now; another extension or an earlier run may have left something else
      async get() { return { value: b.browserSettings.overrideContentColorScheme.value, levelOfControl: 'controllable_by_this_extension' }; },
      async set(v) { const s = b.browserSettings.overrideContentColorScheme; s.calls.push(clone(v)); s.value = v.value; return true; },
    },
  };
  b.webRequest = { onBeforeRequest: event() };
  b.webNavigation = { onBeforeNavigate: event() };
  b.alarms = { created: [], create(name, info) { b.alarms.created.push({ name, info }); }, onAlarm: event() };

  addWindow();
  b._ = {
    identities, windows, tabs, areas, ports, sidebarMessages, addWindow, addTab, tick,
    /** The host side: everything the extension sent to the latest port. */
    hostInbox: () => ports.at(-1)?.sent ?? [],
    /** Sends a message from the host to the extension. */
    fromHost: (m) => ports.at(-1).onMessage.fire(m),
  };
  return b;
}
