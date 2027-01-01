// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeFlatpakRef, makeFlatpakRepo } from '../../scripts/make-flatpak-refs.mjs';

const opts = { site: 'https://richplant.github.io/foyer/', gpgKey: 'bWVrZXk=' };

test('the .flatpakref installs Foyer from the signed repo, with Flathub for the runtime', () => {
  assert.equal(makeFlatpakRef(opts), [
    '[Flatpak Ref]',
    'Name=io.github.richplant.Foyer',
    'Branch=stable',
    'Title=Foyer',
    'Url=https://richplant.github.io/foyer/repo/',
    'SuggestRemoteName=foyer',
    'Homepage=https://github.com/richplant/foyer',
    'IsRuntime=false',
    'RuntimeRepo=https://dl.flathub.org/repo/flathub.flatpakrepo',
    'GPGKey=bWVrZXk=',
    '',
  ].join('\n'));
});

test('the .flatpakrepo adds the repo as a remote', () => {
  assert.equal(makeFlatpakRepo(opts), [
    '[Flatpak Repo]',
    'Title=Foyer',
    'Url=https://richplant.github.io/foyer/repo/',
    'Homepage=https://github.com/richplant/foyer',
    'Comment=Foyer, a Linux app for chat and email services',
    'GPGKey=bWVrZXk=',
    '',
  ].join('\n'));
});

test('a site that is not https, or a key that is not base64, is refused', () => {
  assert.throws(() => makeFlatpakRef({ ...opts, site: 'http://example.com/' }), /https/);
  assert.throws(() => makeFlatpakRef({ ...opts, gpgKey: 'not base64!' }), /base64/);
  assert.throws(() => makeFlatpakRepo({ ...opts, gpgKey: '' }), /base64/);
});
