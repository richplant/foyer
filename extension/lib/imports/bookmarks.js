/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Imports a browser's bookmarks HTML export (the Netscape format every browser
 * writes): each folder becomes a section, loose bookmarks go in "Imported".
 * Nested folders flatten into their top-level folder.
 */
import { guessType, webUrl } from './guess.js';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, e) => ENTITIES[e]).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).trim();

export function fromBookmarksHtml(text) {
  const warnings = [];
  const sections = [{ name: 'Imported', services: [] }];
  const stack = [];
  let pendingFolder = null;
  const token = /<DT><H3[^>]*>([\s\S]*?)<\/H3>|<DT><A\s[^>]*?HREF="([^"]*)"[^>]*>([\s\S]*?)<\/A>|<DL>|<\/DL>/gi;
  let m;
  let depth = 0;
  while ((m = token.exec(text))) {
    const tag = m[0].slice(0, 4).toUpperCase();
    if (m[1] !== undefined) { pendingFolder = decode(m[1]); continue; }
    if (tag === '<DL>') {
      depth += 1;
      if (pendingFolder !== null) {
        if (stack.length === 0) sections.push({ name: pendingFolder, services: [] });
        stack.push(pendingFolder);
        pendingFolder = null;
      } else if (depth > 1) stack.push(null);
      continue;
    }
    if (tag === '</DL') { depth -= 1; stack.pop(); continue; }
    const name = decode(m[3] ?? '');
    const url = webUrl(decode(m[2] ?? ''));
    if (!url) { warnings.push(`${name || 'a bookmark'}: not a web address, skipped`); continue; }
    const target = stack.length && stack[0] !== null ? sections.find((s) => s.name === stack[0]) : sections[0];
    target.services.push({ name: name || new URL(url).hostname, type: guessType(url), url, mark: null });
  }
  return { workspaces: [{ name: 'Bookmarks', sections: sections.filter((s) => s.services.length) }], warnings };
}
