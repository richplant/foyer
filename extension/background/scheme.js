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
   * The desktop's scheme as this page sees it, or null when that can't be trusted. Only while
   * the page override is 'system' does prefers-color-scheme mean the desktop; after any other
   * override (ours now, or one left from an earlier run) it would read back our own choice.
   */
  async function detect() {
    if (!matchMedia) return null;
    if (content === null) {
      try {
        if ((await browser.browserSettings.overrideContentColorScheme.get({})).value !== 'system') return null;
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

  return { apply, detect };
}
