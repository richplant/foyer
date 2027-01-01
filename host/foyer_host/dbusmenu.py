# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""The tray icon's menu, over com.canonical.dbusmenu (what KDE and most trays use)."""
from __future__ import annotations

from typing import Callable

from dbus_fast import Variant
from dbus_fast.service import PropertyAccess, ServiceInterface, dbus_property, method, signal

from . import strings
from .state import AppState

SHOW_HIDE, SEP1, NOTIFICATIONS, MUTE, SEP2, QUIT = 1, 2, 3, 4, 5, 6
_ACTIONS = {SHOW_HIDE: "toggle-window", NOTIFICATIONS: "notifications", MUTE: "mute", QUIT: "quit"}


class Menu(ServiceInterface):
    def __init__(self, state: AppState, on_menu: Callable[[str], None]):
        super().__init__("com.canonical.dbusmenu")
        self.state = state
        self.on_menu = on_menu
        self.revision = 1

    def _items(self):
        s = self.state
        return [
            (SHOW_HIDE, {"label": Variant("s", strings.HIDE if s.window_visible else strings.SHOW)}),
            (SEP1, {"type": Variant("s", "separator")}),
            (NOTIFICATIONS, {"label": Variant("s", strings.NOTIFICATIONS), "toggle-type": Variant("s", "checkmark"),
                             "toggle-state": Variant("i", 1 if s.notifications_enabled else 0), "enabled": Variant("b", not s.muted)}),
            (MUTE, {"label": Variant("s", strings.MUTE_ALL), "toggle-type": Variant("s", "checkmark"), "toggle-state": Variant("i", 1 if s.muted else 0)}),
            (SEP2, {"type": Variant("s", "separator")}),
            (QUIT, {"label": Variant("s", strings.QUIT)}),
        ]

    def refresh(self):
        self.revision += 1
        self.LayoutUpdated(self.revision, 0)

    def layout(self, parent_id: int = 0, recursion_depth: int = -1):
        children = [] if parent_id != 0 or recursion_depth == 0 else [Variant("(ia{sv}av)", [i, p, []]) for i, p in self._items()]
        return [self.revision, [0, {"children-display": Variant("s", "submenu")}, children]]

    def click(self, item_id: int, event_id: str = "clicked"):
        if event_id == "clicked" and item_id in _ACTIONS:
            self.on_menu(_ACTIONS[item_id])

    @method()
    def GetLayout(self, parent_id: "i", recursion_depth: "i", property_names: "as") -> "u(ia{sv}av)":  # noqa: F821, N802
        return self.layout(parent_id, recursion_depth)

    @method()
    def GetGroupProperties(self, ids: "ai", property_names: "as") -> "a(ia{sv})":  # noqa: F821, N802
        items = dict(self._items())
        return [[i, items[i]] for i in ids if i in items]

    @method()
    def GetProperty(self, item_id: "i", name: "s") -> "v":  # noqa: F821, N802
        return dict(self._items()).get(item_id, {}).get(name, Variant("s", ""))

    @method()
    def Event(self, item_id: "i", event_id: "s", data: "v", timestamp: "u"):  # noqa: F821, N802
        self.click(item_id, event_id)

    @method()
    def EventGroup(self, events: "a(isvu)") -> "ai":  # noqa: F821, N802
        for item_id, event_id, _data, _timestamp in events:
            self.click(item_id, event_id)
        return []

    @method()
    def AboutToShow(self, item_id: "i") -> "b":  # noqa: F821, N802
        return False

    @method()
    def AboutToShowGroup(self, ids: "ai") -> "aiai":  # noqa: F821, N802
        return [[], []]

    @dbus_property(access=PropertyAccess.READ)
    def Version(self) -> "u":  # noqa: F821, N802
        return 3

    @dbus_property(access=PropertyAccess.READ)
    def TextDirection(self) -> "s":  # noqa: F821, N802
        return "ltr"

    @dbus_property(access=PropertyAccess.READ)
    def Status(self) -> "s":  # noqa: F821, N802
        return "normal"

    @dbus_property(access=PropertyAccess.READ)
    def IconThemePath(self) -> "as":  # noqa: F821, N802
        return []

    @signal()
    def LayoutUpdated(self, revision: "u", parent: "i") -> "ui":  # noqa: F821, N802
        return [revision, parent]

    @signal()
    def ItemsPropertiesUpdated(self, updated: "a(ia{sv})", removed: "a(ias)") -> "a(ia{sv})a(ias)":  # noqa: F821, N802
        return [updated, removed]
