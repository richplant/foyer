/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Foyer's configuration model. Every operation is pure: it returns a new
 * Config and never mutates its input.
 *
 * Config    = {version: 1, workspaces, sections, services, global: {muted, notificationsEnabled}}
 * Workspace = {id, name, tag, colour, order, muted, notificationsEnabled}
 * Section   = {id, workspaceId, name, tag, colour, order, muted, notificationsEnabled}
 * Service   = {id, sectionId, name, type, url, mark, iconRef, order, muted, notificationsEnabled, extraIdps}
 * LocalState (per device, not synced) =
 *   {sidebarWidth, collapsed: {[sectionId]: bool}, currentWorkspaceId, lastServiceByWorkspace: {[wsId]: serviceId},
 *    iconSize, colourScheme, serviceScheme: {[serviceId]: 'system'|'light'|'dark'}}
 */

export const CONFIG_VERSION = 1;
const KINDS = { workspace: 'workspaces', section: 'sections', service: 'services' };

export function newId() {
  return crypto.randomUUID();
}

/**
 * The first workspace's id is fixed: a fresh device's placeholder config keeps
 * the same id across reloads, and two fresh devices that both save write the
 * same `ws:` key instead of two "Main" workspaces.
 */
export const DEFAULT_WORKSPACE_ID = 'main';

export function createEmptyConfig() {
  return {
    version: CONFIG_VERSION,
    workspaces: [{ id: DEFAULT_WORKSPACE_ID, name: 'Main', tag: 'MAIN', colour: '#4a5568', order: 0, muted: false, notificationsEnabled: true }],
    sections: [],
    services: [],
    global: { muted: false, notificationsEnabled: true },
  };
}

/** Sidebar icon size, per computer (local state, not synced). */
export const ICON_SIZE = { min: 32, max: 56, step: 2, default: 44 };

/** The local state's icon size, brought into range and onto a 2 px step. */
export function iconSize(local) {
  const n = Number(local?.iconSize);
  if (!Number.isFinite(n)) return ICON_SIZE.default;
  const stepped = Math.round(n / ICON_SIZE.step) * ICON_SIZE.step;
  return Math.min(ICON_SIZE.max, Math.max(ICON_SIZE.min, stepped));
}

/**
 * Colour scheme, per computer (local state, not synced). `colourScheme` is the
 * global choice; `serviceScheme` maps a service id to its own choice, where a
 * missing entry means "use Foyer's setting".
 */
export const SCHEMES = ['system', 'light', 'dark'];

/** The global choice: 'system' (the default), 'light' or 'dark'. */
export function colourScheme(local) {
  return SCHEMES.includes(local?.colourScheme) ? local.colourScheme : 'system';
}

/** A service's own choice: 'follow' (Foyer's setting, the default), 'system', 'light' or 'dark'. */
export function serviceScheme(local, serviceId) {
  const own = local?.serviceScheme?.[serviceId];
  return SCHEMES.includes(own) ? own : 'follow';
}

/** The choice that applies to a service's page (or to the global surfaces, with no service). */
export function effectiveScheme(local, serviceId = null) {
  const own = serviceId ? serviceScheme(local, serviceId) : 'follow';
  return own === 'follow' ? colourScheme(local) : own;
}

/**
 * A choice made concrete: 'light' or 'dark' stay as they are, and 'system'
 * becomes the desktop's scheme when the host has reported it, else stays
 * 'system' (Firefox decides).
 */
export function resolveScheme(choice, systemScheme) {
  if (choice !== 'system') return choice;
  return systemScheme === 'light' || systemScheme === 'dark' ? systemScheme : 'system';
}

/** The local state without per-service choices for services that no longer exist. */
export function pruneServiceSchemes(local, config) {
  const own = local?.serviceScheme;
  if (!own) return local;
  const ids = new Set(config.services.map((s) => s.id));
  const kept = Object.fromEntries(Object.entries(own).filter(([id]) => ids.has(id)));
  return Object.keys(kept).length === Object.keys(own).length ? local : { ...local, serviceScheme: kept };
}

/**
 * A starting sidebar width that fits one default-size tile (44 px) in grid mode: the section's 8 px
 * padding, 3 px border and 7 px indent on the left, 8 px on the right, so 70 px, plus 6 px to spare.
 * Well over the 64 px rail threshold.
 */
export const SIDEBAR_WIDTH = 76;

export function createLocalState(config) {
  return {
    sidebarWidth: SIDEBAR_WIDTH, collapsed: {}, currentWorkspaceId: config.workspaces[0]?.id ?? null, lastServiceByWorkspace: {},
    iconSize: ICON_SIZE.default, colourScheme: 'system', serviceScheme: {},
  };
}

export function workspacesVisible(config) {
  return config.workspaces.length > 1;
}

function nextOrder(list) {
  return list.length ? Math.max(...list.map((x) => x.order)) + 1 : 0;
}

export function addWorkspace(config, { name, tag, colour }) {
  const id = newId();
  const ws = { id, name, tag, colour, order: nextOrder(config.workspaces), muted: false, notificationsEnabled: true };
  return { config: { ...config, workspaces: [...config.workspaces, ws] }, id };
}

export function addSection(config, { workspaceId, name, tag, colour }) {
  const id = newId();
  const siblings = config.sections.filter((s) => s.workspaceId === workspaceId);
  const section = { id, workspaceId, name, tag, colour, order: nextOrder(siblings), muted: false, notificationsEnabled: true };
  return { config: { ...config, sections: [...config.sections, section] }, id };
}

export function addService(config, { sectionId, name, type, url, mark = null }) {
  const id = newId();
  const siblings = config.services.filter((s) => s.sectionId === sectionId);
  const service = {
    id, sectionId, name, type, url, mark, iconRef: null, order: nextOrder(siblings),
    muted: false, notificationsEnabled: true, extraIdps: [],
  };
  return { config: { ...config, services: [...config.services, service] }, id };
}

export function updateEntity(config, kind, id, patch) {
  const key = KINDS[kind];
  if (!key) throw new Error(`unknown-kind:${kind}`);
  return { ...config, [key]: config[key].map((e) => (e.id === id ? { ...e, ...patch, id } : e)) };
}

export function removeEntity(config, kind, id) {
  if (kind === 'workspace') {
    if (config.workspaces.length <= 1) throw new Error('last-workspace');
    const sectionIds = new Set(config.sections.filter((s) => s.workspaceId === id).map((s) => s.id));
    return {
      ...config,
      workspaces: config.workspaces.filter((w) => w.id !== id),
      sections: config.sections.filter((s) => !sectionIds.has(s.id)),
      services: config.services.filter((s) => !sectionIds.has(s.sectionId)),
    };
  }
  if (kind === 'section') {
    return {
      ...config,
      sections: config.sections.filter((s) => s.id !== id),
      services: config.services.filter((s) => s.sectionId !== id),
    };
  }
  if (kind === 'service') return { ...config, services: config.services.filter((s) => s.id !== id) };
  throw new Error(`unknown-kind:${kind}`);
}

/** Reorders `list` items matching `inGroup` so `movedId` sits at `index`, renumbering 0..n-1. */
function placeInGroup(items, inGroup, movedId, index) {
  const group = items.filter(inGroup).filter((x) => x.id !== movedId).sort((a, b) => a.order - b.order);
  const moved = items.find((x) => x.id === movedId);
  group.splice(Math.max(0, Math.min(index, group.length)), 0, moved);
  const orderById = new Map(group.map((x, i) => [x.id, i]));
  return items.map((x) => (orderById.has(x.id) ? { ...x, order: orderById.get(x.id) } : x));
}

function renumber(items, inGroup) {
  const group = items.filter(inGroup).sort((a, b) => a.order - b.order);
  const orderById = new Map(group.map((x, i) => [x.id, i]));
  return items.map((x) => (orderById.has(x.id) ? { ...x, order: orderById.get(x.id) } : x));
}

export function moveService(config, serviceId, toSectionId, index) {
  const from = config.services.find((s) => s.id === serviceId);
  if (!from) throw new Error('unknown-service');
  let services = config.services.map((s) => (s.id === serviceId ? { ...s, sectionId: toSectionId } : s));
  services = placeInGroup(services, (s) => s.sectionId === toSectionId, serviceId, index);
  if (from.sectionId !== toSectionId) services = renumber(services, (s) => s.sectionId === from.sectionId);
  return { ...config, services };
}

export function moveSection(config, sectionId, toWorkspaceId, index) {
  const from = config.sections.find((s) => s.id === sectionId);
  if (!from) throw new Error('unknown-section');
  let sections = config.sections.map((s) => (s.id === sectionId ? { ...s, workspaceId: toWorkspaceId } : s));
  sections = placeInGroup(sections, (s) => s.workspaceId === toWorkspaceId, sectionId, index);
  if (from.workspaceId !== toWorkspaceId) sections = renumber(sections, (s) => s.workspaceId === from.workspaceId);
  return { ...config, sections };
}

const isStr = (v) => typeof v === 'string' && v.length > 0;
const isBool = (v) => typeof v === 'boolean';

export function validateConfig(obj) {
  const errors = [];
  if (!obj || typeof obj !== 'object') return { ok: false, errors: ['config: not an object'] };
  if (obj.version !== CONFIG_VERSION) errors.push(`config: unsupported version ${obj.version}`);
  for (const k of ['workspaces', 'sections', 'services']) if (!Array.isArray(obj[k])) errors.push(`config: ${k} must be a list`);
  if (!obj.global || !isBool(obj.global.muted) || !isBool(obj.global.notificationsEnabled)) errors.push('config: global settings missing');
  if (errors.length) return { ok: false, errors };
  if (obj.workspaces.length < 1) errors.push('workspace: at least one is required');
  const wsIds = new Set(obj.workspaces.map((w) => w.id));
  const secIds = new Set(obj.sections.map((s) => s.id));
  for (const w of obj.workspaces) if (!isStr(w.id) || !isStr(w.name)) errors.push(`workspace ${w.id}: id and name required`);
  for (const s of obj.sections) {
    if (!isStr(s.id) || !isStr(s.name)) errors.push(`section ${s.id}: id and name required`);
    if (!wsIds.has(s.workspaceId)) errors.push(`section ${s.id}: workspace ${s.workspaceId} missing`);
  }
  for (const s of obj.services) {
    if (!secIds.has(s.sectionId)) errors.push(`service ${s.id}: section ${s.sectionId} missing`);
    if (!isStr(s.id) || !isStr(s.name) || !isStr(s.type)) errors.push(`service ${s.id}: id, name and type required`);
    try { const u = new URL(s.url); if (!['https:', 'http:'].includes(u.protocol)) throw new Error(); } catch { errors.push(`service ${s.id}: url must be http(s)`); }
    if (s.extraIdps !== undefined && (!Array.isArray(s.extraIdps) || !s.extraIdps.every((d) => isStr(d) && d.length > 0))) errors.push(`service ${s.id}: extraIdps must be a list of domains`);
    if (s.mark !== null && s.mark !== undefined && (typeof s.mark !== 'string' || [...s.mark].length > 2)) errors.push(`service ${s.id}: mark must be at most 2 characters`);
  }
  return { ok: errors.length === 0, errors };
}
