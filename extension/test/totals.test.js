/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyConfig, addWorkspace, addSection, addService, updateEntity } from '../lib/config.js';
import { effectiveMuted, effectiveNotify, computeTotals, notificationsFor } from '../lib/totals.js';

/** One workspace, section "Acme" with Teams (a) and Slack (s), section "Globex" with Mail (g). */
function cfg1ws() {
  let c = createEmptyConfig();
  const ws = c.workspaces[0].id;
  const acme = addSection(c, { workspaceId: ws, name: 'Acme', tag: 'ACM', colour: '#2b6cb0' }); c = acme.config;
  const globex = addSection(c, { workspaceId: ws, name: 'Globex', tag: 'GLX', colour: '#38a169' }); c = globex.config;
  const a = addService(c, { sectionId: acme.id, name: 'Teams', type: 'teams', url: 'https://teams.cloud.microsoft' }); c = a.config;
  const s = addService(c, { sectionId: acme.id, name: 'Slack', type: 'slack', url: 'https://acme.slack.com' }); c = s.config;
  const g = addService(c, { sectionId: globex.id, name: 'Mail', type: 'gmail', url: 'https://mail.google.com' }); c = g.config;
  return { c, ids: { a: a.id, s: s.id, g: g.id, acme: acme.id, globex: globex.id, ws } };
}

function cfg2ws() {
  let { c, ids } = cfg1ws();
  c = updateEntity(c, 'workspace', ids.ws, { name: 'Work' });
  c = addWorkspace(c, { name: 'Home', tag: 'HOME', colour: '#805ad5' }).config;
  return { c, ids };
}

const u = (count, dot = false, stale = false) => ({ count, dot, stale });

test('muted service is excluded from section and tray totals', () => {
  const { c: c0, ids } = cfg1ws();
  const c = updateEntity(c0, 'service', ids.a, { muted: true });
  const t = computeTotals(c, { [ids.a]: u(5), [ids.s]: u(null, true), [ids.g]: u(3) });
  assert.equal(t.section[ids.acme].count, 0);
  assert.equal(t.section[ids.acme].dot, true);
  assert.equal(t.section[ids.globex].count, 3);
  assert.equal(t.tray.count, 3);
  assert.equal(t.service[ids.a].muted, true);
  assert.equal(t.service[ids.a].count, 5);
});

test('a fully muted section is marked muted and shows its own sum', () => {
  const { c: c0, ids } = cfg1ws();
  const c = updateEntity(c0, 'section', ids.globex, { muted: true });
  const t = computeTotals(c, { [ids.g]: u(4) });
  assert.deepEqual(t.section[ids.globex], { count: 4, dot: false, muted: true, stale: false });
  assert.equal(t.tray.count, 0);
});

test('global mute zeroes tray and marks it muted', () => {
  const { c: c0, ids } = cfg1ws();
  const c = { ...c0, global: { ...c0.global, muted: true } };
  const t = computeTotals(c, { [ids.a]: u(2), [ids.g]: u(3) });
  assert.equal(t.tray.count, 0);
  assert.equal(t.tray.muted, true);
});

test('workspace totals add their sections', () => {
  const { c, ids } = cfg1ws();
  const t = computeTotals(c, { [ids.a]: u(2), [ids.g]: u(3) });
  assert.equal(t.workspace[ids.ws].count, 5);
});

test('a stale service marks its section and the tray stale', () => {
  const { c, ids } = cfg1ws();
  const t = computeTotals(c, { [ids.g]: u(1, false, true) });
  assert.equal(t.section[ids.globex].stale, true);
  assert.equal(t.tray.stale, true);
});

test('effective mute and notify follow the chain', () => {
  const { c: c0, ids } = cfg1ws();
  assert.equal(effectiveMuted(c0, ids.a), false);
  assert.equal(effectiveNotify(c0, ids.a), true);
  const c1 = updateEntity(c0, 'workspace', ids.ws, { muted: true });
  assert.equal(effectiveMuted(c1, ids.a), true);
  assert.equal(effectiveNotify(c1, ids.a), false);
  const c2 = updateEntity(c0, 'section', ids.acme, { notificationsEnabled: false });
  assert.equal(effectiveMuted(c2, ids.a), false);
  assert.equal(effectiveNotify(c2, ids.a), false);
  const c3 = { ...c0, global: { muted: false, notificationsEnabled: false } };
  assert.equal(effectiveNotify(c3, ids.g), false);
});

test('notification title with one workspace', () => {
  const { c, ids } = cfg1ws();
  const n = notificationsFor(c, { [ids.a]: u(1) }, { [ids.a]: u(3) });
  assert.equal(n.length, 1);
  assert.equal(n[0].title, 'Acme · Teams: 2 new');
  assert.equal(n[0].serviceId, ids.a);
});

test('notification title with two workspaces', () => {
  const { c, ids } = cfg2ws();
  const n = notificationsFor(c, { [ids.a]: u(0) }, { [ids.a]: u(1) });
  assert.equal(n[0].title, 'Work · Acme · Teams: 1 new');
});

test('dot service says new activity', () => {
  const { c, ids } = cfg1ws();
  const n = notificationsFor(c, { [ids.s]: u(null, false) }, { [ids.s]: u(null, true) });
  assert.equal(n[0].title, 'Acme · Slack: new activity');
});

test('first signal from a service with unread counts as new', () => {
  const { c, ids } = cfg1ws();
  const n = notificationsFor(c, {}, { [ids.g]: u(2) });
  assert.equal(n[0].title, 'Globex · Mail: 2 new');
});

test('notifications off still counts but does not notify', () => {
  const { c: c0, ids } = cfg1ws();
  const c = updateEntity(c0, 'service', ids.a, { notificationsEnabled: false });
  assert.equal(computeTotals(c, { [ids.a]: u(3) }).tray.count, 3);
  assert.deepEqual(notificationsFor(c, { [ids.a]: u(0) }, { [ids.a]: u(3) }), []);
});

test('count going down never notifies', () => {
  const { c, ids } = cfg1ws();
  assert.deepEqual(notificationsFor(c, { [ids.a]: u(5) }, { [ids.a]: u(2) }), []);
});

test('unknown service ids are ignored', () => {
  const { c } = cfg1ws();
  assert.deepEqual(notificationsFor(c, {}, { nope: u(3) }), []);
  assert.equal(computeTotals(c, { nope: u(3) }).tray.count, 0);
});
