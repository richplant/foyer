/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/* global foyerReadSignals, foyerIconCandidates */
'use strict';

/**
 * Sends a service page's unread signals to the background: when the title
 * changes, when the probed part of the page changes (at most once a second),
 * and as a heartbeat every 60 s so a stuck page shows as stale. Also sends the
 * page's icon links once, for the sidebar's site icon.
 */
(async () => {
  let probe;
  try {
    probe = await browser.runtime.sendMessage({ type: 'probeConfig' });
  } catch {
    return;
  }
  if (!probe) return; // not a service tab

  const MIN_GAP_MS = 1000;
  const HEARTBEAT_MS = 60000;
  let last = '';
  let timer = null;
  let lastSent = 0;

  function send(force) {
    timer = null;
    lastSent = Date.now();
    const signals = foyerReadSignals(document, probe);
    const key = JSON.stringify(signals);
    if (!force && key === last) return;
    last = key;
    browser.runtime.sendMessage({ type: 'unread', signals }).catch(() => {});
  }

  function schedule() {
    if (timer !== null) return;
    timer = setTimeout(() => send(false), Math.max(0, MIN_GAP_MS - (Date.now() - lastSent)));
  }

  const titleObserver = new MutationObserver(schedule);
  const watchTitle = () => {
    const head = document.head || document.documentElement;
    titleObserver.observe(head, { subtree: true, childList: true, characterData: true });
  };
  watchTitle();
  if (probe.dom && probe.dom.selector && document.body) {
    new MutationObserver(schedule).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  }
  setInterval(() => send(true), HEARTBEAT_MS);
  send(true);
  // The page's own icons, so the sidebar can use a sharper one than the tab's favicon.
  browser.runtime.sendMessage({ type: 'iconCandidates', candidates: foyerIconCandidates(document) }).catch(() => {});
})();
