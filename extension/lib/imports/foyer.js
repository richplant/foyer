/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Restores a Foyer export (settings → Export). Replaces the whole setup. */
import { validateConfig } from '../config.js';
import { EXPORT_FORMAT } from '../../settings/model.js';

export function fromFoyerExport(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('not-a-foyer-export'); }
  if (!data || data.format !== EXPORT_FORMAT) throw new Error('not-a-foyer-export');
  const { ok, errors } = validateConfig(data.config);
  if (!ok) throw new Error(`invalid-foyer-export: ${errors.slice(0, 3).join('; ')}`);
  const icons = Object.fromEntries(Object.entries(data.icons ?? {}).filter(([, v]) => typeof v === 'string' && v.startsWith('data:image/')));
  return { replace: { config: data.config, icons }, workspaces: [], warnings: [] };
}
