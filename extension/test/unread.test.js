/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getRule, evaluate, isStale, STALE_AFTER_MS, RULE_TYPES } from '../lib/unread.js';

const FIRST_RELEASE = ['gmail', 'outlook', 'teams', 'slack', 'whatsapp', 'discord', 'protonmail', 'protoncalendar',
  'github', 'nextcloud', 'roundcube', 'googlecalendar', 'telegram', 'messenger', 'generic'];

test('every first-release type has a rule', () => {
  for (const t of FIRST_RELEASE) assert.equal(getRule(t).type, t, t);
  assert.deepEqual([...RULE_TYPES].sort(), [...FIRST_RELEASE].sort());
});

test('every rule has a default URL, a name and an IdP list', () => {
  for (const t of FIRST_RELEASE) {
    const r = getRule(t);
    assert.ok(typeof r.name === 'string' && r.name, `${t} name`);
    assert.ok(Array.isArray(r.idps), `${t} idps`);
    if (t !== 'generic' && t !== 'nextcloud' && t !== 'roundcube') assert.match(r.defaultUrl, /^https:\/\//, `${t} defaultUrl`);
  }
});

// [type, title, domCount, domDot, expected]
const cases = [
  ['gmail', 'Inbox (27) - someone@example.com - Example Mail', null, false, { count: 27, dot: false }],
  ['gmail', 'Inbox - someone@example.com - Example Mail', null, false, { count: 0, dot: false }],
  ['outlook', 'Mail - Someone - Outlook', 4, false, { count: 4, dot: false }],
  ['outlook', 'Mail - Someone - Outlook', null, false, { count: 0, dot: false }],
  ['teams', '(3) Chat | Microsoft Teams', null, false, { count: 3, dot: false }],
  ['teams', 'Chat | Microsoft Teams', 2, false, { count: 2, dot: false }],
  ['slack', '* Acme - Slack', null, false, { count: null, dot: true }],
  ['slack', '! Acme - Slack', null, false, { count: null, dot: true }],
  ['slack', 'Acme - Slack', null, false, { count: null, dot: false }],
  ['whatsapp', '(6) WhatsApp', null, false, { count: 6, dot: false }],
  ['discord', '(2) Discord | #general', null, false, { count: 2, dot: false }],
  ['discord', '• Discord | #general', null, false, { count: null, dot: true }],
  ['protonmail', '(5) Inbox | someone@example.com | Proton Mail', null, false, { count: 5, dot: false }],
  ['protoncalendar', 'Proton Calendar', null, true, { count: null, dot: true }],
  ['github', 'Notifications', 7, false, { count: 7, dot: false }],
  ['nextcloud', 'Files - Nextcloud', null, true, { count: null, dot: true }],
  ['roundcube', '(9) Example Webmail :: Inbox', null, false, { count: 9, dot: false }],
  ['googlecalendar', 'Example Calendar - Week of 4 January 2027', null, false, { count: null, dot: false }],
  ['telegram', '(11) Telegram Web', null, false, { count: 11, dot: false }],
  ['messenger', '(1) Messenger', null, false, { count: 1, dot: false }],
  ['generic', 'Chat (12)', null, false, { count: 12, dot: false }],
  ['generic', 'Chat', null, false, { count: 0, dot: false }],
];
for (const [type, title, domCount, domDot, want] of cases) {
  test(`${type}: ${title} (dom ${domCount}, dot ${domDot})`, () => {
    assert.deepEqual(evaluate(getRule(type), { title, domCount, domDot }), want);
  });
}

test('DOM count wins over title when both are present', () => {
  assert.deepEqual(evaluate(getRule('teams'), { title: '(3) Chat | Microsoft Teams', domCount: 5, domDot: false }), { count: 5, dot: false });
});

test('a missing title gives no count', () => {
  assert.deepEqual(evaluate(getRule('generic'), { title: null, domCount: null, domDot: false }), { count: 0, dot: false });
});

test('unknown type falls back to generic', () => {
  assert.equal(getRule('nope').type, 'generic');
});

test('stale after 10 minutes without a signal while loaded', () => {
  assert.equal(STALE_AFTER_MS, 600000);
  assert.equal(isStale(0, 600001, true), true);
  assert.equal(isStale(0, 600000, true), false);
  assert.equal(isStale(0, 600001, false), false);
});
