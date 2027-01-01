/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Packs a Config into storage.sync items and back. Each workspace, section,
 * service and custom icon is its own item, so edits on two devices only
 * collide when they touch the same entity, and a deletion is a key removal.
 *
 * Keys: "meta", "ws:<id>", "sec:<id>", "svc:<id>", "icon:<iconRef>".
 */
import { CONFIG_VERSION, createEmptyConfig } from './config.js';

export const QUOTA_BYTES = 102400;
export const QUOTA_BYTES_PER_ITEM = 8192;
export const MAX_ITEMS = 512;

export function itemBytes(key, value) {
  return key.length + JSON.stringify(value).length;
}

const byOrderThenId = (a, b) => (a.order - b.order) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Returns the config with its lists in a stable order: workspaces, then sections per workspace, then services per section. */
export function canonicalise(config) {
  const workspaces = [...config.workspaces].sort(byOrderThenId);
  const wsIndex = new Map(workspaces.map((w, i) => [w.id, i]));
  const sections = [...config.sections].sort((a, b) => (wsIndex.get(a.workspaceId) - wsIndex.get(b.workspaceId)) || byOrderThenId(a, b));
  const secIndex = new Map(sections.map((s, i) => [s.id, i]));
  const services = [...config.services].sort((a, b) => (secIndex.get(a.sectionId) - secIndex.get(b.sectionId)) || byOrderThenId(a, b));
  return { ...config, workspaces, sections, services };
}

export function packConfig(config, icons) {
  const c = canonicalise(config);
  const items = { meta: { version: c.version, global: c.global } };
  for (const w of c.workspaces) items[`ws:${w.id}`] = w;
  for (const s of c.sections) items[`sec:${s.id}`] = s;
  for (const s of c.services) items[`svc:${s.id}`] = s;
  let bytes = Object.entries(items).reduce((n, [k, v]) => n + itemBytes(k, v), 0);
  let count = Object.keys(items).length;
  const localOnlyIcons = [];
  const seen = new Set();
  for (const s of c.services) {
    const ref = s.iconRef;
    if (!ref || seen.has(ref) || !(ref in icons)) continue;
    seen.add(ref);
    const key = `icon:${ref}`;
    const size = itemBytes(key, icons[ref]);
    if (size > QUOTA_BYTES_PER_ITEM || bytes + size > QUOTA_BYTES || count + 1 > MAX_ITEMS) {
      localOnlyIcons.push(ref);
      continue;
    }
    items[key] = icons[ref];
    bytes += size;
    count += 1;
  }
  return { items, localOnlyIcons, bytes };
}

export function unpackItems(items) {
  const workspaces = [];
  const sections = [];
  const services = [];
  const icons = {};
  for (const [key, value] of Object.entries(items)) {
    if (key.startsWith('ws:')) workspaces.push(value);
    else if (key.startsWith('sec:')) sections.push(value);
    else if (key.startsWith('svc:')) services.push(value);
    else if (key.startsWith('icon:')) icons[key.slice(5)] = value;
  }
  const meta = items.meta ?? {};
  const base = createEmptyConfig();
  const ws = workspaces.length ? workspaces : base.workspaces;
  const wsIds = new Set(ws.map((w) => w.id));
  const secs = sections.filter((s) => wsIds.has(s.workspaceId));
  const secIds = new Set(secs.map((s) => s.id));
  const svcs = services.filter((s) => secIds.has(s.sectionId));
  // Partial: items that refer to ones not (yet) here, as while another device's changes arrive.
  const partial = secs.length < sections.length || svcs.length < services.length || (!workspaces.length && sections.length > 0);
  const config = {
    version: meta.version ?? CONFIG_VERSION,
    workspaces: ws,
    sections: secs,
    services: svcs,
    global: meta.global ?? base.global,
  };
  return { config: canonicalise(config), icons, partial };
}

export function diffItems(prev, next) {
  const set = {};
  for (const [k, v] of Object.entries(next)) {
    if (!(k in prev) || JSON.stringify(prev[k]) !== JSON.stringify(v)) set[k] = v;
  }
  const remove = Object.keys(prev).filter((k) => !(k in next));
  return { set, remove };
}
