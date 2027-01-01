/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The first-run walkthrough: four short steps. Drawing only; settings.js wires the buttons. */
export const STEPS = ['start', 'extensions', 'autostart', 'sync'];
export const RECOMMENDED_EXTENSIONS = [
  { slug: 'ublock-origin', name: 'uBlock Origin', key: 'extUblock' },
  { slug: 'privacy-badger17', name: 'Privacy Badger', key: 'extPrivacyBadger' },
  { slug: 'bitwarden-password-manager', name: 'Bitwarden', key: 'extBitwarden' },
];

export const addonUrl = (slug) => `https://addons.mozilla.org/firefox/addon/${encodeURIComponent(slug)}/`;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'className') node.className = v;
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

export function renderFirstRun(root, { step, t, autostart = false }) {
  const name = STEPS[step];
  const body = [];
  if (name === 'start') {
    body.push(el('h2', {}, t('frStartTitle')), el('p', {}, t('frStartText')),
      el('div', { className: 'choices' }, ...['empty', 'catalogue', 'import'].map((s) => el('button', { type: 'button', dataset: { start: s } }, t(`frStart_${s}`)))));
  } else if (name === 'extensions') {
    body.push(el('h2', {}, t('frExtTitle')), el('p', {}, t('frExtText')),
      el('ul', { className: 'plain' }, ...RECOMMENDED_EXTENSIONS.map((x) => el('li', {}, el('label', {},
        el('input', { type: 'checkbox', dataset: { extension: x.slug } }), ` ${x.name} `, el('span', { className: 'hint' }, t(x.key)))))));
  } else if (name === 'autostart') {
    body.push(el('h2', {}, t('frAutostartTitle')), el('label', {}, el('input', { type: 'checkbox', id: 'fr-autostart', checked: autostart }), ` ${t('startAtLogin')}`));
  } else {
    body.push(el('h2', {}, t('frSyncTitle')), el('p', {}, t('frSyncText')));
  }
  const nav = el('div', { className: 'fr-nav' },
    step > 0 ? el('button', { type: 'button', dataset: { fr: 'back' } }, t('back')) : null,
    el('span', { className: 'hint' }, `${step + 1} / ${STEPS.length}`),
    name === 'start' ? null : el('button', { type: 'button', className: 'primary', dataset: { fr: step === STEPS.length - 1 ? 'finish' : 'next' } }, t(step === STEPS.length - 1 ? 'finish' : 'next')));
  root.replaceChildren(el('section', { className: 'firstrun', dataset: { step: name } }, ...body, nav));
}
