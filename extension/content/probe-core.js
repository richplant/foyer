/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/* exported foyerReadSignals */
'use strict';

/**
 * Reads a service page's unread signals: its title, plus a DOM count or dot
 * when the service's rule names a selector. Loaded before unread-probe.js.
 */
// eslint-disable-next-line no-unused-vars
var foyerReadSignals = function foyerReadSignals(doc, probe) {
  const signals = { title: doc.title ?? null, domCount: null, domDot: false };
  const dom = probe && probe.dom;
  if (!dom || !dom.selector) return signals;
  try {
    if (probe.mode === 'dot') {
      signals.domDot = doc.querySelector(dom.selector) !== null;
    } else if (dom.sum) {
      signals.domCount = doc.querySelectorAll(dom.selector).length;
    } else {
      const el = doc.querySelector(dom.selector);
      const m = el && /\d+/.exec(el.textContent || el.getAttribute('aria-label') || '');
      signals.domCount = m ? Number.parseInt(m[0], 10) : null;
    }
  } catch {
    // An invalid selector in a rule must not break the page; the title still counts.
  }
  return signals;
};
