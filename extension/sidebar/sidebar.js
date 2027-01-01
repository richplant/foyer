/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Wires the sidebar's events to the background. Drawing is in render.js. */
import { render, currentWorkspaceId } from './render.js';
import { el } from '../lib/dom.js';
import { applyDrop } from './drop.js';
import { updateEntity, colourScheme, resolveScheme } from '../lib/config.js';
import { focusKey, findByKey, latestOnly, renamedTo } from './view.js';

const root = document.getElementById('root');
const t = (key, subs) => browser.i18n.getMessage(key, subs) || key;
const send = (message) => browser.runtime.sendMessage(message);
let view = null;
let drag = null;
let renaming = null; // {id, value}: a group's name being edited in place
let foldTimer = null;
let redrawing = false;
const FOLD_DELAY_MS = 250; // a click on a group's name waits this long to see whether it becomes a double-click (rename)
const groupMenu = el('div', { className: 'menu group-menu', id: 'group-menu', hidden: true });
document.body.append(groupMenu);
const latest = latestOnly();
const statusLine = document.getElementById('status');

let retryTimer = null;
let notReady = false;
let sayTimer = null;
let clearTimer = null;
const SAY_CLEAR_MS = 8000;

/**
 * Says something to everyone, screen readers included (a title change alone
 * isn't announced). The line is emptied first, so saying the same thing again
 * is still a change that gets announced. Passing messages clear themselves;
 * `{ sticky: true }` marks a standing notice: it stays, and returns after a
 * passing message, until say('') clears it.
 */
let stickyText = '';

function say(text, { sticky = false } = {}) {
  clearTimeout(sayTimer);
  clearTimeout(clearTimer);
  statusLine.textContent = '';
  if (sticky || !text) stickyText = text;
  if (!text) return;
  sayTimer = setTimeout(() => {
    statusLine.textContent = text;
    // A passing message gives way to the standing notice, if there is one.
    if (!sticky) clearTimer = setTimeout(() => { statusLine.textContent = stickyText; }, SAY_CLEAR_MS);
  }, 50);
}

/**
 * The global colour scheme, applied here because Firefox's override for the shown
 * service also changes prefers-color-scheme in this page. Unknown ('system' with no
 * report from the host): no attribute, so the page follows prefers-color-scheme.
 */
function applyScheme() {
  const scheme = resolveScheme(colourScheme(view.local), view.systemScheme);
  if (scheme === 'light' || scheme === 'dark') document.documentElement.dataset.scheme = scheme;
  else delete document.documentElement.dataset.scheme;
}

function drawView() {
  if (renaming && !view.config.sections.some((x) => x.id === renaming.id)) renaming = null; // the group went away meanwhile
  redrawing = true; // replacing the field fires a blur that is not the user leaving it
  render(root, view.config, view.local, view.totals, view.activeServiceId, { icons: view.icons, siteIcons: view.siteIcons, t, dock: view.dock === true, renaming });
  redrawing = false;
  if (renaming) focusRename();
}

function focusRename({ select = false } = {}) {
  const input = root.querySelector('.rename');
  if (!input) return;
  input.focus();
  if (select) input.select();
}

async function refresh() {
  let next;
  try {
    next = await latest(send({ type: 'getState' }));
  } catch (e) {
    // The background is starting or restarting: one retry at a time, however many refreshes failed.
    if (!notReady) say(t('sidebarNotReady'), { sticky: true });
    notReady = true;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(refresh, 1000);
    return;
  }
  if (!next) return; // a newer refresh is on its way
  clearTimeout(retryTimer);
  if (notReady) { notReady = false; say(''); }
  view = next;
  applyScheme();
  // A redraw replaces every control: keep focus and an open page-tools list where they were.
  const focused = focusKey(document.activeElement);
  const menuOpen = root.querySelector('.menu') && !root.querySelector('.menu').hidden;
  drawView();
  if (view.config.services.length === 0) {
    const p = document.createElement('p');
    p.className = 'notice';
    p.textContent = t('emptySidebar');
    root.querySelector('.sections').append(p);
  }
  if (!groupMenu.hidden && !view.config.sections.some((x) => x.id === groupMenu.dataset.sectionId)) closeGroupMenu();
  if (menuOpen) { root.querySelector('.menu').hidden = false; toolsButton()?.setAttribute('aria-expanded', 'true'); }
  findByKey(root, focused)?.focus();
}

/** Saves a change made from the current view; a refused save (the view was out of date) is explained. */
async function saveFromView(config) {
  try {
    await send({ type: 'saveConfig', config, baseRevision: view.revision });
  } catch (e) {
    say(String(e.message ?? e).includes('config-changed') ? t('configChanged') : t('saveFailed'));
    await refresh();
  }
}

const isRail = () => { const w = root.getBoundingClientRect().width; return w > 0 && w < 64; };
const sectionOf = (id) => view.config.sections.find((x) => x.id === id);
const openSettings = (target) => send({ type: 'openSettings', target });
const toggleFold = (id) => send({ type: 'setLocal', patch: { collapsed: { ...view.local.collapsed, [id]: !view.local.collapsed?.[id] } } });

/** Rename in place; in the rail, with no room for a field, the group's settings open instead. */
function startRename(id) {
  const section = sectionOf(id);
  if (!section) return null;
  if (isRail()) return openSettings({ kind: 'section', id });
  renaming = { id, value: section.name };
  drawView();
  focusRename({ select: true });
  return null;
}

/** Saves (Enter, blur) or drops (Escape) the edit. An empty or unchanged name keeps the old one. */
async function endRename({ save, refocus }) {
  if (!renaming) return;
  const { id, value } = renaming;
  renaming = null;
  const section = sectionOf(id);
  const name = save && section ? renamedTo(section.name, value) : null;
  if (save && section && !String(value).trim()) say(t('groupNameEmpty'));
  drawView();
  if (refocus) findByKey(root, `section:${id}`)?.focus();
  if (name) await saveFromView(updateEntity(view.config, 'section', id, { name }));
}

function closeGroupMenu({ focusHeader = false } = {}) {
  if (groupMenu.hidden) return;
  const id = groupMenu.dataset.sectionId;
  groupMenu.hidden = true;
  if (focusHeader) findByKey(root, `section:${id}`)?.focus();
}

function openGroupMenu(id, header) {
  const section = sectionOf(id);
  if (!section) return;
  const collapsed = Boolean(view.local.collapsed?.[id]);
  closeMenu();
  groupMenu.dataset.sectionId = id;
  groupMenu.replaceChildren(...[
    ['rename', t('renameGroup')],
    ['fold', t(collapsed ? 'unfoldGroup' : 'foldGroup', [section.name])],
    ['addService', t('addServiceToGroup')],
    ['groupSettings', t('groupSettings')],
  ].map(([action, label]) => el('button', { type: 'button', dataset: { groupAction: action } }, label)));
  groupMenu.hidden = false;
  const rect = header.getBoundingClientRect();
  groupMenu.style.top = `${rect.bottom + 2}px`;
  const over = groupMenu.getBoundingClientRect().bottom - window.innerHeight;
  if (over > 0) groupMenu.style.top = `${Math.max(0, rect.bottom + 2 - over - 4)}px`;
  groupMenu.querySelector('button').focus();
}

groupMenu.addEventListener('click', async (e) => {
  const action = e.target.closest('button')?.dataset.groupAction;
  const id = groupMenu.dataset.sectionId;
  if (!action) return;
  closeGroupMenu({ focusHeader: action === 'fold' });
  switch (action) {
    case 'rename': await startRename(id); break;
    case 'fold': await toggleFold(id); break;
    case 'addService': await openSettings({ kind: 'addService', sectionId: id }); break;
    case 'groupSettings': await openSettings({ kind: 'section', id }); break;
    default: break;
  }
});

root.addEventListener('contextmenu', (e) => {
  const header = e.target.closest('.section-header');
  if (!header || !view) return;
  e.preventDefault();
  openGroupMenu(header.dataset.sectionId, header);
});
root.addEventListener('dblclick', (e) => {
  if (!e.target.closest('.section-header .name')) return;
  clearTimeout(foldTimer);
  startRename(e.target.closest('.section-header').dataset.sectionId);
});
root.addEventListener('input', (e) => { if (renaming && e.target.matches('.rename')) renaming.value = e.target.value; });
root.addEventListener('focusout', (e) => { if (renaming && !redrawing && e.target.matches?.('.rename')) endRename({ save: true, refocus: false }); });
root.addEventListener('keydown', (e) => {
  if (e.target.matches?.('.rename')) {
    if (e.key === 'Enter') { e.preventDefault(); endRename({ save: true, refocus: true }); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endRename({ save: false, refocus: true }); }
  } else if (e.key === 'F2' && e.target.matches?.('button.section-header')) {
    e.preventDefault();
    startRename(e.target.dataset.sectionId);
  }
});

const toolsButton = () => root.querySelector('[data-action="tools"]');

function closeMenu({ focusTrigger = false } = {}) {
  const menu = root.querySelector('.menu');
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  toolsButton()?.setAttribute('aria-expanded', 'false');
  if (focusTrigger) toolsButton()?.focus();
}

function openMenu() {
  const menu = root.querySelector('.menu');
  menu.hidden = false;
  toolsButton()?.setAttribute('aria-expanded', 'true');
  menu.querySelector('button')?.focus();
}

async function menuAction(action) {
  closeMenu({ focusTrigger: true });
  if (action === 'settings') return browser.runtime.openOptionsPage();
  const id = view.activeServiceId;
  if (!id) return;
  const service = view.config.services.find((s) => s.id === id);
  switch (action) {
    case 'reload': return send({ type: 'reloadService', serviceId: id });
    case 'back': return send({ type: 'goBack', serviceId: id });
    case 'copyAddress': {
      try {
        const url = await send({ type: 'currentUrl', serviceId: id });
        if (url) { await navigator.clipboard.writeText(url); say(t('addressCopied')); }
      } catch { say(t('copyFailed')); }
      return null;
    }
    case 'openExternal': return send({ type: 'openServiceExternally', serviceId: id });
    case 'toggleMute': return saveFromView(updateEntity(view.config, 'service', id, { muted: !service.muted }));
    case 'toggleNotify': return saveFromView(updateEntity(view.config, 'service', id, { notificationsEnabled: !service.notificationsEnabled }));
    default: return null;
  }
}

root.addEventListener('click', async (e) => {
  const target = e.target.closest('button');
  if (!target || !view) return;
  if (target.matches('.svc')) return send({ type: 'switchTo', serviceId: target.dataset.serviceId });
  if (target.matches('.ws')) {
    const wsId = target.dataset.workspaceId;
    await send({ type: 'setLocal', patch: { currentWorkspaceId: wsId } });
    const last = view.local.lastServiceByWorkspace?.[wsId];
    if (last) await send({ type: 'switchTo', serviceId: last });
    return null;
  }
  if (target.matches('.section-header')) {
    const id = target.dataset.sectionId;
    if (e.target.closest('.name')) {
      // The name also takes a double-click to rename: wait to see whether a second click follows. The chevron and the rest of the header fold at once.
      clearTimeout(foldTimer);
      if (e.detail < 2) foldTimer = setTimeout(() => toggleFold(id), FOLD_DELAY_MS);
      return null;
    }
    return toggleFold(id);
  }
  if (target.matches('.new-group')) return openSettings({ kind: 'newSection', workspaceId: currentWorkspaceId(view.config, view.local) });
  switch (target.dataset.action) {
    case 'tools': if (root.querySelector('.menu').hidden) openMenu(); else closeMenu(); return null;
    case 'settings': return browser.runtime.openOptionsPage();
    default:
      if (target.closest('.menu')) return menuAction(target.dataset.action);
      return null;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!groupMenu.hidden) closeGroupMenu({ focusHeader: true });
  else closeMenu({ focusTrigger: true });
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('.toolbar')) closeMenu();
  if (!e.target.closest('.group-menu')) closeGroupMenu();
});

function dropInfo(e) {
  const el = e.target.closest('.svc, .section-header');
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  const flow = getComputedStyle(el.parentElement).flexDirection;
  const after = flow === 'column' ? e.clientY > rect.top + rect.height / 2 : e.clientX > rect.left + rect.width / 2;
  return el.matches('.svc') ? { el, kind: 'service', id: el.dataset.serviceId, after } : { el, kind: 'section', id: el.dataset.sectionId, after };
}

function clearMarks() { for (const x of root.querySelectorAll('.drop-before, .drop-after')) x.classList.remove('drop-before', 'drop-after'); }

root.addEventListener('dragstart', (e) => {
  const el = e.target.closest('.svc, .section-header');
  if (!el) return;
  drag = el.matches('.svc') ? { kind: 'service', id: el.dataset.serviceId } : { kind: 'section', id: el.dataset.sectionId };
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', drag.id);
});
root.addEventListener('dragover', (e) => {
  const info = drag && dropInfo(e);
  if (!info) return;
  e.preventDefault();
  clearMarks();
  info.el.classList.add(info.after ? 'drop-after' : 'drop-before');
});
root.addEventListener('dragleave', clearMarks);
root.addEventListener('drop', async (e) => {
  const info = drag && dropInfo(e);
  clearMarks();
  if (!info) return;
  e.preventDefault();
  const next = applyDrop(view.config, drag, info);
  drag = null;
  if (next) await saveFromView(next);
});
root.addEventListener('dragend', () => { drag = null; clearMarks(); });

browser.runtime.onMessage.addListener((m) => { if (m?.type === 'changed') refresh(); });
refresh();
