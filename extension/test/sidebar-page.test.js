/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The sidebar page itself (sidebar.js) in jsdom, against a stub background. */
import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createEmptyConfig, createLocalState, addSection, addService } from '../lib/config.js';
import { computeTotals } from '../lib/totals.js';

const html = readFileSync(new URL('../sidebar/sidebar.html', import.meta.url), 'utf8').replace(/<script[^>]*><\/script>/, '');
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
