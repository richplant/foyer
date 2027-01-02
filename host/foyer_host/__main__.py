# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""foyer-host: started by Firefox for the Foyer extension (native messaging). Protocol: host/PROTOCOL.md."""
from __future__ import annotations

import asyncio
import logging
import os
import sys
import threading

from . import activate
from .protocol import read_message, write_message
from .state import AppState

log = logging.getLogger("foyer_host")
PROTOCOL_VERSION = 1


class Host:
    """Decides what tray clicks, menu items and extension messages do. I/O is injected."""

    def __init__(self, state: AppState, send, raise_fn, open_fn, autostart_fn):
        self.state = state
        self.send = send
        self.raise_fn = raise_fn
        self.open_fn = open_fn
        self.autostart_fn = autostart_fn
        self.notify_fn = lambda title, body, service_id: None
        self.on_refresh = lambda events: None
        self.stopping = False
        self.colour_scheme: str | None = None

    def on_colour_scheme(self, scheme: str | None):
        """The desktop's light/dark preference changed (or was first read): tell the extension."""
        self.colour_scheme = scheme
        self.send({"type": "colourScheme", "scheme": scheme})

    def on_tray_activate(self, token: str | None):
        if self.state.window_visible:
            self.send({"type": "toggle"})
        else:
            self.raise_fn(token)
            self.send({"type": "show", "serviceId": None})

    def on_notification_open(self, service_id: str, token: str | None):
        self.raise_fn(token, service_id)
        self.send({"type": "show", "serviceId": service_id})

    def on_menu(self, action: str):
        if action == "toggle-window":
            self.on_tray_activate(None)
        elif action == "notifications":
            self.send({"type": "setGlobal", "notificationsEnabled": not self.state.notifications_enabled})
        elif action == "mute":
            self.send({"type": "setGlobal", "muted": not self.state.muted})
        elif action == "quit":
            self.send({"type": "quit"})
            self.stopping = True

    def handle(self, msg: dict):
        """Never raises: one bad message (a missing xdg-open, an unwritable folder) mustn't take the tray down."""
        try:
            self._dispatch(msg)
        except Exception:
            log.exception("failed to handle %s", msg.get("type") if isinstance(msg, dict) else msg)

    def _dispatch(self, msg: dict):
        kind = msg.get("type")
        if kind in ("state", "window"):
            events = self.state.apply(msg)
            if events:
                self.on_refresh(events)
        elif kind == "notify":
            for item in msg.get("items") or []:
                if isinstance(item, dict) and isinstance(item.get("title"), str) and isinstance(item.get("serviceId"), str):
                    self.notify_fn(item["title"], str(item.get("body") or ""), item["serviceId"])
        elif kind == "openExternal":
            self.open_fn(msg.get("url"))
        elif kind == "autostart":
            self.autostart_fn(bool(msg.get("enabled")))
        elif kind == "hello":
            # `dock`: userChrome.css ships with this host and docks Firefox's buttons at the foot of the sidebar.
            self.send({"type": "hello", "version": PROTOCOL_VERSION, "dock": True})
            self.send({"type": "colourScheme", "scheme": self.colour_scheme})
        else:
            log.info("unknown message type %r", kind)


async def _connect_session_bus():
    from dbus_fast.aio import MessageBus

    return await MessageBus().connect()


async def run(stdin, stdout, connect_bus=_connect_session_bus, env=None) -> None:
    env = dict(os.environ if env is None else env)
    loop = asyncio.get_running_loop()
    lock = threading.Lock()

    queue: asyncio.Queue = asyncio.Queue()

    def send(message: dict):
        """Called from D-Bus callbacks too: a closed pipe means Firefox has gone, so stop instead of raising."""
        try:
            with lock:
                write_message(stdout, message)
        except (BrokenPipeError, ValueError, OSError) as e:
            log.info("Firefox closed the connection: %s", e)
            loop.call_soon_threadsafe(queue.put_nowait, None)

    firefox = env.get("FOYER_FIREFOX", "firefox")
    profile = env.get("FOYER_PROFILE", "")
    bus = None
    if connect_bus is not None:
        try:
            bus = await connect_bus()
        except Exception as e:
            log.warning("no session bus: %s", e)

    def spawn(coro):
        """Runs a coroutine in the background and logs its failure instead of losing it."""
        task = loop.create_task(coro)
        task.add_done_callback(lambda t: t.cancelled() or t.exception() is None or log.error("background task failed: %r", t.exception()))
        return task

    def autostart(enabled: bool):
        if activate.in_flatpak() and bus is not None:
            spawn(activate.autostart_portal(bus, enabled))
        else:
            activate.autostart_file(enabled)

    state = AppState()
    host = Host(state, send=send,
                raise_fn=lambda token, service_id=None: activate.raise_window(token, firefox, profile, env, service_id) if profile else log.warning("FOYER_PROFILE unset; cannot raise"),
                open_fn=activate.open_external, autostart_fn=autostart)

    if bus is not None:
        from .dbusmenu import Menu
        from .notify import Notifier
        from .sni import MENU_PATH, ITEM_PATH, TrayItem, register, watch_watcher

        tray = TrayItem(state, on_activate=host.on_tray_activate)
        menu = Menu(state, on_menu=host.on_menu)
        bus.export(ITEM_PATH, tray)
        bus.export(MENU_PATH, menu)

        def refresh(events):
            tray.refresh(events)
            if "menu" in events:
                menu.refresh()

        host.on_refresh = refresh
        notifier = Notifier(bus, on_open=host.on_notification_open)
        await notifier.start()
        host.notify_fn = lambda title, body, sid: spawn(notifier.notify(title, body, sid))

        def tray_changed(available: bool):
            state.tray_available = available
            send({"type": "trayAvailable", "available": available})

        from .appearance import watch_colour_scheme

        spawn(watch_colour_scheme(bus, host.on_colour_scheme))
        await watch_watcher(bus, tray_changed)
        tray_changed(await register(bus))
    else:
        send({"type": "trayAvailable", "available": False})

    def reader():
        try:
            while True:
                msg = read_message(stdin)
                loop.call_soon_threadsafe(queue.put_nowait, msg)
                if msg is None:
                    return
        except (ValueError, UnicodeDecodeError) as e:
            log.error("bad message from Firefox: %s", e)
            loop.call_soon_threadsafe(queue.put_nowait, None)

    threading.Thread(target=reader, daemon=True).start()
    while not host.stopping:
        msg = await queue.get()
        if msg is None:
            break  # Firefox closed the port
        host.handle(msg)
    if bus is not None:
        bus.disconnect()


def main() -> None:
    logging.basicConfig(level=os.environ.get("FOYER_LOG", "WARNING"), stream=sys.stderr, format="foyer-host: %(message)s")
    asyncio.run(run(sys.stdin.buffer, sys.stdout.buffer))


if __name__ == "__main__":
    main()
