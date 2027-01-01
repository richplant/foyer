/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Adds an ImportResult to a config without touching what is already there.
 * A one-workspace import goes into the first workspace; a multi-workspace
 * import adds (or reuses, by name) a workspace each. Sections with the same
 * name are reused, and a service already present (same name and address in
 * that section) is not added again.
 */
import { addWorkspace, addSection, addService, updateEntity } from '../config.js';
import { defaultTag } from '../../settings/model.js';

const PALETTE = ['#2b6cb0', '#38a169', '#d69e2e', '#c05621', '#805ad5', '#d53f8c', '#319795', '#718096'];
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function mergeImport(config, result) {
  let c = config;
  const imported = result.workspaces ?? [];
  const first = [...c.workspaces].sort((a, b) => a.order - b.order)[0];
  for (const w of imported) {
    let wsId;
    if (imported.length === 1) wsId = first.id;
    else {
      const found = c.workspaces.find((x) => same(x.name, w.name));
      if (found) wsId = found.id;
      else { const r = addWorkspace(c, { name: w.name, tag: defaultTag(w.name) || 'WS', colour: PALETTE[c.workspaces.length % PALETTE.length] }); c = r.config; wsId = r.id; }
    }
    for (const s of w.sections) {
      let secId = c.sections.find((x) => x.workspaceId === wsId && same(x.name, s.name))?.id;
      if (!secId) { const r = addSection(c, { workspaceId: wsId, name: s.name, tag: defaultTag(s.name) || 'SEC', colour: PALETTE[c.sections.length % PALETTE.length] }); c = r.config; secId = r.id; }
      for (const svc of s.services) {
        if (c.services.some((x) => x.sectionId === secId && same(x.name, svc.name) && x.url === svc.url)) continue;
        const mark = svc.mark ? [...svc.mark].slice(0, 2).join('') : null;
        const r = addService(c, { sectionId: secId, name: svc.name, type: svc.type, url: svc.url, mark });
        c = r.config;
        if (svc.muted || svc.notificationsEnabled === false) c = updateEntity(c, 'service', r.id, { muted: Boolean(svc.muted), notificationsEnabled: svc.notificationsEnabled !== false });
      }
    }
  }
  return c;
}
