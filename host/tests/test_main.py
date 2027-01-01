# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
import asyncio
import io

from foyer_host.__main__ import Host, run
from foyer_host.protocol import read_message, write_message
from foyer_host.state import AppState


class Fakes:
    def __init__(self):
        self.sent, self.raised, self.opened, self.notified, self.autostart, self.refreshed = [], [], [], [], [], []

    def host(self):
        h = Host(AppState(), send=self.sent.append, raise_fn=lambda tok, sid=None: self.raised.append((tok, sid)),
                 open_fn=self.opened.append, autostart_fn=self.autostart.append)
        h.notify_fn = lambda title, body, sid: self.notified.append((title, sid))
        h.on_refresh = self.refreshed.append
        return h


def test_main_forwards_tray_click_as_toggle_when_visible():
    f = Fakes(); h = f.host()
    h.on_tray_activate("tok")
    assert f.sent == [{"type": "toggle"}] and f.raised == []


def test_main_raises_then_shows_when_hidden():
    f = Fakes(); h = f.host()
    h.handle({"type": "window", "visible": False})
    h.on_tray_activate("tok")
    assert f.raised == [("tok", None)]
    assert f.sent == [{"type": "show", "serviceId": None}]


def test_notification_click_raises_with_its_token_and_switches():
    f = Fakes(); h = f.host()
    h.on_notification_open("svc-1", "tok")
    assert f.raised == [("tok", "svc-1")]
    assert f.sent == [{"type": "show", "serviceId": "svc-1"}]


def test_menu_items_send_the_right_messages():
    f = Fakes(); h = f.host()
    h.on_menu("notifications"); h.on_menu("mute")
    assert f.sent == [{"type": "setGlobal", "notificationsEnabled": False}, {"type": "setGlobal", "muted": True}]


def test_quit_tells_the_extension_and_stops():
    f = Fakes(); h = f.host()
    h.on_menu("quit")
    assert f.sent == [{"type": "quit"}] and h.stopping is True


def test_notify_open_external_and_autostart_messages():
    f = Fakes(); h = f.host()
    h.handle({"type": "notify", "items": [{"serviceId": "a", "title": "Acme · Teams: 1 new", "body": ""}, {"bad": True}]})
    h.handle({"type": "openExternal", "url": "https://example.org/"})
    h.handle({"type": "autostart", "enabled": True})
    assert f.notified == [("Acme · Teams: 1 new", "a")]
    assert f.opened == ["https://example.org/"]
    assert f.autostart == [True]


def test_state_messages_refresh_the_tray():
    f = Fakes(); h = f.host()
    h.handle({"type": "state", "tray": {"count": 2, "dot": False, "muted": False, "stale": False}, "workspaceCount": 1})
    assert f.refreshed and "icon" in f.refreshed[-1]


async def test_main_exits_on_stdin_eof():
    stdin = io.BytesIO()
    write_message(stdin, {"type": "hello", "version": 1})
    stdin.seek(0)
    stdout = io.BytesIO()
    await asyncio.wait_for(run(stdin, stdout, connect_bus=None), timeout=5)
    stdout.seek(0)
    first = read_message(stdout)
    assert first == {"type": "trayAvailable", "available": False}


def test_a_failing_handler_does_not_take_the_host_down(caplog):
    f = Fakes(); h = f.host()
    def broken(url):
        raise FileNotFoundError("xdg-open")
    h.open_fn = broken
    h.handle({"type": "openExternal", "url": "https://example.org/"})
    h.handle({"type": "autostart", "enabled": True})
    assert f.autostart == [True], "later messages still work"
    assert "openExternal" in caplog.text


async def test_run_keeps_going_after_a_handler_fails(monkeypatch):
    from foyer_host import activate
    calls = []
    def boom(url, popen=None):
        calls.append(url)
        raise PermissionError("nope")
    monkeypatch.setattr(activate, "open_external", boom)
    stdin = io.BytesIO()
    write_message(stdin, {"type": "openExternal", "url": "https://example.org/"})
    write_message(stdin, {"type": "openExternal", "url": "https://example.net/"})
    stdin.seek(0)
    await asyncio.wait_for(run(stdin, io.BytesIO(), connect_bus=None), timeout=5)
    assert calls == ["https://example.org/", "https://example.net/"]


class BrokenOut(io.BytesIO):
    def write(self, b):
        raise BrokenPipeError("Firefox went away")


async def test_a_broken_pipe_to_firefox_ends_the_host_cleanly():
    stdin = io.BytesIO()
    write_message(stdin, {"type": "hello", "version": 1})
    stdin.seek(0)
    await asyncio.wait_for(run(stdin, BrokenOut(), connect_bus=None), timeout=5)


def test_hello_is_answered_with_the_dock_capability():
    f = Fakes(); h = f.host()
    h.handle({"type": "hello", "version": 1})
    assert f.sent[0] == {"type": "hello", "version": 1, "dock": True}


def test_hello_also_carries_the_desktop_colour_scheme_once_known():
    f = Fakes(); h = f.host()
    h.handle({"type": "hello", "version": 1})
    assert f.sent[1] == {"type": "colourScheme", "scheme": None}
    h.on_colour_scheme("dark")
    assert f.sent[-1] == {"type": "colourScheme", "scheme": "dark"}
    h.handle({"type": "hello", "version": 1})  # a reconnect
    assert f.sent[-1] == {"type": "colourScheme", "scheme": "dark"}


async def test_run_answers_hello_over_the_pipe():
    stdin = io.BytesIO()
    write_message(stdin, {"type": "hello", "version": 1})
    stdin.seek(0)
    stdout = io.BytesIO()
    await asyncio.wait_for(run(stdin, stdout, connect_bus=None), timeout=5)
    stdout.seek(0)
    messages = []
    while (m := read_message(stdout)) is not None:
        messages.append(m)
    assert {"type": "hello", "version": 1, "dock": True} in messages
