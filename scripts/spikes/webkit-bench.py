"""Open the 3D benchmark page in WebKitGTK, the webview Tauri uses on Linux: webkit-bench.py LABEL URL (run with SPIKE=LABEL)."""

import contextlib
import json
import os
import sys
import time

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
import pathlib

from gi.repository import GLib, Gtk, WebKit2

label, url = sys.argv[1:3]
t0 = time.time()
w = Gtk.Window(title="Linux 3D test")
w.set_default_size(1280, 800)
v = WebKit2.WebView()
w.add(v)
w.show_all()
v.get_settings().set_enable_write_console_messages_to_stdout(True)


def mem():
    out = {}
    for p in filter(str.isdigit, os.listdir("/proc")):
        with contextlib.suppress(OSError):
            s = pathlib.Path(f"/proc/{p}/status").read_text()
            if f"PPid:\t{os.getpid()}\n" in s or "WebKit" in s.split("\n")[0]:
                n = s.split("\n")[0][6:]
                r = [l for l in s.split("\n") if l.startswith("VmRSS")]
                if (
                    r
                    and pathlib.Path(f"/proc/{p}/environ")
                    .read_text()
                    .find("SPIKE=" + label)
                    >= 0
                ):
                    out[n] = out.get(n, 0) + int(r[0].split()[1]) // 1024
    return out


def title(*_):
    t = v.get_title() or ""
    if t.startswith("RESULT"):
        print(label, json.dumps({**json.loads(t[7:]), "memMB": mem()}))
        sys.stdout.flush()
        Gtk.main_quit()


v.connect("notify::title", title)
v.connect(
    "web-process-terminated",
    lambda *_: (print(label, "WEB PROCESS CRASHED"), Gtk.main_quit()),
)
GLib.timeout_add_seconds(
    35, lambda: (print(label, "TIMEOUT title=", v.get_title()), Gtk.main_quit())
)
v.load_uri(url)
Gtk.main()
