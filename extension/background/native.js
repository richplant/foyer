/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The port to the host (tray, notifications, opening links). Protocol: host/PROTOCOL.md. */
export const HOST_NAME = 'io.github.richplant.foyer';
export const PROTOCOL_VERSION = 1;
const DELAYS_S = [1, 2, 4, 8, 16, 30];
/** A connection counts as healthy, resetting the back-off, once it has lasted this long. */
const HEALTHY_AFTER_MS = 30_000;

export function createNative(browser, { onMessage, timers = globalThis, log = console.warn, now = () => Date.now() }) {
  let port = null;
  let attempt = 0;
  let lastState = null;

  function connect() {
    const p = browser.runtime.connectNative(HOST_NAME);
    const connectedAt = now();
    port = p;
    p.onMessage.addListener((m) => onMessage(m));
    p.onDisconnect.addListener((dp) => {
      if (port !== p) return;
      port = null;
      if (now() - connectedAt >= HEALTHY_AFTER_MS) attempt = 0; // not on the first message: a host can answer, then crash
      log('foyer: host disconnected', dp?.error?.message ?? '');
      onMessage({ type: 'trayAvailable', available: false });
      const delay = DELAYS_S[Math.min(attempt, DELAYS_S.length - 1)];
      attempt += 1;
      timers.setTimeout(connect, delay * 1000);
    });
    send({ type: 'hello', version: PROTOCOL_VERSION });
    if (lastState) send(lastState);
  }

  /** Returns true if the message went to a connected host. */
  function send(message) {
    if (message.type === 'state') lastState = message;
    if (!port) return false;
    try {
      port.postMessage(message);
      return true;
    } catch (e) {
      log('foyer: send to host failed', e);
      return false;
    }
  }

  return { connect, send, connected: () => port !== null };
}
