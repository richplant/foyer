# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
import json

from foyer_host import launcher

SHARE = launcher.default_share()


def test_prepare_profile_copies_userchrome(tmp_path):
    profile = launcher.prepare_profile(tmp_path / "data", SHARE, home=tmp_path / "home", host_path="/app/bin/foyer-host")
    css = profile / "chrome" / "userChrome.css"
    assert css.exists() and "#sidebar-box" in css.read_text()
    # Firefox 162's sidebar header (title and close button) is #sidebar-panel-header; #sidebar-header is the legacy one.
    assert "#sidebar-panel-header" in css.read_text()
    css.write_text("old")
    launcher.prepare_profile(tmp_path / "data", SHARE, home=tmp_path / "home", host_path="/app/bin/foyer-host")
    assert css.read_text() != "old", "updates overwrite the copy"


def test_prepare_profile_writes_native_manifest(tmp_path):
    launcher.prepare_profile(tmp_path / "data", SHARE, home=tmp_path / "home", host_path="/app/bin/foyer-host")
    manifest = json.loads((tmp_path / "home" / ".mozilla" / "native-messaging-hosts" / "io.github.richplant.foyer.json").read_text())
    assert manifest == {
        "name": "io.github.richplant.foyer",
        "description": "Foyer tray and notifications",
        "path": "/app/bin/foyer-host",
        "type": "stdio",
        "allowed_extensions": ["foyer@richplant.github.io"],
    }


def test_prepare_profile_writes_prefs_for_development_runs(tmp_path):
    profile = launcher.prepare_profile(tmp_path / "data", SHARE, home=tmp_path / "home", host_path="/x/foyer-host")
    user_js = (profile / "user.js").read_text()
    assert 'user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);' in user_js
    assert 'user_pref("extensions.background.idle.enabled", false);' in user_js
    assert 'user_pref("permissions.default.desktop-notification", 2);' in user_js


def test_command_line_and_environment(tmp_path):
    argv, env = launcher.command("/app/extra/firefox/firefox", tmp_path / "profile", {"PATH": "/bin"})
    assert argv == ["/app/extra/firefox/firefox", "--profile", str(tmp_path / "profile"), "--name", "io.github.richplant.Foyer", "--class", "io.github.richplant.Foyer"]
    assert env["FOYER_FIREFOX"] == "/app/extra/firefox/firefox"
    assert env["FOYER_PROFILE"] == str(tmp_path / "profile")
    assert env["MOZ_APP_REMOTINGNAME"] == "io.github.richplant.Foyer"
