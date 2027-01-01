/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyConfig, addSection, addService, updateEntity, removeEntity } from '../lib/config.js';
import { packConfig, unpackItems, diffItems, itemBytes, canonicalise, QUOTA_BYTES, QUOTA_BYTES_PER_ITEM, MAX_ITEMS } from '../lib/syncstore.js';

function fixtureConfig(n) {
  let c = createEmptyConfig();
  const ws = c.workspaces[0].id;
  const secIds = [];
  for (let i = 0; i < 6; i++) { const r = addSection(c, { workspaceId: ws, name: `Client ${i}`, tag: `C${i}`, colour: '#2b6cb0' }); c = r.config; secIds.push(r.id); }
  for (let i = 0; i < n; i++) {
    c = addService(c, { sectionId: secIds[i % 6], name: `Client ${i % 6} Service ${i}`, type: 'slack', url: `https://client${i}.slack.com`, mark: 'A' }).config;
  }
  return c;
}

function cfgWithIcon(ref) {
  const c = fixtureConfig(1);
  return updateEntity(c, 'service', c.services[0].id, { iconRef: ref });
}

test('limits match Firefox storage.sync', () => {
  assert.equal(QUOTA_BYTES, 102400);
  assert.equal(QUOTA_BYTES_PER_ITEM, 8192);
  assert.equal(MAX_ITEMS, 512);
});

test('itemBytes counts key plus JSON value', () => {
  assert.equal(itemBytes('ab', { x: 1 }), 2 + JSON.stringify({ x: 1 }).length);
});

test('30 services with no icons fit well under quota', () => {
  const { bytes, items } = packConfig(fixtureConfig(30), {});
  assert.ok(bytes < QUOTA_BYTES * 0.5, `used ${bytes} bytes`);
  assert.equal(Object.keys(items).length, 1 + 1 + 6 + 30);
});

test('an oversized icon stays local', () => {
  const big = 'data:image/webp;base64,' + 'A'.repeat(9000);
  const r = packConfig(cfgWithIcon('i1'), { i1: big });
  assert.deepEqual(r.localOnlyIcons, ['i1']);
  assert.ok(!('icon:i1' in r.items));
});

test('a small icon syncs', () => {
  const small = 'data:image/webp;base64,' + 'A'.repeat(2000);
  const r = packConfig(cfgWithIcon('i1'), { i1: small });
  assert.deepEqual(r.localOnlyIcons, []);
  assert.equal(r.items['icon:i1'], small);
});

test('icons that would exceed the total quota stay local', () => {
  let c = fixtureConfig(20);
  const icons = {};
  c.services.forEach((s, i) => { c = updateEntity(c, 'service', s.id, { iconRef: `i${i}` }); icons[`i${i}`] = 'data:image/webp;base64,' + 'A'.repeat(7000); });
  const r = packConfig(c, icons);
  assert.ok(r.bytes <= QUOTA_BYTES);
  assert.ok(r.localOnlyIcons.length > 0);
});

test('diffItems only writes changed keys', () => {
  const c = fixtureConfig(3);
  const before = packConfig(c, {}).items;
  const renamed = updateEntity(c, 'service', c.services[1].id, { name: 'Renamed' });
  const after = packConfig(renamed, {}).items;
  const d = diffItems(before, after);
  assert.deepEqual(Object.keys(d.set), [`svc:${c.services[1].id}`]);
  assert.deepEqual(d.remove, []);
});

test('deleting a service yields a remove, not a set', () => {
  const c = fixtureConfig(3);
  const before = packConfig(c, {}).items;
  const after = packConfig(removeEntity(c, 'service', c.services[2].id), {}).items;
  const d = diffItems(before, after);
  assert.deepEqual(d.remove, [`svc:${c.services[2].id}`]);
  assert.deepEqual(Object.keys(d.set), []);
});

test('unpack drops services whose section is gone', () => {
  const c = fixtureConfig(1);
  const items = packConfig(c, {}).items;
  delete items[`sec:${c.services[0].sectionId}`];
  const { config } = unpackItems(items);
  assert.equal(config.services.length, 0);
});

test('unpack creates a workspace when none is present', () => {
  const { config } = unpackItems({});
  assert.equal(config.workspaces.length, 1);
});

test('round trip preserves config', () => {
  const c = fixtureConfig(5);
  const { config } = unpackItems(packConfig(c, {}).items);
  assert.deepEqual(config, canonicalise(c));
});

test('unpack is independent of key order', () => {
  const items = packConfig(fixtureConfig(5), {}).items;
  const reversed = Object.fromEntries(Object.entries(items).reverse());
  assert.deepEqual(unpackItems(reversed).config, unpackItems(items).config);
});

test('round trip returns synced icons', () => {
  const small = 'data:image/webp;base64,AAAA';
  const { icons } = unpackItems(packConfig(cfgWithIcon('i1'), { i1: small }).items);
  assert.deepEqual(icons, { i1: small });
});

test('unpackItems reports a partial store when services or sections arrive before their parents', () => {
  let c = createEmptyConfig();
  const sec = addSection(c, { workspaceId: c.workspaces[0].id, name: 'Acme', tag: 'ACM' }); c = sec.config;
  c = addService(c, { sectionId: sec.id, name: 'Chat', type: 'slack', url: 'https://acme.slack.com/' }).config;
  const { items } = packConfig(c, {});
  assert.equal(unpackItems(items).partial, false);
  const withoutSection = { ...items }; delete withoutSection[`sec:${sec.id}`];
  assert.equal(unpackItems(withoutSection).partial, true);
  const withoutWorkspace = { ...items }; delete withoutWorkspace[`ws:${c.workspaces[0].id}`];
  assert.equal(unpackItems(withoutWorkspace).partial, true);
});

test('a store with settings but no workspace is partial', () => {
  assert.equal(unpackItems({ meta: { version: 1, global: { muted: true, notificationsEnabled: true } } }).partial, true);
});

test('the default workspace has a stable id, so reloads and other fresh devices agree on it', () => {
  const meta = { meta: { version: 1, global: { muted: true, notificationsEnabled: true } } };
  assert.equal(unpackItems(meta).config.workspaces[0].id, unpackItems(meta).config.workspaces[0].id);
  assert.equal(createEmptyConfig().workspaces[0].id, createEmptyConfig().workspaces[0].id);
});
