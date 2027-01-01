/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/* exported foyerReadSignals, foyerIconCandidates */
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

/**
 * Lists the page's icon links, as absolute addresses with their largest
 * declared size in pixels: "any" (a vector icon) counts as 1024, an
 * apple-touch-icon without sizes as 180, anything else without sizes as 0.
 */
// eslint-disable-next-line no-unused-vars
var foyerIconCandidates = function foyerIconCandidates(doc) {
  var out = [];
  var links = doc.querySelectorAll('link[rel][href]');
  for (var i = 0; i < links.length; i += 1) {
    var link = links[i];
    var rel = ' ' + link.getAttribute('rel').toLowerCase() + ' ';
    var touch = rel.indexOf(' apple-touch-icon') !== -1;
    if (!touch && rel.indexOf(' icon ') === -1) continue;
    var sizes = (link.getAttribute('sizes') || '').toLowerCase().split(/\s+/).filter(Boolean);
    var size = touch && !sizes.length ? 180 : 0;
    for (var j = 0; j < sizes.length; j += 1) {
      var n = sizes[j] === 'any' ? 1024 : parseInt(sizes[j], 10);
      if (n > size) size = n;
    }
    out.push({ href: link.href, size: size });
  }
  return out;
};
