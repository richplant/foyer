/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEmptyConfig, addSection, addService, validateConfig } from '../lib/config.js';
import { fromFerdiumJson, fromFerdiumDataFile, fromFerdiumApi, recipeType } from '../lib/imports/ferdium.js';
import { fromZen } from '../lib/imports/zen.js';
import { decodeMozLz4 } from '../lib/imports/mozlz4.js';
import { fromBookmarksHtml } from '../lib/imports/bookmarks.js';
import { fromFoyerExport } from '../lib/imports/foyer.js';
import { mergeImport } from '../lib/imports/merge.js';
import { IMPORT_SOURCES } from '../lib/imports/index.js';
import { exportConfig } from '../settings/model.js';
import { encodeMozLz4 } from './make-fixtures.mjs';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const json = (name) => JSON.parse(fixture(name));
const services = (result) => result.workspaces.flatMap((w) => w.sections.flatMap((s) => s.services));
const section = (result, name) => result.workspaces.flatMap((w) => w.sections).find((s) => s.name === name);

test('ferdium json: maps recipes and skips dangling workspace ids', () => {
  const r = fromFerdiumJson({ services: json('ferdium-services.json'), workspaces: json('ferdium-workspace.json') });
  assert.equal(r.workspaces.length, 1);
  assert.deepEqual(section(r, 'Acme').services.map((s) => [s.name, s.type]), [['Acme Teams', 'teams'], ['Acme Slack', 'slack']]);
  assert.equal(section(r, 'Acme').services[0].url, 'https://teams.cloud.microsoft/');
  assert.deepEqual(section(r, 'Globex').services.map((s) => [s.type, s.url]), [['outlook', 'https://outlook.office.com/mail/']]);
});

test('ferdium json: slack team becomes team url', () => {
  const r = fromFerdiumJson({ services: json('ferdium-services.json'), workspaces: json('ferdium-workspace.json') });
  assert.equal(section(r, 'Acme').services[1].url, 'https://acme.slack.com/');
  assert.equal(section(r, 'Acme').services[1].muted, true);
});

test('ferdium json: unassigned services go to Imported', () => {
  const r = fromFerdiumJson({ services: json('ferdium-services.json'), workspaces: json('ferdium-workspace.json') });
  assert.deepEqual(section(r, 'Imported').services.map((s) => s.name), ['Personal Chat']);
});

test('ferdium json: an unknown recipe with no address is skipped with a warning', () => {
  const r = fromFerdiumJson({ services: json('ferdium-services.json'), workspaces: json('ferdium-workspace.json') });
  assert.ok(!services(r).some((s) => s.name === 'Odd One'));
  assert.ok(r.warnings.some((w) => w.includes('Odd One')));
});

test('ferdium recipe names map to rule types', () => {
  assert.equal(recipeType('msteams'), 'teams');
  assert.equal(recipeType('office365-owa'), 'outlook');
  assert.equal(recipeType('proton-mail'), 'protonmail');
  assert.equal(recipeType('proton-calendar'), 'protoncalendar');
  assert.equal(recipeType('gmail'), 'gmail');
  assert.equal(recipeType('who-knows'), 'generic');
});

test('ferdium data file parses', () => {
  const r = fromFerdiumDataFile(fixture('sample.ferdium-data'));
  assert.deepEqual(section(r, 'Acme').services.map((s) => [s.name, s.type, s.url]), [
    ['Acme Slack', 'slack', 'https://acme.slack.com/'],
    ['Acme Cloud', 'nextcloud', 'https://cloud.acme.example/'],
  ]);
});

test('ferdium data file rejects something else', () => {
  assert.throws(() => fromFerdiumDataFile('{"hello": 1}'), /not-a-ferdium-export/);
  assert.throws(() => fromFerdiumDataFile('not json'), /not-a-ferdium-export/);
});

test('ferdium account: signs in, fetches, and never keeps the password', async () => {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, auth: init.headers?.Authorization ?? null, method: init.method ?? 'GET' });
    const body = url.endsWith('/v1/auth/login') ? { token: 'T0KEN' } : url.endsWith('/v1/me/services') ? json('ferdium-services.json') : json('ferdium-workspace.json');
    return { ok: true, status: 200, json: async () => body };
  };
  const r = await fromFerdiumApi({ server: 'https://api.example.org/', email: 'someone@example.com', password: 'secret' }, { fetch });
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), ['POST https://api.example.org/v1/auth/login', 'GET https://api.example.org/v1/me/services', 'GET https://api.example.org/v1/workspace']);
  assert.match(calls[0].auth, /^Basic /);
  assert.ok(!atob(calls[0].auth.slice(6)).includes('secret'), 'the password is hashed before it is sent');
  assert.equal(calls[1].auth, 'Bearer T0KEN');
  assert.equal(services(r).length, 4);
  assert.ok(!JSON.stringify(r).includes('T0KEN') && !JSON.stringify(r).includes('secret'));
});

test('ferdium account: a failed sign-in says so', async () => {
  const fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  await assert.rejects(fromFerdiumApi({ server: 'https://api.example.org', email: 'a@example.com', password: 'x' }, { fetch }), /sign-in-failed/);
});

test('ferdium account: only https servers are accepted', async () => {
  await assert.rejects(fromFerdiumApi({ server: 'http://api.example.org', email: 'a@example.com', password: 'x' }, { fetch: async () => { throw new Error('should not fetch'); } }), /https-only/);
});

test('mozlz4 decodes a literal-only block and checks the magic', () => {
  assert.equal(decodeMozLz4(new Uint8Array(encodeMozLz4('{"a":1}')).buffer), '{"a":1}');
  assert.throws(() => decodeMozLz4(new TextEncoder().encode('notmozlz4....').buffer), /not-mozlz4/);
});

test('mozlz4 decodes back-references', () => {
  // "abcabcabc": literals "abc", then a match of 6 at offset 3.
  const block = Uint8Array.from([0x32, 0x61, 0x62, 0x63, 0x03, 0x00]);
  const header = new Uint8Array(12);
  header.set(new TextEncoder().encode('mozLz40\0'));
  new DataView(header.buffer).setUint32(8, 9, true);
  const buf = new Uint8Array(18); buf.set(header); buf.set(block, 12);
  assert.equal(decodeMozLz4(buf.buffer), 'abcabcabc');
});

test('mozlz4 refuses a corrupt back-reference', () => {
  const block = Uint8Array.from([0x12, 0x61, 0x09, 0x00]);
  const buf = new Uint8Array(16); buf.set(new TextEncoder().encode('mozLz40\0')); new DataView(buf.buffer).setUint32(8, 7, true); buf.set(block, 12);
  assert.throws(() => decodeMozLz4(buf.buffer), /corrupt/);
});

test('zen: spaces become workspaces with pinned tabs', () => {
  const lz4 = readFileSync(new URL('./fixtures/zen-sessions.jsonlz4', import.meta.url));
  const r = fromZen({ sessionsLz4: lz4.buffer.slice(lz4.byteOffset, lz4.byteOffset + lz4.byteLength), containersJson: fixture('containers.json') });
  assert.deepEqual(r.workspaces.map((w) => [w.name, w.sections.length, w.sections[0].name, w.sections[0].services.length]), [['Acme', 1, 'Acme', 3], ['Globex', 1, 'Globex', 1]]);
  const acme = r.workspaces[0].sections[0].services;
  assert.deepEqual(acme.map((s) => [s.name, s.type, s.url]), [
    ['Acme Teams', 'teams', 'https://teams.cloud.microsoft/'],
    ['Slack', 'slack', 'https://acme.slack.com/'],
    ['Acme Chat', 'generic', 'https://chat.example.org/'],
  ]);
});

test('bookmarks: folders become sections', () => {
  const r = fromBookmarksHtml(fixture('bookmarks.html'));
  assert.deepEqual(r.workspaces[0].sections.map((s) => [s.name, s.services.map((x) => x.name)]), [
    ['Imported', ['Loose & Free']],
    ['Acme', ['Acme Mail', 'Acme Slack']],
    ['Globex', ['Globex Teams']],
  ]);
  assert.equal(section(r, 'Acme').services[0].type, 'gmail');
  assert.ok(r.warnings.some((w) => w.includes('Bookmarklet')));
});

test('foyer export round trips', () => {
  let c = createEmptyConfig();
  c = addSection(c, { workspaceId: c.workspaces[0].id, name: 'Acme', tag: 'ACM', colour: '#2b6cb0' }).config;
  c = addService(c, { sectionId: c.sections[0].id, name: 'Acme Slack', type: 'slack', url: 'https://acme.slack.com/', mark: 'A' }).config;
  const out = fromFoyerExport(exportConfig(c, { i1: 'data:image/webp;base64,AAAA' }));
  assert.deepEqual(out.replace.config, c);
  assert.deepEqual(out.replace.icons, { i1: 'data:image/webp;base64,AAAA' });
});

test('foyer export: an invalid file is refused', () => {
  assert.throws(() => fromFoyerExport('{"format":"foyer","version":1,"config":{"version":1}}'), /invalid-foyer-export/);
  assert.throws(() => fromFoyerExport('{"format":"other"}'), /not-a-foyer-export/);
});

test('mergeImport appends without touching existing services', () => {
  let c = createEmptyConfig();
  const acme = addSection(c, { workspaceId: c.workspaces[0].id, name: 'Acme', tag: 'ACM', colour: '#2b6cb0' }); c = acme.config;
  const existing = addService(c, { sectionId: acme.id, name: 'Acme Mail', type: 'gmail', url: 'https://mail.google.com/mail/' }); c = existing.config;
  const r = fromFerdiumJson({ services: json('ferdium-services.json'), workspaces: json('ferdium-workspace.json') });
  const merged = mergeImport(c, r);
  assert.deepEqual(validateConfig(merged), { ok: true, errors: [] });
  assert.deepEqual(merged.services.find((s) => s.id === existing.id), c.services[0]);
  assert.equal(merged.workspaces.length, 1, 'a one-workspace import goes into the current workspace');
  const acmeServices = merged.services.filter((s) => s.sectionId === acme.id).map((s) => s.name);
  assert.deepEqual(acmeServices, ['Acme Mail', 'Acme Teams', 'Acme Slack'], 'same-named sections are merged');
  assert.equal(merged.sections.length, 3);
  assert.equal(mergeImport(merged, r).services.length, merged.services.length, 'importing the same thing twice adds nothing');
});

test('mergeImport: a multi-workspace import adds workspaces', () => {
  const lz4 = readFileSync(new URL('./fixtures/zen-sessions.jsonlz4', import.meta.url));
  const r = fromZen({ sessionsLz4: lz4.buffer.slice(lz4.byteOffset, lz4.byteOffset + lz4.byteLength), containersJson: fixture('containers.json') });
  const merged = mergeImport(createEmptyConfig(), r);
  assert.deepEqual(merged.workspaces.map((w) => w.name), ['Main', 'Acme', 'Globex']);
  assert.deepEqual(validateConfig(merged), { ok: true, errors: [] });
});

test('every import source names its fields and has a label', () => {
  assert.deepEqual(IMPORT_SOURCES.map((s) => s.id), ['ferdium-account', 'ferdium-file', 'zen', 'bookmarks', 'foyer']);
  for (const s of IMPORT_SOURCES) assert.ok(s.labelKey && s.fields.length && typeof s.run === 'function', s.id);
});

test('the Ferdium account import declares the data it sends, and the manifest offers that as optional', async () => {
  const { IMPORT_SOURCES } = await import('../lib/imports/index.js');
  const { readFileSync } = await import('node:fs');
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  const dc = manifest.browser_specific_settings.gecko.data_collection_permissions;
  assert.deepEqual(IMPORT_SOURCES.find((s) => s.id === 'ferdium-account').dataCollection, ['authenticationInfo']);
  assert.deepEqual(dc.required, ['none']);
  assert.ok(dc.optional.includes('authenticationInfo'));
  for (const s of IMPORT_SOURCES.filter((x) => x.id !== 'ferdium-account')) assert.equal(s.dataCollection, undefined, s.id);
});
