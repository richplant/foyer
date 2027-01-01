/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Totals and notification decisions.
 *
 * Unread = {[serviceId]: {count: number|null, dot: boolean, stale: boolean}}
 * Totals = {service: {[id]: {count, dot, muted, stale}},
 *           section: {[id]: {count, dot, muted, stale}},
 *           workspace: {[id]: {count, dot, muted, stale}},
 *           tray: {count, dot, muted, stale}}
 *
 * Mute hides a service from the totals above it (section, workspace, tray),
 * but a fully muted section or workspace still shows its own sum, marked
 * muted. Notifications off keeps counting but never raises a notification.
 */
import { workspacesVisible } from './config.js';

function chain(config, serviceId) {
  const service = config.services.find((s) => s.id === serviceId);
  if (!service) return null;
  const section = config.sections.find((s) => s.id === service.sectionId);
  const workspace = section && config.workspaces.find((w) => w.id === section.workspaceId);
  if (!section || !workspace) return null;
  return { service, section, workspace };
}

export function effectiveMuted(config, serviceId) {
  const c = chain(config, serviceId);
  if (!c) return true;
  return Boolean(config.global.muted || c.workspace.muted || c.section.muted || c.service.muted);
}

export function effectiveNotify(config, serviceId) {
  const c = chain(config, serviceId);
  if (!c) return false;
  if (effectiveMuted(config, serviceId)) return false;
  return Boolean(config.global.notificationsEnabled && c.workspace.notificationsEnabled
    && c.section.notificationsEnabled && c.service.notificationsEnabled);
}

const empty = () => ({ count: 0, dot: false, muted: false, stale: false });

function add(acc, u) {
  acc.count += typeof u.count === 'number' ? u.count : 0;
  acc.dot = acc.dot || Boolean(u.dot);
  acc.stale = acc.stale || Boolean(u.stale);
}

export function computeTotals(config, unread) {
  const service = {};
  const section = {};
  const workspace = {};
  const tray = { ...empty(), muted: Boolean(config.global.muted) };

  for (const w of config.workspaces) workspace[w.id] = { ...empty(), muted: Boolean(w.muted) };
  for (const s of config.sections) {
    const ws = config.workspaces.find((w) => w.id === s.workspaceId);
    section[s.id] = { ...empty(), muted: Boolean(s.muted || ws?.muted) };
  }

  for (const svc of config.services) {
    const u = unread[svc.id] ?? { count: 0, dot: false, stale: false };
    const muted = effectiveMuted(config, svc.id);
    service[svc.id] = { count: u.count ?? null, dot: Boolean(u.dot), muted, stale: Boolean(u.stale) };
    const sec = section[svc.sectionId];
    if (!sec) continue;
    const ws = workspace[config.sections.find((s) => s.id === svc.sectionId).workspaceId];
    // A muted section or workspace still shows its own sum; everything above a mute ignores what it mutes.
    const countsForSection = !svc.muted || sec.muted;
    const countsForWorkspace = (!svc.muted && !sec.muted) || ws.muted;
    if (countsForSection) add(sec, u);
    if (countsForWorkspace) add(ws, u);
    if (!muted) add(tray, u);
  }
  if (tray.muted) { tray.count = 0; tray.dot = false; }
  return { service, section, workspace, tray };
}

export function notificationsFor(config, prevUnread, nextUnread) {
  const out = [];
  const multi = workspacesVisible(config);
  for (const [serviceId, next] of Object.entries(nextUnread)) {
    const c = chain(config, serviceId);
    if (!c || !effectiveNotify(config, serviceId)) continue;
    const prev = prevUnread[serviceId] ?? { count: 0, dot: false };
    const prefix = `${multi ? `${c.workspace.name} · ` : ''}${c.section.name} · ${c.service.name}`;
    if (typeof next.count === 'number') {
      const before = typeof prev.count === 'number' ? prev.count : 0;
      if (next.count > before) out.push({ serviceId, title: `${prefix}: ${next.count - before} new` });
    } else if (next.dot && !prev.dot) {
      out.push({ serviceId, title: `${prefix}: new activity` });
    }
  }
  return out;
}
