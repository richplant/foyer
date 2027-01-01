# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
import json

from foyer_host import launcher

POLICIES = json.loads((launcher.default_share() / "policies.json").read_text())["policies"]
# Prefixes Firefox's Preferences policy accepts (see Mozilla's policy templates).
ALLOWED = ("accessibility.", "app.update.", "browser.", "datareporting.policy.", "dom.", "extensions.", "general.autoscroll", "keyword.enabled",
           "layers.", "layout.", "media.", "network.", "pdfjs.", "places.", "print.", "signon.", "spellchecker.", "ui.", "widget.",
           "toolkit.legacyUserProfileCustomizations.stylesheets", "security.", "privacy.")


def test_policies_force_install_foyer():
    foyer = POLICIES["ExtensionSettings"]["foyer@richplant.github.io"]
    assert foyer["installation_mode"] == "force_installed"
    assert foyer["install_url"] == "https://github.com/richplant/foyer/releases/latest/download/foyer.xpi"


def test_site_notifications_are_blocked():
    assert POLICIES["Permissions"]["Notifications"] == {"BlockNewRequests": True, "Locked": True}


def test_policies_install_nothing_else():
    assert list(POLICIES["ExtensionSettings"]) == ["foyer@richplant.github.io"]


def test_updates_and_telemetry_off():
    assert POLICIES["DisableAppUpdate"] is True
    assert POLICIES["DisableTelemetry"] is True and POLICIES["DisableFirefoxStudies"] is True
    assert POLICIES["OverrideFirstRunPage"] == "" and POLICIES["NoDefaultBookmarks"] is True


def test_app_critical_prefs_are_locked():
    prefs = POLICIES["Preferences"]
    for name, value in {
        "toolkit.legacyUserProfileCustomizations.stylesheets": True,
        "browser.sessionstore.restore_on_demand": False,
        "browser.tabs.unloadOnLowMemory": False,
        "extensions.background.idle.enabled": False,
        "browser.tabs.closeWindowWithLastTab": False,
        "media.webrtc.camera.allow-pipewire": True,
    }.items():
        assert prefs[name] == {"Value": value, "Status": "locked"}, name
    assert prefs["browser.warnOnQuit"]["Value"] is True


def test_only_accepted_pref_names():
    bad = [name for name in POLICIES["Preferences"] if not name.startswith(ALLOWED)]
    assert bad == []
