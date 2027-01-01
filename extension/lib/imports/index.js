/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Import sources offered by the settings page. Each entry:
 *   {id, labelKey, fields: [{name, kind: 'file'|'text'|'password'|'url', labelKey, accept?, binary?}],
 *    run(values) => Promise<ImportResult>}
 * File fields arrive as text, or as an ArrayBuffer when `binary` is set.
 * ImportResult = {workspaces: [{name, sections: [{name, services: [{name, type, url, mark, muted?, notificationsEnabled?}]}]}],
 *                 warnings: string[], replace?: {config, icons}}
 * Franz is not offered: its account API could not be checked.
 */
import { fromFerdiumApi, fromFerdiumDataFile, FERDIUM_SERVER } from './ferdium.js';
import { fromZen } from './zen.js';
import { fromBookmarksHtml } from './bookmarks.js';
import { fromFoyerExport } from './foyer.js';

export const IMPORT_SOURCES = [
  {
    id: 'ferdium-account', labelKey: 'importFerdiumAccount',
    // Sends the email and a hash of the password to the Ferdium server: Firefox asks the user first.
    dataCollection: ['authenticationInfo'],
    fields: [
      { name: 'server', kind: 'url', labelKey: 'importServer', placeholder: FERDIUM_SERVER },
      { name: 'email', kind: 'text', labelKey: 'importEmail' },
      { name: 'password', kind: 'password', labelKey: 'importPassword' },
    ],
    run: (v) => fromFerdiumApi({ server: v.server || FERDIUM_SERVER, email: v.email, password: v.password }),
  },
  {
    id: 'ferdium-file', labelKey: 'importFerdiumFile',
    fields: [{ name: 'file', kind: 'file', labelKey: 'importFile', accept: '.ferdium-data,.ferdi-data,.json' }],
    run: async (v) => fromFerdiumDataFile(v.file),
  },
  {
    id: 'zen', labelKey: 'importZen',
    fields: [
      { name: 'sessions', kind: 'file', labelKey: 'importZenSessions', accept: '.jsonlz4', binary: true },
      { name: 'containers', kind: 'file', labelKey: 'importZenContainers', accept: '.json', optional: true },
    ],
    run: async (v) => fromZen({ sessionsLz4: v.sessions, containersJson: v.containers ?? '' }),
  },
  {
    id: 'bookmarks', labelKey: 'importBookmarks',
    fields: [{ name: 'file', kind: 'file', labelKey: 'importFile', accept: '.html,.htm' }],
    run: async (v) => fromBookmarksHtml(v.file),
  },
  {
    id: 'foyer', labelKey: 'importFoyer',
    fields: [{ name: 'file', kind: 'file', labelKey: 'importFile', accept: '.json' }],
    run: async (v) => fromFoyerExport(v.file),
  },
];
