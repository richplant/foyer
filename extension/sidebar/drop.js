/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Where a sidebar drag-and-drop lands. Returns the new config, or null when nothing changes. */
import { moveService, moveSection } from '../lib/config.js';

const sorted = (list) => [...list].sort((a, b) => a.order - b.order);

/**
 * @param drag   {kind: 'service'|'section', id}
 * @param target {kind: 'service'|'section', id, after: boolean}
 */
export function applyDrop(config, drag, target) {
  if (drag.id === target.id) return null;
  if (drag.kind === 'service' && target.kind === 'service') {
    const t = config.services.find((s) => s.id === target.id);
    if (!t) return null;
    const siblings = sorted(config.services.filter((s) => s.sectionId === t.sectionId && s.id !== drag.id));
    return moveService(config, drag.id, t.sectionId, siblings.findIndex((s) => s.id === t.id) + (target.after ? 1 : 0));
  }
  if (drag.kind === 'service' && target.kind === 'section') {
    return moveService(config, drag.id, target.id, Number.MAX_SAFE_INTEGER);
  }
  if (drag.kind === 'section' && target.kind === 'section') {
    const t = config.sections.find((s) => s.id === target.id);
    if (!t) return null;
    const siblings = sorted(config.sections.filter((s) => s.workspaceId === t.workspaceId && s.id !== drag.id));
    return moveSection(config, drag.id, t.workspaceId, siblings.findIndex((s) => s.id === t.id) + (target.after ? 1 : 0));
  }
  return null;
}
