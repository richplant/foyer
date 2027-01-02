# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""The desktop's light/dark preference, from the settings portal (org.freedesktop.appearance color-scheme).

The extension can't read it from a web page: Firefox's colour-scheme override, which Foyer sets per
service, changes what every page (its own included) sees."""
from __future__ import annotations

import logging
from typing import Callable

log = logging.getLogger(__name__)
NAME = "org.freedesktop.portal.Desktop"
PATH = "/org/freedesktop/portal/desktop"
IFACE = "org.freedesktop.portal.Settings"
NAMESPACE = "org.freedesktop.appearance"
KEY = "color-scheme"


def scheme_from_value(value) -> str | None:
    """1 is "prefer dark", 2 is "prefer light", 0 is "no preference" (and anything else is unknown)."""
    if value == 1:
        return "dark"
    if value == 2:
        return "light"
    return None


def _unwrap(value):
    while hasattr(value, "value") and hasattr(value, "signature"):
        value = value.value
    return value


async def read_colour_scheme(iface) -> str | None:
    try:
        return scheme_from_value(_unwrap(await iface.call_read(NAMESPACE, KEY)))
    except Exception as e:  # no portal, or one without this setting
        log.info("no colour scheme from the settings portal: %s", e)
        return None


async def watch_colour_scheme(bus, on_change: Callable[[str | None], None]) -> bool:
    """Reports the current scheme at once, then every change. False if there is no settings portal."""
    try:
        # Asking a name that nobody owns or can start waits ~25 s for a timeout, so check first.
        intro = await bus.introspect("org.freedesktop.DBus", "/org/freedesktop/DBus")
        dbus = bus.get_proxy_object("org.freedesktop.DBus", "/org/freedesktop/DBus", intro).get_interface("org.freedesktop.DBus")
        if not (await dbus.call_name_has_owner(NAME) or NAME in await dbus.call_list_activatable_names()):
            log.info("no settings portal")
            return False
        intro = await bus.introspect(NAME, PATH)
        iface = bus.get_proxy_object(NAME, PATH, intro).get_interface(IFACE)
    except Exception as e:
        log.info("no settings portal: %s", e)
        return False
    current = await read_colour_scheme(iface)
    if current is not None:
        on_change(current)

    def changed(namespace: str, key: str, value):
        if namespace == NAMESPACE and key == KEY:
            on_change(scheme_from_value(_unwrap(value)))

    iface.on_setting_changed(changed)
    return True
