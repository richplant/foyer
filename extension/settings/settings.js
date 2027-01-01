/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The settings page and the first-run walkthrough (#firstrun). Every change
 * is sent to the background as a whole new config; the page redraws when the
 * background says something changed.
 */
import {
  addWorkspace, addSection, addService, updateEntity, removeEntity, moveSection, moveService, newId, validateConfig, iconSize, ICON_SIZE, SCHEMES, colourScheme, serviceScheme, resolveScheme,
} from '../lib/config.js';
import { el } from '../lib/dom.js';
import { tileColour } from '../lib/tiles.js';
import { getRule, allRules } from '../lib/unread.js';
import { CATALOGUE, serviceUrl, defaultTag, exportConfig, iconNote, moveBy } from './model.js';
import { renderFirstRun, STEPS, addonUrl } from './firstrun.js';
import { IMPORT_SOURCES } from '../lib/imports/index.js';

const root = document.getElementById('root');
const t = (key, subs) => browser.i18n.getMessage(key, subs) || key;
const send = (message) => browser.runtime.sendMessage(message);
let view = null;
let openEditor = null;
let frStep = 0;
let frAutostart = false;
let frStart = 'empty';
let importStatus = ''; // kept across redraws, so warnings stay readable


const byOrder = (a, b) => a.order - b.order;

async function save(config, icons = view.icons) {
  const { ok, errors } = validateConfig(config);
  if (!ok) { showError(errors.join('\n')); return; }
  try {
    await send({ type: 'saveConfig', config, icons, baseRevision: view.revision });
  } catch (e) {
    const message = String(e.message ?? e);
    if (message.includes('config-changed')) { await refresh(); showError(t('configChanged')); return; }
    showError(message);
  }
}

function showError(text) {
  const box = document.getElementById('error');
  if (box) { box.textContent = text; box.hidden = false; } else window.alert(text);
}

function textInput(value, onCommit, attrs = {}) {
  return el('input', { type: 'text', value, ...attrs, onchange: (e) => onCommit(e.target.value.trim()) });
}

function toggles(kind, entity) {
  return [
    el('label', {}, el('input', { type: 'checkbox', checked: entity.muted, onchange: (e) => save(updateEntity(view.config, kind, entity.id, { muted: e.target.checked })) }), t('muted')),
    el('label', {}, el('input', { type: 'checkbox', checked: entity.notificationsEnabled, onchange: (e) => save(updateEntity(view.config, kind, entity.id, { notificationsEnabled: e.target.checked })) }), t('notifications')),
  ];
}

/** The sidebar's icon size: a slider, saved on this computer only. */
function iconSizeControl() {
  const size = iconSize(view.local);
  const value = el('output', { name: 'iconSizeValue', for: 'iconSize' }, t('iconSizeValue', [String(size)]));
  const slider = el('input', {
    type: 'range', id: 'iconSize', name: 'iconSize', min: String(ICON_SIZE.min), max: String(ICON_SIZE.max), step: String(ICON_SIZE.step), value: String(size),
    oninput: (e) => { value.textContent = t('iconSizeValue', [e.target.value]); },
    onchange: (e) => send({ type: 'setLocal', patch: { iconSize: iconSize({ iconSize: e.target.value }) } }),
  });
  return el('label', { className: 'icon-size' }, t('iconSize'), ' ', slider, ' ', value);
}

/** A colour scheme choice: a list of 'system', 'light', 'dark' (and for a service, 'follow' first), saved on this computer only. */
function schemeSelect(current, { follow, label, onPick }) {
  const choices = follow ? ['follow', ...SCHEMES] : SCHEMES;
  const text = (c) => t(c === 'follow' ? 'schemeFollow' : `scheme${c[0].toUpperCase()}${c.slice(1)}`);
  return el('label', {}, label, el('select', { onchange: (e) => onPick(e.target.value) },
    ...choices.map((c) => el('option', { value: c, selected: c === current }, text(c)))));
}

function colourSchemeControl() {
  return schemeSelect(colourScheme(view.local), {
    label: t('colourScheme'),
    onPick: (value) => send({ type: 'setLocal', patch: { colourScheme: colourScheme({ colourScheme: value }) } }),
  });
}

/** A service's own choice; 'follow' removes it, so the service follows Foyer's setting again. */
function serviceSchemeControl(service) {
  return schemeSelect(serviceScheme(view.local, service.id), {
    follow: true, label: t('serviceColourScheme'),
    onPick: (value) => {
      const next = { ...view.local.serviceScheme };
      if (value === 'follow') delete next[service.id]; else next[service.id] = value;
      return send({ type: 'setLocal', patch: { serviceScheme: next } });
    },
  });
}

function tile(service) {
  const src = (service.iconRef ? view.icons[service.iconRef] : null) ?? view.siteIcons?.[service.id] ?? null;
  return el('span', { className: 'tile', style: src ? null : { backgroundColor: tileColour(service.type) } }, src ? el('img', { src, alt: '' }) : getRule(service.type).name.slice(0, 1));
}


async function shrinkIcon(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = 48; canvas.height = 48;
  const ctx = canvas.getContext('2d');
  const scale = Math.max(48 / bitmap.width, 48 / bitmap.height);
  const w = bitmap.width * scale; const h = bitmap.height * scale;
  ctx.drawImage(bitmap, (48 - w) / 2, (48 - h) / 2, w, h);
  return canvas.toDataURL('image/webp', 0.85);
}

function serviceEditor(service) {
  const error = el('p', { className: 'error', hidden: true });
  const note = iconNote(view.config, view.icons, service.iconRef);
  const sections = [...view.config.sections].sort(byOrder);
  return el('div', { className: 'editor' },
    el('div', { className: 'row' },
      el('label', { className: 'grow' }, t('address'), el('input', {
        type: 'url', className: 'grow', value: service.url,
        onchange: (e) => {
          const r = serviceUrl('generic', e.target.value);
          if (r.error) { error.textContent = t(r.error); error.hidden = false; return; }
          save(updateEntity(view.config, 'service', service.id, { url: r.url }));
        },
      }))),
    el('div', { className: 'row' },
      el('label', {}, t('unreadRule'), el('select', { onchange: (e) => save(updateEntity(view.config, 'service', service.id, { type: e.target.value })) },
        ...allRules().map((r) => el('option', { value: r.type, selected: r.type === service.type }, r.name)))),
      el('label', {}, t('section'), el('select', {
        onchange: (e) => save(moveService(view.config, service.id, e.target.value, Number.MAX_SAFE_INTEGER)),
      }, ...sections.map((s) => el('option', { value: s.id, selected: s.id === service.sectionId }, s.name))))),
    el('div', { className: 'row' },
      el('label', { className: 'grow' }, t('extraIdps'), textInput(service.extraIdps.join(', '), (v) => save(updateEntity(view.config, 'service', service.id, {
        extraIdps: v.split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean),
      })), { className: 'grow', placeholder: 'sso.example.com' }))),
    el('div', { className: 'row' }, serviceSchemeControl(service)),
    el('div', { className: 'row' },
      el('label', {}, t('customIcon'), el('input', {
        type: 'file', accept: 'image/*',
        onchange: async (e) => {
          const file = e.target.files[0];
          if (!file) return;
          let shrunk;
          try { shrunk = await shrinkIcon(file); } catch {
            e.target.value = '';
            showError(t('iconUnreadable'));
            return;
          }
          const ref = newId();
          await save(updateEntity(view.config, 'service', service.id, { iconRef: ref }), { ...view.icons, [ref]: shrunk });
        },
      })),
      service.iconRef ? el('button', { type: 'button', onclick: () => save(updateEntity(view.config, 'service', service.id, { iconRef: null })) }, t('removeIcon')) : null,
      note ? el('span', { className: 'note' }, t(note)) : null),
    error);
}

function serviceRow(service) {
  const editing = openEditor === service.id;
  return el('div', { className: 'service', dataset: { serviceId: service.id } },
    tile(service),
    el('div', { className: 'row' },
      textInput(service.name, (v) => v && save(updateEntity(view.config, 'service', service.id, { name: v })), { className: 'grow', 'aria-label': t('name') }),
      textInput(service.mark ?? '', (v) => save(updateEntity(view.config, 'service', service.id, { mark: v ? [...v].slice(0, 2).join('') : null })), { size: 2, maxlength: 2, placeholder: t('mark'), 'aria-label': t('mark') }),
      ...toggles('service', service)),
    el('div', { className: 'row' },
      el('button', { type: 'button', 'aria-expanded': String(editing), onclick: () => { openEditor = editing ? null : service.id; draw(); } }, t(editing ? 'close' : 'edit')),
      ...moveButtons('service', service.id, service.name),
      el('button', { type: 'button', className: 'danger', onclick: () => window.confirm(t('confirmRemoveService', service.name)) && save(removeEntity(view.config, 'service', service.id)) }, t('remove'))),
    editing ? serviceEditor(service) : null);
}

/** Move up / move down: the keyboard and single-click alternative to dragging in the sidebar. */
function moveButtons(kind, id, name) {
  const button = (delta, key, glyph) => el('button', {
    type: 'button', className: 'move', title: t(key), 'aria-label': t(`${key}Named`, name),
    onclick: () => { const next = moveBy(view.config, kind, id, delta); if (next !== view.config) save(next); },
  }, glyph);
  return [button(-1, 'moveUp', '↑'), button(1, 'moveDown', '↓')];
}

function addServiceForm(sectionId) {
  const error = el('p', { className: 'error', hidden: true });
  const type = el('select', { 'data-add-service': sectionId }, ...CATALOGUE.map((e) => el('option', { value: e.type }, e.name)));
  const name = el('input', { type: 'text', placeholder: t('name'), 'aria-label': t('name') });
  const detail = el('input', { type: 'text', 'aria-label': t('address') });
  const sync = () => {
    const entry = CATALOGUE.find((e) => e.type === type.value);
    detail.hidden = entry.needs === 'none';
    detail.placeholder = t(`needs_${entry.needs}`);
    name.placeholder = entry.name;
  };
  type.addEventListener('change', sync);
  sync();
  return el('form', {
    className: 'row',
    onsubmit: (e) => {
      e.preventDefault();
      const r = serviceUrl(type.value, detail.value);
      if (r.error) { error.textContent = t(r.error); error.hidden = false; return; }
      const entry = CATALOGUE.find((x) => x.type === type.value);
      save(addService(view.config, { sectionId, name: name.value.trim() || entry.name, type: type.value, url: r.url }).config);
    },
  }, type, name, detail, el('button', { type: 'submit' }, t('addService')), error);
}

function sectionBlock(section) {
  const services = view.config.services.filter((s) => s.sectionId === section.id).sort(byOrder);
  const workspaces = [...view.config.workspaces].sort(byOrder);
  return el('div', { className: 'section', style: `border-color:${section.colour}`, dataset: { sectionId: section.id } },
    el('div', { className: 'row' },
      textInput(section.name, (v) => v && save(updateEntity(view.config, 'section', section.id, { name: v })), { className: 'grow', 'aria-label': t('sectionName'), 'data-section-name': section.id }),
      textInput(section.tag, (v) => save(updateEntity(view.config, 'section', section.id, { tag: v.toUpperCase().slice(0, 4) })), { size: 4, maxlength: 4, 'aria-label': t('tag') }),
      el('input', { type: 'color', value: section.colour, 'aria-label': t('colour'), onchange: (e) => save(updateEntity(view.config, 'section', section.id, { colour: e.target.value })) }),
      ...toggles('section', section),
      workspaces.length > 1 ? el('select', { 'aria-label': t('workspace'), onchange: (e) => save(moveSection(view.config, section.id, e.target.value, Number.MAX_SAFE_INTEGER)) },
        ...workspaces.map((w) => el('option', { value: w.id, selected: w.id === section.workspaceId }, w.name))) : null,
      ...moveButtons('section', section.id, section.name),
      el('button', { type: 'button', className: 'danger', onclick: () => window.confirm(t('confirmRemoveSection', [section.name, String(services.length)])) && save(removeEntity(view.config, 'section', section.id)) }, t('remove'))),
    ...services.map(serviceRow),
    addServiceForm(section.id));
}

function addSectionForm(workspaceId) {
  const name = el('input', { type: 'text', placeholder: t('sectionName'), 'aria-label': t('sectionName'), required: true });
  return el('form', {
    className: 'row',
    onsubmit: (e) => {
      e.preventDefault();
      const n = name.value.trim();
      if (n) save(addSection(view.config, { workspaceId, name: n, tag: defaultTag(n), colour: '#2b6cb0' }).config);
    },
  }, name, el('button', { type: 'submit' }, t('addSection')));
}

function workspaceCard(ws, showHeader) {
  const sections = view.config.sections.filter((s) => s.workspaceId === ws.id).sort(byOrder);
  return el('section', { className: 'card', dataset: { workspaceId: ws.id } },
    showHeader ? el('div', { className: 'row' },
      textInput(ws.name, (v) => v && save(updateEntity(view.config, 'workspace', ws.id, { name: v })), { className: 'grow', 'aria-label': t('workspaceName') }),
      textInput(ws.tag, (v) => save(updateEntity(view.config, 'workspace', ws.id, { tag: v.toUpperCase().slice(0, 4) })), { size: 4, maxlength: 4, 'aria-label': t('tag') }),
      el('input', { type: 'color', value: ws.colour, 'aria-label': t('colour'), onchange: (e) => save(updateEntity(view.config, 'workspace', ws.id, { colour: e.target.value })) }),
      ...toggles('workspace', ws),
      el('button', { type: 'button', className: 'danger', onclick: () => window.confirm(t('confirmRemoveWorkspace', ws.name)) && save(removeEntity(view.config, 'workspace', ws.id)) }, t('remove'))) : null,
    ...sections.map(sectionBlock),
    addSectionForm(ws.id));
}

function importCard() {
  const status = el('p', { className: 'hint', 'aria-live': 'polite' }, importStatus);
  const say = (text) => { importStatus = text; status.textContent = text; };
  if (IMPORT_SOURCES.length === 0) return null;
  const source = el('select', { 'aria-label': t('importFrom') }, ...IMPORT_SOURCES.map((s) => el('option', { value: s.id }, t(s.labelKey))));
  const fields = el('div', { className: 'row' });
  const drawFields = () => {
    const src = IMPORT_SOURCES.find((s) => s.id === source.value);
    fields.replaceChildren(...src.fields.map((f) => el('label', {}, t(f.labelKey),
      el('input', { type: f.kind === 'file' ? 'file' : f.kind, name: f.name, accept: f.accept, placeholder: f.placeholder, autocomplete: f.kind === 'password' ? 'current-password' : 'off' }))));
  };
  source.addEventListener('change', drawFields);
  drawFields();
  return el('section', { className: 'card' }, el('h2', {}, t('import')), el('p', { className: 'hint' }, t('importHint')), el('p', { className: 'hint' }, t('franzNote')),
    el('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const src = IMPORT_SOURCES.find((s) => s.id === source.value);
        if (src.dataCollection) {
          // First, while the click still counts as the user's action: Firefox's consent for what leaves the device.
          let allowed = true;
          try { allowed = await browser.permissions.request({ data_collection: src.dataCollection }); } catch { /* Firefox without data-collection consent */ }
          if (!allowed) { say(t('importNeedsConsent')); return; }
        }
        const values = {};
        for (const f of src.fields) {
          const input = e.target.querySelector(`[name="${f.name}"]`);
          if (f.kind === 'file') {
            const file = input.files[0];
            if (!file) { if (f.optional) continue; say(t('importNeedsFile')); return; }
            values[f.name] = f.binary ? await file.arrayBuffer() : await file.text();
          } else values[f.name] = input.value;
        }
        say(t('importing'));
        try {
          const result = await src.run(values);
          if (result.replace) {
            if (!window.confirm(t('confirmRestore'))) { say(''); return; }
            await save(result.replace.config, result.replace.icons);
          } else {
            const { mergeImport } = await import('../lib/imports/merge.js');
            await save(mergeImport(view.config, result));
          }
          say([t('importDone'), ...(result.warnings ?? [])].join(' '));
        } catch (err) {
          say(t('importFailed', String(err.message ?? err)));
        } finally {
          for (const input of e.target.querySelectorAll('input[type=password]')) input.value = '';
        }
      },
    }, el('div', { className: 'row' }, source), fields, el('div', { className: 'row' }, el('button', { type: 'submit', className: 'primary' }, t('importStart')))),
    status);
}

function generalCard() {
  return el('section', { className: 'card' },
    el('h2', {}, t('general')),
    el('div', { className: 'row' },
      el('label', {}, el('input', { type: 'checkbox', checked: view.config.global.muted, onchange: (e) => save({ ...view.config, global: { ...view.config.global, muted: e.target.checked } }) }), t('muteEverything')),
      el('label', {}, el('input', { type: 'checkbox', checked: view.config.global.notificationsEnabled, onchange: (e) => save({ ...view.config, global: { ...view.config.global, notificationsEnabled: e.target.checked } }) }), t('notifications')),
      el('label', {}, el('input', { type: 'checkbox', checked: view.autostart, onchange: (e) => send({ type: 'setAutostart', enabled: e.target.checked }) }), t('startAtLogin')),
      iconSizeControl(), colourSchemeControl()),
    el('p', { className: 'hint' }, t('schemeHint')),
    el('div', { className: 'row' },
      el('button', {
        type: 'button',
        onclick: () => {
          const blob = new Blob([exportConfig(view.config, view.icons)], { type: 'application/json' });
          const a = el('a', { href: URL.createObjectURL(blob), download: `foyer-${new Date().toISOString().slice(0, 10)}.json` });
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        },
      }, t('export')),
      el('button', { type: 'button', onclick: () => save(addWorkspace(view.config, { name: t('newWorkspace'), tag: 'NEW', colour: '#805ad5' }).config) }, t('addWorkspace'))),
    el('p', { className: 'hint' }, t('syncNote')));
}

function drawSettings() {
  const workspaces = [...view.config.workspaces].sort(byOrder);
  root.replaceChildren(
    el('h1', {}, t('settingsTitle')),
    el('p', { id: 'error', className: 'error', hidden: true, role: 'alert' }),
    generalCard(),
    importCard(),
    ...workspaces.map((w) => workspaceCard(w, workspaces.length > 1)));
}

function drawFirstRun() {
  renderFirstRun(root, { step: frStep, t, autostart: frAutostart });
}

async function finishFirstRun(start) {
  await send({ type: 'firstRunDone' });
  window.location.hash = '';
  if (start === 'import') setTimeout(() => document.querySelector('.card select')?.focus(), 100);
  if (start === 'catalogue') {
    // Straight to picking services: the first section's service list, or the form to make a section first.
    setTimeout(() => {
      const target = document.querySelector('.section form select') ?? document.querySelector('.card form input');
      target?.scrollIntoView({ block: 'center' });
      target?.focus();
    }, 100);
  }
  draw();
}

root.addEventListener('click', async (e) => {
  const button = e.target.closest('button');
  if (!button || !root.querySelector('.firstrun')) return;
  if (button.dataset.start) {
    frStart = button.dataset.start;
    frStep = 1;
  } else if (button.dataset.fr === 'back') {
    frStep = Math.max(0, frStep - 1);
  } else if (button.dataset.fr === 'next' || button.dataset.fr === 'finish') {
    if (STEPS[frStep] === 'extensions') {
      for (const box of root.querySelectorAll('input[data-extension]:checked')) {
        browser.windows.create({ type: 'popup', url: addonUrl(box.dataset.extension), width: 900, height: 700 });
      }
    }
    if (STEPS[frStep] === 'autostart') {
      frAutostart = root.querySelector('#fr-autostart').checked;
      await send({ type: 'setAutostart', enabled: frAutostart });
    }
    if (button.dataset.fr === 'finish') { await finishFirstRun(frStart); return; }
    frStep += 1;
  }
  drawFirstRun();
});

function draw() {
  if (!view) return;
  if (window.location.hash === '#firstrun') drawFirstRun();
  else drawSettings();
}

/** The global colour scheme, applied here because Firefox's override for the shown service also changes prefers-color-scheme in this page. */
function applyScheme() {
  const scheme = resolveScheme(colourScheme(view.local), view.systemScheme);
  if (scheme === 'light' || scheme === 'dark') document.documentElement.dataset.scheme = scheme;
  else delete document.documentElement.dataset.scheme;
}

/**
 * Where the sidebar sent us: a new group (created here, its name field focused so it can be named),
 * a group's settings, or the form that adds a service to a group. Taken once, so a reload doesn't repeat it.
 */
async function goToTarget(target) {
  let focus = null;
  if (target.kind === 'newSection') {
    const workspace = view.config.workspaces.find((w) => w.id === target.workspaceId) ?? view.config.workspaces[0];
    const name = t('newGroupName');
    const made = addSection(view.config, { workspaceId: workspace.id, name, tag: defaultTag(name), colour: '#2b6cb0' });
    await save(made.config);
    focus = `[data-section-name="${made.id}"]`;
  } else if (target.kind === 'section') focus = `[data-section-name="${target.id}"]`;
  else if (target.kind === 'addService') focus = `[data-add-service="${target.sectionId}"]`;
  await refresh({ focus });
}

async function refresh({ focus = null } = {}) {
  view = await send({ type: 'getState' });
  applyScheme();
  const pending = (focus || window.location.hash === '#firstrun') ? null : await send({ type: 'takeSettingsTarget' });
  // Don't redraw under the user's cursor while they are typing in a field (unless the sidebar sent us somewhere).
  const active = document.activeElement;
  if (!pending && !focus && active && root.contains(active) && active.matches('input[type=text], input[type=url], input[type=password]')) return;
  // Other controls (checkboxes, the icon size slider) are redrawn: keep keyboard focus on the same
  // one, found by id, or else by its place among the page's controls.
  const controls = () => [...root.querySelectorAll('input, select, textarea, button, a[href]')];
  const inside = active && root.contains(active) && active !== root;
  const focusedId = inside ? active.id : '';
  const count = controls().length;
  const index = inside ? controls().indexOf(active) : -1;
  draw();
  // By place only when the page has the same controls as before; otherwise it could be a different one.
  const byPlace = index >= 0 && controls().length === count ? controls()[index] : null;
  const target = (focusedId && document.getElementById(focusedId)) || byPlace;
  target?.focus({ preventScroll: true });
  if (focus) {
    const field = document.querySelector(focus);
    field?.scrollIntoView?.({ block: 'center' });
    field?.focus();
    field?.select?.();
    return;
  }
  if (pending) await goToTarget(pending);
}

browser.runtime.onMessage.addListener((m) => { if (m?.type === 'changed') refresh(); });
window.addEventListener('hashchange', draw);
refresh();
