/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Imports from Ferdium (and Ferdi): its account API, or its export file.
 *
 * Export file (.ferdium-data / .ferdi-data), as written by ferdium-server's
 * Dashboard/ExportController and read by its TransferController (checked
 * against the server code on 2027-01-01; no real export file was at hand):
 *   {username, lastname, mail,
 *    services: [{name, recipeId | recipe_id, serviceId | service_id, settings: object | JSON string}],
 *    workspaces: [{name, order, services: [serviceId…], data}]}
 * The account API (/v1/me/services, /v1/workspace) gives services with the
 * settings flattened (customUrl, team, isMuted…) and workspaces listing service ids.
 */
import { getRule } from '../unread.js';
import { webUrl } from './guess.js';

const RECIPES = {
  msteams: 'teams', 'microsoft-teams': 'teams', 'office365-owa': 'outlook', outlook: 'outlook', 'outlook-com': 'outlook',
  'proton-mail': 'protonmail', protonmail: 'protonmail', 'proton-calendar': 'protoncalendar', gmail: 'gmail', slack: 'slack',
  whatsapp: 'whatsapp', discord: 'discord', github: 'github', nextcloud: 'nextcloud', roundcube: 'roundcube',
  'google-calendar': 'googlecalendar', googlecalendar: 'googlecalendar', telegram: 'telegram', messenger: 'messenger',
  'facebook-messenger': 'messenger',
};

export const recipeType = (recipeId) => RECIPES[recipeId] ?? 'generic';

/** One Ferdium service (flattened settings) → an ImportResult service, or a warning string. */
function toService(s) {
  const type = recipeType(s.recipeId);
  let url = null;
  if (s.customUrl) url = webUrl(s.customUrl);
  else if (type === 'slack' && s.team) url = /^[a-z0-9-]+$/i.test(s.team) ? `https://${s.team.toLowerCase()}.slack.com/` : null;
  else url = getRule(type).defaultUrl || null;
  if (!url) return `${s.name}: no usable address, skipped`;
  return {
    name: String(s.name || getRule(type).name), type, url, mark: null,
    muted: Boolean(s.isMuted), notificationsEnabled: s.isNotificationEnabled !== false,
  };
}

/** services: [{id, name, recipeId, customUrl?, team?, isMuted?, workspaces?}], workspaces: [{id, name, order, services: [id]}] */
export function fromFerdiumJson({ services, workspaces }) {
  const warnings = [];
  const byId = new Map();
  for (const s of [...services].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
    const r = toService(s);
    if (typeof r === 'string') warnings.push(r); else byId.set(String(s.id), r);
  }
  const placed = new Set();
  const sections = [];
  for (const w of [...workspaces].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
    const list = [];
    for (const id of w.services ?? []) {
      const key = String(id);
      if (!byId.has(key)) continue;
      if (placed.has(key)) { warnings.push(`${byId.get(key).name}: in more than one Ferdium workspace, kept in the first`); continue; }
      placed.add(key);
      list.push(byId.get(key));
    }
    sections.push({ name: String(w.name), services: list });
  }
  const loose = [...byId.entries()].filter(([id]) => !placed.has(id)).map(([, s]) => s);
  if (loose.length) sections.push({ name: 'Imported', services: loose });
  return { workspaces: [{ name: 'Ferdium', sections: sections.filter((s) => s.services.length) }], warnings };
}

const parseMaybe = (v) => {
  if (typeof v !== 'string') return v ?? {};
  try { return JSON.parse(v); } catch { return {}; }
};

export function fromFerdiumDataFile(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('not-a-ferdium-export'); }
  if (!data || !Array.isArray(data.services) || !Array.isArray(data.workspaces)) throw new Error('not-a-ferdium-export');
  const services = data.services.map((s, i) => ({
    ...parseMaybe(s.settings), id: s.serviceId ?? s.service_id ?? s.id, name: s.name, recipeId: s.recipeId ?? s.recipe_id, order: i,
  }));
  const workspaces = data.workspaces.map((w, i) => ({ id: i, name: w.name, order: w.order ?? i, services: parseMaybe(w.services) }));
  return fromFerdiumJson({ services, workspaces });
}

async function hashPassword(password) {
  // Ferdium sends base64(sha256(password)), never the password itself.
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password)));
  return btoa(String.fromCharCode(...digest));
}

export const FERDIUM_SERVER = 'https://api.ferdium.org';

export async function fromFerdiumApi({ server = FERDIUM_SERVER, email, password }, { fetch = globalThis.fetch } = {}) {
  let base;
  try { base = new URL(server || FERDIUM_SERVER); } catch { throw new Error('bad-server'); }
  if (base.protocol !== 'https:') throw new Error('https-only');
  const root = base.href.replace(/\/+$/, '');
  const login = await fetch(`${root}/v1/auth/login`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${email}:${await hashPassword(password)}`)}` },
    credentials: 'omit',
  });
  if (!login.ok) throw new Error(`sign-in-failed (${login.status})`);
  const { token } = await login.json();
  if (!token) throw new Error('sign-in-failed');
  const get = async (path) => {
    const r = await fetch(`${root}${path}`, { headers: { Authorization: `Bearer ${token}` }, credentials: 'omit' });
    if (!r.ok) throw new Error(`fetch-failed ${path} (${r.status})`);
    return r.json();
  };
  const services = await get('/v1/me/services');
  const workspaces = await get('/v1/workspace');
  return fromFerdiumJson({ services, workspaces });
}
