/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEmptyConfig, createLocalState, addWorkspace, addSection, addService, updateEntity, validateConfig } from '../lib/config.js';
import { computeTotals } from '../lib/totals.js';
import { RULE_TYPES } from '../lib/unread.js';

let model; let firstrun; let render;
before(async () => {
  globalThis.document = new JSDOM('<!doctype html><body></body>').window.document;
  model = await import('../settings/model.js');
  firstrun = await import('../settings/firstrun.js');
  ({ render } = await import('../sidebar/render.js'));
});

test('the catalogue covers every rule type', () => {
  assert.deepEqual(model.CATALOGUE.map((e) => e.type).sort(), [...RULE_TYPES].sort());
  assert.ok(model.CATALOGUE.every((e) => e.name && ['none', 'team', 'host', 'url'].includes(e.needs)));
});

test('adding a Slack service requires a team and builds the team URL', () => {
  assert.deepEqual(model.serviceUrl('slack', ''), { error: 'needTeam' });
  assert.deepEqual(model.serviceUrl('slack', 'acme'), { url: 'https://acme.slack.com/' });
  assert.deepEqual(model.serviceUrl('slack', ' Acme '), { url: 'https://acme.slack.com/' });
  assert.deepEqual(model.serviceUrl('slack', 'acme.slack.com'), { url: 'https://acme.slack.com/' });
  assert.deepEqual(model.serviceUrl('slack', 'not a team!'), { error: 'badTeam' });
});

test('self-hosted services need a host and accept a full address', () => {
  assert.deepEqual(model.serviceUrl('nextcloud', ''), { error: 'needHost' });
  assert.deepEqual(model.serviceUrl('nextcloud', 'cloud.example.net'), { url: 'https://cloud.example.net/' });
  assert.deepEqual(model.serviceUrl('roundcube', 'https://mail.example.net/webmail/'), { url: 'https://mail.example.net/webmail/' });
  assert.deepEqual(model.serviceUrl('roundcube', 'javascript:alert(1)'), { error: 'badHost' });
});

test('services with a fixed address use their default', () => {
  assert.deepEqual(model.serviceUrl('gmail', ''), { url: 'https://mail.google.com/mail/' });
});

test('generic services need a web address', () => {
  assert.deepEqual(model.serviceUrl('generic', ''), { error: 'needUrl' });
  assert.deepEqual(model.serviceUrl('generic', 'chat.example.org/app'), { url: 'https://chat.example.org/app' });
  assert.deepEqual(model.serviceUrl('generic', 'file:///etc/passwd'), { error: 'badUrl' });
});

test('export produces JSON that validateConfig accepts', () => {
  let c = createEmptyConfig();
  c = addSection(c, { workspaceId: c.workspaces[0].id, name: 'Acme', tag: 'ACM', colour: '#2b6cb0' }).config;
  c = addService(c, { sectionId: c.sections[0].id, name: 'Acme Slack', type: 'slack', url: 'https://acme.slack.com/' }).config;
  const text = model.exportConfig(c, { i1: 'data:image/webp;base64,AAAA' });
  const parsed = JSON.parse(text);
  assert.equal(parsed.format, 'foyer');
  assert.equal(parsed.version, 1);
  assert.deepEqual(validateConfig(parsed.config), { ok: true, errors: [] });
  assert.deepEqual(parsed.icons, { i1: 'data:image/webp;base64,AAAA' });
});

test('an oversized custom icon shows the local-only note', () => {
  let c = createEmptyConfig();
  c = addSection(c, { workspaceId: c.workspaces[0].id, name: 'Acme', tag: 'ACM', colour: '#2b6cb0' }).config;
  const r = addService(c, { sectionId: c.sections[0].id, name: 'Acme Slack', type: 'slack', url: 'https://acme.slack.com/' });
  c = updateEntity(r.config, 'service', r.id, { iconRef: 'big' });
  assert.equal(model.iconNote(c, { big: 'data:image/webp;base64,' + 'A'.repeat(9000) }, 'big'), 'iconLocalOnly');
  assert.equal(model.iconNote(c, { big: 'data:image/webp;base64,AAAA' }, 'big'), null);
});

test('tags default to the first letters of the name', () => {
  assert.equal(model.defaultTag('Globex Corporation'), 'GLO');
  assert.equal(model.defaultTag('  '), '');
});

test('extensions are all unticked by default', () => {
  const root = document.createElement('div');
  firstrun.renderFirstRun(root, { step: 1, t: (k) => k });
  const boxes = [...root.querySelectorAll('input[type=checkbox][data-extension]')];
  assert.deepEqual(boxes.map((b) => b.dataset.extension), ['ublock-origin', 'privacy-badger17', 'bitwarden-password-manager']);
  assert.ok(boxes.every((b) => !b.checked));
});

test('first run walks through four steps in order', () => {
  const root = document.createElement('div');
  const seen = [];
  for (let step = 0; step < 4; step++) { firstrun.renderFirstRun(root, { step, t: (k) => k }); seen.push(root.querySelector('[data-step]').dataset.step); }
  assert.deepEqual(seen, ['start', 'extensions', 'autostart', 'sync']);
  firstrun.renderFirstRun(root, { step: 0, t: (k) => k });
  assert.deepEqual([...root.querySelectorAll('[data-start]')].map((b) => b.dataset.start), ['empty', 'catalogue', 'import']);
});

test('extension pages link to the add-ons site', () => {
  assert.equal(firstrun.addonUrl('ublock-origin'), 'https://addons.mozilla.org/firefox/addon/ublock-origin/');
});

test('adding a second workspace makes the switcher appear', () => {
  const c1 = createEmptyConfig();
  const c2 = addWorkspace(c1, { name: 'Home', tag: 'HOME', colour: '#805ad5' }).config;
  const root = document.createElement('div');
  render(root, c1, createLocalState(c1), computeTotals(c1, {}), null);
  assert.equal(root.querySelector('.workspaces'), null);
  render(root, c2, createLocalState(c2), computeTotals(c2, {}), null);
  assert.equal(root.querySelectorAll('.workspaces .ws').length, 2);
});

test('move up and move down reorder a service within its section, and stop at the ends', async () => {
  const { moveBy } = await import('../settings/model.js');
  let c = createEmptyConfig();
  const sec = addSection(c, { workspaceId: c.workspaces[0].id, name: 'Acme', tag: 'ACM' }); c = sec.config;
  const ids = [];
  for (const n of ['One', 'Two', 'Three']) { const r = addService(c, { sectionId: sec.id, name: n, type: 'slack', url: 'https://example.com/' }); c = r.config; ids.push(r.id); }
  const names = (cfg) => cfg.services.filter((s) => s.sectionId === sec.id).sort((a, b) => a.order - b.order).map((s) => s.name);
  c = moveBy(c, 'service', ids[2], -1);
  assert.deepEqual(names(c), ['One', 'Three', 'Two']);
  assert.equal(moveBy(c, 'service', ids[0], -1), c, 'already first: unchanged');
  c = moveBy(c, 'service', ids[0], 1);
  assert.deepEqual(names(c), ['Three', 'One', 'Two']);
  assert.equal(validateConfig(c).ok, true);
});

test('move up and move down reorder sections within their workspace', async () => {
  const { moveBy } = await import('../settings/model.js');
  let c = createEmptyConfig();
  const ws = c.workspaces[0].id;
  const a = addSection(c, { workspaceId: ws, name: 'Acme', tag: 'ACM' }); c = a.config;
  const g = addSection(c, { workspaceId: ws, name: 'Globex', tag: 'GLX' }); c = g.config;
  c = moveBy(c, 'section', g.id, -1);
  assert.deepEqual(c.sections.sort((x, y) => x.order - y.order).map((s) => s.name), ['Globex', 'Acme']);
});
