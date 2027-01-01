# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
import io
import struct

import pytest

from foyer_host.protocol import MAX_MESSAGE, read_message, write_message


def test_round_trip():
    buf = io.BytesIO()
    write_message(buf, {"type": "hello", "version": 1})
    buf.seek(0)
    assert read_message(buf) == {"type": "hello", "version": 1}


def test_length_is_native_order_and_utf8():
    buf = io.BytesIO()
    write_message(buf, {"t": "é"})
    raw = buf.getvalue()
    (length,) = struct.unpack("=I", raw[:4])
    assert raw[4:].decode("utf-8") == '{"t": "é"}' or raw[4:].decode("utf-8") == '{"t":"é"}'
    assert length == len(raw) - 4


def test_eof_returns_none():
    assert read_message(io.BytesIO(b"")) is None


def test_truncated_message_returns_none():
    assert read_message(io.BytesIO(struct.pack("=I", 10) + b'{"a"')) is None


def test_oversize_rejected():
    with pytest.raises(ValueError):
        write_message(io.BytesIO(), {"x": "a" * (1024 * 1024)})


def test_oversize_incoming_is_refused_without_reading_it():
    with pytest.raises(ValueError):
        read_message(io.BytesIO(struct.pack("=I", MAX_MESSAGE + 1)))


def test_non_object_is_refused():
    body = b"[1, 2]"
    with pytest.raises(ValueError):
        read_message(io.BytesIO(struct.pack("=I", len(body)) + body))
