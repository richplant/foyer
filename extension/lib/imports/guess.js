/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Guesses a service type from an address, and keeps only web addresses. */
import { allRules } from '../unread.js';
import { getDomain } from '../../vendor/tldts.js';

const EXTRA_HOSTS = {
  'outlook.office.com': 'outlook', 'outlook.office365.com': 'outlook', 'outlook.live.com': 'outlook',
  'teams.microsoft.com': 'teams', 'teams.live.com': 'teams',
};

export function webUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

export function guessType(url) {
  let host;
  try { host = new URL(url).hostname; } catch { return 'generic'; }
  if (EXTRA_HOSTS[host]) return EXTRA_HOSTS[host];
  const withUrl = allRules().filter((r) => r.defaultUrl);
  const exact = withUrl.find((r) => new URL(r.defaultUrl).hostname === host);
  if (exact) return exact.type;
  const domain = getDomain(host);
  const sameDomain = withUrl.filter((r) => getDomain(new URL(r.defaultUrl).hostname) === domain);
  return sameDomain.length === 1 ? sameDomain[0].type : 'generic';
}
