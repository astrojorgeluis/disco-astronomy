"""``disco-start gui``: the message in the terminal, the browser and the end of the server."""

from __future__ import annotations

import argparse
import os
import signal
import socket
import sys
import threading
import time
import webbrowser

import uvicorn

from disco import __version__
from disco.server.presence import presence
from disco.server.session import store

NAME = "Deprojection Image Software for Circumstellar Objects"
LETTERS = ("╔╦╗ ╦ ╔═╗ ╔═╗ ╔═╗", " ║║ ║ ╚═╗ ║   ║ ║", "═╩╝ ╩ ╚═╝ ╚═╝ ╚═╝")
ORANGE, MAGENTA, VIOLET = (255, 154, 31), (224, 54, 154), (139, 79, 240)


def _between(a, b, share):
    return tuple(round(x + (y - x) * share) for x, y in zip(a, b))


class Terminal:
    """Plain text where colour or the drawn letters are not possible."""

    def __init__(self, stream=None, env=None):
        self.stream = stream or sys.stdout
        env = os.environ if env is None else env
        self.colour = bool(getattr(self.stream, "isatty", lambda: False)()) and "NO_COLOR" not in env
        if self.colour and os.name == "nt":
            os.system("")  # Turns on the colours of the Windows console.
        try:
            "".join(LETTERS).encode(getattr(self.stream, "encoding", None) or "ascii")
            self.drawn = True
        except UnicodeEncodeError:
            self.drawn = False

    def style(self, text, code):
        return f"\033[{code}m{text}\033[0m" if self.colour else text

    def title(self):
        if not self.drawn:
            return [f"DISCO {__version__}"]
        lines = []
        for line in LETTERS:
            out = ""
            for i, letter in enumerate(line):
                share = 2 * i / (len(LETTERS[0]) - 1)
                r, g, b = _between(ORANGE, MAGENTA, share) if share < 1 else _between(MAGENTA, VIOLET, share - 1)
                out += self.style(letter, f"1;38;2;{r};{g};{b}")
            lines.append(out if self.colour else line)
        lines[-1] += "   " + self.style(__version__, "2")
        return lines

    def say(self, *lines):
        try:
            print(*(f"  {line}".rstrip() for line in lines), sep="\n", file=self.stream, flush=True)
        except (OSError, ValueError):
            pass  # The window of the terminal is already closed.

    def welcome(self, url, keep=False, moved_from=None):
        self.say("", *self.title(), self.style(NAME, "2"), "")
        self.say(f"{'Open':<8}{self.style(url, '1;4')}")
        self.say(f"{'Stop':<8}" + ("press Ctrl+C here" if keep else "close the DISCO tab, or press Ctrl+C here"))
        if moved_from:
            self.say("", self.style(f"Port {moved_from} is busy, perhaps with another DISCO, so this one uses another.", "2"))
        self.say("")


def port_is_free(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if os.name != "nt":  # On Windows this would share a busy port.
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def get_free_port(start: int = 8000) -> int:
    for port in range(start, start + 200):
        if port_is_free(port):
            return port
    raise RuntimeError("No free port found")


class Server(uvicorn.Server):
    """Tells the open pages first, so that they do not hold the server back."""

    def handle_exit(self, sig, frame):
        presence.stopping = True
        super().handle_exit(sig, frame)

    async def shutdown(self, sockets=None):
        self.had_work = bool(store.images)
        await super().shutdown(sockets)


def watch(server, url, browser, keep, terminal):
    """Open the browser when the server answers, and stop it when no page is left."""
    while not server.started:
        if server.should_exit:
            return
        time.sleep(0.05)
    if browser:
        webbrowser.open(url)
    told = False
    while not keep and not server.should_exit:
        if presence.closing != told:
            told = presence.closing
            terminal.say("The DISCO tab was closed. Stopping..." if told else "The DISCO tab is open again.")
        if presence.alone:
            server.closed_by_page = True
            server.should_exit = True
        time.sleep(0.25)


def options(argv=None):
    parser = argparse.ArgumentParser(prog="disco-start gui", description="Open the interface of DISCO in the browser.")
    parser.add_argument("--port", type=int, help="Port to use. By default, the first free one from 8000")
    parser.add_argument("--no-browser", action="store_true", help="Do not open the browser")
    parser.add_argument("--keep-running", action="store_true", help="Do not stop when the last DISCO tab is closed")
    return parser.parse_args(argv)


def start_server(argv=None):
    from disco.server.app import app

    chosen = options(argv)
    terminal = Terminal()
    if chosen.port and not port_is_free(chosen.port):
        raise SystemExit(f"Port {chosen.port} is busy. Choose another with --port, or leave it out.")
    port = chosen.port or get_free_port()
    url = f"http://127.0.0.1:{port}"
    terminal.welcome(url, chosen.keep_running, 8000 if port != 8000 and not chosen.port else None)

    presence.reset()
    server = Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", timeout_graceful_shutdown=3))
    server.closed_by_page = server.had_work = False
    args = (server, url, not chosen.no_browser, chosen.keep_running, terminal)
    threading.Thread(target=watch, args=args, daemon=True).start()
    # Closing the window of the terminal must also tell the pages.
    hangup = getattr(signal, "SIGHUP", None)
    if hangup and signal.getsignal(hangup) != signal.SIG_IGN:
        signal.signal(hangup, server.handle_exit)
    try:
        server.run()
    except KeyboardInterrupt:
        pass
    terminal.say("", "DISCO has stopped, because its tab was closed in the browser." if server.closed_by_page else "DISCO has stopped.")
    if server.had_work:
        terminal.say(terminal.style("Your work is kept. Next time: File > Reopen Last Session.", "2"))
    terminal.say("")
