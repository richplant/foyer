/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let focusKey; let findByKey; let latestOnly;
before(async () => {
  const dom = new JSDOM('<!doctype html><body></body>');
  globalThis.document = dom.window.document;
  ({ focusKey, findByKey, latestOnly } = await import('../sidebar/view.js'));
});

function tree() {
  const root = document.createElement('div');
  root.innerHTML = '<button data-service-id="s1"></button><button class="section-header" data-section-id="x1"></button><button data-workspace-id="w1"></button><button data-action="tools"></button><div class="menu"><button data-action="reload"></button></div>';
  document.body.replaceChildren(root);
  return root;
}

test('the focused control survives a redraw: its key finds the new copy', () => {
  for (const sel of ['[data-service-id="s1"]', '.section-header', '[data-workspace-id="w1"]', '[data-action="tools"]', '.menu [data-action="reload"]']) {
    const before = tree();
    const key = focusKey(before.querySelector(sel));
    const after = tree();
    assert.equal(findByKey(after, key), after.querySelector(sel), sel);
  }
  assert.equal(focusKey(document.body), null);
});

test('only the latest of overlapping requests is applied', async () => {
  const applied = [];
  const guard = latestOnly();
  let resolveFirst;
  const first = guard(new Promise((r) => { resolveFirst = r; })).then((v) => v !== undefined && applied.push(v));
  const second = guard(Promise.resolve('new')).then((v) => v !== undefined && applied.push(v));
  await second;
  resolveFirst('old');
  await first;
  assert.deepEqual(applied, ['new']);
});

test('a stale rejection is reported as stale, not as an error', async () => {
  const guard = latestOnly();
  let rejectFirst;
  const first = guard(new Promise((_, rej) => { rejectFirst = rej; }));
  await guard(Promise.resolve('new'));
  rejectFirst(new Error('background restarted'));
  assert.equal(await first, undefined);
});

test('a group\'s new name is trimmed, and empty or unchanged names are refused', async () => {
  const { renamedTo } = await import('../sidebar/view.js');
  assert.equal(renamedTo('Acme', '  Acme Ltd  '), 'Acme Ltd');
  assert.equal(renamedTo('Acme', ''), null);
  assert.equal(renamedTo('Acme', '   \t '), null);
  assert.equal(renamedTo('Acme', 'Acme'), null);
  assert.equal(renamedTo('Acme', ' Acme '), null);
  assert.equal(renamedTo('Acme', undefined), null);
});
