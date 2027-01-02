/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The sidebar and the profile's userChrome.css lay out the foot of the sidebar together: their breakpoints must match. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sidebar = readFileSync(new URL('../sidebar/sidebar.css', import.meta.url), 'utf8');
const chrome = readFileSync(new URL('../../host/foyer_host/profile/userChrome.css', import.meta.url), 'utf8');
const widths = (css) => [...css.matchAll(/@container [\w-]+ \(([^@{]*)\)\s*\{/g)].flatMap((m) => [...m[1].matchAll(/(min|max)-width:\s*([\d.]+)px/g)].map((x) => `${x[1]}:${x[2]}`));

test('the sidebar and the dock switch layout at the same widths', () => {
  // The sidebar page is 1 px narrower than #sidebar-box, which the chrome's queries measure: the chrome's breakpoints are 1 px higher.
  const side = new Set(widths(sidebar));
  const dock = new Set(widths(chrome));
  assert.ok(side.has('min:140') && dock.has('min:141'), 'one row from 140 px of page on both sides');
  assert.ok(side.has('max:71.98') && dock.has('max:72.98'), 'the rail below 72 px of page on both sides');
  assert.ok(dock.has('min:73') && dock.has('max:140.98'), 'two rows between, on the sidebar margin');
});

test('140 px holds four 28 px tiles with room between them', () => {
  // Each half is 70 px for two 28 px tiles.
  assert.ok((140 / 2 - 2 * 28) / 2 >= 4);
});

test('the sidebar and the dock use the same colours in each scheme', () => {
  for (const [name, dark, light] of [['bg', '#1e1f24', '#f4f4f6'], ['line', '#34363e', '#d5d6db']]) {
    assert.ok(sidebar.includes(`light-dark(${light}, ${dark})`), `${name} in sidebar.css`);
    assert.ok(chrome.includes(dark) && chrome.includes(light), `${name} in userChrome.css`);
  }
});

test('the page and the sidebar meet at square corners', () => {
  assert.match(chrome, /\.browserContainer\s*\{\s*border-radius:\s*0\s*!important/);
  assert.match(chrome, /#sidebar-box\s*\{\s*border-radius:\s*0\s*!important/);
});

test('group names wrap in wide sidebars and give way to the tag chip (below 130 px open, 150 px folded)', () => {
  const side = new Set(widths(sidebar));
  assert.ok(side.has('max:129.98') && side.has('max:149.98'));
  assert.match(sidebar, /\.section-header \.name \{[^}]*overflow-wrap: anywhere/);
  assert.doesNotMatch(sidebar, /\.section-header \.name \{[^}]*text-overflow: ellipsis/);
});
