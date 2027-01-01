/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Import sources offered by the settings page. Each entry:
 *   {id, labelKey, fields: [{name, kind: 'file'|'text'|'password'|'url', labelKey, accept?, binary?}],
 *    run(values) => Promise<ImportResult>}
 * File fields arrive as text, or as an ArrayBuffer when `binary` is set.
 * ImportResult = {workspaces: [{name, sections: [{name, services: [{name, type, url, mark}]}]}], warnings: string[]}
 * Filled in by the importers task.
 */
export const IMPORT_SOURCES = [];
