"""Tests of hooks/watch.py against a fake VNC server. Run: python3 -I -m unittest discover -s tests -p 'test_*.py'"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "hooks"))
import watch  # noqa: E402

W, H = 4, 2


class FakeVnc:
    """A VNC server that speaks just enough RFB 3.8 and records what the client sends after the handshake."""

    def __init__(self, updates: list[bytes]) -> None:
        self.updates = updates
        self.client_messages: list[int] = []
        self.shared: int | None = None
        self.server: asyncio.Server | None = None

    async def start(self) -> int:
        self.server = await asyncio.start_server(self.handle, "127.0.0.1", 0)
        return self.server.sockets[0].getsockname()[1]

    async def handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        writer.write(b"RFB 003.008\n")
        await reader.readexactly(12)
        writer.write(b"\x01\x01")  # one security type: None
        await reader.readexactly(1)
        writer.write(struct.pack(">I", 0))
        (self.shared,) = await reader.readexactly(1)
        name = b"zivo:99"
        writer.write(struct.pack(">HH", W, H) + bytes(16) + struct.pack(">I", len(name)) + name)
        await writer.drain()
        try:
            while True:
                (kind,) = await reader.readexactly(1)
                self.client_messages.append(kind)
                if kind == 0:
                    await reader.readexactly(19)
                elif kind == 2:
                    await reader.readexactly(1)
                    (count,) = struct.unpack(">H", await reader.readexactly(2))
                    await reader.readexactly(4 * count)
                elif kind == 3:
                    await reader.readexactly(9)
                    if self.updates:
                        writer.write(self.updates.pop(0))
                        await writer.drain()
                else:
                    return  # 4 key, 5 pointer, 6 cut text: the test fails on these
        except asyncio.IncompleteReadError:
            return


def raw_update(x: int, y: int, w: int, h: int, rgb: tuple[int, int, int]) -> bytes:
    pixel = bytes([*rgb, 0])
    return b"\x00\x00" + struct.pack(">H", 1) + struct.pack(">HHHHi", x, y, w, h, 0) + pixel * (w * h)


class ScreenTests(unittest.TestCase):
    def test_raw_rect_lands_as_rgb(self) -> None:
        screen = watch.Screen(W, H)
        screen.put_raw(1, 0, 2, 1, bytes([10, 20, 30, 0, 40, 50, 60, 0]))
        self.assertEqual(screen.pixels[3:9], bytes([10, 20, 30, 40, 50, 60]))
        self.assertEqual(screen.pixels[0:3], bytes(3))

    def test_raw_rect_past_the_edge_is_clipped(self) -> None:
        screen = watch.Screen(W, H)
        screen.put_raw(3, 1, 2, 1, bytes([1, 2, 3, 0, 4, 5, 6, 0]))
        self.assertEqual(len(screen.pixels), W * H * 3)
        self.assertEqual(screen.pixels[-3:], bytes([1, 2, 3]))

    def test_copy_rect(self) -> None:
        screen = watch.Screen(W, H)
        screen.put_raw(0, 0, 1, 1, bytes([9, 8, 7, 0]))
        screen.copy_rect(0, 0, 2, 1, 1, 1)
        at = (1 * W + 2) * 3
        self.assertEqual(screen.pixels[at : at + 3], bytes([9, 8, 7]))

    def test_blank(self) -> None:
        screen = watch.Screen(64, 64)
        self.assertTrue(screen.is_blank())
        screen.put_raw(0, 0, 64, 1, bytes([255, 255, 255, 0]) * 64)
        self.assertFalse(screen.is_blank())

    def test_mark_draws_on_a_copy(self) -> None:
        screen = watch.Screen(64, 64)
        out = watch.with_mark(screen, (32, 32))
        self.assertIn(bytes(watch.MARK_COLOR), bytes(out))
        self.assertEqual(screen.pixels, bytearray(64 * 64 * 3))

    def test_png_is_valid(self) -> None:
        data = watch.png(bytes([255, 0, 0]) * 6, 3, 2)
        self.assertTrue(data.startswith(b"\x89PNG\r\n\x1a\n"))
        idat = data.index(b"IDAT")
        (length,) = struct.unpack(">I", data[idat - 4 : idat])
        raw = zlib.decompress(data[idat + 4 : idat + 4 + length])
        self.assertEqual(raw, (b"\x00" + bytes([255, 0, 0]) * 3) * 2)

    def test_cells_are_half_blocks(self) -> None:
        rgb = bytes([255, 0, 0]) * 2 + bytes([0, 0, 255]) * 2  # 2x2: red row over blue row
        data = watch.cells(rgb, 2, 2, 1, 1)
        self.assertEqual(struct.unpack("<III", data), (0x2580, 0xFF0000, 0x0000FF))

    def test_port_of_profile_reads_display(self) -> None:
        with tempfile.TemporaryDirectory() as root:
            proc = Path(root) / "4242"
            proc.mkdir()
            (proc / "cmdline").write_bytes(b"/usr/lib/firefox/firefox\0-profile\0/x/profiles/work\0")
            (proc / "environ").write_bytes(b"HOME=/h\0DISPLAY=:100\0")
            (Path(root) / "self").mkdir()
            self.assertEqual(watch.port_of_profile("work", Path(root)), 5901)
            self.assertIsNone(watch.port_of_profile("other", Path(root)))

    def test_port_of_cli_exits_1_for_a_profile_with_no_screen(self) -> None:
        script = Path(watch.__file__)
        done = subprocess.run([sys.executable, "-I", str(script), "--port-of", "no-such-profile-x9"], capture_output=True, text=True, timeout=20)
        self.assertEqual((done.returncode, done.stdout), (1, ""))

    def test_prepare_clears_dead_watchers(self) -> None:
        with tempfile.TemporaryDirectory() as root:
            dead = Path(root) / "999999999"
            dead.mkdir()
            mine = watch.prepare(Path(root))
            self.assertFalse(dead.exists())
            self.assertEqual(mine.name, str(os.getpid()))
            self.assertEqual(os.stat(root).st_mode & 0o777, 0o700)


class StreamTests(unittest.IsolatedAsyncioTestCase):
    async def run_watcher(self, updates: list[bytes], mode: dict | None = None, frames: int = 2) -> tuple[list[dict], FakeVnc]:
        server = FakeVnc(updates)
        port = await server.start()
        events: list[dict] = []
        original = watch.emit
        watch.emit = lambda **e: events.append(e)
        out = Path(tempfile.mkdtemp())
        try:
            watcher = watch.Watcher("127.0.0.1", port, out, fps=30)
            if mode:
                watcher.command(json.dumps(mode))
            task = asyncio.ensure_future(watcher.run())
            for _ in range(200):
                if sum(e["type"] in ("frame", "png", "cells") for e in events) >= frames:
                    break
                await asyncio.sleep(0.01)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
        finally:
            watch.emit = original
            assert server.server is not None
            server.server.close()
        return events, server

    async def test_frames_and_never_any_input(self) -> None:
        events, server = await self.run_watcher([raw_update(0, 0, W, H, (1, 2, 3)), raw_update(0, 0, 1, 1, (9, 9, 9))])
        hello = next(e for e in events if e["type"] == "hello")
        self.assertEqual((hello["width"], hello["height"], hello["name"]), (W, H, "zivo:99"))
        frames = [e for e in events if e["type"] == "frame"]
        self.assertGreaterEqual(len(frames), 2)
        last = Path(frames[-1]["path"]).read_bytes()
        self.assertEqual(last[:3], bytes([9, 9, 9]))
        self.assertEqual(last[3:6], bytes([1, 2, 3]))
        self.assertEqual(server.shared, 1)
        self.assertTrue(set(server.client_messages) <= {0, 2, 3}, server.client_messages)

    async def test_png_mode(self) -> None:
        events, _ = await self.run_watcher([raw_update(0, 0, W, H, (200, 0, 0))], {"mode": "png", "width": 2, "height": 1}, frames=1)
        shot = next(e for e in events if e["type"] == "png")
        self.assertTrue(base64.b64decode(shot["data"]).startswith(b"\x89PNG"))
        self.assertEqual((shot["width"], shot["height"]), (2, 1))

    async def test_down_when_nothing_listens(self) -> None:
        events: list[dict] = []
        original = watch.emit
        watch.emit = lambda **e: events.append(e)
        try:
            watcher = watch.Watcher("127.0.0.1", 9, Path(tempfile.mkdtemp()), fps=10)
            task = asyncio.ensure_future(watcher.run())
            await asyncio.sleep(0.2)
            task.cancel()
        finally:
            watch.emit = original
        self.assertEqual(events[0]["type"], "down")


if __name__ == "__main__":
    unittest.main()
