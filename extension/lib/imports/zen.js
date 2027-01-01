/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Imports Zen Browser's pinned tabs: each space becomes a workspace with one
 * section of the same name. Reads zen-sessions.jsonlz4 (Zen 1.x: {spaces: [{uuid, name}],
 * tabs: [{entries, index, pinned, zenWorkspace, zenStaticLabel?}]}).
 */
import { decodeMozLz4 } from './mozlz4.js';
import { guessType, webUrl } from './guess.js';

export function fromZen({ sessionsLz4, containersJson }) {
  const session = JSON.parse(decodeMozLz4(sessionsLz4));
  const warnings = [];
  const containers = new Map();
  try {
    for (const i of JSON.parse(containersJson || '{}').identities ?? []) containers.set(i.userContextId, i.name);
  } catch { warnings.push('containers.json could not be read; names come from tab titles'); }
  const spaces = Array.isArray(session.spaces) ? session.spaces : [];
  const workspaces = spaces.map((sp) => {
    const list = [];
    for (const tab of session.tabs ?? []) {
      if (tab.zenWorkspace !== sp.uuid || !tab.pinned) continue;
      const entries = tab.entries ?? [];
      const entry = entries[(tab.index ?? entries.length) - 1] ?? entries.at(-1);
      const url = entry && webUrl(entry.url);
      if (!url) { warnings.push(`${tab.zenStaticLabel ?? entry?.title ?? 'a tab'}: not a web address, skipped`); continue; }
      list.push({ name: tab.zenStaticLabel || entry.title || containers.get(tab.userContextId) || new URL(url).hostname, type: guessType(url), url, mark: null });
    }
    return { name: String(sp.name || 'Zen'), sections: [{ name: String(sp.name || 'Zen'), services: list }] };
  }).filter((w) => w.sections[0].services.length);
  return { workspaces, warnings };
}
