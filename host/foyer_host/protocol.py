# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Firefox native messaging framing: a 32-bit native-endian length, then UTF-8 JSON. See host/PROTOCOL.md."""
from __future__ import annotations

import json
import struct
from typing import BinaryIO

MAX_MESSAGE = 1024 * 1024
_LEN = struct.Struct("=I")


def _read_exact(stream: BinaryIO, n: int) -> bytes | None:
    data = b""
    while len(data) < n:
        chunk = stream.read(n - len(data))
        if not chunk:
            return None
        data += chunk
    return data


def read_message(stream: BinaryIO) -> dict | None:
    """Returns the next message, or None when the stream ends (Firefox closed the port)."""
    header = _read_exact(stream, _LEN.size)
    if header is None:
        return None
    (length,) = _LEN.unpack(header)
    if length > MAX_MESSAGE:
        raise ValueError(f"incoming message of {length} bytes is over the 1 MiB limit")
    body = _read_exact(stream, length)
    if body is None:
        return None
    message = json.loads(body.decode("utf-8"))
    if not isinstance(message, dict):
        raise ValueError("a message must be a JSON object")
    return message


def write_message(stream: BinaryIO, obj: dict) -> None:
    body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(body) > MAX_MESSAGE:
        raise ValueError(f"message of {len(body)} bytes is over the 1 MiB limit")
    stream.write(_LEN.pack(len(body)) + body)
    stream.flush()
