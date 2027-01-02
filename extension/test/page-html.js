/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Reads one of the extension's pages for a test: parsed without running anything, every <script> removed through the DOM, serialised again. */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

export function pageHtml(path) {
  const dom = new JSDOM(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
  dom.window.document.querySelectorAll('script').forEach((s) => s.remove());
  return dom.serialize();
}
