# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""foyer: prepares Foyer's own Firefox profile and starts Firefox on it."""
from __future__ import annotations

import json
import os
import shutil
import sys
from pathlib import Path

from . import APP_ID

HOST_NAME = "io.github.richplant.foyer"
EXTENSION_ID = "foyer@richplant.github.io"
FLATPAK_FIREFOX = "/app/extra/firefox/firefox"
FLATPAK_HOST = "/app/bin/foyer-host"
# Set in user.js too, for development runs on a Firefox without Foyer's policies.
DEV_PREFS = {"permissions.default.desktop-notification": 2}


# Where the sidebar first opens. Firefox's own default is about 280 px; 96 px holds one 44 px tile per row
# and is over the icon rail's 72 px limit (see extension/sidebar/sidebar.css).
FIRST_SIDEBAR_WIDTH = 96
XULSTORE_URL = "chrome://browser/content/browser.xhtml"


def _has_saved_state(path: Path) -> bool:
    """True when xulstore.json holds state Firefox wrote, which is always a JSON object. A missing, empty or
    unparseable file (an earlier crash or a full disk), or valid JSON that is not an object (which Firefox could
    not use), counts as none, so it is seeded again."""
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return False
    except (OSError, UnicodeDecodeError):
        return True  # unreadable is not the same as empty: leave it alone
    try:
        return isinstance(json.loads(text), dict)
    except ValueError:
        return False


def seed_sidebar_width(profile: Path) -> bool:
    """Gives a new profile its first sidebar width. Firefox keeps the width a user sets in xulstore.json (the
    sidebar box's `style`), so this only writes that file when there is no saved state yet: a saved width, or any
    other state Firefox has already written there (a JSON object), is never touched. The file is written whole or not at all
    (a temporary file in the same folder, then renamed into place). Returns whether it wrote."""
    path = Path(profile) / "xulstore.json"
    if _has_saved_state(path):
        return False
    temporary = path.with_name(path.name + ".tmp")
    try:
        temporary.write_text(json.dumps({XULSTORE_URL: {"sidebar-box": {"style": f"width: {FIRST_SIDEBAR_WIDTH}px;"}}}), encoding="utf-8")
        os.replace(temporary, path)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise
    return True


def default_share() -> Path:
    return Path(__file__).resolve().parent / "profile"


def _js(value) -> str:
    return json.dumps(value)


def prepare_profile(data_home: Path, share: Path, home: Path | None = None, host_path: str | None = None) -> Path:
    profile = Path(data_home) / "profile"
    (profile / "chrome").mkdir(parents=True, exist_ok=True)
    shutil.copyfile(share / "userChrome.css", profile / "chrome" / "userChrome.css")
    seed_sidebar_width(profile)

    prefs = {name: p["Value"] for name, p in json.loads((share / "policies.json").read_text())["policies"]["Preferences"].items()}
    prefs.update(DEV_PREFS)
    (profile / "user.js").write_text("// Written by the Foyer launcher at every start; edits here are overwritten.\n"
                                     + "".join(f"user_pref({_js(k)}, {_js(v)});\n" for k, v in prefs.items()), encoding="utf-8")

    hosts = Path(home or Path.home()) / ".mozilla" / "native-messaging-hosts"
    hosts.mkdir(parents=True, exist_ok=True)
    manifest = {
        "name": HOST_NAME,
        "description": "Foyer tray and notifications",
        "path": host_path or find_host(),
        "type": "stdio",
        "allowed_extensions": [EXTENSION_ID],
    }
    (hosts / f"{HOST_NAME}.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return profile


def find_host() -> str:
    if Path(FLATPAK_HOST).exists():
        return FLATPAK_HOST
    found = shutil.which("foyer-host")
    if not found:
        raise SystemExit("foyer: cannot find foyer-host")
    return str(Path(found).resolve())


def find_firefox(env: dict) -> str:
    if env.get("FOYER_FIREFOX"):
        return env["FOYER_FIREFOX"]
    if Path(FLATPAK_FIREFOX).exists():
        return FLATPAK_FIREFOX
    found = shutil.which("firefox")
    if not found:
        raise SystemExit("foyer: cannot find Firefox")
    return found


def command(firefox: str, profile: Path, env: dict) -> tuple[list[str], dict]:
    child = dict(env)
    child["FOYER_FIREFOX"] = firefox
    child["FOYER_PROFILE"] = str(profile)
    child["MOZ_APP_REMOTINGNAME"] = APP_ID
    return [firefox, "--profile", str(profile), "--name", APP_ID, "--class", APP_ID], child


def main() -> None:
    env = dict(os.environ)
    data_home = Path(env.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / ("" if Path("/.flatpak-info").exists() else "foyer")
    profile = prepare_profile(data_home, default_share())
    argv, child_env = command(find_firefox(env), profile, env)
    argv += sys.argv[1:]
    os.execve(argv[0], argv, child_env)


if __name__ == "__main__":
    main()
