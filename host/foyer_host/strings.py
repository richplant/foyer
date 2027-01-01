# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""User-facing text shown by the host (tray menu, tooltip, notifications)."""

TITLE = "Foyer"
SHOW = "Show Foyer"
HIDE = "Hide Foyer"
NOTIFICATIONS = "Notifications"
MUTE_ALL = "Mute all"
QUIT = "Quit Foyer"
OPEN = "Open"
NO_UNREAD = "Nothing new"
MUTED = "Muted"
# Must match STALE_AFTER_MS in extension/lib/unread.js (tests/test_state.py checks it).
STALE_MINUTES = 10
STALE = f"Some services haven't updated for {STALE_MINUTES} minutes"


def unread(count: int, dot: bool) -> str:
    if count > 0:
        return f"{count} unread"
    return "New activity" if dot else NO_UNREAD
