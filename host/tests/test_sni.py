# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
from dbus_fast import Variant

from conftest import eventually, start_watcher
from foyer_host.dbusmenu import Menu
from foyer_host.sni import TrayItem, register, watch_watcher
from foyer_host.state import AppState


async def test_registers_with_watcher(bus, fake_watcher):
    assert await register(bus) is True
    assert fake_watcher.items == [bus.unique_name]


async def test_no_watcher_returns_false(bus):
    assert await register(bus) is False


async def test_re_registers_when_watcher_owner_changes(bus, bus_address):
    changes = []
    await watch_watcher(bus, lambda available: changes.append(available))
    wbus, watcher = await start_watcher(bus_address)
    assert await eventually(lambda: watcher.items == [bus.unique_name])
    wbus.disconnect()
    assert await eventually(lambda: changes[-1:] == [False])
    wbus2, watcher2 = await start_watcher(bus_address)
    assert await eventually(lambda: watcher2.items == [bus.unique_name])
    assert changes == [True, False, True]
    wbus2.disconnect()


async def test_activate_passes_token():
    seen = []
    tray = TrayItem(AppState(), on_activate=seen.append)
    tray.ProvideXdgActivationToken("tok")
    tray.Activate(0, 0)
    assert seen == ["tok"]
    tray.Activate(0, 0)
    assert seen == ["tok", None], "a token is used once"


async def test_properties_follow_state(bus, bus_address):
    state = AppState()
    tray = TrayItem(state, on_activate=lambda t: None)
    bus.export("/StatusNotifierItem", tray)
    other = await __import__("dbus_fast.aio", fromlist=["MessageBus"]).MessageBus(bus_address=bus_address).connect()
    intro = await other.introspect(bus.unique_name, "/StatusNotifierItem")
    props = other.get_proxy_object(bus.unique_name, "/StatusNotifierItem", intro).get_interface("org.freedesktop.DBus.Properties")
    get = lambda name: props.call_get("org.kde.StatusNotifierItem", name)  # noqa: E731
    assert (await get("Id")).value == "io.github.richplant.Foyer"
    assert (await get("Category")).value == "Communications"
    assert (await get("Menu")).value == "/MenuBar"
    assert (await get("Status")).value == "Active"
    pixmaps = (await get("IconPixmap")).value
    assert sorted(p[0] for p in pixmaps) == [22, 44]
    state.apply({"type": "state", "tray": {"count": 4, "dot": False, "muted": False, "stale": False}, "workspaceCount": 1})
    tray.refresh(["icon", "tooltip"])
    assert (await get("Status")).value == "NeedsAttention"
    tooltip = (await get("ToolTip")).value
    assert tooltip[2] == "Foyer" and tooltip[3] == "4 unread"
    state.apply({"type": "state", "tray": {"count": 4, "dot": False, "muted": True, "stale": False}, "workspaceCount": 1})
    tray.refresh(["icon", "tooltip", "menu"])
    assert (await get("Status")).value == "Active"
    other.disconnect()


def labels(layout):
    return [child.value[1].get("label", Variant("s", "-")).value for child in layout[2]]


async def test_menu_layout_and_clicks():
    state = AppState()
    clicks = []
    menu = Menu(state, on_menu=clicks.append)
    revision, layout = menu.layout(0, -1)
    assert labels(layout) == ["Hide Foyer", "-", "Notifications", "Mute all", "-", "Quit Foyer"]
    toggles = {child.value[1]["label"].value: child.value[1].get("toggle-state") for child in layout[2] if "label" in child.value[1]}
    assert toggles["Notifications"].value == 1 and toggles["Mute all"].value == 0
    state.apply({"type": "window", "visible": False})
    menu.refresh()
    revision2, layout2 = menu.layout(0, -1)
    assert revision2 > revision and labels(layout2)[0] == "Show Foyer"
    for item in (1, 3, 4, 6):
        menu.click(item, "clicked")
    menu.click(3, "hovered")
    assert clicks == ["toggle-window", "notifications", "mute", "quit"]


async def test_menu_over_dbus(bus, bus_address):
    from dbus_fast.aio import MessageBus
    clicks = []
    menu = Menu(AppState(), on_menu=clicks.append)
    bus.export("/MenuBar", menu)
    other = await MessageBus(bus_address=bus_address).connect()
    intro = await other.introspect(bus.unique_name, "/MenuBar")
    proxy = other.get_proxy_object(bus.unique_name, "/MenuBar", intro).get_interface("com.canonical.dbusmenu")
    revision, layout = await proxy.call_get_layout(0, -1, [])
    assert len(layout[2]) == 6
    await proxy.call_event(6, "clicked", Variant("s", ""), 0)
    assert clicks == ["quit"]
    other.disconnect()
