/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Builds the synthetic Zen session fixture: node extension/test/make-fixtures.mjs
import { writeFileSync } from 'node:fs';

/** mozLz4 with a literal-only LZ4 block (valid LZ4, just uncompressed). */
export function encodeMozLz4(text) {
  const data = new TextEncoder().encode(text);
  const parts = [];
  let n = data.length;
  parts.push(n >= 15 ? 0xf0 : n << 4);
  if (n >= 15) { n -= 15; while (n >= 255) { parts.push(255); n -= 255; } parts.push(n); }
  const header = new Uint8Array(12);
  header.set(new TextEncoder().encode('mozLz40\0'));
  new DataView(header.buffer).setUint32(8, data.length, true);
  return Buffer.concat([header, Uint8Array.from(parts), data]);
}

const tab = (space, url, title, label, ctx, pinned = true) => ({
  entries: [{ url: 'https://example.com/old', title: 'Old' }, { url, title }], index: 2, pinned, zenWorkspace: space,
  userContextId: ctx, ...(label ? { zenStaticLabel: label } : {}),
});
const session = {
  spaces: [{ uuid: '{s-acme}', name: 'Acme' }, { uuid: '{s-globex}', name: 'Globex' }],
  tabs: [
    tab('{s-acme}', 'https://teams.cloud.microsoft/', 'Chat | Microsoft Teams', 'Acme Teams', 10),
    tab('{s-acme}', 'https://acme.slack.com/', 'Slack', null, 10),
    tab('{s-acme}', 'https://chat.example.org/', 'Example chat', 'Acme Chat', 0),
    tab('{s-acme}', 'https://news.example.org/', 'Some article', null, 0, false),
    tab('{s-globex}', 'https://mail.google.com/mail/u/0/', 'Inbox', 'Globex Mail', 11),
  ],
};
if (import.meta.url === `file://${process.argv[1]}`) {
  writeFileSync(new URL('./fixtures/zen-sessions.jsonlz4', import.meta.url), encodeMozLz4(JSON.stringify(session)));
  console.log('wrote fixtures/zen-sessions.jsonlz4');
}
