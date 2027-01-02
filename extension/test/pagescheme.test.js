/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { applyPageScheme } from '../lib/pagescheme.js';

const root = () => new JSDOM('<!doctype html><html></html>').window.document.documentElement;

test('a page gets the global scheme, or the desktop\'s for System, or nothing when that is unknown', () => {
  const html = root();
  applyPageScheme(html, { local: { colourScheme: 'dark' }, systemScheme: 'light' });
  assert.equal(html.dataset.scheme, 'dark');
  applyPageScheme(html, { local: { colourScheme: 'system' }, systemScheme: 'light' });
  assert.equal(html.dataset.scheme, 'light');
  applyPageScheme(html, { local: { colourScheme: 'system' }, systemScheme: null });
  assert.equal(html.dataset.scheme, undefined, 'prefers-color-scheme decides');
});
