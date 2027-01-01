#!/usr/bin/env node
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Writes the install files for Foyer's Flatpak repository on GitHub Pages:
// foyer.flatpakref (install the app) and foyer.flatpakrepo (add the remote).
// Usage: make-flatpak-refs.mjs <site-url> <public-key-file> <out-dir>
// The key file is the repository's public key, ASCII-armoured.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const APP = 'io.github.richplant.Foyer';
const HOMEPAGE = 'https://github.com/richplant/foyer';

function repoUrl(site, gpgKey) {
  if (!/^https:\/\/[^\s]+\/$/.test(site)) throw new Error(`site must be an https address ending in /: ${site}`);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(gpgKey ?? '')) throw new Error('the GPG key must be base64');
  return `${site}repo/`;
}

const lines = (...l) => `${l.join('\n')}\n`;

export function makeFlatpakRef({ site, gpgKey }) {
  return lines(
    '[Flatpak Ref]',
    `Name=${APP}`,
    'Branch=stable',
    'Title=Foyer',
    `Url=${repoUrl(site, gpgKey)}`,
    'SuggestRemoteName=foyer',
    `Homepage=${HOMEPAGE}`,
    'IsRuntime=false',
    'RuntimeRepo=https://dl.flathub.org/repo/flathub.flatpakrepo',
    `GPGKey=${gpgKey}`,
  );
}

export function makeFlatpakRepo({ site, gpgKey }) {
  return lines(
    '[Flatpak Repo]',
    'Title=Foyer',
    `Url=${repoUrl(site, gpgKey)}`,
    `Homepage=${HOMEPAGE}`,
    'Comment=Foyer, a Linux app for chat and email services',
    `GPGKey=${gpgKey}`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [site, keyFile, outDir] = process.argv.slice(2);
  if (!outDir) {
    console.error('usage: make-flatpak-refs.mjs <site-url> <public-key-file> <out-dir>');
    process.exit(2);
  }
  // GPGKey is the binary public key, base64-encoded.
  const binary = execFileSync('gpg', ['--dearmor'], { input: readFileSync(keyFile) });
  const gpgKey = binary.toString('base64');
  writeFileSync(join(outDir, 'foyer.flatpakref'), makeFlatpakRef({ site, gpgKey }));
  writeFileSync(join(outDir, 'foyer.flatpakrepo'), makeFlatpakRepo({ site, gpgKey }));
}
