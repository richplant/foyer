/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeBrowser } from './fake-browser.js';
import { createEmptyConfig, addWorkspace, addSection, addService, updateEntity, removeEntity } from '../lib/config.js';
import { packConfig } from '../lib/syncstore.js';
import { createApp } from '../background/app.js';
import { createNative } from '../background/native.js';

/** Section "Acme" with services A (teams), B (gmail), C (gmail) in workspace "Work"; workspace "Home" with section "Me" and service D. */
function fixture() {
  let c = createEmptyConfig();
  const work = c.workspaces[0].id;
  c = updateEntity(c, 'workspace', work, { name: 'Work' });
  const acme = addSection(c, { workspaceId: work, name: 'Acme', tag: 'ACM', colour: '#2b6cb0' }); c = acme.config;
  const ids = {};
  for (const [k, type, url] of [['A', 'teams', 'https://teams.cloud.microsoft/'], ['B', 'gmail', 'https://mail.google.com/mail/'], ['C', 'gmail', 'https://mail.google.com/mail/']]) {
    const r = addService(c, { sectionId: acme.id, name: `Service ${k}`, type, url }); c = r.config; ids[k] = r.id;
  }
  const home = addWorkspace(c, { name: 'Home', tag: 'HOME', colour: '#805ad5' }); c = home.config;
  const me = addSection(c, { workspaceId: home.id, name: 'Me', tag: 'ME', colour: '#38a169' }); c = me.config;
  const d = addService(c, { sectionId: me.id, name: 'Service D', type: 'whatsapp', url: 'https://web.whatsapp.com/' }); c = d.config; ids.D = d.id;
  return { config: c, ids, work, home: home.id };
}

const noTimers = { setTimeout: () => 0 };

async function boot(b, config, options = {}) {
  if (config) await b.storage.sync.set(packConfig(config, {}).items);
  const app = createApp(b, { timers: noTimers, log: () => {}, ...options });
  app.start();
  await app.ready;
  await app.idle();
  return app;
}

const serviceTabs = (b) => b._.tabs.filter((t) => t.cookieStoreId.startsWith('firefox-container-'));
const cookieStoreOf = (app, id) => app.state.mapping[id].cookieStoreId;
const tabOf = (app, id) => app.state.mapping[id].tabId;

test('reconcile: creates one pinned tab and container per service', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  assert.equal(serviceTabs(b).length, 4);
  assert.ok(serviceTabs(b).every((t) => t.pinned));
  assert.deepEqual(b._.identities.map((i) => i.name).sort(), ['Foyer · Service A', 'Foyer · Service B', 'Foyer · Service C', 'Foyer · Service D']);
  assert.equal(b._.tabs.find((t) => t.id === tabOf(app, ids.B)).url, 'https://mail.google.com/mail/');
  assert.equal((await b.storage.local.get('containers')).containers[ids.A], cookieStoreOf(app, ids.A));
});

test('reconcile: adopts restored tabs and never duplicates', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  let app = await boot(b, config);
  const containers = { ...(await b.storage.local.get('containers')).containers };
  // Simulate a restart: restored tabs keep their containers, the app's memory is gone, one duplicate appears.
  const before = serviceTabs(b).map((t) => t.id).sort();
  b._.addTab({ cookieStoreId: containers[ids.A], url: 'https://teams.cloud.microsoft/', pinned: false });
  app = await boot(b);
  assert.equal(serviceTabs(b).length, 4);
  assert.deepEqual(serviceTabs(b).map((t) => t.id).sort(), before);
  assert.equal(b._.identities.length, 4);
});

test('reconcile: creates a tab for a new service', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  const app = await boot(b, config);
  const next = addService(config, { sectionId: config.sections[0].id, name: 'Service E', type: 'slack', url: 'https://acme.slack.com/' });
  await app.saveConfig(next.config, {});
  await app.idle();
  assert.equal(serviceTabs(b).length, 5);
  assert.ok(app.state.mapping[next.id]);
});

test('reconcile: removing a service removes its container and tab', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const gone = cookieStoreOf(app, ids.C);
  await app.saveConfig({ ...config, services: config.services.filter((s) => s.id !== ids.C) }, {});
  await app.idle();
  assert.equal(serviceTabs(b).length, 3);
  assert.ok(!b._.identities.some((i) => i.cookieStoreId === gone));
});

test('reconcile: keeps pop-up windows open', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  await b.windows.create({ type: 'popup', cookieStoreId: cookieStoreOf(app, ids.A), url: 'https://login.microsoftonline.com/' });
  await app.reconcileNow();
  assert.equal(b._.tabs.filter((t) => t.cookieStoreId === cookieStoreOf(app, ids.A)).length, 2);
});

test('unread from tab 12 updates only the service owning tab 12', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const tabC = tabOf(app, ids.C);
  await app.onUnreadSignal(tabC, { title: 'Inbox (4) - someone@example.com', domCount: null, domDot: false });
  assert.equal(app.state.unread[ids.C].count, 4);
  assert.equal(app.state.unread[ids.B], undefined);
  const state = b._.hostInbox().filter((m) => m.type === 'state').at(-1);
  assert.equal(state.tray.count, 4);
  assert.equal(state.workspaceCount, 2);
  assert.equal(state.notificationsEnabled, true);
});

test('the first signal after a load sets a baseline, later rises notify', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const tab = tabOf(app, ids.B);
  await app.onUnreadSignal(tab, { title: 'Inbox (4)', domCount: null, domDot: false });
  assert.equal(b._.hostInbox().filter((m) => m.type === 'notify').length, 0);
  await app.onUnreadSignal(tab, { title: 'Inbox (6)', domCount: null, domDot: false });
  const notes = b._.hostInbox().filter((m) => m.type === 'notify');
  assert.equal(notes.length, 1);
  assert.deepEqual(notes[0].items, [{ serviceId: ids.B, title: 'Work · Acme · Service B: 2 new', body: '' }]);
});

test('signals from a tab that is not a service are ignored', async () => {
  const b = createFakeBrowser();
  const app = await boot(b, fixture().config);
  const stray = b._.addTab({ url: 'https://example.com/' });
  await app.onUnreadSignal(stray.id, { title: '(9) Example', domCount: null, domDot: false });
  assert.deepEqual(app.state.unread, {});
});

test('external top-level navigation is cancelled and handed out', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const tabA = b._.tabs.find((t) => t.id === tabOf(app, ids.A));
  const [result] = b.webRequest.onBeforeRequest.fire({ type: 'main_frame', tabId: tabA.id, cookieStoreId: tabA.cookieStoreId, url: 'https://news.example.org/story' });
  assert.deepEqual(result, { cancel: true });
  assert.deepEqual(b._.hostInbox().filter((m) => m.type === 'openExternal'), [{ type: 'openExternal', url: 'https://news.example.org/story' }]);
  assert.equal(tabA.url, 'https://teams.cloud.microsoft/');
});

test('inside top-level navigation is allowed', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const tabA = b._.tabs.find((t) => t.id === tabOf(app, ids.A));
  const [result] = b.webRequest.onBeforeRequest.fire({ type: 'main_frame', tabId: tabA.id, cookieStoreId: tabA.cookieStoreId, url: 'https://login.microsoftonline.com/common' });
  assert.deepEqual(result, {});
});

test('without a host, an external link opens in a Foyer pop-up instead of being lost', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  b._.ports.at(-1).closed = true;
  b._.ports.at(-1).onDisconnect.fire({ error: { message: 'gone' } });
  const tabA = b._.tabs.find((t) => t.id === tabOf(app, ids.A));
  const [result] = b.webRequest.onBeforeRequest.fire({ type: 'main_frame', tabId: tabA.id, cookieStoreId: tabA.cookieStoreId, url: 'https://news.example.org/story' });
  assert.deepEqual(result, { cancel: true });
  await b._.tick();
  const popup = b._.windows.find((w) => w.type === 'popup');
  assert.ok(popup);
  assert.equal(b._.tabs.find((t) => t.windowId === popup.id).cookieStoreId, 'firefox-default');
});

test('inside pop-up opens as a popup window in the same container', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const opener = tabOf(app, ids.A);
  const cs = cookieStoreOf(app, ids.A);
  const child = await b.tabs.create({ openerTabId: opener, cookieStoreId: cs, url: 'about:blank' });
  const [result] = b.webRequest.onBeforeRequest.fire({ type: 'main_frame', tabId: child.id, cookieStoreId: cs, url: 'https://teams.cloud.microsoft/meeting/1' });
  assert.deepEqual(result, { cancel: true });
  await b._.tick(); await b._.tick();
  const popup = b._.windows.find((w) => w.type === 'popup');
  const popupTab = b._.tabs.find((t) => t.windowId === popup.id);
  assert.equal(popupTab.cookieStoreId, cs);
  assert.equal(popupTab.url, 'https://teams.cloud.microsoft/meeting/1');
  assert.ok(!b._.tabs.some((t) => t.id === child.id), 'the stray tab is closed');
});

test('an external new-tab link from a service goes out and the tab closes', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const cs = cookieStoreOf(app, ids.A);
  const child = await b.tabs.create({ openerTabId: tabOf(app, ids.A), cookieStoreId: cs, url: 'about:blank' });
  b.webRequest.onBeforeRequest.fire({ type: 'main_frame', tabId: child.id, cookieStoreId: cs, url: 'https://news.example.org/' });
  await b._.tick(); await b._.tick();
  assert.equal(b._.hostInbox().filter((m) => m.type === 'openExternal').length, 1);
  assert.ok(!b._.tabs.some((t) => t.id === child.id));
  assert.ok(!b._.windows.some((w) => w.type === 'popup'));
});

test('hide is refused while trayAvailable is false', async () => {
  const b = createFakeBrowser();
  const app = await boot(b, fixture().config);
  b._.fromHost({ type: 'trayAvailable', available: false });
  assert.equal(await app.window.hide(), false);
  assert.equal(b._.windows[0].state, 'normal');
  b._.fromHost({ type: 'trayAvailable', available: true });
  assert.equal(await app.window.hide(), true);
  assert.equal(b._.windows[0].state, 'minimized');
  assert.deepEqual(b._.hostInbox().filter((m) => m.type === 'window').at(-1), { type: 'window', visible: false });
});

test('show restores a maximised window and switches service', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  b._.windows[0].state = 'maximized';
  b._.fromHost({ type: 'trayAvailable', available: true });
  await app.window.hide();
  b._.fromHost({ type: 'show', serviceId: ids.D });
  await app.idle(); await b._.tick();
  assert.equal(b._.windows[0].state, 'maximized');
  assert.equal(b._.tabs.find((t) => t.id === tabOf(app, ids.D)).active, true);
});

test('closing the last service tab triggers recreation', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  await b.tabs.remove(tabOf(app, ids.B));
  await app.idle();
  assert.equal(serviceTabs(b).length, 4);
  assert.ok(b._.tabs.some((t) => t.id === tabOf(app, ids.B)));
});

test('a remote sync change adds the new service tab', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  const app = await boot(b, config);
  const next = addService(config, { sectionId: config.sections[0].id, name: 'Service R', type: 'slack', url: 'https://remote.slack.com/' });
  const { items } = packConfig(next.config, {});
  await b.storage.sync.set({ [`svc:${next.id}`]: items[`svc:${next.id}`] });
  await app.idle();
  assert.equal(serviceTabs(b).length, 5);
  assert.equal(app.state.config.services.length, 5);
});

test('switchTo a service in another workspace changes currentWorkspaceId', async () => {
  const b = createFakeBrowser();
  const { config, ids, home } = fixture();
  const app = await boot(b, config);
  await app.switchTo(ids.D);
  assert.equal(app.state.local.currentWorkspaceId, home);
  assert.equal(app.state.local.lastServiceByWorkspace[home], ids.D);
  assert.equal(b._.tabs.find((t) => t.id === tabOf(app, ids.D)).active, true);
  assert.equal((await b.storage.local.get('local')).local.currentWorkspaceId, home);
});

test('a page cannot change settings through the content-script channel', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const sender = { id: b.runtime.id, tab: { id: tabOf(app, ids.A) }, url: 'https://teams.cloud.microsoft/' };
  const [reply] = b.runtime.onMessage.fire({ type: 'saveConfig', config: createEmptyConfig(), icons: {} }, sender);
  await assert.rejects(reply, /not-allowed/);
  assert.equal(app.state.config.services.length, 4);
});

test('the content script gets its rule only in a service tab', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const [inService] = b.runtime.onMessage.fire({ type: 'probeConfig' }, { id: b.runtime.id, tab: { id: tabOf(app, ids.A) } });
  assert.equal((await inService).mode, 'count');
  const stray = b._.addTab({ url: 'https://example.com/' });
  const [elsewhere] = b.runtime.onMessage.fire({ type: 'probeConfig' }, { id: b.runtime.id, tab: { id: stray.id } });
  assert.equal(await elsewhere, null);
});

test('native: says hello, then reconnects with back-off 1, 2, 4 … 30 s', () => {
  const b = createFakeBrowser();
  const delays = [];
  const timers = { setTimeout: (fn, ms) => { delays.push(ms); return 0; } };
  const seen = [];
  const native = createNative(b, { onMessage: (m) => seen.push(m), timers, log: () => {} });
  native.connect();
  assert.deepEqual(b._.hostInbox()[0], { type: 'hello', version: 1 });
  for (let i = 0; i < 8; i++) { b._.ports.at(-1).onDisconnect.fire({}); native.connect(); }
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  assert.deepEqual(seen.at(-1), { type: 'trayAvailable', available: false });
});

test('native: the last state is re-sent after a reconnect', () => {
  const b = createFakeBrowser();
  const native = createNative(b, { onMessage: () => {}, timers: noTimers, log: () => {} });
  native.connect();
  native.send({ type: 'state', tray: { count: 3, dot: false, muted: false, stale: false }, workspaceCount: 1 });
  b._.ports.at(-1).onDisconnect.fire({});
  native.connect();
  assert.deepEqual(b._.hostInbox().map((m) => m.type), ['hello', 'state']);
});

test('only web, mail and phone links are handed to the host', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const tabA = b._.tabs.find((t) => t.id === tabOf(app, ids.A));
  const [result] = b.webRequest.onBeforeRequest.fire({ type: 'main_frame', tabId: tabA.id, cookieStoreId: tabA.cookieStoreId, url: 'file:///etc/passwd' });
  assert.deepEqual(result, { cancel: true });
  assert.equal(b._.hostInbox().filter((m) => m.type === 'openExternal').length, 0);
});

test('page tools act on the service tab', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const sidebar = { id: b.runtime.id, url: b.runtime.getURL('sidebar/sidebar.html') };
  const tab = b._.tabs.find((t) => t.id === tabOf(app, ids.B));
  tab.url = 'https://mail.google.com/mail/u/0/#inbox/abc';
  const send = (msg) => b.runtime.onMessage.fire(msg, sidebar)[0];
  await send({ type: 'reloadService', serviceId: ids.B });
  await send({ type: 'goBack', serviceId: ids.B });
  assert.equal(tab.reloaded, 1);
  assert.equal(tab.wentBack, 1);
  assert.equal(await send({ type: 'currentUrl', serviceId: ids.B }), 'https://mail.google.com/mail/u/0/#inbox/abc');
  await send({ type: 'openServiceExternally', serviceId: ids.B });
  assert.deepEqual(b._.hostInbox().filter((m) => m.type === 'openExternal').at(-1), { type: 'openExternal', url: 'https://mail.google.com/mail/u/0/#inbox/abc' });
});

test('the sidebar is told which service is showing', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  await app.switchTo(ids.C);
  b._.sidebarMessages.length = 0;
  await b.tabs.update(tabOf(app, ids.A), { active: true });
  assert.ok(b._.sidebarMessages.some((m) => m.type === 'changed'));
  const [reply] = b.runtime.onMessage.fire({ type: 'getState' }, { id: b.runtime.id, url: b.runtime.getURL('sidebar/sidebar.html') });
  assert.equal((await reply).activeServiceId, ids.A);
});

test('the settings page, open in a tab, may save the config', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  const app = await boot(b, config);
  const settings = b._.addTab({ url: b.runtime.getURL('settings/settings.html') });
  const sender = { id: b.runtime.id, tab: { id: settings.id }, url: settings.url };
  const next = addService(config, { sectionId: config.sections[0].id, name: 'Service S', type: 'slack', url: 'https://s.slack.com/' });
  const { revision } = await b.runtime.onMessage.fire({ type: 'getState' }, sender)[0];
  await b.runtime.onMessage.fire({ type: 'saveConfig', config: next.config, baseRevision: revision }, sender)[0];
  assert.equal(app.state.config.services.length, 5);
});

test('first run opens once, until it is marked done', async () => {
  const b = createFakeBrowser();
  await boot(b);
  const firstRunTabs = () => b._.tabs.filter((t) => t.url.endsWith('settings/settings.html#firstrun'));
  assert.equal(firstRunTabs().length, 1);
  const settings = { id: b.runtime.id, url: b.runtime.getURL('settings/settings.html') };
  await b.runtime.onMessage.fire({ type: 'firstRunDone' }, settings)[0];
  await boot(b);
  assert.equal(firstRunTabs().length, 1);
});

test('start at login goes to the host and is remembered', async () => {
  const b = createFakeBrowser();
  await boot(b, fixture().config);
  const settings = { id: b.runtime.id, url: b.runtime.getURL('settings/settings.html') };
  await b.runtime.onMessage.fire({ type: 'setAutostart', enabled: true }, settings)[0];
  assert.deepEqual(b._.hostInbox().filter((m) => m.type === 'autostart'), [{ type: 'autostart', enabled: true }]);
  assert.equal((await b.storage.local.get('autostart')).autostart, true);
  const [reply] = b.runtime.onMessage.fire({ type: 'getState' }, settings);
  assert.equal((await reply).autostart, true);
});

test('the raise address from the host closes its tab, shows the window and switches service', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  b._.windows[0].state = 'minimized';
  const stray = await b.tabs.create({ url: 'about:blank' });
  const [result] = b.webRequest.onBeforeRequest.fire({ type: 'main_frame', tabId: stray.id, cookieStoreId: 'firefox-default', url: `https://foyer.invalid/raise?service=${ids.D}` });
  assert.deepEqual(result, { cancel: true });
  await app.idle(); await b._.tick(); await b._.tick();
  assert.ok(!b._.tabs.some((t) => t.id === stray.id));
  assert.equal(b._.tabs.find((t) => t.id === tabOf(app, ids.D)).active, true);
  assert.notEqual(b._.windows[0].state, 'minimized');
});

test('a raise address without a service just shows the window', async () => {
  const b = createFakeBrowser();
  const app = await boot(b, fixture().config);
  const stray = await b.tabs.create({ url: 'about:blank' });
  const [result] = b.webRequest.onBeforeRequest.fire({ type: 'main_frame', tabId: stray.id, cookieStoreId: 'firefox-default', url: 'https://foyer.invalid/raise' });
  assert.deepEqual(result, { cancel: true });
  await app.idle(); await b._.tick();
  assert.ok(!b._.tabs.some((t) => t.id === stray.id));
});

test('at start, with first run done, a non-service active tab gives way to the first service of the active workspace', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  await b.storage.local.set({ firstRunDone: true });
  const blank = await b.tabs.create({ url: 'about:home', active: true });
  const app = await boot(b, config);
  await app.idle(); await b._.tick();
  const active = b._.tabs.find((t) => t.active);
  assert.equal(active.id, tabOf(app, ids.A));
  assert.ok(b._.tabs.some((t) => t.id === blank.id), 'the other tab is left alone');
});

test('at start, a service tab restored as the active tab stays active', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  await b.storage.local.set({ firstRunDone: true });
  const first = await boot(b, config);
  await first.switchTo(ids.B); await first.idle();
  const app = createApp(b, { timers: { setTimeout: () => 0 }, log: () => {} });
  app.start(); await app.ready; await app.idle(); await b._.tick();
  assert.equal(b._.tabs.find((t) => t.active).id, tabOf(app, ids.B));
});

test('at start, before first run is done, the first-run page keeps the focus', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  await boot(b, config);
  await b._.tick();
  assert.match(b._.tabs.find((t) => t.active).url, /settings\.html#firstrun$/);
});

const identityIds = (b) => b._.identities.map((i) => i.cookieStoreId).sort();

test('sync: an emptied sync store never deletes containers (logins survive)', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  const app = await boot(b, config);
  const before = identityIds(b);
  await b.storage.sync.remove(Object.keys(await b.storage.sync.get(null)));
  await app.idle();
  assert.deepEqual(identityIds(b), before);
});

test('sync: services arriving before their section keep their containers', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const before = identityIds(b);
  const secKey = `sec:${config.sections[0].id}`;
  const { [secKey]: sec } = await b.storage.sync.get(secKey);
  await b.storage.sync.remove(secKey);
  await app.idle();
  assert.deepEqual(identityIds(b), before, 'no container removed while the section is missing');
  await b.storage.sync.set({ [secKey]: sec });
  await app.idle();
  assert.equal(cookieStoreOf(app, ids.A), before.find((id) => id === cookieStoreOf(app, ids.A)));
  assert.equal(serviceTabs(b).length, 4);
});

test('sync: a service deleted on another device keeps its container for the grace period, then it goes', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  let now = 1_000_000;
  await b.storage.sync.set(packConfig(config, {}).items);
  const app = createApp(b, { timers: noTimers, log: () => {}, now: () => now });
  app.start(); await app.ready; await app.idle();
  const gone = cookieStoreOf(app, ids.C);
  await b.storage.sync.remove(`svc:${ids.C}`);
  await app.idle();
  assert.ok(b._.identities.some((i) => i.cookieStoreId === gone), 'kept at first');
  assert.equal(serviceTabs(b).length, 3, 'its tab closes');
  now += 8 * 24 * 3600 * 1000;
  await app.reconcileNow(); await app.idle();
  assert.ok(!b._.identities.some((i) => i.cookieStoreId === gone), 'removed after the grace period');
});

test('sync: an invalid synced config is not adopted; the last valid one stays', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const key = `svc:${ids.A}`;
  const { [key]: svc } = await b.storage.sync.get(key);
  await b.storage.sync.set({ [key]: { ...svc, url: 'file:///etc/passwd' } });
  await app.idle();
  assert.equal(app.state.config.services.find((s) => s.id === ids.A).url, 'https://teams.cloud.microsoft/');
  assert.ok(!b._.tabs.some((t) => String(t.url).startsWith('file:')));
});

test('the raise address from a service tab or a page link is not honoured', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const tabA = tabOf(app, ids.A);
  const url = `https://foyer.invalid/raise?service=${ids.D}`;
  b.webRequest.onBeforeRequest.fire({ type: 'main_frame', tabId: tabA, cookieStoreId: cookieStoreOf(app, ids.A), url, originUrl: 'https://teams.cloud.microsoft/' });
  const other = await b.tabs.create({ url: 'about:blank' });
  const [fromPage] = b.webRequest.onBeforeRequest.fire({ type: 'main_frame', tabId: other.id, cookieStoreId: 'firefox-default', url, originUrl: 'https://example.org/' });
  await app.idle(); await b._.tick();
  assert.ok(b._.tabs.some((t) => t.id === tabA), 'the service tab stays');
  assert.ok(b._.tabs.some((t) => t.id === other.id), 'the page tab stays');
  assert.notDeepEqual(fromPage, { cancel: true });
  assert.notEqual(b._.tabs.find((t) => t.active)?.id, tabOf(app, ids.D));
});

test('a service that never reports an unread signal is marked stale after ten minutes', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  let now = 5_000_000;
  await b.storage.sync.set(packConfig(config, {}).items);
  const app = createApp(b, { timers: noTimers, log: () => {}, now: () => now });
  app.start(); await app.ready; await app.idle();
  for (const t of b._.tabs) t.status = 'complete';
  now += 11 * 60 * 1000;
  b.alarms.onAlarm.fire({ name: 'foyer-stale' }); await app.idle();
  assert.equal(app.state.unread[ids.A]?.stale, true);
});

test('a failure during start-up still lets messages through', async () => {
  const b = createFakeBrowser();
  b.contextualIdentities.query = async () => { throw new Error('container API broken'); };
  await b.storage.sync.set(packConfig(fixture().config, {}).items);
  const app = createApp(b, { timers: noTimers, log: () => {} });
  app.start();
  const settings = { id: b.runtime.id, url: b.runtime.getURL('settings/settings.html') };
  const reply = await Promise.race([b.runtime.onMessage.fire({ type: 'getState' }, settings)[0], new Promise((r) => setTimeout(() => r('hung'), 500))]);
  assert.notEqual(reply, 'hung');
  assert.ok(reply.config);
});

test('sync: a save while another device\'s items are still arriving never deletes them', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  // The "Me" section vanishes for a moment (arriving out of order): its service D is unseen here.
  const meKey = `sec:${config.sections.find((s) => s.name === 'Me').id}`;
  await b.storage.sync.remove(meKey); await app.idle();
  assert.equal(app.state.config.services.some((s) => s.id === ids.D), false);
  const c = app.state.config;
  await app.saveConfig(updateEntity(c, 'service', ids.A, { name: 'Renamed' }), app.state.icons); await app.idle();
  const store = await b.storage.sync.get(null);
  assert.ok(store[`svc:${ids.D}`], 'the unseen service stays in sync');
  assert.equal(store[`svc:${ids.A}`].name, 'Renamed');
});

test('sync: nothing is written while the synced config is rejected (a newer device)', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  const app = await boot(b, config);
  const { meta } = await b.storage.sync.get('meta');
  await b.storage.sync.set({ meta: { ...meta, version: 99 } }); await app.idle();
  const before = JSON.stringify(await b.storage.sync.get(null));
  await assert.rejects(app.saveConfig(app.state.config, app.state.icons));
  b._.fromHost({ type: 'setGlobal', muted: true }); await app.idle(); await b._.tick();
  assert.equal(JSON.stringify(await b.storage.sync.get(null)), before);
});

test('sync: muting from the tray on a fresh device writes only the global settings', async () => {
  const b = createFakeBrowser();
  const app = await boot(b, null);
  b._.fromHost({ type: 'setGlobal', muted: true }); await app.idle(); await b._.tick();
  const store = await b.storage.sync.get(null);
  assert.deepEqual(Object.keys(store), ['meta']);
  assert.equal(store.meta.global.muted, true);
  assert.equal(app.state.config.global.muted, true);
});

test('start-up does not deadlock when switching to the first service needs a reconcile', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  await b.storage.local.set({ firstRunDone: true });
  await b.storage.sync.set(packConfig(config, {}).items);
  const realUpdate = b.tabs.update.bind(b.tabs);
  let failed = false;
  b.tabs.update = async (id, props) => { if (props?.active && !failed) { failed = true; throw new Error('tab gone'); } return realUpdate(id, props); };
  await b.tabs.create({ url: 'about:home', active: true });
  const app = createApp(b, { timers: noTimers, log: () => {} });
  app.start(); await app.ready;
  const done = await Promise.race([app.idle().then(() => 'idle'), new Promise((r) => setTimeout(() => r('deadlock'), 1000))]);
  assert.equal(done, 'idle');
});

test('native: a host that answers and then dies at once still backs off', () => {
  const b = createFakeBrowser();
  const delays = [];
  let now = 0;
  const timers = { setTimeout: (fn, ms) => { delays.push(ms); return 0; } };
  const native = createNative(b, { onMessage: () => {}, timers, log: () => {}, now: () => now });
  native.connect();
  for (let i = 0; i < 4; i++) {
    b._.ports.at(-1).onMessage.fire({ type: 'trayAvailable', available: true });
    now += 500;
    b._.ports.at(-1).onDisconnect.fire({});
    native.connect();
  }
  assert.deepEqual(delays, [1000, 2000, 4000, 8000]);
  // A connection that stayed up for a while starts the back-off again from 1 s.
  b._.ports.at(-1).onMessage.fire({ type: 'trayAvailable', available: true });
  now += 60_000;
  b._.ports.at(-1).onDisconnect.fire({});
  assert.equal(delays.at(-1), 1000);
});

test('sync: a save from a page whose view is older than the last sync change is refused', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const settings = b._.addTab({ url: b.runtime.getURL('settings/settings.html') });
  const sender = { tab: settings, url: settings.url, id: b.runtime.id };
  const seen = await b.runtime.onMessage.fire({ type: 'getState' }, sender)[0];
  // Another device adds a service while the page still shows the old view.
  const next = addService(config, { sectionId: config.sections[0].id, name: 'Remote', type: 'slack', url: 'https://remote.slack.com/' });
  await b.storage.sync.set({ [`svc:${next.id}`]: packConfig(next.config, {}).items[`svc:${next.id}`] });
  await app.idle();
  const remoteStore = cookieStoreOf(app, next.id);
  const stale = updateEntity(seen.config, 'service', ids.A, { muted: true });
  await assert.rejects(b.runtime.onMessage.fire({ type: 'saveConfig', config: stale, baseRevision: seen.revision }, sender)[0], /config-changed/);
  await app.idle();
  assert.ok((await b.storage.sync.get(`svc:${next.id}`))[`svc:${next.id}`], 'the remote service stays in sync');
  assert.ok(b._.identities.some((i) => i.cookieStoreId === remoteStore), 'and keeps its container');
  // After refreshing, the same change goes through.
  const fresh = await b.runtime.onMessage.fire({ type: 'getState' }, sender)[0];
  await b.runtime.onMessage.fire({ type: 'saveConfig', config: updateEntity(fresh.config, 'service', ids.A, { muted: true }), baseRevision: fresh.revision }, sender)[0];
  await app.idle();
  assert.equal(app.state.config.services.find((s) => s.id === ids.A).muted, true);
  assert.ok(app.state.config.services.some((s) => s.id === next.id));
});

test('a save from a page without a base revision is refused', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  await boot(b, config);
  const settings = b._.addTab({ url: b.runtime.getURL('settings/settings.html') });
  await assert.rejects(b.runtime.onMessage.fire({ type: 'saveConfig', config }, { tab: settings, url: settings.url, id: b.runtime.id })[0], /config-changed/);
});

test('a reload that changes nothing (the echo of our own save) keeps the revision, so a quick second edit is accepted', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  const settings = b._.addTab({ url: b.runtime.getURL('settings/settings.html') });
  const sender = { tab: settings, url: settings.url, id: b.runtime.id };
  const first = await b.runtime.onMessage.fire({ type: 'getState' }, sender)[0];
  await b.runtime.onMessage.fire({ type: 'saveConfig', config: updateEntity(first.config, 'service', ids.A, { muted: true }), baseRevision: first.revision }, sender)[0];
  const after = await b.runtime.onMessage.fire({ type: 'getState' }, sender)[0];
  await app.idle(); // the storage.onChanged echo of that save has been handled
  await b.runtime.onMessage.fire({ type: 'saveConfig', config: updateEntity(after.config, 'service', ids.A, { notificationsEnabled: false }), baseRevision: after.revision }, sender)[0];
  await app.idle();
  assert.equal(app.state.config.services.find((s) => s.id === ids.A).notificationsEnabled, false);
});

test('revisions from an earlier background run never match a new one', async () => {
  const { config } = fixture();
  const one = createFakeBrowser();
  const two = createFakeBrowser();
  const a = await boot(one, config);
  const b = await boot(two, config);
  assert.notEqual(a.state.revision, b.state.revision);
});

test('a storage change that leaves the config as it was does not change the revision', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  const app = await boot(b, config);
  const before = app.state.revision;
  await b.storage.sync.set({ ...app.state.items }); // the same items again, as our own write's echo
  await app.idle();
  assert.equal(app.state.revision, before);
});

test('a service tab\'s favicon becomes its site icon; other tabs are ignored', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  await b.storage.sync.set(packConfig(config, {}).items);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const fetch = async () => ({ ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => png.buffer });
  const app = createApp(b, { timers: noTimers, log: () => {}, fetch });
  app.start(); await app.ready; await app.idle();
  const before = b._.sidebarMessages.length;
  b.tabs.onUpdated.fire(tabOf(app, ids.A), { favIconUrl: 'https://a.example/favicon.png' }, b._.tabs.find((t) => t.id === tabOf(app, ids.A)));
  const stray = b._.addTab({ url: 'https://elsewhere.example/' });
  b.tabs.onUpdated.fire(stray.id, { favIconUrl: 'https://elsewhere.example/favicon.png' }, stray);
  await app.idle();
  const settings = b._.addTab({ url: b.runtime.getURL('settings/settings.html') });
  const st = await b.runtime.onMessage.fire({ type: 'getState' }, { tab: settings, url: settings.url, id: b.runtime.id })[0];
  assert.match(st.siteIcons[ids.A], /^data:image\/png;base64,/);
  assert.equal(Object.keys(st.siteIcons).length, 1);
  assert.ok(b._.sidebarMessages.slice(before).some((m) => m?.type === 'changed'), 'the sidebar is told to redraw');
});

test('a service page\'s icon list is used; a page that is not a service is ignored', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  await b.storage.sync.set(packConfig(config, {}).items);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const fetched = [];
  const fetch = async (url) => { fetched.push(url); return { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => png.buffer }; };
  const app = createApp(b, { timers: noTimers, log: () => {}, fetch });
  app.start(); await app.ready; await app.idle();
  const tab = b._.tabs.find((t) => t.id === tabOf(app, ids.A));
  const candidates = [{ href: 'https://a.example/touch.png', size: 180 }];
  await b.runtime.onMessage.fire({ type: 'iconCandidates', candidates }, { tab, url: tab.url, id: b.runtime.id })[0];
  const stray = b._.addTab({ url: 'https://elsewhere.example/' });
  await b.runtime.onMessage.fire({ type: 'iconCandidates', candidates: [{ href: 'https://elsewhere.example/x.png', size: 180 }] }, { tab: stray, url: stray.url, id: b.runtime.id })[0];
  await app.idle();
  assert.deepEqual(fetched, ['https://a.example/touch.png']);
});

test('icons from a sign-in page are ignored; a page on another site the service settles on gives its icon', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  await b.storage.sync.set(packConfig(config, {}).items);
  const fetched = [];
  const fetch = async (url) => { fetched.push(url); return { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => new Uint8Array([1]).buffer }; };
  const app = createApp(b, { timers: noTimers, log: () => {}, fetch });
  app.start(); await app.ready; await app.idle();
  const tab = b._.tabs.find((t) => t.id === tabOf(app, ids.A));
  const idpUrl = 'https://login.microsoftonline.com/common/oauth2/authorize';
  await b.runtime.onMessage.fire({ type: 'iconCandidates', candidates: [{ href: 'https://aadcdn.example/t.png', size: 180 }] }, { tab: { ...tab, url: idpUrl }, url: idpUrl, id: b.runtime.id })[0];
  b.tabs.onUpdated.fire(tab.id, { favIconUrl: 'https://login.microsoftonline.com/f.ico' }, { ...tab, url: idpUrl });
  await app.idle();
  assert.deepEqual(fetched, []);
  const settled = 'https://teams.live-example.net/v2/';
  await b.runtime.onMessage.fire({ type: 'iconCandidates', candidates: [{ href: 'https://teams.live-example.net/t.png', size: 180 }] }, { tab: { ...tab, url: settled }, url: settled, id: b.runtime.id })[0];
  await app.idle();
  assert.deepEqual(fetched, ['https://teams.live-example.net/t.png']);
});

const ask = async (b, message) => {
  const [answer] = b.runtime.onMessage.fire(message, { id: b.runtime.id, url: b.runtime.getURL('sidebar/sidebar.html') });
  return answer;
};
const settled = () => new Promise((r) => setImmediate(r)); // the scheme is applied after the queue is idle
const overrides = (b) => b.browserSettings.overrideContentColorScheme.calls.map((c) => c.value);

test('colour scheme: the window follows the global choice, pages follow the shown service', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  assert.deepEqual(b.theme.calls, [], 'nothing is touched while everything is on System');
  await app.setLocal({ colourScheme: 'dark', serviceScheme: { [ids.B]: 'light' } });
  await app.switchTo(ids.A);
  await app.idle();
  await settled();
  assert.deepEqual(b.theme.calls, [{ update: { colors: {}, properties: { color_scheme: 'dark' } } }]);
  assert.equal(overrides(b).at(-1), 'dark', 'a service that follows Foyer gets the global choice');
  await app.switchTo(ids.B);
  await app.idle();
  await settled();
  assert.equal(overrides(b).at(-1), 'light', 'a service with its own choice gets it');
  assert.equal(b.theme.calls.length, 1, 'the window keeps the global choice');
  await app.switchTo(ids.C);
  await app.idle();
  await settled();
  assert.equal(overrides(b).at(-1), 'dark');
  await app.setLocal({ colourScheme: 'system' });
  assert.deepEqual(b.theme.calls.at(-1), { reset: true });
});

test('colour scheme: a service set to System follows the desktop, not the window theme', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  await app.setLocal({ colourScheme: 'dark', serviceScheme: { [ids.A]: 'system' } });
  await app.switchTo(ids.A);
  await app.idle();
  assert.equal(overrides(b).at(-1), 'system', 'without a report from the host, Firefox decides');
  b._.fromHost({ type: 'colourScheme', scheme: 'light' });
  await app.idle();
  await new Promise((r) => setImmediate(r));
  assert.equal(overrides(b).at(-1), 'light');
  b._.fromHost({ type: 'colourScheme', scheme: 'dark' });
  await new Promise((r) => setImmediate(r));
  assert.equal(overrides(b).at(-1), 'dark');
  assert.equal((await ask(b, { type: 'getState' })).systemScheme, 'dark');
});

test('colour scheme: quick switches apply in order, and the last shown service wins', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  await app.setLocal({ serviceScheme: { [ids.A]: 'dark', [ids.B]: 'light' } });
  const realQuery = b.tabs.query;
  const held = []; // each tab query answers with what was active when it was asked, but only when released
  b.tabs.query = (q) => { const answer = realQuery(q); return new Promise((resolve) => held.push(() => resolve(answer))); };
  const tick = () => new Promise((r) => setImmediate(r));
  await b.tabs.update(tabOf(app, ids.A), { active: true });
  const first = app.setLocal({ colourScheme: 'system' });
  for (let i = 0; i < 10; i += 1) await tick();
  await b.tabs.update(tabOf(app, ids.B), { active: true });
  const second = app.setLocal({ colourScheme: 'system' });
  for (let i = 0; i < 10; i += 1) await tick();
  // Answer the newest question first, as a slow first query would allow, until nothing is left waiting.
  for (let i = 0; i < 20; i += 1) { held.pop()?.(); await tick(); }
  await Promise.all([first, second]);
  assert.equal(overrides(b).at(-1), 'light', 'the service that is shown decides, whatever order the answers came in');
});

/** A page's matchMedia the way Firefox answers it: the override changes prefers-color-scheme, so a taint is visible. */
const desktopMedia = (b, desktop) => () => ({ matches: (b.browserSettings.overrideContentColorScheme.value === 'system' ? desktop : b.browserSettings.overrideContentColorScheme.value) === 'dark' });

test('colour scheme: with no report from the host, the pages use the desktop scheme read before any override', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config, { matchMedia: desktopMedia(b, 'dark') });
  assert.equal((await ask(b, { type: 'getState' })).systemScheme, 'dark', 'a concrete scheme for Foyer\'s own pages');
  await app.setLocal({ serviceScheme: { [ids.A]: 'light' } });
  await app.switchTo(ids.A);
  await app.idle();
  assert.equal(overrides(b).at(-1), 'light');
  assert.equal((await ask(b, { type: 'getState' })).systemScheme, 'dark', 'the service\'s override does not flip the pages');
  await app.switchTo(ids.B);
  await app.idle();
  assert.equal(overrides(b).at(-1), 'system', 'a service on System is still left to Firefox without a host report');
  b._.fromHost({ type: 'colourScheme', scheme: 'light' });
  await new Promise((r) => setImmediate(r));
  assert.equal((await ask(b, { type: 'getState' })).systemScheme, 'light', 'the host stays authoritative');
});

/** Like desktopMedia, but the desktop can change while Foyer runs, and change listeners are told (as Firefox does). */
function liveDesktopMedia(b, desktop) {
  const listeners = new Set();
  const media = () => ({
    get matches() { return (b.browserSettings.overrideContentColorScheme.value === 'system' ? desktop : b.browserSettings.overrideContentColorScheme.value) === 'dark'; },
    addEventListener: (type, f) => { if (type === 'change') listeners.add(f); },
  });
  media.setDesktop = (value) => { desktop = value; for (const f of listeners) f(); };
  return media;
}

test('colour scheme: an override left from an earlier run is cleared at start-up, so the desktop is still read', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  b.browserSettings.overrideContentColorScheme.value = 'dark';
  await boot(b, config, { matchMedia: desktopMedia(b, 'light') });
  assert.equal((await ask(b, { type: 'getState' })).systemScheme, 'light', 'the desktop, not the leftover override');
});

test('colour scheme: a desktop change while Foyer runs reaches the pages without a host report', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const media = liveDesktopMedia(b, 'light');
  const app = await boot(b, config, { matchMedia: media });
  assert.equal((await ask(b, { type: 'getState' })).systemScheme, 'light');
  media.setDesktop('dark');
  await app.idle();
  await new Promise((r) => setImmediate(r));
  assert.equal((await ask(b, { type: 'getState' })).systemScheme, 'dark');
  // While the shown service forces a scheme, the page query reads back that choice: it must not pass for the desktop.
  await app.setLocal({ serviceScheme: { [ids.A]: 'light' } });
  await app.switchTo(ids.A);
  await app.idle();
  media.setDesktop('dark');
  await new Promise((r) => setImmediate(r));
  assert.equal((await ask(b, { type: 'getState' })).systemScheme, 'dark', 'the forced light is not taken for the desktop');
});

test('colour scheme: a page colour query without change events is still read at start-up', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  await boot(b, config, { matchMedia: desktopMedia(b, 'dark') });
  assert.equal((await ask(b, { type: 'getState' })).systemScheme, 'dark');
});

test('colour scheme: a page colour query that throws at start-up only loses the fallback, not the start', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const logged = [];
  const app = await boot(b, config, { matchMedia: () => { throw new Error('no media queries here'); }, log: (...a) => logged.push(a) });
  assert.equal((await ask(b, { type: 'getState' })).systemScheme, null, 'no scheme is guessed');
  await app.switchTo(ids.A);
  await app.idle();
  assert.equal(b.browserSettings.overrideContentColorScheme.value, 'system', 'start-up went on and the shown service is still handled');
  await app.setLocal({ serviceScheme: { [ids.A]: 'dark' } });
  assert.equal(overrides(b).at(-1), 'dark', 'and its own choice is still applied');
  assert.ok(logged.some(([m]) => /colour scheme/.test(m)), 'the failure is logged');
});

test('colour scheme: a change in Settings is applied at once to the shown service', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  await app.switchTo(ids.A);
  await app.idle();
  await ask(b, { type: 'setLocal', patch: { serviceScheme: { [ids.A]: 'dark' } } });
  assert.equal(overrides(b).at(-1), 'dark');
  await ask(b, { type: 'setLocal', patch: { colourScheme: 'light', serviceScheme: {} } });
  assert.equal(overrides(b).at(-1), 'light');
});

test('colour scheme: a service that is removed loses its own choice', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const app = await boot(b, config);
  await app.setLocal({ serviceScheme: { [ids.A]: 'dark', [ids.B]: 'light' } });
  await app.saveConfig(removeEntity(config, 'service', ids.A), {});
  await app.idle();
  assert.deepEqual(app.state.local.serviceScheme, { [ids.B]: 'light' });
  assert.deepEqual((await b.storage.local.get('local')).local.serviceScheme, { [ids.B]: 'light' });
});

test('saveConfig: a failure after the config is committed does not make the save look failed', async () => {
  const b = createFakeBrowser();
  const { config, ids } = fixture();
  const logged = [];
  const app = await boot(b, config, { log: (...a) => logged.push(a) });
  await app.setLocal({ serviceScheme: { [ids.A]: 'dark' } });
  const set = b.storage.local.set;
  b.storage.local.set = async (o) => { if ('local' in o) throw new Error('disk full'); return set(o); };
  const next = removeEntity(config, 'service', ids.A);
  await app.saveConfig(next, {});
  assert.ok(!app.state.config.services.some((s) => s.id === ids.A), 'the save took effect');
  assert.ok(logged.some((a) => String(a[0]).includes('foyer')), 'and the failed clean-up was logged');
});

test('dock: the sidebar is told of a dock only when the host says so', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  await boot(b, config);
  assert.equal((await ask(b, { type: 'getState' })).dock, false, 'no hello answer: an older host, no dock');
  b._.fromHost({ type: 'hello', version: 1, dock: true });
  assert.equal((await ask(b, { type: 'getState' })).dock, true);
  assert.ok(b._.sidebarMessages.some((m) => m.type === 'changed'));
});

test('settings target: the sidebar sends the Settings page to a group, once', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  await boot(b, config);
  let opened = 0;
  b.runtime.openOptionsPage = async () => { opened += 1; };
  await ask(b, { type: 'openSettings', target: { kind: 'newSection', workspaceId: config.workspaces[0].id } });
  assert.equal(opened, 1);
  assert.deepEqual(await ask(b, { type: 'takeSettingsTarget' }), { kind: 'newSection', workspaceId: config.workspaces[0].id, sectionId: undefined, id: undefined });
  assert.equal(await ask(b, { type: 'takeSettingsTarget' }), null, 'taken once');
  await ask(b, { type: 'openSettings', target: { kind: 'bogus' } });
  assert.equal(await ask(b, { type: 'takeSettingsTarget' }), null, 'unknown targets are ignored, Settings still opens');
  assert.equal(opened, 2);
});

test('settings target: a target nobody takes soon goes stale, and a failed open drops it', async () => {
  const b = createFakeBrowser();
  const { config } = fixture();
  let clock = 1_000_000;
  await boot(b, config, { now: () => clock });
  const target = { kind: 'newSection', workspaceId: config.workspaces[0].id };
  await ask(b, { type: 'openSettings', target });
  clock += 11_000;
  assert.equal(await ask(b, { type: 'takeSettingsTarget' }), null, 'a Settings visit long after the click does not act on it');
  b.runtime.openOptionsPage = async () => { throw new Error('no options page'); };
  await assert.rejects(ask(b, { type: 'openSettings', target }));
  b.runtime.openOptionsPage = async () => {};
  assert.equal(await ask(b, { type: 'takeSettingsTarget' }), null, 'a target whose page never opened is dropped');
});
