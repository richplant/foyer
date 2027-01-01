/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Small helpers that keep the sidebar usable across redraws. No browser APIs. */

const KEYED = [['serviceId', 'service'], ['sectionId', 'section'], ['workspaceId', 'workspace'], ['action', 'action']];

/** A key naming a control by what it is, so the same control can be found after a redraw. */
export function focusKey(el) {
  if (!el || !el.dataset) return null;
  for (const [field, kind] of KEYED) if (el.dataset[field]) return `${kind}:${el.dataset[field]}`;
  return null;
}

export function findByKey(root, key) {
  if (!key) return null;
  const at = key.indexOf(':');
  const kind = key.slice(0, at); const value = key.slice(at + 1);
  const field = KEYED.find(([, k]) => k === kind)?.[0];
  if (!field) return null;
  const attr = `data-${field.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
  // A section's wrapper carries its id too: the control is the button.
  const matches = [...root.querySelectorAll(`[${attr}]`)].filter((x) => x.dataset[field] === value);
  return matches.find((x) => x.matches('button')) ?? matches[0] ?? null;
}

/**
 * Wraps promises so that only the most recently started one settles with its
 * value or error; older ones resolve to undefined, whether they succeeded or failed.
 */
export function latestOnly() {
  let latest = 0;
  return (promise) => {
    const mine = ++latest;
    return promise.then(
      (value) => (mine === latest ? value : undefined),
      (error) => { if (mine === latest) throw error; return undefined; },
    );
  };
}

/** A group's name after an edit: the trimmed text, or null (keep the old name) when it is empty or unchanged. */
export function renamedTo(oldName, raw) {
  const name = String(raw ?? '').trim();
  return name && name !== oldName ? name : null;
}
