/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Settings opened from the sidebar's "New group" and group menu, in jsdom. (One test file: settings.js loads once per process.) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createEmptyConfig, createLocalState, addSection } from '../lib/config.js';

const html = readFileSync(new URL('../settings/settings.html', import.meta.url), 'utf8').replace(/<script[^>]*><\/script>/g, '');
const messages = JSON.parse(readFileSync(new URL('../_locales/en/messages.json', import.meta.url), 'utf8'));
const settle = async () => { for (let i = 0; i < 25; i += 1) await new Promise((r) => setImmediate(r)); };

test('a new group is created and its name field focused; a group target focuses its name or its add-service form', async () => {
  let config = createEmptyConfig();
  const acme = addSection(config, { workspaceId: config.workspaces[0].id, name: 'Acme', tag: 'ACM', colour: '#2b6cb0' });
  config = acme.config;
  let revision = 1;
  let target = { kind: 'newSection', workspaceId: config.workspaces[0].id };
  const dom = new JSDOM(html, { url: 'moz-extension://foyer/settings/settings.html', pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.location = dom.window.location;
  let listener;
  const saves = [];
  globalThis.browser = {
    i18n: { getMessage: (k) => messages[k]?.message ?? '' },
    runtime: {
      sendMessage: async (m) => {
        if (m.type === 'saveConfig') { saves.push(m); config = m.config; revision += 1; return null; }
        if (m.type === 'takeSettingsTarget') { const t = target; target = null; return t; }
        return m.type === 'getState' ? { config, local: createLocalState(config), icons: {}, siteIcons: {}, autostart: false, revision, trayAvailable: true } : null;
      },
      onMessage: { addListener: (fn) => { listener = fn; } },
      getURL: (p) => `moz-extension://foyer/${p}`,
    },
    permissions: { request: async () => true },
  };
  await import('../settings/settings.js');
  await settle();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].baseRevision, 1, 'through the revision-checked save');
  assert.equal(config.sections.length, 2);
  const made = config.sections.find((s) => s.id !== acme.id);
  assert.equal(made.name, messages.newGroupName.message);
  const field = document.querySelector(`[data-section-name="${made.id}"]`);
  assert.equal(document.activeElement, field, 'the new group\'s name field has focus');
  assert.equal(field.value, messages.newGroupName.message);

  target = { kind: 'addService', sectionId: acme.id };
  await listener({ type: 'changed' }); await settle();
  assert.equal(document.activeElement, document.querySelector(`[data-add-service="${acme.id}"]`), 'the add-service form of that group');
  target = { kind: 'section', id: acme.id };
  await listener({ type: 'changed' }); await settle();
  assert.equal(document.activeElement, document.querySelector(`[data-section-name="${acme.id}"]`));
  assert.equal(saves.length, 1, 'only "New group" creates anything');
});
