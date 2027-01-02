/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyConfig, validateConfig, addWorkspace, addSection, addService,
  updateEntity, removeEntity, moveService, moveSection, workspacesVisible,
  iconSize, createLocalState, colourScheme, serviceScheme, effectiveScheme, resolveScheme, pruneServiceSchemes,
} from '../lib/config.js';

function withSection() {
  const c0 = createEmptyConfig();
  const { config, id } = addSection(c0, { workspaceId: c0.workspaces[0].id, name: 'Acme', tag: 'ACM', colour: '#2b6cb0' });
  return { config, sectionId: id };
}

test('empty config has one hidden workspace', () => {
  const c = createEmptyConfig();
  assert.equal(c.workspaces.length, 1);
  assert.equal(c.workspaces[0].name, 'Main');
  assert.equal(c.workspaces[0].tag, 'MAIN');
  assert.equal(workspacesVisible(c), false);
  assert.deepEqual(validateConfig(c), { ok: true, errors: [] });
});

test('a second workspace makes workspaces visible', () => {
  const { config } = addWorkspace(createEmptyConfig(), { name: 'Home', tag: 'HOME', colour: '#805ad5' });
  assert.equal(workspacesVisible(config), true);
});

test('removing a section removes its services', () => {
  let { config, sectionId } = withSection();
  config = addService(config, { sectionId, name: 'Acme Teams', type: 'teams', url: 'https://teams.cloud.microsoft' }).config;
  config = addService(config, { sectionId, name: 'Acme Mail', type: 'outlook', url: 'https://outlook.cloud.microsoft/mail/' }).config;
  const after = removeEntity(config, 'section', sectionId);
  assert.equal(after.sections.length, 0);
  assert.equal(after.services.length, 0);
  assert.equal(config.services.length, 2, 'input is not mutated');
});

test('cannot remove the last workspace', () => {
  const c = createEmptyConfig();
  assert.throws(() => removeEntity(c, 'workspace', c.workspaces[0].id), /last-workspace/);
});

test('moveService renumbers order in source and target', () => {
  let { config, sectionId: a } = withSection();
  const r = addSection(config, { workspaceId: config.workspaces[0].id, name: 'Globex', tag: 'GLX', colour: '#38a169' });
  config = r.config; const b = r.id;
  const ids = [];
  for (const n of ['one', 'two', 'three']) { const x = addService(config, { sectionId: a, name: n, type: 'generic', url: 'https://example.com' }); config = x.config; ids.push(x.id); }
  for (const n of ['four', 'five']) { config = addService(config, { sectionId: b, name: n, type: 'generic', url: 'https://example.com' }).config; }
  const moved = moveService(config, ids[0], b, 1);
  const orders = (sec) => moved.services.filter((s) => s.sectionId === sec).sort((x, y) => x.order - y.order).map((s) => s.order);
  assert.deepEqual(orders(a), [0, 1]);
  assert.deepEqual(orders(b), [0, 1, 2]);
  assert.equal(moved.services.find((s) => s.id === ids[0]).order, 1);
});

test('moveSection moves a section to another workspace and renumbers', () => {
  let { config, sectionId } = withSection();
  const w = addWorkspace(config, { name: 'Home', tag: 'HOME', colour: '#805ad5' });
  const moved = moveSection(w.config, sectionId, w.id, 0);
  const s = moved.sections.find((x) => x.id === sectionId);
  assert.equal(s.workspaceId, w.id);
  assert.equal(s.order, 0);
});

test('updateEntity patches one service', () => {
  let { config, sectionId } = withSection();
  const x = addService(config, { sectionId, name: 'Acme Slack', type: 'slack', url: 'https://acme.slack.com' });
  const u = updateEntity(x.config, 'service', x.id, { muted: true, mark: 'S' });
  const s = u.services.find((v) => v.id === x.id);
  assert.equal(s.muted, true);
  assert.equal(s.mark, 'S');
});

test('validateConfig rejects a service pointing at a missing section', () => {
  let { config, sectionId } = withSection();
  config = addService(config, { sectionId, name: 'x', type: 'generic', url: 'https://example.com' }).config;
  const broken = { ...config, services: config.services.map((s) => ({ ...s, sectionId: 'nope' })) };
  const r = validateConfig(broken);
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /section/);
});

test('mark longer than 2 characters is rejected', () => {
  let { config, sectionId } = withSection();
  config = addService(config, { sectionId, name: 'x', type: 'generic', url: 'https://example.com', mark: 'ABC' }).config;
  const r = validateConfig(config);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('mark')));
});

test('validateConfig rejects non-objects', () => {
  assert.equal(validateConfig(null).ok, false);
  assert.equal(validateConfig({ version: 2 }).ok, false);
});

test('validateConfig requires extraIdps to be a list of domains', () => {
  let c = createEmptyConfig();
  const sec = addSection(c, { workspaceId: c.workspaces[0].id, name: 'Acme', tag: 'ACM' }); c = sec.config;
  const svc = addService(c, { sectionId: sec.id, name: 'Chat', type: 'slack', url: 'https://acme.slack.com/' }); c = svc.config;
  assert.equal(validateConfig(c).ok, true);
  const bad = { ...c, services: c.services.map((s) => ({ ...s, extraIdps: [42] })) };
  assert.equal(validateConfig(bad).ok, false);
});

test('icon size is kept to 32–56 px in 2 px steps, 44 px by default', () => {
  assert.equal(iconSize({}), 44);
  assert.equal(iconSize({ iconSize: 'big' }), 44);
  assert.equal(iconSize({ iconSize: 10 }), 32);
  assert.equal(iconSize({ iconSize: 99 }), 56);
  assert.equal(iconSize({ iconSize: 24 }), 32, 'a stored size below the new minimum is raised');
  assert.equal(iconSize({ iconSize: 34 }), 34);
  assert.equal(iconSize({ iconSize: 41 }), 42);
  assert.equal(iconSize({ iconSize: 48 }), 48);
  assert.equal(createLocalState(createEmptyConfig()).iconSize, 44);
  assert.equal('sidebarWidth' in createLocalState(createEmptyConfig()), false, 'Firefox keeps the sidebar width itself');
});

test('the global colour scheme is system, light or dark, and system by default', () => {
  assert.equal(colourScheme({}), 'system');
  assert.equal(colourScheme({ colourScheme: 'purple' }), 'system');
  assert.equal(colourScheme({ colourScheme: 'dark' }), 'dark');
  assert.equal(createLocalState(createEmptyConfig()).colourScheme, 'system');
  assert.deepEqual(createLocalState(createEmptyConfig()).serviceScheme, {});
});

test('a service follows the global scheme unless it has its own', () => {
  const local = { colourScheme: 'dark', serviceScheme: { a: 'light', b: 'system', c: 'nonsense' } };
  assert.equal(serviceScheme(local, 'a'), 'light');
  assert.equal(serviceScheme(local, 'b'), 'system');
  assert.equal(serviceScheme(local, 'c'), 'follow');
  assert.equal(serviceScheme(local, 'missing'), 'follow');
  assert.equal(serviceScheme({}, 'a'), 'follow');
  assert.equal(effectiveScheme(local, 'a'), 'light');
  assert.equal(effectiveScheme(local, 'b'), 'system');
  assert.equal(effectiveScheme(local, 'c'), 'dark');
  assert.equal(effectiveScheme(local, null), 'dark');
  assert.equal(effectiveScheme({}, 'x'), 'system');
});

test('system resolves to the desktop scheme when the host reported it', () => {
  assert.equal(resolveScheme('system', 'dark'), 'dark');
  assert.equal(resolveScheme('system', 'light'), 'light');
  assert.equal(resolveScheme('system', null), 'system');
  assert.equal(resolveScheme('system', 'odd'), 'system');
  assert.equal(resolveScheme('light', 'dark'), 'light');
  assert.equal(resolveScheme('dark', 'light'), 'dark');
});

test('choices for removed services are dropped', () => {
  let c = createEmptyConfig();
  const sec = addSection(c, { workspaceId: c.workspaces[0].id, name: 'Acme', tag: 'ACM' }); c = sec.config;
  const svc = addService(c, { sectionId: sec.id, name: 'Chat', type: 'slack', url: 'https://acme.slack.com/' }); c = svc.config;
  const local = { colourScheme: 'dark', serviceScheme: { [svc.id]: 'light', gone: 'dark' } };
  assert.deepEqual(pruneServiceSchemes(local, c), { colourScheme: 'dark', serviceScheme: { [svc.id]: 'light' } });
  assert.equal(pruneServiceSchemes({ serviceScheme: { [svc.id]: 'light' } }, c).serviceScheme[svc.id], 'light');
  const same = { serviceScheme: { [svc.id]: 'light' } };
  assert.equal(pruneServiceSchemes(same, c), same, 'unchanged when nothing is dropped');
  assert.deepEqual(pruneServiceSchemes({}, c), {});
});
