/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The colour scheme controls on the settings page, in jsdom against a stub background. (One test file: settings.js loads once per process.) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createEmptyConfig, createLocalState, addSection, addService } from '../lib/config.js';

const html = readFileSync(new URL('../settings/settings.html', import.meta.url), 'utf8').replace(/<script[^>]*><\/script>/g, '');
const messages = JSON.parse(readFileSync(new URL('../_locales/en/messages.json', import.meta.url), 'utf8'));
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };

test('the global scheme and each service\'s own scheme are chosen per computer', async () => {
  let config = createEmptyConfig();
  const sec = addSection(config, { workspaceId: config.workspaces[0].id, name: 'Acme', tag: 'ACM', colour: '#2b6cb0' }); config = sec.config;
  const svc = addService(config, { sectionId: sec.id, name: 'Acme Chat', type: 'generic', url: 'https://example.com/' }); config = svc.config;
  let local = { ...createLocalState(config), colourScheme: 'dark', serviceScheme: { other: 'light' } };
  let systemScheme = 'light';
  const dom = new JSDOM(html, { url: 'moz-extension://foyer/settings/settings.html', pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.location = dom.window.location;
  const sent = [];
  let listener;
  globalThis.browser = {
    i18n: { getMessage: (k) => messages[k]?.message ?? '' },
    runtime: {
      sendMessage: async (m) => {
        sent.push(m);
        if (m.type === 'setLocal') { local = { ...local, ...m.patch }; return null; }
        return m.type === 'getState' ? { config, local, icons: {}, siteIcons: {}, autostart: false, revision: 1, trayAvailable: true, systemScheme } : null;
      },
      onMessage: { addListener: (fn) => { listener = fn; } },
      getURL: (p) => `moz-extension://foyer/${p}`,
    },
    permissions: { request: async () => true },
  };
  await import('../settings/settings.js');
  await settle();
  const pick = (select, value) => { select.value = value; select.dispatchEvent(new dom.window.Event('change')); };
  const choices = (select) => [...select.options].map((o) => o.value);
  const selectIn = (scope, label) => [...document.querySelectorAll(`${scope} label`)].find((l) => l.textContent.startsWith(label)).querySelector('select');
  const redraw = async () => { await listener({ type: 'changed' }); await settle(); };

  const global = selectIn('body', messages.colourScheme.message);
  assert.deepEqual(choices(global), ['system', 'light', 'dark']);
  assert.equal(global.value, 'dark');
  assert.equal(document.documentElement.dataset.scheme, 'dark', 'the page itself follows the global choice');
  pick(global, 'light');
  await settle();
  assert.deepEqual(sent.at(-1), { type: 'setLocal', patch: { colourScheme: 'light' } });
  await redraw();
  assert.equal(document.documentElement.dataset.scheme, 'light');
  systemScheme = null;
  pick(selectIn('body', messages.colourScheme.message), 'system');
  await settle(); await redraw();
  assert.equal(document.documentElement.dataset.scheme, undefined, 'System with no report from the host: prefers-color-scheme decides');
  systemScheme = 'dark';
  await redraw();
  assert.equal(document.documentElement.dataset.scheme, 'dark', 'System is the desktop scheme the host reported');

  document.querySelector(`.service[data-service-id="${svc.id}"] button[aria-expanded]`).click();
  const own = selectIn('.editor', messages.serviceColourScheme.message);
  assert.deepEqual(choices(own), ['follow', 'system', 'light', 'dark']);
  assert.equal(own.value, 'follow');
  assert.equal(own.options[0].textContent, messages.schemeFollow.message);
  pick(own, 'dark');
  await settle();
  assert.deepEqual(sent.at(-1), { type: 'setLocal', patch: { serviceScheme: { other: 'light', [svc.id]: 'dark' } } });
  await redraw();
  const again = selectIn('.editor', messages.serviceColourScheme.message);
  assert.equal(again.value, 'dark');
  pick(again, 'follow');
  await settle();
  assert.deepEqual(sent.at(-1), { type: 'setLocal', patch: { serviceScheme: { other: 'light' } } }, 'following Foyer again drops the entry');
});
