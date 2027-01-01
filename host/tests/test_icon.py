# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
from foyer_host.icon import render_icon


def pixel(data, size, x, y):
    i = (y * size + x) * 4
    return tuple(data[i:i + 4])  # A, R, G, B


def test_icon_size():
    assert len(render_icon(3, False, False, False, 22)) == 22 * 22 * 4
    assert len(render_icon(3, False, False, False, 44)) == 44 * 44 * 4


def test_badge_changes_pixels():
    assert render_icon(0, False, False, False, 22) != render_icon(5, False, False, False, 22)


def test_different_counts_differ():
    assert render_icon(5, False, False, False, 22) != render_icon(8, False, False, False, 22)
    assert render_icon(99, False, False, False, 22) != render_icon(100, False, False, False, 22)
    assert render_icon(100, False, False, False, 22) == render_icon(250, False, False, False, 22)


def test_dot_differs_from_nothing():
    assert render_icon(0, True, False, False, 22) != render_icon(0, False, False, False, 22)


def test_muted_differs():
    assert render_icon(5, False, True, False, 22) != render_icon(5, False, False, False, 22)


def test_muted_badge_is_not_red():
    data = render_icon(5, False, True, False, 22)
    reds = [pixel(data, 22, x, y) for y in range(22) for x in range(22) if pixel(data, 22, x, y)[1] > 200 and pixel(data, 22, x, y)[2] < 90]
    assert reds == []


def test_stale_differs():
    assert render_icon(5, False, False, True, 22) != render_icon(5, False, False, False, 22)


def test_corners_are_transparent():
    data = render_icon(0, False, False, False, 22)
    assert pixel(data, 22, 0, 0)[0] == 0
