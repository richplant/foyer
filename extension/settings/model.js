/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The settings page's logic, free of DOM and browser APIs. */
import catalogue from '../lib/catalogue.json' with { type: 'json' };
import { getRule } from '../lib/unread.js';
import { packConfig } from '../lib/syncstore.js';
import { moveService, moveSection } from '../lib/config.js';

export const CATALOGUE = catalogue.entries.map((e) => ({ ...e, defaultUrl: getRule(e.type).defaultUrl }));
export const EXPORT_FORMAT = 'foyer';
export const EXPORT_VERSION = 1;

function webUrl(input) {
  const text = input.trim();
  if (!text) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Builds a service's address from what the user typed. Returns {url} or {error: <message key>}. */
export function serviceUrl(type, input = '') {
  const entry = CATALOGUE.find((e) => e.type === type) ?? CATALOGUE.find((e) => e.type === 'generic');
  const text = String(input).trim();
  switch (entry.needs) {
    case 'none': return { url: text ? (webUrl(text) ?? entry.defaultUrl) : entry.defaultUrl };
    case 'team': {
      if (!text) return { error: 'needTeam' };
      const team = text.toLowerCase().replace(/^https?:\/\//, '').replace(/\.slack\.com\/?.*$/, '');
      if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(team)) return { error: 'badTeam' };
      return { url: `https://${team}.slack.com/` };
    }
    case 'host': {
      if (!text) return { error: 'needHost' };
      const url = webUrl(text);
      return url ? { url } : { error: 'badHost' };
    }
    default: {
      if (!text) return { error: 'needUrl' };
      const url = webUrl(text);
      return url ? { url } : { error: 'badUrl' };
    }
  }
}

export function defaultTag(name) {
  return String(name).trim().replace(/[^\p{L}\p{N}]/gu, '').slice(0, 3).toUpperCase();
}

/** The whole configuration as one JSON file, custom icons included. */
export function exportConfig(config, icons) {
  return JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: new Date().toISOString(), config, icons }, null, 2);
}

/** 'iconLocalOnly' when a custom icon is too big to sync, otherwise null. */
export function iconNote(config, icons, iconRef) {
  if (!iconRef) return null;
  return packConfig(config, icons).localOnlyIcons.includes(iconRef) ? 'iconLocalOnly' : null;
}

/**
 * Moves a service within its section, or a section within its workspace, by
 * `delta` places (-1 up, +1 down): the keyboard alternative to dragging.
 * Returns the same config when the move would go past either end.
 */
export function moveBy(config, kind, id, delta) {
  const list = kind === 'service' ? config.services : config.sections;
  const groupKey = kind === 'service' ? 'sectionId' : 'workspaceId';
  const item = list.find((x) => x.id === id);
  if (!item) return config;
  const group = list.filter((x) => x[groupKey] === item[groupKey]).sort((a, b) => a.order - b.order);
  const at = group.findIndex((x) => x.id === id);
  const to = at + delta;
  if (to < 0 || to >= group.length) return config;
  return kind === 'service' ? moveService(config, id, item[groupKey], to) : moveSection(config, id, item[groupKey], to);
}
