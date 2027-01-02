/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { colourScheme, resolveScheme } from './config.js';

/**
 * Applies the global colour scheme to one of Foyer's own pages, because Firefox's
 * override for the shown service also changes prefers-color-scheme there. Unknown
 * ('system' with no desktop scheme): no attribute, so the page follows prefers-color-scheme.
 * `view` is the background's state ({ local, systemScheme }).
 */
export function applyPageScheme(html, view) {
  const scheme = resolveScheme(colourScheme(view.local), view.systemScheme);
  if (scheme === 'light' || scheme === 'dark') html.dataset.scheme = scheme;
  else delete html.dataset.scheme;
}
