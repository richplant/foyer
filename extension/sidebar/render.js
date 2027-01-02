/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Draws the sidebar from plain data. No browser APIs: sidebar.js wires the
 * events (by data attributes) and passes a translation function.
 * Rail or grid is decided by CSS container queries, not here: both the
 * section name and its tag are always present.
 */
import { workspacesVisible, iconSize } from '../lib/config.js';
import { getRule, STALE_AFTER_MS } from '../lib/unread.js';
import { el } from '../lib/dom.js';
import { tileColour } from '../lib/tiles.js';

const STALE_MINUTES = String(STALE_AFTER_MS / 60000);

const ENGLISH = {
  pageTools: 'Page tools', settings: 'Settings', reload: 'Reload', back: 'Back',
  copyAddress: 'Copy address', openExternal: 'Open in default browser', toggleMute: 'Mute or unmute this service',
  toggleNotify: 'Turn notifications on or off', staleHint: 'Not updated for $1 minutes', workspaces: 'Workspaces',
  foldGroup: 'Fold $1', unfoldGroup: 'Unfold $1', newGroup: 'New group', renameGroup: 'Rename', groupNameField: 'Group name', addServiceTo: 'Add a service to $1', addServiceShort: 'Add service',
  a11yUnread: '$1 unread', a11yNew: 'new messages', a11yMuted: 'muted', a11yStale: 'not updated for $1 minutes',
};
const english = (key, subs = []) => (ENGLISH[key] ?? key).replace(/\$(\d)/g, (_, n) => subs[n - 1] ?? '');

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
  return el('span', { className: classes.join(' '), title: total.stale ? t('staleHint', [STALE_MINUTES]) : null, 'aria-hidden': 'true' }, text);
}

/** A name and its unread state, for screen readers (badges themselves are visual only). */
function unreadLabel(t, name, total) {
  const parts = [name];
  if (total?.stale) parts.push(t('a11yStale', [STALE_MINUTES]));
  else if (typeof total?.count === 'number' && total.count > 0) parts.push(t('a11yUnread', [String(total.count)]));
  else if (total?.dot) parts.push(t('a11yNew'));
  if (total?.muted) parts.push(t('a11yMuted'));
  return parts.join(', ');
}

function serviceButton(t, service, total, active, icons, siteIcons = {}) {
  const rule = getRule(service.type);
  // A custom icon first, then the site's own favicon, then a letter tile.
  const src = (service.iconRef ? icons[service.iconRef] : null) ?? siteIcons[service.id] ?? null;
  const face = src
    ? el('img', { src, alt: '', draggable: 'false' })
    : el('span', { className: 'tile', style: { backgroundColor: tileColour(rule.type) } }, (rule.name || service.name || '?').slice(0, 1).toUpperCase());
  return el('button', {
    className: `svc${active ? ' on' : ''}`, type: 'button', title: service.name, 'aria-label': unreadLabel(t, service.name, total),
    'aria-current': active ? 'page' : null, draggable: 'true', dataset: { serviceId: service.id },
  }, face, service.mark ? el('span', { className: 'mark' }, service.mark) : null, badge(t, total));
}

function workspaceSwitcher(t, config, local, totals) {
  const chips = [...config.workspaces].sort(byOrder).map((w) => el('button', {
    className: `ws${w.id === local.currentWorkspaceId ? ' on' : ''}`, type: 'button', title: w.name,
    'aria-label': unreadLabel(t, w.name, totals.workspace[w.id]), 'aria-current': w.id === local.currentWorkspaceId ? 'true' : null,
    dataset: { workspaceId: w.id }, style: { borderColor: w.colour },
  }, el('span', { className: 'name' }, w.name), el('span', { className: 'tag' }, w.tag || w.name), badge(t, totals.workspace[w.id])));
  return el('nav', { className: 'workspaces' }, ...chips);
}

function toolbar(t) {
  // A disclosure (button + list of buttons), not an ARIA menu: Tab moves through it, Escape closes it.
  const menu = el('div', { className: 'menu', id: 'page-tools', hidden: true },
    // Settings is here for the icon rail, where the row shows only ⋯ (the list hides it again when the row has the ⚙ button).
    ...['reload', 'back', 'copyAddress', 'openExternal', 'toggleMute', 'toggleNotify', 'settings']
      .map((a) => el('button', { type: 'button', dataset: { action: a } }, t(a))));
  return el('div', { className: 'toolbar' },
    el('button', { type: 'button', className: 'tool', title: t('pageTools'), 'aria-label': t('pageTools'), 'aria-expanded': 'false', 'aria-controls': 'page-tools', dataset: { action: 'tools' } }, '⋯'),
    el('button', { type: 'button', className: 'tool', title: t('settings'), 'aria-label': t('settings'), dataset: { action: 'settings' } }, '⚙'),
    menu);
}

/** The workspace the sidebar shows: the chosen one, else the first. */
export function currentWorkspaceId(config, local) {
  return config.workspaces.some((w) => w.id === local.currentWorkspaceId) ? local.currentWorkspaceId : [...config.workspaces].sort(byOrder)[0].id;
}

export function render(root, config, local, totals, activeServiceId, { icons = {}, siteIcons = {}, t = english, dock = false, renaming = null } = {}) {
  const workspaceId = currentWorkspaceId(config, local);
  const view = { ...local, currentWorkspaceId: workspaceId };
  root.style.setProperty('--tile', `${iconSize(local)}px`);
  // Room for Firefox's docked buttons in the toolbar row, only when the profile has the dock (see sidebar.css).
  if (dock) root.dataset.dock = ''; else delete root.dataset.dock;
  const parts = [];
  if (workspacesVisible(config)) parts.push(workspaceSwitcher(t, config, view, totals));

  const sections = config.sections.filter((s) => s.workspaceId === workspaceId).sort(byOrder).map((section) => {
    const collapsed = Boolean(local.collapsed?.[section.id]);
    const chev = el('span', { className: 'chev', 'aria-hidden': 'true' });
    const tag = el('span', { className: 'tag', style: { backgroundColor: section.colour } }, section.tag || section.name.slice(0, 3));
    const header = renaming?.id === section.id
      // A text field can't live inside a button: while renaming, the header is a plain row.
      ? el('div', { className: 'section-header renaming', dataset: { sectionId: section.id } }, chev,
        el('input', { type: 'text', className: 'rename', value: renaming.value, 'aria-label': t('groupNameField'), maxlength: '60', dataset: { rename: section.id } }), tag)
      : el('button', {
        className: 'section-header', type: 'button', 'aria-expanded': collapsed ? 'false' : 'true', title: t(collapsed ? 'unfoldGroup' : 'foldGroup', [section.name]),
        'aria-label': unreadLabel(t, section.name, totals.section[section.id]),
        draggable: 'true', dataset: { sectionId: section.id },
      }, chev, el('span', { className: 'name' }, section.name), tag,
        // Open groups show their services' own badges; the group's total (still in the aria-label) is shown only while folded.
        collapsed ? badge(t, totals.section[section.id]) : null);
    const mine = config.services.filter((s) => s.sectionId === section.id).sort(byOrder);
    // An empty group gets a dashed "+" tile, the size of a service tile, that opens the add-service form for it.
    const addTile = el('button', { type: 'button', className: 'add-service', title: t('addServiceTo', [section.name]), 'aria-label': t('addServiceTo', [section.name]), dataset: { action: 'addService', sectionId: section.id } },
      el('span', { className: 'plus', 'aria-hidden': 'true' }, '+'), el('span', { className: 'label' }, t('addServiceShort')));
    const body = collapsed ? null : el('div', { className: 'services' }, ...(mine.length
      ? mine.map((s) => serviceButton(t, s, totals.service[s.id], s.id === activeServiceId, icons, siteIcons))
      : [addTile]));
    return el('section', { className: `section${collapsed ? ' collapsed' : ''}`, dataset: { sectionId: section.id }, style: { borderColor: section.colour } }, header, body);
  });

  const newGroup = el('button', { type: 'button', className: 'new-group', title: t('newGroup'), 'aria-label': t('newGroup'), dataset: { action: 'newGroup' } },
    el('span', { className: 'plus', 'aria-hidden': 'true' }, '+'), el('span', { className: 'label' }, t('newGroup')));
  parts.push(el('div', { className: 'sections' }, ...sections, newGroup), toolbar(t));
  root.replaceChildren(...parts);
}
