/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Applies the colour schemes to Firefox.
 *  - chrome: Firefox's window follows the global choice, through a theme that
 *    sets only the colour scheme; 'system' removes it, so Firefox follows the desktop.
 *  - content: web pages can only be overridden browser-wide, so this is set to
 *    the shown service's choice whenever that changes. It also changes
 *    prefers-color-scheme in Foyer's own pages, which therefore apply the
 *    global choice themselves (see lib/config.js and the pages' data-scheme).
 * Calls are made only when a value changes.
 */
export function createScheme(browser, { log = console.warn, matchMedia = null } = {}) {
  let chrome = 'system'; // what Firefox has now: a fresh start has no theme from us
  let content = null;

  async function apply({ chrome: wantChrome, content: wantContent }) {
    if (wantChrome !== chrome) {
      try {
        if (wantChrome === 'system') await browser.theme.reset();
        else await browser.theme.update({ colors: {}, properties: { color_scheme: wantChrome } });
        chrome = wantChrome;
      } catch (e) {
        log('foyer: setting the window theme failed', e);
      }
    }
    if (wantContent !== content) {
      try {
        await browser.browserSettings.overrideContentColorScheme.set({ value: wantContent });
        content = wantContent;
      } catch (e) {
        log('foyer: setting the page colour scheme failed', e);
      }
    }
  }

  /**
   * The desktop's scheme as this page sees it, or null when that can't be known. Only while the
   * page override is 'system' does prefers-color-scheme mean the desktop; under a service's own
   * choice it would read back that choice, so it is not read then. An override left from an
   * earlier run (seen before our first apply) is cleared first, since nothing of ours depends on it.
   */
  async function detect() {
    if (!matchMedia) return null;
    if (content === null) {
      try {
        if ((await browser.browserSettings.overrideContentColorScheme.get({})).value !== 'system') {
          await browser.browserSettings.overrideContentColorScheme.set({ value: 'system' });
        }
        content = 'system';
      } catch (e) {
        log('foyer: reading the page colour scheme failed', e);
        return null;
      }
    } else if (content !== 'system') return null;
    try {
      return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch (e) {
      log('foyer: reading the desktop colour scheme failed', e);
      return null;
    }
  }

  /**
   * Calls `onChange` whenever the page colour query may have changed: a desktop change, or one of
   * our own overrides. The caller re-reads through detect(), which knows which of the two it is.
   */
  function watch(onChange) {
    try {
      matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => onChange());
    } catch (e) {
      log('foyer: watching the desktop colour scheme failed', e);
    }
  }

  return { apply, detect, watch };
}
