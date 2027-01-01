/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Hide and show. Hiding minimises the window, so it stays in the taskbar; it
 * is refused when the host has said there is no tray to bring it back from.
 * The host raises the window properly with an activation token; this only
 * restores its state and focus.
 */
export function createWindowControl(browser, { trayAvailable, sendHost, log = console.warn }) {
  let restoreState = 'normal';

  async function mainWindow() {
    const [w] = await browser.windows.getAll({ windowTypes: ['normal'] });
    return w;
  }

  async function hide() {
    if (trayAvailable() === false) { log('foyer: hide refused: no tray to restore the window from'); return false; }
    const w = await mainWindow();
    if (!w) return false;
    if (w.state !== 'minimized') restoreState = w.state === 'maximized' ? 'maximized' : 'normal';
    await browser.windows.update(w.id, { state: 'minimized' });
    sendHost({ type: 'window', visible: false });
    return true;
  }

  async function show() {
    const w = await mainWindow();
    if (!w) return;
    await browser.windows.update(w.id, { state: restoreState, focused: true });
    sendHost({ type: 'window', visible: true });
  }

  async function toggle() {
    const w = await mainWindow();
    if (!w) return;
    if (w.state === 'minimized' || !w.focused) await show();
    else await hide();
  }

  return { hide, show, toggle };
}
