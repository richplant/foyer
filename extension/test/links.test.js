/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, isSignInPage, siteOf, iconPageAllowed } from '../lib/links.js';
import { getRule } from '../lib/unread.js';

const outlook = { url: 'https://outlook.cloud.microsoft/mail/', extraIdps: [] };
const gmail = { url: 'https://mail.google.com', extraIdps: [] };

test('microsoft sign-in stays inside', () => assert.equal(classify('https://login.microsoftonline.com/common/oauth2', outlook, getRule('outlook')), 'inside'));
test('same registrable domain stays inside', () => assert.equal(classify('https://mail.google.com/mail/u/1', gmail, getRule('gmail')), 'inside'));
test('google accounts stays inside for gmail', () => assert.equal(classify('https://accounts.google.com/v3/signin', gmail, getRule('gmail')), 'inside'));
test('a news article goes out', () => assert.equal(classify('https://news.example.org/a', outlook, getRule('outlook')), 'external'));
test('per-service extra IdP is honoured', () => assert.equal(classify('https://sso.acme.example/login', { ...outlook, extraIdps: ['acme.example'] }, getRule('outlook')), 'inside'));
test('self-hosted nextcloud on a subdomain stays inside', () => assert.equal(classify('https://cloud.example.net/apps/files', { url: 'https://cloud.example.net', extraIdps: [] }, getRule('nextcloud')), 'inside'));

test('a lookalike of an IdP goes out', () => assert.equal(classify('https://login.evilmicrosoftonline.com/', outlook, getRule('outlook')), 'external'));
test('a lookalike of the service domain goes out', () => assert.equal(classify('https://mail.google.com.example.org/', gmail, getRule('gmail')), 'external'));
test('about:blank stays inside', () => assert.equal(classify('about:blank', outlook, getRule('outlook')), 'inside'));
test('blob and data URLs stay inside', () => {
  assert.equal(classify('blob:https://outlook.cloud.microsoft/1234', outlook, getRule('outlook')), 'inside');
  assert.equal(classify('data:text/plain,hi', outlook, getRule('outlook')), 'inside');
});
test('mailto goes out', () => assert.equal(classify('mailto:someone@example.com', gmail, getRule('gmail')), 'external'));
test('self-hosted service on an IP address compares by host', () => {
  const svc = { url: 'https://192.168.1.20:8443/', extraIdps: [] };
  assert.equal(classify('https://192.168.1.20:8443/apps', svc, getRule('nextcloud')), 'inside');
  assert.equal(classify('https://192.168.1.21/', svc, getRule('nextcloud')), 'external');
});
test('an unparsable URL stays inside rather than reaching the system opener', () => assert.equal(classify('not a url', outlook, getRule('outlook')), 'inside'));

test('a non-text entry in extraIdps is ignored instead of breaking classification', () => {
  const service = { url: 'https://acme.slack.com/', type: 'slack', extraIdps: [42, null, 'sso.example.com'] };
  assert.equal(classify('https://sso.example.com/login', service, getRule('slack')), 'inside');
  assert.equal(classify('https://example.org/', service, getRule('slack')), 'external');
});

test('sign-in pages are known hosts or the service\'s own extra sign-in domains', () => {
  const service = { url: 'https://outlook.live.com/mail/', extraIdps: ['sso.acme.example'] };
  for (const url of ['https://login.microsoftonline.com/common/oauth2', 'https://login.live.com/', 'https://accounts.google.com/o/oauth2', 'https://acme.okta.com/app', 'https://sso.acme.example/saml']) {
    assert.equal(isSignInPage(url, service), true, url);
  }
  for (const url of ['https://outlook.office.com/mail/', 'https://teams.cloud.microsoft/', 'not a url']) {
    assert.equal(isSignInPage(url, service), false, url);
  }
  assert.equal(siteOf('https://a.b.example.co.uk/x'), 'example.co.uk');
});

test('icons may come from any page but a sign-in page, unless the service\'s own address is on that host', () => {
  const outlook = { url: 'https://outlook.live.com/mail/', extraIdps: [] };
  assert.equal(iconPageAllowed('https://outlook.live.com/mail/0/', outlook), true);
  assert.equal(iconPageAllowed('https://outlook.office.com/mail/', outlook), true, 'the site it settles on');
  assert.equal(iconPageAllowed('https://login.live.com/oauth20', outlook), false, 'a sign-in page on the same site');
  assert.equal(iconPageAllowed('https://accounts.google.com/', outlook), false);
  assert.equal(iconPageAllowed('https://acme.okta.com/home', { url: 'https://acme.okta.com/', extraIdps: [] }), true, 'the service is the sign-in host');
  assert.equal(iconPageAllowed('not a url', outlook), false);
});
