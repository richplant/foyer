# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
import pytest

from foyer_host.activate import RAISE_URL, autostart_file, open_external, raise_window


class Capture:
    def __init__(self):
        self.calls = []

    def __call__(self, argv, env=None, **kw):
        self.calls.append((argv, env))
        return object()


def test_raise_window_sets_token():
    cap = Capture()
    raise_window("tok", "/app/firefox/firefox", "/p/foyer", {"PATH": "/bin", "XDG_ACTIVATION_TOKEN": "old"}, popen=cap)
    argv, env = cap.calls[0]
    assert argv[:5] == ["/app/firefox/firefox", "--profile", "/p/foyer", "--name", "io.github.richplant.Foyer"]
    assert argv[5] == RAISE_URL
    assert env["XDG_ACTIVATION_TOKEN"] == "tok"
    assert env["PATH"] == "/bin"


def test_raise_window_without_token():
    cap = Capture()
    raise_window(None, "firefox", "/p", {"XDG_ACTIVATION_TOKEN": "stale", "DESKTOP_STARTUP_ID": "x"}, popen=cap)
    _, env = cap.calls[0]
    assert "XDG_ACTIVATION_TOKEN" not in env and "DESKTOP_STARTUP_ID" not in env


def test_raise_window_names_the_service():
    cap = Capture()
    raise_window("t", "firefox", "/p", {}, service_id="abc-123", popen=cap)
    assert cap.calls[0][0][5] == RAISE_URL + "?service=abc-123"


def test_open_external_uses_xdg_open():
    cap = Capture()
    assert open_external("https://example.org/a?b=1", popen=cap) is True
    assert cap.calls[0][0] == ["xdg-open", "https://example.org/a?b=1"]


@pytest.mark.parametrize("url", ["file:///etc/passwd", "javascript:alert(1)", "-oProxyCommand=x", "smb://server/share", ""])
def test_open_external_refuses_other_schemes(url):
    cap = Capture()
    assert open_external(url, popen=cap) is False
    assert cap.calls == []


def test_autostart_file_outside_flatpak(tmp_path):
    path = autostart_file(True, config_home=tmp_path, command="foyer")
    text = path.read_text()
    assert path == tmp_path / "autostart" / "io.github.richplant.Foyer.desktop"
    assert "Exec=foyer" in text and "X-GNOME-Autostart-enabled=true" in text
    autostart_file(False, config_home=tmp_path, command="foyer")
    assert not path.exists()
