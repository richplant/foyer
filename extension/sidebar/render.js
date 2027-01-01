/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Draws the sidebar from plain data. No browser APIs: sidebar.js wires the
 * events (by data attributes) and passes a translation function.
 * Rail or grid is decided by CSS container queries, not here: both the
 * section name and its tag are always present.
 */
import { workspacesVisible } from '../lib/config.js';
import { getRule } from '../lib/unread.js';

/** Letter-tile colours per service type. Foyer ships no third-party logos. */
const TILE_COLOURS = {
  gmail: '#c5221f', outlook: '#0f6cbd', teams: '#5b5fc7', slack: '#4a154b', whatsapp: '#128c7e', discord: '#5865f2',
  protonmail: '#6d4aff', protoncalendar: '#6d4aff', github: '#24292f', nextcloud: '#0082c9', roundcube: '#2a7ab0',
  googlecalendar: '#1a73e8', telegram: '#229ed9', messenger: '#0866ff', generic: '#4a5568',
};

const ENGLISH = {
  hideToTray: 'Hide to tray', pageTools: 'Page tools', settings: 'Settings', reload: 'Reload', back: 'Back',
  copyAddress: 'Copy address', openExternal: 'Open in default browser', toggleMute: 'Mute or unmute this service',
  toggleNotify: 'Turn notifications on or off', staleHint: 'Not updated for 10 minutes', workspaces: 'Workspaces',
};
const english = (key) => ENGLISH[key] ?? key;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'className') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'style') Object.assign(node.style, v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined) node.append(c);
  return node;
}

const byOrder = (a, b) => a.order - b.order;

/** {count, dot, muted, stale} → a badge element or null. */
function badge(t, total) {
  if (!total) return null;
  const hasCount = typeof total.count === 'number' && total.count > 0;
  if (!hasCount && !total.dot && !total.stale) return null;
  const classes = ['badge'];
  if (!hasCount && total.dot) classes.push('dot');
  if (total.muted) classes.push('muted');
  if (total.stale) classes.push('stale');
  const text = hasCount ? (total.count > 99 ? '99+' : String(total.count)) : '';
  return el('span', { className: classes.join(' '), title: total.stale ? t('staleHint') : null }, text);
}

function serviceButton(t, service, total, active, icons) {
  const rule = getRule(service.type);
  const src = service.iconRef ? icons[service.iconRef] : null;
  const face = src
    ? el('img', { src, alt: '', draggable: 'false' })
    : el('span', { className: 'tile', style: { backgroundColor: TILE_COLOURS[rule.type] ?? TILE_COLOURS.generic } }, (rule.name || service.name || '?').slice(0, 1).toUpperCase());
  return el('button', {
    className: `svc${active ? ' on' : ''}`, type: 'button', title: service.name, 'aria-label': service.name,
    'aria-current': active ? 'page' : null, draggable: 'true', dataset: { serviceId: service.id },
  }, face, service.mark ? el('span', { className: 'mark' }, service.mark) : null, badge(t, total));
}

function workspaceSwitcher(t, config, local, totals) {
  const chips = [...config.workspaces].sort(byOrder).map((w) => el('button', {
    className: `ws${w.id === local.currentWorkspaceId ? ' on' : ''}`, type: 'button', title: w.name,
    dataset: { workspaceId: w.id }, style: { borderColor: w.colour },
  }, el('span', { className: 'name' }, w.name), el('span', { className: 'tag' }, w.tag || w.name), badge(t, totals.workspace[w.id])));
  return el('nav', { className: 'workspaces' }, ...chips);
}

function toolbar(t) {
  const menu = el('div', { className: 'menu', hidden: true, role: 'menu' },
    ...['reload', 'back', 'copyAddress', 'openExternal', 'toggleMute', 'toggleNotify']
      .map((a) => el('button', { type: 'button', role: 'menuitem', dataset: { action: a } }, t(a))));
  return el('div', { className: 'toolbar' },
    el('button', { type: 'button', className: 'tool', title: t('pageTools'), 'aria-label': t('pageTools'), 'aria-haspopup': 'menu', dataset: { action: 'tools' } }, '⋯'),
    el('button', { type: 'button', className: 'tool', title: t('settings'), 'aria-label': t('settings'), dataset: { action: 'settings' } }, '⚙'),
    el('button', { type: 'button', className: 'tool', title: t('hideToTray'), 'aria-label': t('hideToTray'), dataset: { action: 'hide' } }, '⤓'),
    menu);
}

export function render(root, config, local, totals, activeServiceId, { icons = {}, t = english } = {}) {
  const workspaceId = config.workspaces.some((w) => w.id === local.currentWorkspaceId) ? local.currentWorkspaceId : [...config.workspaces].sort(byOrder)[0].id;
  const view = { ...local, currentWorkspaceId: workspaceId };
  const parts = [];
  if (workspacesVisible(config)) parts.push(workspaceSwitcher(t, config, view, totals));

  const sections = config.sections.filter((s) => s.workspaceId === workspaceId).sort(byOrder).map((section) => {
    const collapsed = Boolean(local.collapsed?.[section.id]);
    const header = el('button', {
      className: 'section-header', type: 'button', 'aria-expanded': collapsed ? 'false' : 'true', title: section.name,
      draggable: 'true', dataset: { sectionId: section.id },
    }, el('span', { className: 'name' }, section.name), el('span', { className: 'tag', style: { backgroundColor: section.colour } }, section.tag || section.name.slice(0, 3)), badge(t, totals.section[section.id]));
    const body = collapsed ? null : el('div', { className: 'services' }, ...config.services
      .filter((s) => s.sectionId === section.id).sort(byOrder)
      .map((s) => serviceButton(t, s, totals.service[s.id], s.id === activeServiceId, icons)));
    return el('section', { className: `section${collapsed ? ' collapsed' : ''}`, dataset: { sectionId: section.id }, style: { borderColor: section.colour } }, header, body);
  });

  parts.push(el('div', { className: 'sections' }, ...sections), toolbar(t));
  root.replaceChildren(...parts);
}
