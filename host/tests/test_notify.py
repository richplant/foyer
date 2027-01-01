# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
from dbus_fast.aio import MessageBus
from dbus_fast.service import ServiceInterface, method, signal

from conftest import eventually
from foyer_host.notify import Notifier


class FakeNotifications(ServiceInterface):
    def __init__(self):
        super().__init__("org.freedesktop.Notifications")
        self.sent = []

    @method()
    def Notify(self, app_name: "s", replaces_id: "u", app_icon: "s", summary: "s", body: "s", actions: "as", hints: "a{sv}", timeout: "i") -> "u":  # noqa: F821, N802
        self.sent.append({"app": app_name, "summary": summary, "body": body, "actions": actions, "hints": {k: v.value for k, v in hints.items()}})
        return len(self.sent)

    @method()
    def GetCapabilities(self) -> "as":  # noqa: F821, N802
        return ["actions", "body"]

    @signal()
    def ActionInvoked(self, nid: "u", key: "s") -> "us":  # noqa: F821, N802
        return [nid, key]

    @signal()
    def ActivationToken(self, nid: "u", token: "s") -> "us":  # noqa: F821, N802
        return [nid, token]


async def fake_server(address):
    sbus = await MessageBus(bus_address=address).connect()
    server = FakeNotifications()
    sbus.export("/org/freedesktop/Notifications", server)
    await sbus.request_name("org.freedesktop.Notifications")
    return sbus, server


async def test_notification_click_calls_on_open_with_token(bus, bus_address):
    sbus, server = await fake_server(bus_address)
    opened = []
    n = Notifier(bus, on_open=lambda sid, tok: opened.append((sid, tok)))
    await n.start()
    nid = await n.notify("Acme · Teams: 2 new", "", "svc-1")
    assert server.sent[0]["app"] == "Foyer"
    assert server.sent[0]["summary"] == "Acme · Teams: 2 new"
    assert server.sent[0]["actions"] == ["default", "Open"]
    assert server.sent[0]["hints"]["desktop-entry"] == "io.github.richplant.Foyer"
    server.ActivationToken(nid, "tok-9")
    server.ActionInvoked(nid, "default")
    assert await eventually(lambda: opened == [("svc-1", "tok-9")])
    sbus.disconnect()


async def test_clicks_on_other_apps_notifications_are_ignored(bus, bus_address):
    sbus, server = await fake_server(bus_address)
    opened = []
    n = Notifier(bus, on_open=lambda sid, tok: opened.append((sid, tok)))
    await n.start()
    await n.notify("x", "", "svc-1")
    server.ActionInvoked(999, "default")
    assert not await eventually(lambda: opened, timeout=0.3)
    sbus.disconnect()


async def test_missing_notification_daemon_does_not_crash(bus):
    import asyncio
    n = Notifier(bus, on_open=lambda sid, tok: None)
    assert await asyncio.wait_for(n.start(), timeout=2) is False, "start must not wait for a D-Bus timeout"
    assert await n.notify("title", "", "svc") == 0
