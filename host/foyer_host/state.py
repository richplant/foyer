# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""What the tray shows, built from the extension's messages."""
from __future__ import annotations

from dataclasses import dataclass


def _int(value, default: int, minimum: int) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return default
    return max(minimum, int(value))


@dataclass
class AppState:
    tray_count: int = 0
    tray_dot: bool = False
    muted: bool = False
    stale: bool = False
    notifications_enabled: bool = True
    window_visible: bool = True
    tray_available: bool = False
    workspace_count: int = 1

    def apply(self, msg: dict) -> list[str]:
        """Applies one message and returns what changed: any of "icon", "tooltip", "menu"."""
        kind = msg.get("type") if isinstance(msg, dict) else None
        events: list[str] = []
        if kind == "state":
            tray = msg.get("tray") if isinstance(msg.get("tray"), dict) else {}
            count = _int(tray.get("count"), 0, 0)
            dot, muted, stale = bool(tray.get("dot")), bool(tray.get("muted")), bool(tray.get("stale"))
            if (count, dot, muted, stale) != (self.tray_count, self.tray_dot, self.muted, self.stale):
                events += ["icon", "tooltip"]
            if muted != self.muted:
                events.append("menu")
            if isinstance(msg.get("notificationsEnabled"), bool) and msg["notificationsEnabled"] != self.notifications_enabled:
                self.notifications_enabled = msg["notificationsEnabled"]
                events.append("menu")
            self.tray_count, self.tray_dot, self.muted, self.stale = count, dot, muted, stale
            self.workspace_count = _int(msg.get("workspaceCount"), 1, 1)
        elif kind == "window":
            visible = bool(msg.get("visible"))
            if visible != self.window_visible:
                self.window_visible = visible
                events.append("menu")
        return list(dict.fromkeys(events))
