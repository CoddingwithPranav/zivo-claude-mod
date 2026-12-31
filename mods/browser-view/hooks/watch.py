"""browser-view's eyes: a view-only VNC client that turns Zivo Browser's screen into frames for the pane.

Started by the mod with `python3 -I watch.py`, one per Claude Code session. Standard library only.

It connects to the x11vnc that Zivo runs beside its Firefox (127.0.0.1:5900 for the profile in use),
asks for screen updates and never sends a key or a pointer event: the person cannot click through it,
by construction. Each frame is written as raw RGB to a file in a private folder under /dev/shm and
named on stdout, so the terminal reads the pixels itself and nothing heavy crosses the mod.

stdout, one JSON object a line:
  {"type": "hello", "width", "height", "name", "port"}       connected to a screen
  {"type": "frame", "path", "width", "height", "gen", "blank"} a new raw RGB frame (file source)
  {"type": "png", "data", "width", "height", "gen", "blank"}   a scaled PNG, base64 (png mode: tmux)
  {"type": "cells", "data", "cols", "rows", "gen", "blank"}    half-block Raster cells (cells mode)
  {"type": "down", "reason", "port"}                           no screen to read; retrying
  {"type": "error", "reason"}                                  a command it could not follow

`watch.py --port-of NAME` prints the VNC port of that profile's screen instead, for /browser control.

stdin, one JSON object a line (all optional):
  {"mode": "file" | "png" | "cells", "width": px, "height": px, "cols": n, "rows": n}
  {"fps": n}
  {"profile": "name"}      follow the screen of that profile (found from its Firefox's DISPLAY)
  {"mark": {"x": px, "y": px}}  draw the "Claude clicked here" ring for 1.5 s
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import contextlib
import json
import math
import os
import shutil
import signal
import struct
import sys
import time
import zlib
from pathlib import Path

RING = 8  # frame files kept: the terminal reads one a moment after it is named
MARK_SECONDS = 1.5
MARK_COLOR = (217, 119, 87)  # Claude orange
MAIN_DISPLAY = 99  # zivo_browser.display: the main screen is :99 with VNC on 5900, side screens follow
MAIN_PORT = 5900
ENC_RAW, ENC_COPYRECT, ENC_DESKTOP_SIZE = 0, 1, -223


def emit(**event: object) -> None:
    sys.stdout.write(json.dumps(event, separators=(",", ":")) + "\n")
    sys.stdout.flush()


# -- pixels ---------------------------------------------------------------------------


class Screen:
    """The remote framebuffer as RGB bytes, 3 a pixel, row-major."""

    def __init__(self, width: int, height: int) -> None:
        self.resize(width, height)

    def resize(self, width: int, height: int) -> None:
        self.width, self.height = width, height
        self.pixels = bytearray(width * height * 3)

    def put_raw(self, x: int, y: int, w: int, h: int, rgbx: bytes) -> None:
        """Copy a Raw rectangle in (4 bytes a pixel, R G B X as our pixel format asks)."""
        rgb = bytearray(rgbx)
        del rgb[3::4]
        stride, row = self.width * 3, w * 3
        x, w, h = self._clip(x, y, w, h)
        if w <= 0 or h <= 0:
            return
        for r in range(h):
            start = (y + r) * stride + x * 3
            self.pixels[start : start + w * 3] = rgb[r * row : r * row + w * 3]

    def copy_rect(self, sx: int, sy: int, x: int, y: int, w: int, h: int) -> None:
        stride = self.width * 3
        rows = [bytes(self.pixels[(sy + r) * stride + sx * 3 : (sy + r) * stride + (sx + w) * 3]) for r in range(h)]
        for r, data in enumerate(rows):
            if y + r < self.height:
                start = (y + r) * stride + x * 3
                self.pixels[start : start + len(data)] = data

    def _clip(self, x: int, y: int, w: int, h: int) -> tuple[int, int, int]:
        return x, min(w, self.width - x), min(h, self.height - y)

    def is_blank(self) -> bool:
        """True when the screen is one colour (no Firefox window on it: asleep, or not opened yet)."""
        px = self.pixels
        if not px:
            return True
        first = px[0:3]
        step = max(3, (len(px) // 3 // 257) * 3)
        return all(px[i : i + 3] == first for i in range(0, len(px) - 2, step))


def with_mark(screen: Screen, mark: tuple[float, float] | None) -> bytearray:
    """The frame to show: the screen, plus the ring where Claude last clicked."""
    if mark is None:
        return screen.pixels
    out = bytearray(screen.pixels)
    cx, cy = mark
    width, height = screen.width, screen.height
    color = bytes(MARK_COLOR)
    for radius in (16, 17, 18, 19):
        steps = int(radius * 7)
        for i in range(steps):
            angle = 2 * math.pi * i / steps
            px = int(cx + radius * math.cos(angle))
            py = int(cy + radius * math.sin(angle))
            if 0 <= px < width and 0 <= py < height:
                at = (py * width + px) * 3
                out[at : at + 3] = color
    for dx in range(-3, 4):  # a dot in the middle
        for dy in range(-3, 4):
            px, py = int(cx) + dx, int(cy) + dy
            if 0 <= px < width and 0 <= py < height and dx * dx + dy * dy <= 9:
                at = (py * width + px) * 3
                out[at : at + 3] = color
    return out


def scaled(pixels: bytes | bytearray, width: int, height: int, to_w: int, to_h: int) -> bytes:
    """Nearest-neighbour scale of RGB pixels to to_w x to_h."""
    to_w, to_h = max(1, to_w), max(1, to_h)
    cols = [min(width - 1, (c * width) // to_w) * 3 for c in range(to_w)]
    out = bytearray(to_w * to_h * 3)
    stride = width * 3
    at = 0
    for r in range(to_h):
        base = min(height - 1, (r * height) // to_h) * stride
        row = pixels[base : base + stride]
        for c in cols:
            out[at : at + 3] = row[c : c + 3]
            at += 3
    return bytes(out)


def png(rgb: bytes, width: int, height: int) -> bytes:
    raw = b"".join(b"\x00" + rgb[r * width * 3 : (r + 1) * width * 3] for r in range(height))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw, 1)) + chunk(b"IEND", b"")


def cells(rgb: bytes, width: int, height: int, cols: int, rows: int) -> bytes:
    """Raster cells: one '▀' a cell, its foreground the upper pixel and its background the lower."""
    small = scaled(rgb, width, height, cols, rows * 2)
    words = []
    for r in range(rows):
        top, bottom = (2 * r) * cols * 3, (2 * r + 1) * cols * 3
        for c in range(cols):
            t = small[top + c * 3 : top + c * 3 + 3]
            b = small[bottom + c * 3 : bottom + c * 3 + 3]
            words.append(struct.pack("<III", 0x2580, (t[0] << 16) | (t[1] << 8) | t[2], (b[0] << 16) | (b[1] << 8) | b[2]))
    return b"".join(words)


# -- which screen -----------------------------------------------------------------------


def port_of_profile(profile: str, proc: Path = Path("/proc")) -> int | None:
    """The VNC port of the screen a profile's Firefox draws on, read from that process's DISPLAY."""
    needle = f"/profiles/{profile}".encode()
    for entry in proc.iterdir():
        if not entry.name.isdigit():
            continue
        try:
            cmdline = (entry / "cmdline").read_bytes()
            if b"firefox" not in cmdline or needle not in cmdline:
                continue
            environ = (entry / "environ").read_bytes().split(b"\0")
        except OSError:
            continue
        for item in environ:
            if item.startswith(b"DISPLAY=:"):
                with contextlib.suppress(ValueError):
                    number = int(item[9:].split(b".")[0])
                    return MAIN_PORT + number - MAIN_DISPLAY
    return None


# -- the VNC (RFB) client -------------------------------------------------------------------


class ViewOnlyClient:
    """RFB 3.3 to 3.8, security None, Raw + CopyRect + DesktopSize. Sends no input events at all."""

    def __init__(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        self.reader, self.writer = reader, writer
        self.screen = Screen(1, 1)
        self.name = ""

    async def handshake(self) -> None:
        version = await self.reader.readexactly(12)
        if not version.startswith(b"RFB "):
            raise ConnectionError("not a VNC server")
        minor = min(int(version[8:11]), 8) if version[4:7] == b"003" else 8
        minor = 8 if minor >= 8 else 7 if minor == 7 else 3
        self.writer.write(b"RFB 003.%03d\n" % minor)
        await self.writer.drain()
        if minor == 3:
            (kind,) = struct.unpack(">I", await self.reader.readexactly(4))
            if kind == 0:
                raise ConnectionError(await self._reason())
            if kind != 1:
                raise ConnectionError("the screen asks for a VNC password; Zivo's has none")
        else:
            (count,) = await self.reader.readexactly(1)
            if count == 0:
                raise ConnectionError(await self._reason())
            kinds = await self.reader.readexactly(count)
            if 1 not in kinds:
                raise ConnectionError("the screen asks for a VNC password; Zivo's has none")
            self.writer.write(b"\x01")
            await self.writer.drain()
            if minor == 8:
                (result,) = struct.unpack(">I", await self.reader.readexactly(4))
                if result != 0:
                    raise ConnectionError(await self._reason())
        self.writer.write(b"\x01")  # ClientInit: shared, so Zivo's own live view stays connected
        await self.writer.drain()
        width, height = struct.unpack(">HH", await self.reader.readexactly(4))
        await self.reader.readexactly(16)  # the server's pixel format: ours is set next
        (length,) = struct.unpack(">I", await self.reader.readexactly(4))
        self.name = (await self.reader.readexactly(length)).decode("utf-8", "replace")
        self.screen.resize(width, height)
        # SetPixelFormat: 32 bpp, depth 24, little-endian, true colour, R at bit 0, G at 8, B at 16 -> bytes R G B X
        self.writer.write(struct.pack(">BxxxBBBBHHHBBBxxx", 0, 32, 24, 0, 1, 255, 255, 255, 0, 8, 16))
        encodings = [ENC_COPYRECT, ENC_RAW, ENC_DESKTOP_SIZE]
        self.writer.write(struct.pack(">BxH", 2, len(encodings)) + b"".join(struct.pack(">i", e) for e in encodings))
        await self.writer.drain()

    async def _reason(self) -> str:
        (length,) = struct.unpack(">I", await self.reader.readexactly(4))
        return (await self.reader.readexactly(length)).decode("utf-8", "replace")

    async def request(self, incremental: bool) -> None:
        self.writer.write(struct.pack(">BBHHHH", 3, int(incremental), 0, 0, self.screen.width, self.screen.height))
        await self.writer.drain()

    async def next_update(self) -> bool:
        """Read server messages until one framebuffer update is applied. True if the screen changed size."""
        while True:
            (kind,) = await self.reader.readexactly(1)
            if kind == 0:
                return await self._update()
            if kind == 1:  # SetColourMapEntries: not used in true colour
                await self.reader.readexactly(1)
                _, count = struct.unpack(">HH", await self.reader.readexactly(4))
                await self.reader.readexactly(count * 6)
            elif kind == 2:  # Bell
                continue
            elif kind == 3:  # ServerCutText: the clipboard, never kept
                await self.reader.readexactly(3)
                (length,) = struct.unpack(">I", await self.reader.readexactly(4))
                await self.reader.readexactly(length)
            else:
                raise ConnectionError(f"unexpected VNC message {kind}")

    async def _update(self) -> bool:
        await self.reader.readexactly(1)
        (count,) = struct.unpack(">H", await self.reader.readexactly(2))
        resized = False
        for _ in range(count):
            x, y, w, h, encoding = struct.unpack(">HHHHi", await self.reader.readexactly(12))
            if encoding == ENC_RAW:
                self.screen.put_raw(x, y, w, h, await self.reader.readexactly(w * h * 4))
            elif encoding == ENC_COPYRECT:
                sx, sy = struct.unpack(">HH", await self.reader.readexactly(4))
                self.screen.copy_rect(sx, sy, x, y, w, h)
            elif encoding == ENC_DESKTOP_SIZE:
                self.screen.resize(w, h)
                resized = True
            else:
                raise ConnectionError(f"unexpected VNC encoding {encoding}")
        return resized

    def close(self) -> None:
        self.writer.close()


# -- the watcher ----------------------------------------------------------------------------


class Watcher:
    def __init__(self, host: str, port: int, out: Path, fps: float) -> None:
        self.host, self.port, self.out = host, port, out
        self.fps = fps
        self.mode = "file"
        self.size = (0, 0)  # png: the picture's pixels; cells: (cols, rows)
        self.mark: tuple[float, float, float] | None = None  # x, y, until
        self.gen = 0
        self.client: ViewOnlyClient | None = None
        self.retarget = asyncio.Event()
        self.force = False

    # commands from the mod

    def command(self, line: str) -> None:
        try:
            cmd = json.loads(line)
        except ValueError:
            emit(type="error", reason="not JSON")
            return
        if "fps" in cmd:
            self.fps = max(1.0, min(30.0, float(cmd["fps"])))
        if "mode" in cmd:
            self.mode = cmd["mode"] if cmd["mode"] in ("file", "png", "cells") else "file"
            if self.mode == "png":
                self.size = (int(cmd.get("width", 640)), int(cmd.get("height", 400)))
            elif self.mode == "cells":
                self.size = (int(cmd.get("cols", 60)), int(cmd.get("rows", 20)))
            self.force = True  # resend the current picture in the new form
        if "mark" in cmd:
            mark = cmd["mark"]
            self.mark = (float(mark["x"]), float(mark["y"]), time.monotonic() + MARK_SECONDS)
        if "profile" in cmd:
            port = port_of_profile(str(cmd["profile"])) or MAIN_PORT
            if port != self.port:
                self.port = port
                self.retarget.set()

    async def read_commands(self) -> None:
        loop = asyncio.get_running_loop()
        reader = asyncio.StreamReader()
        await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin)
        while line := await reader.readline():
            if line.strip():
                self.command(line.decode())
        os.kill(os.getpid(), signal.SIGTERM)  # the mod closed our input: it is done with us

    # frames out

    def write(self, screen: Screen) -> None:
        mark = None
        if self.mark is not None:
            x, y, until = self.mark
            if time.monotonic() < until:
                mark = (x, y)
            else:
                self.mark = None
        pixels = with_mark(screen, mark)
        blank = screen.is_blank()
        self.gen += 1
        if self.mode == "png":
            w, h = self.size
            data = png(scaled(pixels, screen.width, screen.height, w, h), w, h)
            emit(type="png", data=base64.b64encode(data).decode(), width=w, height=h, gen=self.gen, blank=blank)
            return
        if self.mode == "cells":
            cols, rows = self.size
            data = cells(bytes(pixels), screen.width, screen.height, cols, rows)
            emit(type="cells", data=base64.b64encode(data).decode(), cols=cols, rows=rows, gen=self.gen, blank=blank)
            return
        path = self.out / f"f-{self.gen % RING}.rgb"
        temp = self.out / f".f-{self.gen % RING}.tmp"
        temp.write_bytes(pixels)
        os.replace(temp, path)  # never a half-written frame under the name the terminal reads
        emit(type="frame", path=str(path), width=screen.width, height=screen.height, gen=self.gen, blank=blank)

    # the loop

    async def run(self) -> None:
        delay = 1.0
        while True:
            self.retarget.clear()
            try:
                reader, writer = await asyncio.wait_for(asyncio.open_connection(self.host, self.port), 3)
            except (OSError, TimeoutError) as exc:
                emit(type="down", reason=f"no screen on {self.host}:{self.port} ({exc.__class__.__name__})", port=self.port)
                await self._sleep_or_retarget(delay)
                delay = min(delay * 2, 5.0)
                continue
            client = self.client = ViewOnlyClient(reader, writer)
            try:
                await asyncio.wait_for(client.handshake(), 5)
                emit(type="hello", width=client.screen.width, height=client.screen.height, name=client.name, port=self.port)
                delay = 1.0
                await self._stream(client)
            except (OSError, ConnectionError, asyncio.IncompleteReadError, TimeoutError, struct.error) as exc:
                emit(type="down", reason=f"the screen closed ({exc.__class__.__name__}: {exc})", port=self.port)
                await self._sleep_or_retarget(delay)
            finally:
                client.close()
                self.client = None

    async def _sleep_or_retarget(self, seconds: float) -> None:
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(self.retarget.wait(), seconds)

    async def _stream(self, client: ViewOnlyClient) -> None:
        """Apply updates as they come; show at most `fps` a second; ask for more only once one is shown.

        A read in progress is never cancelled (that would cut the stream mid-message) but at teardown.
        """
        await client.request(incremental=False)
        pending: asyncio.Future[bool] | None = asyncio.ensure_future(client.next_update())
        dirty, last = False, 0.0
        try:
            while not self.retarget.is_set():
                wanted = dirty or self.mark is not None or self.force
                wait = max(0.0, last + 1 / self.fps - time.monotonic()) if wanted else 1.0
                if pending is not None:
                    await asyncio.wait({pending}, timeout=wait)
                    if pending.done():
                        pending.result()  # raises if the connection broke
                        pending, dirty = None, True
                else:
                    await asyncio.sleep(wait)
                if (dirty or self.mark is not None or self.force) and time.monotonic() - last >= 1 / self.fps:
                    self.write(client.screen)
                    dirty, self.force, last = False, False, time.monotonic()
                    if pending is None:
                        await client.request(incremental=True)
                        pending = asyncio.ensure_future(client.next_update())
        finally:
            if pending is not None:
                pending.cancel()


def prepare(base: Path) -> Path:
    """This watcher's private folder of frames, and the leftovers of watchers that died, cleared."""
    base.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(base, 0o700)
    for old in base.iterdir():
        if old.is_dir() and old.name.isdigit() and not Path(f"/proc/{old.name}").exists():
            shutil.rmtree(old, ignore_errors=True)
    mine = base / str(os.getpid())
    mine.mkdir(mode=0o700, exist_ok=True)
    return mine


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=MAIN_PORT)
    parser.add_argument("--fps", type=float, default=10)
    parser.add_argument("--dir", default=f"/dev/shm/zivo-watch-{os.getuid()}")
    parser.add_argument("--port-of", metavar="PROFILE", help="print the VNC port of PROFILE's screen and exit (1: none open)")
    args = parser.parse_args()
    if args.port_of is not None:
        port = port_of_profile(args.port_of)
        if port is None:
            sys.exit(1)
        print(port)
        return
    out = prepare(Path(args.dir))
    watcher = Watcher(args.host, args.port, out, args.fps)

    async def run() -> None:
        loop = asyncio.get_running_loop()
        stop = asyncio.Event()
        for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            loop.add_signal_handler(sig, stop.set)
        tasks = [asyncio.ensure_future(watcher.run()), asyncio.ensure_future(watcher.read_commands())]
        await stop.wait()
        for task in tasks:
            task.cancel()

    try:
        asyncio.run(run())
    finally:
        shutil.rmtree(out, ignore_errors=True)


if __name__ == "__main__":
    main()
