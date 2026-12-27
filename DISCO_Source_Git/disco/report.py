"""The messages of the command line: progress, one block of results per disk and the final table."""

import argparse
import os
import shutil
import sys
import textwrap
import threading
import time

import numpy as np

from disco.terminal import Terminal

LABEL = 17
FRAMES = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"


def plus_minus(value, error, digits=".4g"):
    """Value and error with the same decimals, and two figures in an error below ten."""
    if value is None or not np.isfinite(value):
        return ""
    if error is None or not np.isfinite(error) or error <= 0:
        return format(value, digits)
    decimals = max(0, 1 - int(np.floor(np.log10(error))))
    return f"{value:.{decimals}f} ± {error:.{decimals}f}"


def two_figures(value):
    return f"{value:.2g}" if value < 10 else f"{value:.0f}"


def duration(seconds):
    if seconds < 60:
        return f"{seconds:.0f} s"
    minutes, seconds = divmod(round(seconds), 60)
    return f"{minutes // 60} h {minutes % 60} min" if minutes >= 60 else f"{minutes} min {seconds} s"


class Report(Terminal):
    """In a file or a pipe it writes plain lines: no colour, no progress and no wrapping."""

    def __init__(self, stream=None, env=None):
        super().__init__(stream, env)
        self.live = self.colour or (os.name != "nt" and bool(getattr(self.stream, "isatty", lambda: False)()))
        self.width = max(60, min(shutil.get_terminal_size((88, 24)).columns - 2, 100)) if self.live else None
        self.rule = "─" if self.drawn else "-"
        self.results = []
        self.failed = self.empty = 0
        self.position = ""
        self._lock = threading.Lock()
        self._task = None

    # -- Progress: one line that is replaced, only in a real terminal --

    def working(self, task):
        """Name what is being done until the next task or ``rest``."""
        if not self.live:
            return
        with self._lock:
            idle, self._task = self._task is None, (task, time.monotonic())
        if idle:
            threading.Thread(target=self._turn, daemon=True).start()

    def _turn(self):
        turn = 0
        while True:
            with self._lock:
                if self._task is None:
                    return
                task, since = self._task
                elapsed = time.monotonic() - since
                mark = FRAMES[turn % len(FRAMES)] if self.drawn else "|/-\\"[turn % 4]
                line = f"{mark} {task}" + (f"  {duration(elapsed)}" if elapsed >= 2 else "")
                self._write(f"\r\033[K  {self.style(line[: self.width - 2], '2')}")
            turn += 1
            time.sleep(0.1)

    def rest(self):
        with self._lock:
            if self._task is not None:
                self._task = None
                self._write("\r\033[K")

    def _write(self, text):
        try:
            self.stream.write(text)
            self.stream.flush()
        except (OSError, ValueError):
            pass  # The window of the terminal is already closed.

    def say(self, *lines):
        with self._lock:
            if self._task is not None:
                self._write("\r\033[K")
            super().say(*lines)

    # -- Blocks --

    def _wrapped(self, text, indent):
        if not self.width:
            return [text]
        return textwrap.wrap(text, self.width - indent, break_long_words=False, break_on_hyphens=False) or [""]

    def heading(self, title, note=""):
        self.say("", self.style(title, "1;35") + (f"   {self.style(note, '2')}" if note else ""),
                 self.style(self.rule * (self.width or 60), "2"))  # fmt: skip

    def row(self, label, *values, note=""):
        """A labelled result. More values go below the first; the note explains them."""
        lines = [part for value in values for part in self._wrapped(value, LABEL)]
        notes = [self.style(part, "2") for part in self._wrapped(note, LABEL)] if note else []
        if notes and len(values) == 1 and len(notes) == 1 and len(lines) == 1 and (
            not self.width or LABEL + len(values[0]) + 3 + len(note) <= self.width
        ):
            lines, notes = [f"{lines[0]}   {notes[0]}"], []
        for i, line in enumerate([*lines, *notes]):
            self.say(self.style(f"{'' if i else label:<{LABEL}}", "36") + line)

    def per_image(self, label, results, named):
        """``(image, value, note)`` of each image, in columns when there are several."""
        if not named:
            for _, value, note in results:
                self.row(label, value, note=note)
            return
        name = max((len(r[0]) for r in results), default=0)
        width = max((len(r[1]) for r in results), default=0)
        for i, (image, value, note) in enumerate(results):
            text = f"{image:<{name}}   {value:<{width}}"
            fits = not self.width or LABEL + len(text) + 3 + len(note) <= self.width
            self.row("" if i else label, text, note=note if fits else "")

    def _marked(self, word, code, text):
        first, *rest = self._wrapped(text, len(word) + 2)
        self.say(f"{self.style(word + ':', code)} {first}", *(" " * (len(word) + 2) + line for line in rest))

    def warning(self, text):
        self._marked("Warning", "1;33", text)

    def error(self, text):
        self._marked("Error", "1;31", text)

    def note(self, text):
        self._marked("Note", "1;34", text)

    def table(self, columns, rows):
        """Columns that are empty in every row are left out, then the last ones that do not fit."""
        used = [i for i in range(len(columns)) if any(row[i] for row in rows)]
        widths = {i: max(len(columns[i]), *(len(row[i]) for row in rows)) for i in used}
        if self.width and used:
            widths[used[0]] = min(widths[used[0]], 30)
            while len(used) > 2 and sum(widths[i] + 3 for i in used) - 3 > self.width:
                used.pop()

        def cell(text, i):
            if len(text) > widths[i]:
                text = text[: widths[i] - 3] + "..."
            return f"{text:<{widths[i]}}"

        self.say(self.style("   ".join(cell(columns[i], i) for i in used), "36"))
        self.say(*("   ".join(cell(row[i], i) for i in used) for row in rows))


class HelpfulParser(argparse.ArgumentParser):
    """Help in three columns: the option, what it means and its value by default."""

    OPTION, MEANING = 22, 44

    def _lines(self, terminal):
        def paint(text):
            for line in text.strip("\n").split("\n"):
                left, _, right = line.partition("\t")
                if line.startswith("# "):
                    yield terminal.style(line[2:], "1;35")
                elif right:
                    yield f"  {terminal.style(f'{left:<31}', '36')} {right}"
                else:
                    yield f"  {line}" if line.startswith("disco-start") else line

        yield ""
        yield from terminal.title()
        yield ""
        yield from paint(self.description)
        for group in self._action_groups:
            actions = [a for a in group._group_actions if a.help != argparse.SUPPRESS]
            if not actions:
                continue
            yield ""
            first = "Default" if any("\t" in a.help for a in actions) else ""
            yield terminal.style(f"{group.title:<{self.OPTION + self.MEANING + 3}}", "1;35") + terminal.style(first, "2")
            for action in actions:
                option = ", ".join(action.option_strings) + (f" {action.metavar}" if action.metavar else "")
                for i, line in enumerate(action.help.split("\n")):
                    meaning, _, default = line.partition("\t")
                    left = terminal.style(f"{'' if i else option:<{self.OPTION}}", "36")
                    yield f"  {left} {meaning:<{self.MEANING}}{terminal.style(default, '2')}"
        yield ""
        yield from paint(self.epilog)
        yield ""

    def print_help(self, file=None):
        terminal = Terminal(file or sys.stdout)
        terminal.say(*self._lines(terminal))

    def error(self, message):
        report = Report(sys.stderr)
        report.error(message)
        report.say("See disco-start --help")
        sys.exit(2)
