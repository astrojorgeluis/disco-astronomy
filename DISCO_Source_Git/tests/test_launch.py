"""The terminal and the page end together."""

import io
import socket
import subprocess
import sys
import time
import urllib.request

import pytest

from disco.server.launch import Terminal, port_is_free
from disco.server.presence import AFTER_GOODBYE, AFTER_SILENCE, Presence


def test_disco_waits_for_reloads_and_stops_without_a_goodbye():
    now = [0.0]
    pages = Presence(clock=lambda: now[0])
    now[0] = 1e6
    assert not pages.alone  # Nobody came yet.
    pages.arrive("a")
    pages.arrive("b")
    pages.leave("a", goodbye=True)
    pages.leave("a")
    now[0] += 2 * AFTER_SILENCE
    assert not pages.alone  # Another tab is open.
    pages.leave("b", goodbye=True)
    now[0] += AFTER_GOODBYE / 2
    pages.arrive("reloaded")
    now[0] += AFTER_GOODBYE
    assert not pages.alone
    pages.leave("reloaded")  # The connection failed, and the page opens it again.
    now[0] += 2.5
    assert not pages.closing and not pages.alone
    pages.arrive("reloaded")
    now[0] += 2 * AFTER_SILENCE
    assert not pages.closing and not pages.alone
    pages.leave("reloaded")  # Lost without a goodbye, as when a window is closed.
    now[0] += AFTER_SILENCE / 2
    assert pages.closing and not pages.alone
    now[0] += AFTER_SILENCE / 2
    assert pages.alone
    assert AFTER_SILENCE <= 15
    pages.arrive("c")
    pages.leave("c")
    pages.leave("c", goodbye=True)  # The goodbye may come last.
    now[0] += AFTER_GOODBYE
    assert pages.alone


def test_message_without_colour_or_drawn_letters():
    plain = io.TextIOWrapper(io.BytesIO(), encoding="cp1252")
    Terminal(plain).welcome("http://127.0.0.1:8001", moved_from=8000)
    plain.seek(0)
    text = plain.read()
    assert "DISCO 2" in text and "http://127.0.0.1:8001" in text and "\033" not in text and "Port 8000 is busy" in text


def test_closing_the_last_page_stops_the_program(tmp_path):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    program = subprocess.Popen(
        [sys.executable, "-m", "disco.main", "gui", "--no-browser", "--port", str(port)],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
    )  # fmt: skip
    root = f"http://127.0.0.1:{port}/api/presence"
    try:
        for _ in range(150):
            try:
                page = urllib.request.urlopen(f"{root}?page=one", timeout=5)
                break
            except OSError:
                time.sleep(0.2)
        assert b"retry" in page.readline() and not port_is_free(port)
        urllib.request.urlopen(urllib.request.Request(f"{root}/leave?page=one", method="POST"), timeout=5)
        page.close()
        out, _ = program.communicate(timeout=AFTER_GOODBYE + 15)
    except BaseException:
        program.kill()
        raise
    assert program.returncode == 0 and "tab was closed. Stopping" in out and "DISCO has stopped" in out, out


@pytest.mark.skipif(sys.platform == "win32", reason="Ctrl+C cannot be sent to one program on Windows")
def test_ctrl_c_tells_the_page(tmp_path):
    import signal

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    program = subprocess.Popen([sys.executable, "-m", "disco.main", "gui", "--no-browser", "--port", str(port)],
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8")  # fmt: skip
    try:
        for _ in range(150):
            try:
                page = urllib.request.urlopen(f"http://127.0.0.1:{port}/api/presence?page=one", timeout=10)
                break
            except OSError:
                time.sleep(0.2)
        page.readline()
        program.send_signal(signal.SIGINT)
        assert b"event: stop" in page.read()
        out, _ = program.communicate(timeout=10)
    except BaseException:
        program.kill()
        raise
    assert program.returncode == 0 and "DISCO has stopped" in out and "Traceback" not in out, out
