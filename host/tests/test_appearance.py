# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
from dbus_fast import Variant
from dbus_fast.aio import MessageBus
from dbus_fast.service import ServiceInterface, method, signal

from conftest import eventually
from foyer_host.appearance import scheme_from_value, watch_colour_scheme


class FakePortal(ServiceInterface):
    def __init__(self, value):
        super().__init__("org.freedesktop.portal.Settings")
        self.value = value

    @method()
    def Read(self, namespace: "s", key: "s") -> "v":  # noqa: F821, N802
        assert (namespace, key) == ("org.freedesktop.appearance", "color-scheme")
        return Variant("v", Variant("u", self.value))

    @signal()
    def SettingChanged(self, namespace: "s", key: "s", value: "v") -> "ssv":  # noqa: F821, N802
        return [namespace, key, value]


async def fake_portal(address, value):
    sbus = await MessageBus(bus_address=address).connect()
    portal = FakePortal(value)
    sbus.export("/org/freedesktop/portal/desktop", portal)
    await sbus.request_name("org.freedesktop.portal.Desktop")
    return sbus, portal


def test_portal_values_map_to_schemes():
    assert scheme_from_value(1) == "dark"
    assert scheme_from_value(2) == "light"
    assert scheme_from_value(0) is None
    assert scheme_from_value("dark") is None


async def test_reports_the_current_scheme_then_each_change(bus, bus_address):
    sbus, portal = await fake_portal(bus_address, 1)
    seen = []
    assert await watch_colour_scheme(bus, seen.append) is True
    assert seen == ["dark"]
    portal.SettingChanged("org.freedesktop.appearance", "color-scheme", Variant("u", 2))
    assert await eventually(lambda: seen == ["dark", "light"])
    portal.SettingChanged("org.freedesktop.appearance", "accent-color", Variant("u", 2))
    portal.SettingChanged("org.freedesktop.appearance", "color-scheme", Variant("u", 0))
    assert await eventually(lambda: seen == ["dark", "light", None])
    sbus.disconnect()


async def test_no_settings_portal_is_not_an_error(bus):
    seen = []
    assert await watch_colour_scheme(bus, seen.append) is False
    assert seen == []
