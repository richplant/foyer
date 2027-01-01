# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
from foyer_host.state import AppState


def state(count=0, dot=False, muted=False, stale=False, workspaces=1):
    return {"type": "state", "tray": {"count": count, "dot": dot, "muted": muted, "stale": stale}, "workspaceCount": workspaces}


def test_state_change_emits_icon():
    s = AppState()
    assert "icon" in s.apply(state(count=3))
    assert s.tray_count == 3


def test_same_state_emits_nothing():
    s = AppState()
    s.apply(state())
    assert s.apply(state()) == []


def test_count_change_updates_tooltip_too():
    s = AppState()
    assert set(s.apply(state(count=2))) == {"icon", "tooltip"}


def test_mute_changes_menu():
    s = AppState()
    assert "menu" in s.apply(state(muted=True))
    assert s.muted is True


def test_window_visibility_changes_menu():
    s = AppState()
    assert s.window_visible is True
    assert s.apply({"type": "window", "visible": False}) == ["menu"]
    assert s.window_visible is False


def test_bad_values_are_coerced_not_trusted():
    s = AppState()
    s.apply({"type": "state", "tray": {"count": "lots", "dot": 1, "muted": None, "stale": False}, "workspaceCount": -3})
    assert s.tray_count == 0 and s.tray_dot is True and s.muted is False and s.workspace_count == 1


def test_unknown_messages_change_nothing():
    s = AppState()
    assert s.apply({"type": "mystery"}) == []
    assert s.apply({}) == []


def test_notifications_setting_changes_menu():
    s = AppState()
    msg = state()
    msg["notificationsEnabled"] = False
    assert "menu" in s.apply(msg)
    assert s.notifications_enabled is False


def test_stale_wording_matches_the_extension_threshold():
    import re
    from pathlib import Path
    from foyer_host import strings
    unread = (Path(__file__).resolve().parents[2] / "extension" / "lib" / "unread.js").read_text()
    ms = int(re.search(r"STALE_AFTER_MS = (\d+)", unread).group(1))
    assert strings.STALE_MINUTES * 60_000 == ms
