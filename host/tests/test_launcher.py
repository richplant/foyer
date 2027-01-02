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


def test_a_new_profile_opens_the_sidebar_at_96_px(tmp_path):
    share = tmp_path / "share"
    share.mkdir()
    (share / "userChrome.css").write_text("/* css */")
    (share / "policies.json").write_text(json.dumps({"policies": {"Preferences": {}}}))
    profile = launcher.prepare_profile(tmp_path / "data", share, home=tmp_path / "home", host_path="/bin/foyer-host")
    saved = json.loads((profile / "xulstore.json").read_text())
    assert saved["chrome://browser/content/browser.xhtml"]["sidebar-box"] == {"style": "width: 96px;"}


def test_a_profile_with_saved_state_keeps_its_sidebar_width(tmp_path):
    share = tmp_path / "share"
    share.mkdir()
    (share / "userChrome.css").write_text("/* css */")
    (share / "policies.json").write_text(json.dumps({"policies": {"Preferences": {}}}))
    profile = tmp_path / "data" / "profile"
    profile.mkdir(parents=True)
    mine = json.dumps({"chrome://browser/content/browser.xhtml": {"sidebar-box": {"style": "width: 210px;"}}})
    (profile / "xulstore.json").write_text(mine)
    launcher.prepare_profile(tmp_path / "data", share, home=tmp_path / "home", host_path="/bin/foyer-host")
    assert (profile / "xulstore.json").read_text() == mine
    # Also when Firefox has written the file but the user never resized the sidebar: that is state to keep, not a gap to fill.
    other = json.dumps({"chrome://browser/content/browser.xhtml": {"main-window": {"width": "1200"}}})
    (profile / "xulstore.json").write_text(other)
    launcher.prepare_profile(tmp_path / "data", share, home=tmp_path / "home", host_path="/bin/foyer-host")
    assert (profile / "xulstore.json").read_text() == other


def test_an_empty_or_damaged_xulstore_is_seeded_but_a_valid_one_never_overwritten(tmp_path):
    for damaged in ("", "{\"chrome://browser/content/browser.xhtml\": {\"side", "[]", "null"):
        (tmp_path / "xulstore.json").write_text(damaged)
        assert launcher.seed_sidebar_width(tmp_path) is True
        assert json.loads((tmp_path / "xulstore.json").read_text())["chrome://browser/content/browser.xhtml"]["sidebar-box"] == {"style": "width: 96px;"}
    (tmp_path / "xulstore.json").write_text("{}")
    assert launcher.seed_sidebar_width(tmp_path) is False
    assert (tmp_path / "xulstore.json").read_text() == "{}"


def test_a_failed_seed_leaves_no_partial_file_and_is_retried(tmp_path, monkeypatch):
    def boom(src, dst):
        raise OSError("disk full")
    monkeypatch.setattr(launcher.os, "replace", boom)
    try:
        launcher.seed_sidebar_width(tmp_path)
    except OSError:
        pass
    assert list(tmp_path.iterdir()) == [], "neither a truncated xulstore.json nor a temporary file is left"
    monkeypatch.undo()
    assert launcher.seed_sidebar_width(tmp_path) is True
    assert json.loads((tmp_path / "xulstore.json").read_text())
