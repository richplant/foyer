#!/usr/bin/env node
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Says whether an unpacked signed foyer.xpi holds exactly the extension's
// source files, so a release can reuse it instead of signing again.
// Usage: xpi-matches.mjs <unpacked-xpi-dir> <extension-dir>
// Prints {"same", "version", "differences"} as JSON; exits 0 when the same, 1 when not.
// Ignored: META-INF/ (Mozilla's signature) and test/ (not shipped). manifest.json
// is compared as JSON, since signing rewrites its whitespace.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

function files(root) {
  const out = new Map();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const rel = relative(root, path).split(sep).join('/');
      if (rel === 'META-INF' || rel === 'test') continue;
      if (entry.isDirectory()) walk(path);
      else out.set(rel, readFileSync(path));
    }
  };
  walk(root);
  return out;
}

function sameJson(a, b) {
  try { return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b)); } catch { return false; }
}

export function compareTrees(signedDir, sourceDir) {
  const signed = files(signedDir);
  const source = files(sourceDir);
  const differences = [...new Set([...signed.keys(), ...source.keys()])].sort().filter((rel) => {
    const a = signed.get(rel);
    const b = source.get(rel);
    if (!a || !b) return true;
    return rel === 'manifest.json' ? !sameJson(a, b) : !a.equals(b);
  });
  let version = null;
  try { version = JSON.parse(signed.get('manifest.json')).version ?? null; } catch { /* no manifest */ }
  return { same: differences.length === 0, version, differences };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [signedDir, sourceDir] = process.argv.slice(2);
  if (!sourceDir) {
    console.error('usage: xpi-matches.mjs <unpacked-xpi-dir> <extension-dir>');
    process.exit(2);
  }
  const result = compareTrees(signedDir, sourceDir);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exit(result.same ? 0 : 1);
}
