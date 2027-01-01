# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Draws the tray icon: a door glyph with an unread badge. No image libraries needed.

Pixels are ARGB32 in network byte order (A, R, G, B per pixel), as
StatusNotifierItem's IconPixmap expects. Drawn on a 22-unit grid and scaled.
"""
from __future__ import annotations

# 3×5 digit font, rows top to bottom, 3 bits per row.
_FONT = {
    "0": (7, 5, 5, 5, 7), "1": (2, 6, 2, 2, 7), "2": (7, 1, 7, 4, 7), "3": (7, 1, 7, 1, 7), "4": (5, 5, 7, 1, 1),
    "5": (7, 4, 7, 1, 7), "6": (7, 4, 7, 5, 7), "7": (7, 1, 1, 1, 1), "8": (7, 5, 7, 5, 7), "9": (7, 5, 7, 1, 7),
    "+": (0, 2, 7, 2, 0), "!": (2, 2, 2, 0, 2),
}
DOOR = (0xDF, 0xE3, 0xEA)
FRAME = (0x2D, 0x37, 0x48)
RED = (0xE5, 0x38, 0x3B)
GREY = (0x8A, 0x8C, 0x94)
WHITE = (0xFF, 0xFF, 0xFF)
AMBER = (0xD6, 0x9E, 0x2E)


class _Canvas:
    def __init__(self, size: int):
        self.size = size
        self.scale = size / 22
        self.px = bytearray(size * size * 4)

    def _put(self, x: int, y: int, rgb):
        if 0 <= x < self.size and 0 <= y < self.size:
            i = (y * self.size + x) * 4
            self.px[i:i + 4] = bytes((255, *rgb))

    def rect(self, x0, y0, x1, y1, rgb):
        s = self.scale
        for y in range(round(y0 * s), round(y1 * s)):
            for x in range(round(x0 * s), round(x1 * s)):
                self._put(x, y, rgb)

    def circle(self, cx, cy, r, rgb):
        s = self.scale
        for y in range(self.size):
            for x in range(self.size):
                if (x + 0.5 - cx * s) ** 2 + (y + 0.5 - cy * s) ** 2 <= (r * s) ** 2:
                    self._put(x, y, rgb)

    def pill(self, x0, y0, x1, y1, rgb):
        r = (y1 - y0) / 2
        self.circle(x0 + r, y0 + r, r, rgb)
        self.circle(x1 - r, y0 + r, r, rgb)
        self.rect(x0 + r, y0, x1 - r, y1, rgb)

    def text(self, x0, y0, chars: str, rgb):
        for n, ch in enumerate(chars):
            for row, bits in enumerate(_FONT[ch]):
                for col in range(3):
                    if bits & (4 >> col):
                        cx = x0 + n * 4 + col
                        self.rect(cx, y0 + row, cx + 1, y0 + row + 1, rgb)


def _grey(rgb):
    v = round(0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2])
    return (v, v, v)


def render_icon(count: int, dot: bool, muted: bool, stale: bool, size: int) -> bytes:
    c = _Canvas(size)
    tone = _grey if muted else (lambda rgb: rgb)
    # Door: frame, panel, knob.
    c.rect(3, 2, 15, 20, tone(FRAME))
    c.rect(4, 3, 14, 20, tone(DOOR))
    c.circle(11.5, 11.5, 1.1, tone(FRAME))
    badge = GREY if muted else RED
    if count > 0:
        label = "99+" if count > 99 else str(count)
        width = len(label) * 4 + 3
        x1 = 22
        c.pill(x1 - width, 0, x1, 9, badge)
        c.text(x1 - width + 2, 2, label, WHITE)
    elif dot:
        c.circle(18, 4, 3.5, badge)
    if stale:
        c.circle(4.5, 17.5, 4, AMBER)
        c.text(3, 15, "!", WHITE)
    return bytes(c.px)
