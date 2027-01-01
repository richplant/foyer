/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Unread rules: turns the signals a service page gives (its title, and a
 * DOM count or dot read by the content script) into {count, dot}.
 * count === null means the service never gives a number.
 */
import data from './rules.json' with { type: 'json' };

export const STALE_AFTER_MS = 600000;
const RULES = new Map(data.rules.map((r) => [r.type, r]));
export const RULE_TYPES = [...RULES.keys()];

export function getRule(type) {
  return RULES.get(type) ?? RULES.get('generic');
}

export function allRules() {
  return data.rules;
}

function match(pattern, text) {
  if (!pattern || typeof text !== 'string') return null;
  return text.match(new RegExp(pattern));
}

export function evaluate(rule, { title = null, domCount = null, domDot = false } = {}) {
  if (rule.mode === 'none') return { count: null, dot: false };
  if (rule.mode === 'dot') {
    return { count: null, dot: Boolean(domDot || match(rule.title?.dot, title)) };
  }
  if (typeof domCount === 'number' && domCount >= 0) return { count: domCount, dot: false };
  const m = match(rule.title?.count, title);
  if (m) return { count: Number.parseInt(m[1], 10), dot: false };
  if (match(rule.title?.dot, title)) return { count: null, dot: true };
  return { count: 0, dot: false };
}

export function isStale(lastSignalAt, now, tabLoaded) {
  return tabLoaded && now - lastSignalAt > STALE_AFTER_MS;
}
