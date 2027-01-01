/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const core = readFileSync(new URL('../content/probe-core.js', import.meta.url), 'utf8');

function readSignals(html, probe, title = 'Example') {
  const dom = new JSDOM(`<!doctype html><title>${title}</title><body>${html}</body>`);
  const ctx = vm.createContext({ document: dom.window.document });
  vm.runInContext(core, ctx);
  return { ...ctx.foyerReadSignals(dom.window.document, probe) };
}

test('title only when the rule has no DOM probe', () => {
  assert.deepEqual(readSignals('', { mode: 'count', dom: null }, '(3) Chat'), { title: '(3) Chat', domCount: null, domDot: false });
});
test('count from the first matching element text', () => {
  assert.equal(readSignals('<span class="b">12 unread</span>', { mode: 'count', dom: { selector: '.b' } }).domCount, 12);
});
test('count by number of matching elements when sum is set', () => {
  assert.equal(readSignals('<i class="u"></i><i class="u"></i><i class="u"></i>', { mode: 'count', dom: { selector: '.u', sum: true } }).domCount, 3);
});
test('no matching element gives no DOM count, so the title is used', () => {
  assert.equal(readSignals('', { mode: 'count', dom: { selector: '.b' } }).domCount, null);
});
test('an element with no number gives no DOM count', () => {
  assert.equal(readSignals('<span class="b">new</span>', { mode: 'count', dom: { selector: '.b' } }).domCount, null);
});
test('dot when any element matches', () => {
  assert.equal(readSignals('<b class="dot"></b>', { mode: 'dot', dom: { selector: '.dot' } }).domDot, true);
  assert.equal(readSignals('', { mode: 'dot', dom: { selector: '.dot' } }).domDot, false);
});
test('a broken selector does not throw', () => {
  assert.deepEqual(readSignals('', { mode: 'count', dom: { selector: '[[' } }, 'X'), { title: 'X', domCount: null, domDot: false });
});
