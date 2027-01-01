/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Decides whether a navigation from a service stays inside Foyer or goes
 * to the system's default browser.
 *
 * Inside: the same registrable domain as the service (or the same host, for
 * IP addresses and single-label hosts), a sign-in provider the service's rule
 * or the user lists, and the page-internal schemes about:, blob: and data:.
 * Everything else with a scheme is external. A string that isn't a URL stays
 * inside, so junk is never handed to the system opener.
 */
import { getDomain, getHostname } from '../vendor/tldts.js';

const INSIDE_SCHEMES = new Set(['about:', 'blob:', 'data:']);

function site(hostname) {
  return getDomain(hostname, { allowPrivateDomains: true }) ?? hostname;
}

/** The site (registrable domain) of an address, or null if it has no host. */
export function siteOf(url) {
  const host = getHostname(url);
  return host ? site(host) : null;
}

function matchesIdp(hostname, idp) {
  const d = idp.toLowerCase().replace(/^\.+/, '');
  return hostname === d || hostname.endsWith(`.${d}`);
}

/**
 * Hosts that only sign people in (identity providers), matched with their
 * subdomains. A service tab on one of these has not settled on its own site.
 */
export const SIGN_IN_HOSTS = [
  'login.microsoftonline.com', 'login.microsoft.com', 'login.live.com', 'account.live.com', 'msauth.net', 'msftauth.net',
  'accounts.google.com', 'appleid.apple.com', 'idmsa.apple.com', 'account.proton.me',
  'okta.com', 'oktapreview.com', 'auth0.com', 'onelogin.com', 'duosecurity.com', 'pingidentity.com', 'pingone.com',
  'jumpcloud.com', 'cloudflareaccess.com', 'b2clogin.com',
];

/** True if `url` is a sign-in page: a known sign-in host, or one of the service's own extra sign-in domains. */
export function isSignInPage(url, service) {
  const host = getHostname(url);
  if (!host) return false;
  const extra = Array.isArray(service?.extraIdps) ? service.extraIdps.filter((d) => typeof d === 'string' && d) : [];
  return [...SIGN_IN_HOSTS, ...extra].some((idp) => matchesIdp(host, idp));
}

/**
 * True if a service's page may supply its icon: any page but a sign-in page,
 * unless the service's own address is on that very host.
 */
export function iconPageAllowed(url, service) {
  const host = getHostname(url);
  if (!host) return false;
  return !isSignInPage(url, service) || host === getHostname(service?.url ?? '');
}

export function classify(url, service, rule) {
  let parsed;
  try { parsed = new URL(url); } catch { return 'inside'; }
  if (INSIDE_SCHEMES.has(parsed.protocol)) return 'inside';
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return 'external';
  const host = getHostname(url) ?? parsed.hostname;
  let serviceHost;
  try { serviceHost = new URL(service.url).hostname; } catch { return 'external'; }
  if (site(host) === site(serviceHost)) return 'inside';
  const extra = Array.isArray(service.extraIdps) ? service.extraIdps.filter((d) => typeof d === 'string' && d) : [];
  const idps = [...(rule?.idps ?? []), ...extra];
  return idps.some((idp) => matchesIdp(host, idp)) ? 'inside' : 'external';
}
