#!/usr/bin/env node
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Writes Firefox's update manifest (updates.json) for the self-hosted extension.
// Usage: make-updates-json.mjs <id> <version> <url> <xpi-file>  → JSON on stdout

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const compareVersions = (a, b) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
};

export function makeUpdatesJson({ id, versions }) {
  const updates = [...versions]
    .sort((a, b) => compareVersions(a.version, b.version))
    .map(({ version, url, sha256 }) => {
      if (!/^https:\/\//.test(url)) throw new Error(`update link must be https: ${url}`);
      if (!/^[0-9a-f]+$/i.test(sha256)) throw new Error(`not a sha256 hex digest: ${sha256}`);
      return { version, update_link: url, update_hash: `sha256:${sha256.toLowerCase()}` };
    });
  return { addons: { [id]: { updates } } };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [id, version, url, file] = process.argv.slice(2);
  if (!file) {
    console.error('usage: make-updates-json.mjs <id> <version> <url> <xpi-file>');
    process.exit(2);
  }
  const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
  process.stdout.write(`${JSON.stringify(makeUpdatesJson({ id, versions: [{ version, url, sha256 }] }), null, 2)}\n`);
}
