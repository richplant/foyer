/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the vendored tldts is the same version as the installed one', () => {
  const header = readFileSync(new URL('../vendor/tldts.js', import.meta.url), 'utf8').split('\n', 1)[0];
  const vendored = header.match(/tldts (\d+\.\d+\.\d+)/)?.[1];
  const installed = JSON.parse(readFileSync(new URL('../../node_modules/tldts/package.json', import.meta.url), 'utf8')).version;
  assert.equal(vendored, installed, 'run: cp node_modules/tldts/dist/index.esm.min.js extension/vendor/tldts.js (keep the header) after updating tldts');
});
