# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Test fixtures. D-Bus tests run on a private dbus-daemon, never the desktop's session bus."""
import asyncio
import os
import shutil
import subprocess

import pytest
import pytest_asyncio
from dbus_fast.aio import MessageBus
from dbus_fast.service import ServiceInterface, method

WATCHER = "org.kde.StatusNotifierWatcher"


# A bare session bus: no auto-started services, so tests see only what they export.
BUS_CONFIG = """<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:tmpdir=/tmp</listen>
  <policy context="default">
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow own="*"/>
  </policy>
</busconfig>
"""


@pytest.fixture
def bus_address(tmp_path):
    daemon = shutil.which("dbus-daemon")
    if not daemon:
        pytest.skip("dbus-daemon not installed")
    config = tmp_path / "bus.conf"
    config.write_text(BUS_CONFIG)
    proc = subprocess.Popen([daemon, f"--config-file={config}", "--nofork", "--nopidfile", "--print-address=1"], stdout=subprocess.PIPE, text=True)
    address = proc.stdout.readline().strip()
    yield address
    proc.terminate()
    proc.wait(5)


@pytest_asyncio.fixture
async def bus(bus_address):
    b = await MessageBus(bus_address=bus_address).connect()
    yield b
    b.disconnect()


class FakeWatcher(ServiceInterface):
    def __init__(self):
        super().__init__(WATCHER)
        self.items = []

    @method()
    def RegisterStatusNotifierItem(self, service: "s"):  # noqa: F821, N802
        self.items.append(service)


async def start_watcher(address):
    wbus = await MessageBus(bus_address=address).connect()
    watcher = FakeWatcher()
    wbus.export("/StatusNotifierWatcher", watcher)
    await wbus.request_name(WATCHER)
    return wbus, watcher


@pytest_asyncio.fixture
async def fake_watcher(bus_address):
    wbus, watcher = await start_watcher(bus_address)
    watcher.bus = wbus
    yield watcher
    wbus.disconnect()


async def eventually(check, timeout=2.0):
    """Waits until check() is true, for signal-driven behaviour."""
    loop = asyncio.get_running_loop()
    end = loop.time() + timeout
    while loop.time() < end:
        if check():
            return True
        await asyncio.sleep(0.02)
    return check()
