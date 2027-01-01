// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { compareTrees } from '../../scripts/xpi-matches.mjs';

function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'foyer-xpi-'));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

const manifest = '{\n  "version": "0.2.0"\n}\n';

test('a signed file matches the source: META-INF and tests ignored, manifest compared as JSON', () => {
  const signed = tree({ 'manifest.json': '{"version":"0.2.0"}', 'a/b.js': 'x', 'META-INF/mozilla.rsa': 'sig' });
  const source = tree({ 'manifest.json': manifest, 'a/b.js': 'x', 'test/t.test.js': 't' });
  try {
    assert.deepEqual(compareTrees(signed, source), { same: true, version: '0.2.0', differences: [] });
  } finally { rmSync(signed, { recursive: true }); rmSync(source, { recursive: true }); }
});

test('a changed, added or removed file is a difference', () => {
  const signed = tree({ 'manifest.json': manifest, 'a.js': 'old', 'gone.js': 'g' });
  const source = tree({ 'manifest.json': manifest, 'a.js': 'new', 'added.js': 'n' });
  try {
    const r = compareTrees(signed, source);
    assert.equal(r.same, false);
    assert.deepEqual(r.differences, ['a.js', 'added.js', 'gone.js']);
  } finally { rmSync(signed, { recursive: true }); rmSync(source, { recursive: true }); }
});

test('a manifest with different content is a difference', () => {
  const signed = tree({ 'manifest.json': '{"version":"0.2.0","name":"a"}' });
  const source = tree({ 'manifest.json': '{"version":"0.2.0","name":"b"}' });
  try {
    assert.deepEqual(compareTrees(signed, source).differences, ['manifest.json']);
  } finally { rmSync(signed, { recursive: true }); rmSync(source, { recursive: true }); }
});
