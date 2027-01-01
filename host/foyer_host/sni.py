# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""The tray icon: a StatusNotifierItem, which KDE, GNOME (with the AppIndicator extension) and most trays show."""
from __future__ import annotations

import asyncio
import logging
from typing import Callable

from dbus_fast import Variant
from dbus_fast.aio import MessageBus
from dbus_fast.service import PropertyAccess, ServiceInterface, dbus_property, method, signal

from . import strings
from .icon import render_icon
from .state import AppState

log = logging.getLogger(__name__)
APP_ID = "io.github.richplant.Foyer"
WATCHER = "org.kde.StatusNotifierWatcher"
ITEM_PATH = "/StatusNotifierItem"
MENU_PATH = "/MenuBar"


class TrayItem(ServiceInterface):
    def __init__(self, state: AppState, on_activate: Callable[[str | None], None], on_secondary: Callable[[], None] | None = None):
        super().__init__("org.kde.StatusNotifierItem")
        self.state = state
        self.on_activate = on_activate
        self.on_secondary = on_secondary
        self._token: str | None = None
        self._pixmaps = self._render()

    def _render(self):
        s = self.state
        return [[size, size, render_icon(s.tray_count, s.tray_dot, s.muted, s.stale, size)] for size in (22, 44)]

    def _status(self) -> str:
        return "NeedsAttention" if self.state.tray_count > 0 and not self.state.muted else "Active"

    def _tooltip_text(self) -> str:
        s = self.state
        parts = [strings.MUTED] if s.muted else [strings.unread(s.tray_count, s.tray_dot)]
        if s.stale:
            parts.append(strings.STALE)
        return " · ".join(parts)

    def refresh(self, events: list[str]):
        if "icon" in events:
            self._pixmaps = self._render()
            self.NewIcon()
            self.NewAttentionIcon()
            self.NewStatus(self._status())
        if "tooltip" in events:
            self.NewToolTip()

    @dbus_property(access=PropertyAccess.READ)
    def Category(self) -> "s":  # noqa: F821, N802
        return "Communications"

    @dbus_property(access=PropertyAccess.READ)
    def Id(self) -> "s":  # noqa: F821, N802
        return APP_ID

    @dbus_property(access=PropertyAccess.READ)
    def Title(self) -> "s":  # noqa: F821, N802
        return strings.TITLE

    @dbus_property(access=PropertyAccess.READ)
    def Status(self) -> "s":  # noqa: F821, N802
        return self._status()

    @dbus_property(access=PropertyAccess.READ)
    def IconName(self) -> "s":  # noqa: F821, N802
        return ""

    @dbus_property(access=PropertyAccess.READ)
    def IconPixmap(self) -> "a(iiay)":  # noqa: F821, N802
        return self._pixmaps

    @dbus_property(access=PropertyAccess.READ)
    def AttentionIconPixmap(self) -> "a(iiay)":  # noqa: F821, N802
        return self._pixmaps

    @dbus_property(access=PropertyAccess.READ)
    def ToolTip(self) -> "(sa(iiay)ss)":  # noqa: F821, N802
        return ["", [], strings.TITLE, self._tooltip_text()]

    @dbus_property(access=PropertyAccess.READ)
    def ItemIsMenu(self) -> "b":  # noqa: F821, N802
        return False

    @dbus_property(access=PropertyAccess.READ)
    def Menu(self) -> "o":  # noqa: F821, N802
        return MENU_PATH

    @method()
    def ProvideXdgActivationToken(self, token: "s"):  # noqa: F821, N802
        self._token = token

    @method()
    def Activate(self, x: "i", y: "i"):  # noqa: F821, N802
        token, self._token = self._token, None
        self.on_activate(token)

    @method()
    def SecondaryActivate(self, x: "i", y: "i"):  # noqa: F821, N802
        token, self._token = self._token, None
        if self.on_secondary:
            self.on_secondary()
        else:
            self.on_activate(token)

    @method()
    def ContextMenu(self, x: "i", y: "i"):  # noqa: F821, N802
        pass  # the tray shows the dbusmenu itself

    @method()
    def Scroll(self, delta: "i", orientation: "s"):  # noqa: F821, N802
        pass

    @signal()
    def NewIcon(self):  # noqa: N802
        pass

    @signal()
    def NewAttentionIcon(self):  # noqa: N802
        pass

    @signal()
    def NewToolTip(self):  # noqa: N802
        pass

    @signal()
    def NewStatus(self, status: str) -> "s":  # noqa: F821, N802
        return status


async def register(bus: MessageBus) -> bool:
    """Registers the item with the tray's watcher. Returns False when no tray is running."""
    try:
        intro = await bus.introspect(WATCHER, "/StatusNotifierWatcher")
        watcher = bus.get_proxy_object(WATCHER, "/StatusNotifierWatcher", intro).get_interface(WATCHER)
        await watcher.call_register_status_notifier_item(bus.unique_name)
        return True
    except Exception as e:  # no watcher, or it refused
        log.info("no StatusNotifierWatcher: %s", e)
        return False


async def watch_watcher(bus: MessageBus, on_change: Callable[[bool], None]) -> None:
    """Re-registers whenever a tray (re)appears, and reports trays coming and going."""
    intro = await bus.introspect("org.freedesktop.DBus", "/org/freedesktop/DBus")
    dbus = bus.get_proxy_object("org.freedesktop.DBus", "/org/freedesktop/DBus", intro).get_interface("org.freedesktop.DBus")

    async def changed(name: str, old: str, new: str):
        if name != WATCHER:
            return
        if new:
            on_change(await register(bus))
        else:
            on_change(False)

    def handler(name, old, new):
        if name == WATCHER:
            asyncio.get_running_loop().create_task(changed(name, old, new))

    dbus.on_name_owner_changed(handler)
