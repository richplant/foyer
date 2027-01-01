/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Decodes Mozilla's mozLz4 files (magic "mozLz40\\0", uint32 LE size, one LZ4 block). */
const MAGIC = 'mozLz40\0';
const MAX_SIZE = 64 * 1024 * 1024;

export function decodeMozLz4(buffer) {
  const b = new Uint8Array(buffer);
  if (b.length < 12 || new TextDecoder().decode(b.subarray(0, 8)) !== MAGIC) throw new Error('not-mozlz4');
  const size = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(8, true);
  if (size > MAX_SIZE) throw new Error('mozlz4-too-large');
  const out = new Uint8Array(size);
  let i = 12;
  let o = 0;
  const length = (n) => {
    let len = n;
    if (n === 15) { let x; do { if (i >= b.length) throw new Error('mozlz4-corrupt'); x = b[i++]; len += x; } while (x === 255); }
    return len;
  };
  while (i < b.length) {
    const token = b[i++];
    const lit = length(token >> 4);
    if (i + lit > b.length || o + lit > size) throw new Error('mozlz4-corrupt');
    out.set(b.subarray(i, i + lit), o);
    i += lit; o += lit;
    if (i >= b.length) break;
    const offset = b[i] | (b[i + 1] << 8);
    i += 2;
    const match = length(token & 15) + 4;
    if (offset === 0 || offset > o || o + match > size) throw new Error('mozlz4-corrupt');
    for (let k = 0; k < match; k++, o++) out[o] = out[o - offset];
  }
  return new TextDecoder().decode(out.subarray(0, o));
}
