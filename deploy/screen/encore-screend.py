#!/usr/bin/env python3
"""Encore screen helper: the only thing that touches the host for the touchscreen page.

Listens on a unix socket and understands exactly three kinds of one-line request:

    get                -> "ok <percent>"      current backlight, percent of the panel's range
    brightness <1-100> -> "ok <raw>"          set the backlight to that percent
    poweroff | reboot  -> "ok"                then `systemctl poweroff|reboot` a second later

Anything else is answered "err ...". There is no shell, and no value from a request is ever
used as a path or a command, so a client can only do these three things. Encore reaches it
through a bind-mounted directory; see deploy/screen/README.md and ADR-0037.
Python 3 standard library only.
"""
import argparse
import os
import re
import socketserver
import subprocess
import sys
import threading

BRIGHTNESS = re.compile(r"^brightness ([0-9]{1,3})$")


class Backlight:
    """The first backlight under /sys/class/backlight (override with --backlight-dir)."""

    def __init__(self, base):
        self.base = base
        self.dir = None

    def find(self):
        if self.dir and os.path.isdir(self.dir):
            return self.dir
        if os.path.isfile(os.path.join(self.base, "brightness")):  # --backlight-dir points at one device
            self.dir = self.base
            return self.dir
        try:
            names = sorted(os.listdir(self.base))
        except OSError:
            names = []
        for name in names:
            d = os.path.join(self.base, name)
            if os.path.isfile(os.path.join(d, "brightness")) and os.path.isfile(os.path.join(d, "max_brightness")):
                self.dir = d
                return d
        raise OSError("no backlight device found")

    def _read(self, name):
        with open(os.path.join(self.find(), name)) as f:
            return int(f.read().strip())

    def percent(self):
        return max(0, min(100, round(self._read("brightness") * 100 / self._read("max_brightness"))))

    def set_percent(self, pct):
        raw = max(1, round(self._read("max_brightness") * pct / 100))
        with open(os.path.join(self.find(), "brightness"), "w") as f:
            f.write(str(raw))
        return raw


def make_handler(backlight, dry_run):
    class Handler(socketserver.StreamRequestHandler):
        timeout = 5

        def handle(self):
            try:
                line = self.rfile.readline(64).decode("ascii", "strict").strip()
            except (UnicodeDecodeError, OSError):
                return self.reply("err bad request")
            try:
                self.reply(self.run(line))
            except Exception as exc:  # report, never crash the helper
                self.reply("err %s" % exc)

        def reply(self, text):
            try:
                self.wfile.write((text + "\n").encode("ascii", "replace"))
            except OSError:
                pass

        def run(self, line):
            if line == "get":
                return "ok %d" % backlight.percent()
            m = BRIGHTNESS.match(line)
            if m:
                pct = int(m.group(1))
                if not 1 <= pct <= 100:
                    return "err brightness must be 1-100"
                return "ok %d" % backlight.set_percent(pct)
            if line in ("poweroff", "reboot"):
                if not dry_run:
                    threading.Timer(1.0, lambda: subprocess.Popen(["systemctl", line])).start()
                return "ok"
            return "err not allowed"

    return Handler


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--socket", default="/run/encore-screen/helper.sock")
    ap.add_argument("--backlight-dir", default="/sys/class/backlight")
    ap.add_argument("--dry-run", action="store_true", help="never power off or reboot (for testing)")
    args = ap.parse_args()

    os.makedirs(os.path.dirname(args.socket), exist_ok=True)
    try:
        os.unlink(args.socket)
    except FileNotFoundError:
        pass
    old = os.umask(0o077)  # the socket is root-only: Encore's container runs as root
    try:
        server = Server(args.socket, make_handler(Backlight(args.backlight_dir), args.dry_run))
    finally:
        os.umask(old)
    print("encore-screend listening on %s" % args.socket, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        try:
            os.unlink(args.socket)
        except OSError:
            pass


if __name__ == "__main__":
    sys.exit(main())
