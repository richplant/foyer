# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Bringing the window forward, opening links outside, and start at login."""
from __future__ import annotations

import logging
import os
import subprocess
from pathlib import Path
from urllib.parse import quote

log = logging.getLogger(__name__)
APP_ID = "io.github.richplant.Foyer"
# The extension catches this address, closes its tab and switches service.
RAISE_URL = "https://foyer.invalid/raise"
OPENABLE = ("http://", "https://", "mailto:", "tel:")


def raise_window(token: str | None, firefox: str, profile: str, env: dict, service_id: str | None = None, popen=subprocess.Popen):
    """Relaunches Firefox on Foyer's profile; Firefox hands the request (and token) to the running instance."""
    child_env = {k: v for k, v in env.items() if k not in ("XDG_ACTIVATION_TOKEN", "DESKTOP_STARTUP_ID")}
    if token:
        child_env["XDG_ACTIVATION_TOKEN"] = token
    url = RAISE_URL + (f"?service={quote(service_id, safe='')}" if service_id else "")
    return popen([firefox, "--profile", profile, "--name", APP_ID, url], env=child_env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def open_external(url: str, popen=subprocess.Popen) -> bool:
    """Opens a link in the default browser (inside Flatpak, xdg-open goes through the OpenURI portal)."""
    if not isinstance(url, str) or not url.lower().startswith(OPENABLE):
        log.warning("refusing to open a non-web address")
        return False
    popen(["xdg-open", url], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return True


def in_flatpak() -> bool:
    return Path("/.flatpak-info").exists()


def autostart_file(enabled: bool, config_home: Path | None = None, command: str = "foyer") -> Path:
    """Outside Flatpak: an XDG autostart entry."""
    base = Path(config_home or os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    path = base / "autostart" / f"{APP_ID}.desktop"
    if enabled:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(
            "[Desktop Entry]\nType=Application\nName=Foyer\n"
            f"Exec={command}\nIcon={APP_ID}\nX-GNOME-Autostart-enabled=true\nNoDisplay=true\n",
            encoding="utf-8",
        )
    elif path.exists():
        path.unlink()
    return path


async def autostart_portal(bus, enabled: bool) -> None:
    """Inside Flatpak: ask the Background portal (the user may be asked to allow it)."""
    from dbus_fast import Variant

    intro = await bus.introspect("org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop")
    portal = bus.get_proxy_object("org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop", intro).get_interface("org.freedesktop.portal.Background")
    await portal.call_request_background("", {
        "reason": Variant("s", "Start Foyer when you log in"),
        "autostart": Variant("b", bool(enabled)),
        "commandline": Variant("as", ["foyer"]),
        "dbus-activatable": Variant("b", False),
    })
