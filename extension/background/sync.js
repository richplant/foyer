/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Reads and writes the configuration through storage.sync (see lib/syncstore.js). */
import { createEmptyConfig } from '../lib/config.js';
import { packConfig, unpackItems, diffItems } from '../lib/syncstore.js';

/**
 * Returns {config, icons, items, fresh, partial}. `partial` is true when the
 * store is empty or holds items whose section or workspace hasn't arrived. `items` is what storage.sync holds now,
 * the base for the next saveConfig diff. An empty storage.sync gives a fresh
 * empty config that is not written until the user changes something, so a
 * second device whose sync hasn't arrived yet doesn't add a duplicate workspace.
 */
export async function loadConfig(browser) {
  const items = await browser.storage.sync.get(null);
  const { icons: localIcons = {} } = await browser.storage.local.get('icons');
  if (Object.keys(items).length === 0) return { config: createEmptyConfig(), icons: { ...localIcons }, items: {}, fresh: true, partial: true };
  const { config, icons, partial } = unpackItems(items);
  return { config, icons: { ...localIcons, ...icons }, items, fresh: false, partial };
}

/** Writes only what changed since `prevItems`; icons too big to sync stay in storage.local. Returns the new items. */
export async function saveConfig(browser, prevItems, config, icons) {
  const { items, localOnlyIcons } = packConfig(config, icons);
  const { set, remove } = diffItems(prevItems, items);
  if (Object.keys(set).length) await browser.storage.sync.set(set);
  if (remove.length) await browser.storage.sync.remove(remove);
  await browser.storage.local.set({ icons: Object.fromEntries(localOnlyIcons.map((ref) => [ref, icons[ref]])) });
  return items;
}

export function onChanged(browser, handler) {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync') handler(changes);
  });
}
