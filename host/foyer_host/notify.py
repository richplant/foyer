# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Desktop notifications raised by Foyer (site notifications are blocked in Foyer's profile)."""
from __future__ import annotations

import logging
from typing import Callable

from dbus_fast import Variant

from . import strings
from .activate import APP_ID

log = logging.getLogger(__name__)
NAME = "org.freedesktop.Notifications"
PATH = "/org/freedesktop/Notifications"


class Notifier:
    def __init__(self, bus, on_open: Callable[[str, str | None], None]):
        self.bus = bus
        self.on_open = on_open
        self.iface = None
        self.services: dict[int, str] = {}
        self.tokens: dict[int, str] = {}

    async def _exists(self) -> bool:
        # Asking a name that nobody owns or can start waits ~25 s for a timeout, so check first.
        intro = await self.bus.introspect("org.freedesktop.DBus", "/org/freedesktop/DBus")
        dbus = self.bus.get_proxy_object("org.freedesktop.DBus", "/org/freedesktop/DBus", intro).get_interface("org.freedesktop.DBus")
        return await dbus.call_name_has_owner(NAME) or NAME in await dbus.call_list_activatable_names()

    async def start(self) -> bool:
        try:
            if not await self._exists():
                log.info("no notification service")
                return False
            intro = await self.bus.introspect(NAME, PATH)
            self.iface = self.bus.get_proxy_object(NAME, PATH, intro).get_interface(NAME)
        except Exception as e:
            log.info("no notification service: %s", e)
            self.iface = None
            return False
        if hasattr(self.iface, "on_activation_token"):
            self.iface.on_activation_token(self._token)
        if hasattr(self.iface, "on_action_invoked"):
            self.iface.on_action_invoked(self._action)
        return True

    def _token(self, nid: int, token: str):
        if nid in self.services:
            self.tokens[nid] = token

    def _action(self, nid: int, key: str):
        service_id = self.services.pop(nid, None)
        token = self.tokens.pop(nid, None)
        if service_id is not None and key == "default":
            self.on_open(service_id, token)

    async def notify(self, title: str, body: str, service_id: str) -> int:
        if self.iface is None:
            return 0
        try:
            nid = await self.iface.call_notify(
                "Foyer", 0, APP_ID, title, body, ["default", strings.OPEN],
                {"desktop-entry": Variant("s", APP_ID), "category": Variant("s", "im.received")}, -1)
        except Exception as e:
            log.warning("notification failed: %s", e)
            return 0
        self.services[nid] = service_id
        if len(self.services) > 200:  # forget the oldest unclicked ones
            for old in list(self.services)[:100]:
                self.services.pop(old, None)
                self.tokens.pop(old, None)
        return nid
