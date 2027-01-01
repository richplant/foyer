// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeUpdatesJson } from '../../scripts/make-updates-json.mjs';

const ID = 'foyer@richplant.github.io';
const URL1 = 'https://github.com/richplant/foyer/releases/download/v0.1.0/foyer.xpi';

test('updates.json has the gecko format', () => {
  const j = makeUpdatesJson({ id: ID, versions: [{ version: '0.1.0', url: URL1, sha256: 'ab' }] });
  assert.deepEqual(j, { addons: { [ID]: { updates: [{ version: '0.1.0', update_link: URL1, update_hash: 'sha256:ab' }] } } });
});

test('entries are sorted by version, oldest first, whatever the input order', () => {
  const v = (version) => ({ version, url: `https://github.com/richplant/foyer/releases/download/v${version}/foyer.xpi`, sha256: 'cd' });
  const j = makeUpdatesJson({ id: ID, versions: [v('0.10.0'), v('0.2.0'), v('0.9.1')] });
  assert.deepEqual(j.addons[ID].updates.map((u) => u.version), ['0.2.0', '0.9.1', '0.10.0']);
});

test('refuses links that are not https and hashes that are not hex', () => {
  assert.throws(() => makeUpdatesJson({ id: ID, versions: [{ version: '0.1.0', url: 'http://example.com/a.xpi', sha256: 'ab' }] }), /https/);
  assert.throws(() => makeUpdatesJson({ id: ID, versions: [{ version: '0.1.0', url: URL1, sha256: 'zz' }] }), /sha256/);
});
