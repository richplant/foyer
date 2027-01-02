/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The sidebar page itself (sidebar.js) in jsdom, against a stub background. */
import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { pageHtml } from './page-html.js';
import { createEmptyConfig, createLocalState, addSection, addService } from '../lib/config.js';
import { computeTotals } from '../lib/totals.js';

const html = pageHtml('sidebar/sidebar.html');
const messages = JSON.parse(readFileSync(new URL('../_locales/en/messages.json', import.meta.url), 'utf8'));
let loads = 0;

function state(revision = 1) {
  let c = createEmptyConfig();
  const sec = addSection(c, { workspaceId: c.workspaces[0].id, name: 'Acme', tag: 'ACM', colour: '#2b6cb0' }); c = sec.config;
  const svc = addService(c, { sectionId: sec.id, name: 'Acme Chat', type: 'generic', url: 'https://example.com/' }); c = svc.config;
  return { config: c, local: createLocalState(c), totals: computeTotals(c, {}), activeServiceId: svc.id, icons: {}, revision, serviceId: svc.id, sectionId: sec.id };
}

/** Loads a fresh copy of the page. `handle(message)` plays the background. */
async function open(handle) {
  const dom = new JSDOM(html, { pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  const listeners = [];
  const sent = [];
  globalThis.browser = {
    i18n: { getMessage: (k) => messages[k]?.message ?? '' },
    runtime: {
      sendMessage: async (m) => { sent.push(m); return handle(m); },
      onMessage: { addListener: (f) => listeners.push(f) },
      openOptionsPage: () => {},
    },
  };
  await import(`../sidebar/sidebar.js?load=${++loads}`);
  const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };
  await settle();
  return { doc: dom.window.document, sent, settle, changed: async () => { for (const f of listeners) f({ type: 'changed' }); await settle(); } };
}

const status = (doc) => doc.getElementById('status').textContent;
afterEach(() => mock.timers.reset());

test('keyboard focus stays on the same control after a redraw', async () => {
  const s = state();
  const page = await open((m) => (m.type === 'getState' ? s : null));
  page.doc.querySelector(`.section-header[data-section-id="${s.sectionId}"]`).focus();
  await page.changed();
  assert.equal(page.doc.activeElement.dataset.sectionId, s.sectionId);
});

test('an open page-tools list stays open after a redraw', async () => {
  const s = state();
  const page = await open((m) => (m.type === 'getState' ? s : null));
  page.doc.querySelector('[data-action="tools"]').click();
  await page.changed();
  assert.equal(page.doc.querySelector('.menu').hidden, false);
  assert.equal(page.doc.querySelector('[data-action="tools"]').getAttribute('aria-expanded'), 'true');
});

test('a refused save is explained in the status line and the view refreshes', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const s = state(1);
  let current = s;
  const page = await open((m) => {
    if (m.type === 'getState') return current;
    if (m.type === 'saveConfig') { current = state(2); throw new Error('config-changed'); }
    return null;
  });
  page.doc.querySelector('[data-action="tools"]').click();
  page.doc.querySelector('.menu [data-action="toggleMute"]').click();
  await page.settle();
  mock.timers.tick(100);
  assert.equal(status(page.doc), messages.configChanged.message);
  assert.equal(page.sent.filter((m) => m.type === 'getState').length, 2);
});

test('while the background is starting, only one retry runs however many refreshes were asked for', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let ready = false;
  const page = await open((m) => { if (m.type !== 'getState') return null; if (!ready) throw new Error('not ready'); return state(); });
  await page.changed();
  await page.changed(); // three refreshes have failed now
  mock.timers.tick(100);
  assert.equal(status(page.doc), messages.sidebarNotReady.message);
  const calls = () => page.sent.filter((m) => m.type === 'getState').length;
  const before = calls();
  mock.timers.tick(1000);
  await page.settle();
  assert.equal(calls() - before, 1, 'one retry, not one per failed refresh');
  ready = true;
  mock.timers.tick(1000);
  await page.settle();
  assert.equal(status(page.doc), '');
  const after = calls();
  mock.timers.tick(5000);
  await page.settle();
  assert.equal(calls(), after, 'no retries once it worked');
});

test('the same message said twice is announced twice, and a passing message clears itself', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const page = await open((m) => (m.type === 'getState' ? state() : m.type === 'currentUrl' ? 'https://example.com/' : null));
  // Copying fails here (jsdom has no clipboard), which gives a passing message to announce.
  const hide = () => { page.doc.querySelector('.menu [data-action="copyAddress"]').click(); };
  hide(); await page.settle(); mock.timers.tick(100); await page.settle();
  assert.equal(status(page.doc), messages.copyFailed.message);
  hide(); await page.settle();
  assert.equal(status(page.doc), '', 'cleared first, so the repeat is a change screen readers announce');
  mock.timers.tick(100); await page.settle();
  assert.equal(status(page.doc), messages.copyFailed.message);
  mock.timers.tick(10_000); await page.settle();
  assert.equal(status(page.doc), '');
});

test('the active tile shows the focus colour when it has keyboard focus', () => {
  const css = readFileSync(new URL('../sidebar/sidebar.css', import.meta.url), 'utf8');
  const active = css.indexOf('.svc.on {');
  const focused = css.search(/\.svc\.on:focus-visible\s*\{[^}]*var\(--focus\)/);
  assert.ok(active >= 0 && focused > active, 'a .svc.on:focus-visible rule using --focus follows .svc.on');
});

test('a passing message does not wipe the "starting" notice while the background is still down', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let down = false;
  const page = await open((m) => {
    if (m.type === 'getState') { if (down) throw new Error('restarting'); return state(); }
    return m.type === 'currentUrl' ? 'https://example.com/' : null;
  });
  down = true; // the background restarts after the sidebar has drawn
  await page.changed();
  mock.timers.tick(100); await page.settle();
  assert.equal(status(page.doc), messages.sidebarNotReady.message);
  page.doc.querySelector('.menu [data-action="copyAddress"]').click(); await page.settle();
  mock.timers.tick(100); await page.settle();
  assert.equal(status(page.doc), messages.copyFailed.message);
  mock.timers.tick(8000); await page.settle();
  assert.equal(status(page.doc), messages.sidebarNotReady.message, 'the notice comes back while still not ready');
});

test('the global colour scheme is applied to the page itself, not left to prefers-color-scheme', async () => {
  const s = { ...state(), systemScheme: 'dark' };
  const page = await open((m) => (m.type === 'getState' ? s : null));
  assert.equal(page.doc.documentElement.dataset.scheme, 'dark', 'System is the desktop scheme the host reported');
  s.local = { ...s.local, colourScheme: 'light' };
  await page.changed();
  assert.equal(page.doc.documentElement.dataset.scheme, 'light');
  s.local = { ...s.local, colourScheme: 'system' }; s.systemScheme = null;
  await page.changed();
  assert.equal(page.doc.documentElement.dataset.scheme, undefined, 'unknown: follow prefers-color-scheme');
});

test('the Settings entry of the page-tools list opens Settings, with no service shown too', async () => {
  const s = { ...state(), activeServiceId: null };
  const page = await open((m) => (m.type === 'getState' ? s : null));
  let opened = 0;
  globalThis.browser.runtime.openOptionsPage = () => { opened += 1; };
  page.doc.querySelector('[data-action="tools"]').click();
  page.doc.querySelector('.menu [data-action="settings"]').click();
  await page.settle();
  assert.equal(opened, 1);
});

test('room for the docked Firefox buttons is reserved only when the host reported the dock', async () => {
  const s = state();
  const page = await open((m) => (m.type === 'getState' ? s : null));
  assert.equal('dock' in page.doc.getElementById('root').dataset, false);
  s.dock = true;
  await page.changed();
  assert.equal('dock' in page.doc.getElementById('root').dataset, true);
  s.dock = false;
  await page.changed();
  assert.equal('dock' in page.doc.getElementById('root').dataset, false);
});

const header = (doc, id) => doc.querySelector(`.section-header[data-section-id="${id}"]`);

test('the chevron folds at once; the name waits for a possible double-click', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const s = state();
  const page = await open((m) => (m.type === 'getState' ? s : null));
  const folds = () => page.sent.filter((m) => m.type === 'setLocal');
  header(page.doc, s.sectionId).querySelector('.chev').click();
  await page.settle();
  assert.equal(folds().length, 1, 'the chevron folds immediately');
  header(page.doc, s.sectionId).querySelector('.name').click();
  await page.settle();
  assert.equal(folds().length, 1, 'a click on the name is held back');
  mock.timers.tick(300);
  await page.settle();
  assert.equal(folds().length, 2, 'and folds once no second click came');
  assert.deepEqual(folds()[1].patch.collapsed, { [s.sectionId]: true });
});

test('double-clicking a group name renames it in place without folding; Enter saves through the revision-checked save', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const s = state();
  const page = await open((m) => (m.type === 'getState' ? s : null));
  const name = () => header(page.doc, s.sectionId).querySelector('.name');
  name().dispatchEvent(new page.doc.defaultView.MouseEvent('click', { bubbles: true, detail: 1 }));
  name().dispatchEvent(new page.doc.defaultView.MouseEvent('click', { bubbles: true, detail: 2 }));
  name().dispatchEvent(new page.doc.defaultView.MouseEvent('dblclick', { bubbles: true, detail: 2 }));
  await page.settle(); mock.timers.tick(500); await page.settle();
  assert.equal(page.sent.filter((m) => m.type === 'setLocal').length, 0, 'no fold, not even a late one');
  const input = page.doc.querySelector('input.rename');
  assert.ok(input && page.doc.activeElement === input, 'the field has focus');
  assert.equal(input.value, 'Acme');
  input.value = '  Acme Ltd ';
  input.dispatchEvent(new page.doc.defaultView.Event('input', { bubbles: true }));
  input.dispatchEvent(new page.doc.defaultView.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await page.settle();
  const save = page.sent.find((m) => m.type === 'saveConfig');
  assert.equal(save.config.sections[0].name, 'Acme Ltd');
  assert.equal(save.baseRevision, s.revision);
  assert.equal(page.doc.querySelector('input.rename'), null);
});

test('Escape drops a rename, and an empty name is refused with a message', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const s = state();
  const page = await open((m) => (m.type === 'getState' ? s : null));
  const key = (input, k) => input.dispatchEvent(new page.doc.defaultView.KeyboardEvent('keydown', { key: k, bubbles: true }));
  header(page.doc, s.sectionId).dispatchEvent(new page.doc.defaultView.KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
  let input = page.doc.querySelector('input.rename');
  assert.ok(input, 'F2 on the focused header starts a rename');
  input.value = 'Changed'; input.dispatchEvent(new page.doc.defaultView.Event('input', { bubbles: true }));
  key(input, 'Escape'); await page.settle();
  assert.equal(page.sent.some((m) => m.type === 'saveConfig'), false);
  assert.equal(header(page.doc, s.sectionId).querySelector('.name').textContent, 'Acme');
  header(page.doc, s.sectionId).dispatchEvent(new page.doc.defaultView.KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
  input = page.doc.querySelector('input.rename');
  input.value = '   '; input.dispatchEvent(new page.doc.defaultView.Event('input', { bubbles: true }));
  key(input, 'Enter'); await page.settle(); mock.timers.tick(100); await page.settle();
  assert.equal(page.sent.some((m) => m.type === 'saveConfig'), false, 'the old name stays');
  assert.equal(status(page.doc), messages.groupNameEmpty.message);
});

test('leaving the field saves the rename', async () => {
  const s = state();
  const page = await open((m) => (m.type === 'getState' ? s : null));
  header(page.doc, s.sectionId).dispatchEvent(new page.doc.defaultView.KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
  const input = page.doc.querySelector('input.rename');
  input.value = 'Renamed'; input.dispatchEvent(new page.doc.defaultView.Event('input', { bubbles: true }));
  input.blur(); await page.settle();
  assert.equal(page.sent.find((m) => m.type === 'saveConfig')?.config.sections[0].name, 'Renamed');
});

test('a group header has a context menu: rename, fold, add a service, group settings', async () => {
  const s = state();
  const page = await open((m) => (m.type === 'getState' ? s : null));
  const menu = page.doc.getElementById('group-menu');
  assert.equal(menu.hidden, true);
  header(page.doc, s.sectionId).dispatchEvent(new page.doc.defaultView.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  assert.equal(menu.hidden, false);
  assert.deepEqual([...menu.querySelectorAll('button')].map((b) => b.dataset.groupAction), ['rename', 'fold', 'addService', 'groupSettings']);
  menu.querySelector('[data-group-action="addService"]').click(); await page.settle();
  assert.deepEqual(page.sent.at(-1), { type: 'openSettings', target: { kind: 'addService', sectionId: s.sectionId } });
  assert.equal(menu.hidden, true);
  header(page.doc, s.sectionId).dispatchEvent(new page.doc.defaultView.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  menu.querySelector('[data-group-action="groupSettings"]').click(); await page.settle();
  assert.deepEqual(page.sent.at(-1), { type: 'openSettings', target: { kind: 'section', id: s.sectionId } });
  header(page.doc, s.sectionId).dispatchEvent(new page.doc.defaultView.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  menu.querySelector('[data-group-action="fold"]').click(); await page.settle();
  assert.deepEqual(page.sent.at(-1).patch, { collapsed: { [s.sectionId]: true } });
  header(page.doc, s.sectionId).dispatchEvent(new page.doc.defaultView.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  menu.querySelector('[data-group-action="rename"]').click(); await page.settle();
  assert.ok(page.doc.querySelector('input.rename'));
  page.doc.dispatchEvent(new page.doc.defaultView.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
});

test('a right-click in the rename field leaves the native text menu alone and keeps the edit open', async () => {
  const s = state();
  const page = await open((m) => (m.type === 'getState' ? s : null));
  header(page.doc, s.sectionId).dispatchEvent(new page.doc.defaultView.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  page.doc.getElementById('group-menu').querySelector('[data-group-action="rename"]').click(); await page.settle();
  const input = page.doc.querySelector('input.rename');
  const event = new page.doc.defaultView.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  input.dispatchEvent(event);
  await page.settle();
  assert.equal(event.defaultPrevented, false, 'the browser\'s own menu for the text field still opens');
  assert.equal(page.doc.getElementById('group-menu').hidden, true);
  assert.equal(page.doc.querySelector('input.rename'), input, 'still editing, the field was not replaced');
  assert.equal(page.doc.activeElement, input);
  assert.equal(page.sent.filter((m) => m.type === 'saveConfig').length, 0, 'nothing was committed');
});

test('Escape closes the group menu and returns to the header', async () => {
  const s = state();
  const page = await open((m) => (m.type === 'getState' ? s : null));
  header(page.doc, s.sectionId).dispatchEvent(new page.doc.defaultView.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  page.doc.dispatchEvent(new page.doc.defaultView.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(page.doc.getElementById('group-menu').hidden, true);
  assert.equal(page.doc.activeElement, header(page.doc, s.sectionId));
});

test('"New group" opens Settings with a new group for the current workspace', async () => {
  const s = state();
  const page = await open((m) => (m.type === 'getState' ? s : null));
  page.doc.querySelector('.new-group').click(); await page.settle();
  assert.deepEqual(page.sent.at(-1), { type: 'openSettings', target: { kind: 'newSection', workspaceId: s.config.workspaces[0].id } });
});

test('an empty group\'s add-service tile opens Settings at that group\'s add-service form', async () => {
  const s = state();
  s.config = { ...s.config, services: [] };
  const page = await open((m) => (m.type === 'getState' ? s : null));
  page.doc.querySelector('.add-service').click(); await page.settle();
  assert.deepEqual(page.sent.at(-1), { type: 'openSettings', target: { kind: 'addService', sectionId: s.sectionId } });
  assert.equal(page.doc.querySelector('.notice'), null);
});

test('the layout gives the dashed tiles a label only where it fits on one line', () => {
  const css = readFileSync(new URL('../sidebar/sidebar.css', import.meta.url), 'utf8');
  assert.match(css, /@container sidebar \(min-width: 114px\) \{\s*\.new-group \{[^}]*width: auto/);
  assert.match(css, /@container sidebar \(min-width: 134px\) \{\s*\.add-service \{ width: auto/);
  assert.match(css, /\.new-group \.label, \.add-service \.label \{ display: none; white-space: nowrap; \}/);
});

test('a folded group\'s unread badge never sits on top of its tag chip', () => {
  const css = readFileSync(new URL('../sidebar/sidebar.css', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/\.section\.collapsed \.section-header \.badge \{([^}]*)\}/g)].map((m) => m[1]);
  assert.equal(rules.length, 2, 'one rule for the narrow range and one for the rail');
  for (const r of rules) assert.doesNotMatch(r, /position:\s*absolute/);
  assert.equal(css.match(/\.section\.collapsed \.section-header \{ flex-wrap: wrap;/g)?.length, 2);
});

test('the sidebar stylesheet\'s braces balance, so no rule is silently dropped', () => {
  const css = readFileSync(new URL('../sidebar/sidebar.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  for (const c of css) {
    if (c === '{') depth += 1;
    if (c === '}') { depth -= 1; assert.ok(depth >= 0, 'a closing brace with nothing open'); }
  }
  assert.equal(depth, 0);
});

test('the New group tile never grows wider than the space it has', () => {
  const css = readFileSync(new URL('../sidebar/sidebar.css', import.meta.url), 'utf8');
  assert.match(css, /\.new-group \{ align-self: flex-start; margin-left: 10px; max-width: calc\(100% - 10px\); \}/);
});
