/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The settings page (settings.js) in jsdom, against a stub background. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createEmptyConfig, createLocalState } from '../lib/config.js';

const html = readFileSync(new URL('../settings/settings.html', import.meta.url), 'utf8').replace(/<script[^>]*><\/script>/g, '');
const messages = JSON.parse(readFileSync(new URL('../_locales/en/messages.json', import.meta.url), 'utf8'));

// One test: settings.js loads once per process, so every check shares one page.
test('the icon size slider saves locally, and controls keep keyboard focus across redraws', async () => {
  const config = createEmptyConfig();
  const local = { ...createLocalState(config), iconSize: 40 };
  const dom = new JSDOM(html, { url: 'moz-extension://foyer/settings/settings.html', pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.location = dom.window.location;
  const sent = [];
  let listener;
  globalThis.browser = {
    i18n: { getMessage: (k, subs) => {
      // Like Firefox: named $PLACEHOLDERS$ resolve through their content ($1, $2…).
      const list = Array.isArray(subs) ? subs : subs === undefined ? [] : [subs];
      const m = messages[k]; if (!m) return '';
      return m.message.replace(/\$([A-Za-z_]+)\$/g, (_, name) => (m.placeholders?.[name.toLowerCase()]?.content ?? '').replace(/\$(\d)/g, (__, i) => list[i - 1] ?? ''));
    } },
    runtime: {
      sendMessage: async (m) => { sent.push(m); return m.type === 'getState' ? { config, local, icons: {}, siteIcons: {}, autostart: false, revision: 1, trayAvailable: true, workspacesVisible: false } : null; },
      onMessage: { addListener: (fn) => { listener = fn; } },
      getURL: (p) => `moz-extension://foyer/${p}`,
    },
    permissions: { request: async () => true },
  };
  await import('../settings/settings.js');
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
  const slider = document.querySelector('input[type=range][name=iconSize]');
  assert.ok(slider, 'a slider named iconSize');
  assert.equal([slider.min, slider.max, slider.step, slider.value].join(' '), '24 56 2 40');
  assert.equal(slider.labels[0]?.textContent.includes(messages.iconSize.message), true);
  slider.value = '48';
  slider.dispatchEvent(new dom.window.Event('input'));
  assert.match(document.querySelector('output[for=iconSize], output[name=iconSizeValue]').textContent, /48/);
  slider.dispatchEvent(new dom.window.Event('change'));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent.at(-1), { type: 'setLocal', patch: { iconSize: 48 } });
  // The background's 'changed' echo redraws the page; keyboard focus stays on the slider.
  slider.focus();
  await listener({ type: 'changed' });
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setImmediate(r));
  assert.equal(document.activeElement?.id, 'iconSize');

  // A checkbox (no id) keeps focus too, found by its place among the controls.
  const before = document.querySelectorAll('input[type=checkbox]');
  assert.ok(before.length > 0);
  const box = before[before.length - 1];
  box.focus();
  await listener({ type: 'changed' });
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setImmediate(r));
  const after = [...document.querySelectorAll('input[type=checkbox]')];
  assert.notEqual(after.at(-1), box, 'the page was redrawn');
  assert.equal(document.activeElement, after.at(-1));
});

