/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyConfig, addSection, addService } from '../lib/config.js';
import { applyDrop } from '../sidebar/drop.js';

function fixture() {
  let c = createEmptyConfig();
  const ws = c.workspaces[0].id;
  const a = addSection(c, { workspaceId: ws, name: 'A', tag: 'A', colour: '#111111' }); c = a.config;
  const b = addSection(c, { workspaceId: ws, name: 'B', tag: 'B', colour: '#222222' }); c = b.config;
  const ids = { a: a.id, b: b.id };
  for (const [k, sec] of [['a1', a.id], ['a2', a.id], ['a3', a.id], ['b1', b.id]]) { const r = addService(c, { sectionId: sec, name: k, type: 'generic', url: 'https://example.com/' }); c = r.config; ids[k] = r.id; }
  return { c, ids };
}
const namesIn = (c, sec) => c.services.filter((s) => s.sectionId === sec).sort((x, y) => x.order - y.order).map((s) => s.name);
const sectionNames = (c) => [...c.sections].sort((x, y) => x.order - y.order).map((s) => s.name);

test('service dropped after another service in the same section', () => {
  const { c, ids } = fixture();
  const out = applyDrop(c, { kind: 'service', id: ids.a1 }, { kind: 'service', id: ids.a3, after: true });
  assert.deepEqual(namesIn(out, ids.a), ['a2', 'a3', 'a1']);
});
test('service dropped before a service in another section', () => {
  const { c, ids } = fixture();
  const out = applyDrop(c, { kind: 'service', id: ids.a2 }, { kind: 'service', id: ids.b1, after: false });
  assert.deepEqual(namesIn(out, ids.b), ['a2', 'b1']);
  assert.deepEqual(namesIn(out, ids.a), ['a1', 'a3']);
});
test('service dropped on a section header goes to its end', () => {
  const { c, ids } = fixture();
  const out = applyDrop(c, { kind: 'service', id: ids.a1 }, { kind: 'section', id: ids.b, after: false });
  assert.deepEqual(namesIn(out, ids.b), ['b1', 'a1']);
});
test('section dropped after another section', () => {
  const { c, ids } = fixture();
  assert.deepEqual(sectionNames(applyDrop(c, { kind: 'section', id: ids.a }, { kind: 'section', id: ids.b, after: true })), ['B', 'A']);
});
test('section dropped on a service is ignored', () => {
  const { c, ids } = fixture();
  assert.equal(applyDrop(c, { kind: 'section', id: ids.a }, { kind: 'service', id: ids.b1, after: false }), null);
});
test('dropping on itself changes nothing', () => {
  const { c, ids } = fixture();
  assert.equal(applyDrop(c, { kind: 'service', id: ids.a1 }, { kind: 'service', id: ids.a1, after: false }), null);
});
