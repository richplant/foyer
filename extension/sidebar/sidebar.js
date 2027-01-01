/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Wires the sidebar's events to the background. Drawing is in render.js. */
import { render } from './render.js';
import { applyDrop } from './drop.js';
import { updateEntity, colourScheme, resolveScheme } from '../lib/config.js';
import { focusKey, findByKey, latestOnly } from './view.js';

const root = document.getElementById('root');
const t = (key, subs) => browser.i18n.getMessage(key, subs) || key;
const send = (message) => browser.runtime.sendMessage(message);
let view = null;
let drag = null;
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
  render(root, view.config, view.local, view.totals, view.activeServiceId, { icons: view.icons, siteIcons: view.siteIcons, t, dock: view.dock === true });
  if (view.config.services.length === 0) {
    const p = document.createElement('p');
    p.className = 'notice';
    p.textContent = t('emptySidebar');
    root.querySelector('.sections').append(p);
  }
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
    return send({ type: 'setLocal', patch: { collapsed: { ...view.local.collapsed, [id]: !view.local.collapsed?.[id] } } });
  }
  switch (target.dataset.action) {
    case 'tools': if (root.querySelector('.menu').hidden) openMenu(); else closeMenu(); return null;
    case 'settings': return browser.runtime.openOptionsPage();
    default:
      if (target.closest('.menu')) return menuAction(target.dataset.action);
      return null;
  }
});

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu({ focusTrigger: true }); });
document.addEventListener('click', (e) => { if (!e.target.closest('.toolbar')) closeMenu(); });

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
