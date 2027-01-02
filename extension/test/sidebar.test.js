/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createEmptyConfig, createLocalState, addWorkspace, addSection, addService, updateEntity } from '../lib/config.js';
import { computeTotals } from '../lib/totals.js';

let render;
before(async () => {
  const dom = new JSDOM('<!doctype html><body></body>');
  globalThis.document = dom.window.document;
  ({ render } = await import('../sidebar/render.js'));
});

/** Workspace "Work": section Acme (Teams 3, Outlook 12, Slack dot), section Globex (Infra). */
function fixture() {
  let c = createEmptyConfig();
  const ws = c.workspaces[0].id;
  c = updateEntity(c, 'workspace', ws, { name: 'Work', tag: 'WORK' });
  const acme = addSection(c, { workspaceId: ws, name: 'Acme', tag: 'ACM', colour: '#2b6cb0' }); c = acme.config;
  const globex = addSection(c, { workspaceId: ws, name: 'Globex', tag: 'GLX', colour: '#38a169' }); c = globex.config;
  const ids = { ws, acme: acme.id, globex: globex.id };
  for (const [k, sec, name, type, mark] of [['t', acme.id, 'Acme Teams', 'teams', null], ['o', acme.id, 'Acme Mail', 'outlook', null], ['s', acme.id, 'Acme Slack', 'slack', null], ['i', globex.id, 'Acme Infra', 'slack', 'I']]) {
    const r = addService(c, { sectionId: sec, name, type, url: 'https://example.com/', mark }); c = r.config; ids[k] = r.id;
  }
  const unread = { [ids.t]: { count: 3, dot: false, stale: false }, [ids.o]: { count: 12, dot: false, stale: false }, [ids.s]: { count: null, dot: true, stale: false } };
  return { c, ids, unread };
}

function draw(c, unread, localPatch = {}, active = null, opts = {}) {
  const root = document.createElement('div');
  const local = { ...createLocalState(c), ...localPatch };
  render(root, c, local, computeTotals(c, unread), active, opts);
  return root;
}

test('single workspace renders no switcher', () => {
  const { c, unread } = fixture();
  assert.equal(draw(c, unread).querySelector('.workspaces'), null);
});

test('two workspaces render a switcher with per-workspace totals', () => {
  const { c: c0, ids, unread } = fixture();
  const home = addWorkspace(c0, { name: 'Home', tag: 'HOME', colour: '#805ad5' });
  let c = home.config;
  const me = addSection(c, { workspaceId: home.id, name: 'Me', tag: 'ME', colour: '#38a169' }); c = me.config;
  const d = addService(c, { sectionId: me.id, name: 'Chat', type: 'whatsapp', url: 'https://web.whatsapp.com/' }); c = d.config;
  const root = draw(c, { ...unread, [ids.o]: { count: 1, dot: false, stale: false }, [d.id]: { count: 1, dot: false, stale: false } });
  const chips = [...root.querySelectorAll('.workspaces .ws')];
  assert.equal(chips.length, 2);
  assert.deepEqual(chips.map((x) => x.querySelector('.badge')?.textContent), ['4', '1']);
  assert.ok(chips[0].classList.contains('on'));
});

test('only the current workspace sections are shown', () => {
  const { c: c0, unread } = fixture();
  const home = addWorkspace(c0, { name: 'Home', tag: 'HOME', colour: '#805ad5' });
  const c = addSection(home.config, { workspaceId: home.id, name: 'Me', tag: 'ME', colour: '#38a169' }).config;
  const root = draw(c, unread, { currentWorkspaceId: home.id });
  assert.deepEqual([...root.querySelectorAll('.section .name')].map((x) => x.textContent), ['Me']);
});

test('collapsed section renders header with total only', () => {
  const { c, ids, unread } = fixture();
  const root = draw(c, unread, { collapsed: { [ids.acme]: true } });
  const sec = root.querySelector(`.section[data-section-id="${ids.acme}"]`);
  assert.equal(sec.querySelectorAll('.svc').length, 0);
  assert.equal(sec.querySelector('.section-header .badge').textContent, '15');
  assert.equal(sec.querySelector('.section-header').getAttribute('aria-expanded'), 'false');
});

test('section header shows name and rail tag', () => {
  const { c, ids, unread } = fixture();
  const header = draw(c, unread).querySelector(`.section[data-section-id="${ids.acme}"] .section-header`);
  assert.equal(header.querySelector('.name').textContent, 'Acme');
  assert.equal(header.querySelector('.tag').textContent, 'ACM');
});

test('service shows mark and hover name', () => {
  const { c, ids, unread } = fixture();
  const btn = draw(c, unread).querySelector(`.svc[data-service-id="${ids.i}"]`);
  assert.equal(btn.title, 'Acme Infra');
  assert.equal(btn.querySelector('.mark').textContent, 'I');
  assert.equal(btn.getAttribute('aria-label'), 'Acme Infra');
});

test('counts over 99 are capped', () => {
  const { c, ids, unread } = fixture();
  const root = draw(c, { ...unread, [ids.o]: { count: 250, dot: false, stale: false } });
  assert.equal(root.querySelector(`.svc[data-service-id="${ids.o}"] .badge`).textContent, '99+');
});

test('muted badge is grey', () => {
  const { c: c0, ids, unread } = fixture();
  const c = updateEntity(c0, 'service', ids.t, { muted: true });
  const badge = draw(c, unread).querySelector(`.svc[data-service-id="${ids.t}"] .badge`);
  assert.ok(badge.classList.contains('muted'));
  assert.equal(badge.textContent, '3');
});

test('dot-only service shows a dot', () => {
  const { c, ids, unread } = fixture();
  const badge = draw(c, unread).querySelector(`.svc[data-service-id="${ids.s}"] .badge`);
  assert.ok(badge.classList.contains('dot'));
  assert.equal(badge.textContent, '');
});

test('a service with nothing unread shows no badge', () => {
  const { c, ids, unread } = fixture();
  assert.equal(draw(c, unread).querySelector(`.svc[data-service-id="${ids.i}"] .badge`), null);
});

test('stale service shows the stale marker', () => {
  const { c, ids, unread } = fixture();
  const root = draw(c, { ...unread, [ids.i]: { count: 0, dot: false, stale: true } });
  assert.ok(root.querySelector(`.svc[data-service-id="${ids.i}"] .badge.stale`));
});

test('the active service is marked', () => {
  const { c, ids, unread } = fixture();
  const btn = draw(c, unread, {}, ids.o).querySelector(`.svc[data-service-id="${ids.o}"]`);
  assert.ok(btn.classList.contains('on'));
  assert.equal(btn.getAttribute('aria-current'), 'page');
});

test('a custom icon replaces the letter tile', () => {
  const { c: c0, ids, unread } = fixture();
  const c = updateEntity(c0, 'service', ids.t, { iconRef: 'i1' });
  const btn = draw(c, unread, {}, null, { icons: { i1: 'data:image/png;base64,AAAA' } }).querySelector(`.svc[data-service-id="${ids.t}"]`);
  assert.equal(btn.querySelector('img').getAttribute('src'), 'data:image/png;base64,AAAA');
});

test('names are inserted as text, never as markup', () => {
  const { c: c0, ids, unread } = fixture();
  const c = updateEntity(c0, 'section', ids.acme, { name: '<img src=x onerror=alert(1)>' });
  const root = draw(c, unread);
  assert.equal(root.querySelectorAll('img').length, 0);
  assert.equal(root.querySelector(`.section[data-section-id="${ids.acme}"] .name`).textContent, '<img src=x onerror=alert(1)>');
});

test('toolbar has page tools and settings, with translated labels, and no hide button', () => {
  const { c, unread } = fixture();
  const root = draw(c, unread, {}, null, { t: (k) => `«${k}»` });
  assert.equal(root.querySelector('[data-action="settings"]').title, '«settings»');
  assert.equal(root.querySelector('[data-action="hide"]'), null);
  assert.equal(root.querySelector('[data-action="tools"]').title, '«pageTools»');
  const items = [...root.querySelectorAll('.menu [data-action]')].map((x) => x.dataset.action);
  assert.deepEqual(items, ['reload', 'back', 'copyAddress', 'openExternal', 'toggleMute', 'toggleNotify', 'settings']);
});

test('a service button names its unread state for screen readers, and the visual badge is hidden from them', () => {
  const { c, ids, unread } = fixture();
  const root = draw(c, { ...unread, [ids.i]: { count: 0, dot: false, stale: true } });
  const label = (id) => root.querySelector(`[data-service-id="${id}"]`).getAttribute('aria-label');
  assert.equal(label(ids.t), 'Acme Teams, 3 unread');
  assert.equal(label(ids.s), 'Acme Slack, new messages');
  assert.equal(label(ids.i), 'Acme Infra, not updated for 10 minutes');
  assert.equal(root.querySelector(`[data-service-id="${ids.t}"] .badge`).getAttribute('aria-hidden'), 'true');
});

test('a muted service says so in its label', () => {
  const { c: c0, ids, unread } = fixture();
  const c = updateEntity(c0, 'service', ids.t, { muted: true });
  const root = draw(c, unread);
  assert.equal(root.querySelector(`[data-service-id="${ids.t}"]`).getAttribute('aria-label'), 'Acme Teams, 3 unread, muted');
});

test('page tools is a disclosure: a button with aria-expanded controlling a plain list of buttons', () => {
  const { c, unread } = fixture();
  const root = draw(c, unread);
  const trigger = root.querySelector('[data-action="tools"]');
  const menu = root.querySelector('.menu');
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(trigger.getAttribute('aria-controls'), menu.id);
  assert.equal(trigger.hasAttribute('aria-haspopup'), false);
  assert.equal(menu.getAttribute('role'), null);
  assert.equal(menu.querySelector('[role="menuitem"]'), null);
});

test('section headers and workspace chips name their unread totals, and the current workspace is marked', () => {
  const { c: c0, ids, unread } = fixture();
  const home = addWorkspace(c0, { name: 'Home', tag: 'HOME', colour: '#805ad5' });
  const root = draw(home.config, unread, { collapsed: { [ids.acme]: true } });
  const header = root.querySelector(`.section-header[data-section-id="${ids.acme}"]`);
  assert.equal(header.getAttribute('aria-label'), 'Acme, 15 unread');
  const chip = root.querySelector(`.ws[data-workspace-id="${ids.ws}"]`);
  assert.equal(chip.getAttribute('aria-label'), 'Work, 15 unread');
  assert.equal(chip.getAttribute('aria-current'), 'true');
  assert.equal(root.querySelector(`.ws[data-workspace-id="${home.id}"]`).getAttribute('aria-current'), null);
});

test('a service shows its site icon when it has no custom icon; a custom icon wins', () => {
  const { c: c0, ids, unread } = fixture();
  const c = updateEntity(c0, 'service', ids.o, { iconRef: 'custom1' });
  const root = draw(c, unread, {}, null, { siteIcons: { [ids.t]: 'data:image/png;base64,AA==', [ids.o]: 'data:image/png;base64,AQ==' }, icons: { custom1: 'data:image/png;base64,Ag==' } });
  assert.equal(root.querySelector(`[data-service-id="${ids.t}"] img`).getAttribute('src'), 'data:image/png;base64,AA==');
  assert.equal(root.querySelector(`[data-service-id="${ids.o}"] img`).getAttribute('src'), 'data:image/png;base64,Ag==');
  assert.ok(root.querySelector(`[data-service-id="${ids.s}"] .tile`), 'no icon yet: the letter tile');
});

test('tiles take this computer\'s icon size', () => {
  const { c, unread } = fixture();
  assert.equal(draw(c, unread).style.getPropertyValue('--tile'), '44px');
  assert.equal(draw(c, unread, { iconSize: 48 }).style.getPropertyValue('--tile'), '48px');
  assert.equal(draw(c, unread, { iconSize: 999 }).style.getPropertyValue('--tile'), '56px');
});

test('a group header has a chevron, and a tooltip saying what a click does', () => {
  const { c, ids, unread } = fixture();
  const t = (k, subs = []) => `«${k}${subs.join(',')}»`;
  const open = draw(c, unread, {}, null, { t }).querySelector(`.section-header[data-section-id="${ids.acme}"]`);
  assert.ok(open.querySelector('.chev:first-child'), 'the chevron comes first');
  assert.equal(open.title, '«foldGroupAcme»');
  assert.equal(open.getAttribute('aria-expanded'), 'true');
  assert.match(open.getAttribute('aria-label'), /Acme/, 'the unread label stays');
  const folded = draw(c, unread, { collapsed: { [ids.acme]: true } }, null, { t }).querySelector(`.section-header[data-section-id="${ids.acme}"]`);
  assert.equal(folded.title, '«unfoldGroupAcme»');
  assert.equal(folded.getAttribute('aria-expanded'), 'false');
});

test('a "New group" button follows the last group', () => {
  const { c, unread } = fixture();
  const sections = draw(c, unread, {}, null, { t: (k) => `«${k}»` }).querySelector('.sections');
  const last = sections.lastElementChild;
  assert.equal(last.dataset.action, 'newGroup');
  assert.equal(last.title, '«newGroup»');
  assert.ok(last.classList.contains('new-group'));
  assert.ok(draw(createEmptyConfig(), {}).querySelector('.new-group'), 'also with no groups yet');
});

test('the rename field is labelled "Group name", not with the menu item\'s "Rename"', () => {
  const messages = JSON.parse(readFileSync(new URL('../_locales/en/messages.json', import.meta.url), 'utf8'));
  const t = (key) => messages[key]?.message ?? '';
  const { c, ids, unread } = fixture();
  const renaming = { id: ids.acme, value: 'Acme' };
  const label = (opts) => draw(c, unread, {}, null, { renaming, ...opts }).querySelector('input.rename').getAttribute('aria-label');
  assert.equal(label({ t }), 'Group name');
  assert.equal(label({}), 'Group name', 'the built-in English agrees');
  assert.equal(messages.renameGroup.message, 'Rename');
});

test('a group being renamed shows a text field in place of the header button', () => {
  const { c, ids, unread } = fixture();
  const root = draw(c, unread, {}, null, { renaming: { id: ids.acme, value: 'Acme Ltd' } });
  const header = root.querySelector(`.section-header[data-section-id="${ids.acme}"]`);
  assert.equal(header.localName, 'div', 'a field can\'t live in a button');
  assert.equal(header.querySelector('input.rename').value, 'Acme Ltd');
  assert.equal(root.querySelectorAll('.rename').length, 1);
  assert.equal(root.querySelector(`.section-header[data-section-id="${ids.globex}"]`).localName, 'button');
});

test('a group header shows its unread badge only while folded, and the label always has the total', () => {
  const { c, ids, unread } = fixture();
  const open = draw(c, unread).querySelector(`.section-header[data-section-id="${ids.acme}"]`);
  assert.equal(open.querySelector('.badge'), null);
  assert.match(open.getAttribute('aria-label'), /15 unread|unread/);
  const folded = draw(c, unread, { collapsed: { [ids.acme]: true } }).querySelector(`.section-header[data-section-id="${ids.acme}"]`);
  assert.ok(folded.querySelector('.badge'));
  assert.equal(folded.getAttribute('aria-label'), open.getAttribute('aria-label'));
});

test('an empty group shows a dashed add-service tile with the group in its tooltip, and no "no services" text', () => {
  const { c, ids, unread } = fixture();
  const empty = addSection(c, { workspaceId: ids.ws, name: 'Empty', tag: 'EMP', colour: '#805ad5' });
  const t = (k, subs = []) => `«${k}${subs.join(',')}»`;
  const root = draw(empty.config, unread, {}, null, { t });
  const tile = root.querySelector(`.section[data-section-id="${empty.id}"] .services .add-service`);
  assert.ok(tile);
  assert.equal(tile.title, '«addServiceToEmpty»');
  assert.equal(tile.getAttribute('aria-label'), '«addServiceToEmpty»');
  assert.equal(tile.dataset.sectionId, empty.id);
  assert.equal(tile.querySelector('.label').textContent, '«addServiceShort»', 'the short label is there for wide sidebars; CSS shows it when it fits');
  assert.equal(root.querySelectorAll('.add-service').length, 1, 'only the empty group has one');
  assert.equal(root.querySelector('.notice'), null);
  const folded = draw(empty.config, unread, { collapsed: { [empty.id]: true } });
  assert.equal(folded.querySelector('.add-service'), null, 'a folded group shows nothing');
});
