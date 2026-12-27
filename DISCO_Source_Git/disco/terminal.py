"""What DISCO writes in the terminal: colours, the drawn name and the message of the interface."""

import os
import sys

from disco import __version__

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
        text = "\n".join(f"  {line}".rstrip() for line in lines)
        encoding = getattr(self.stream, "encoding", None) or "utf-8"
        try:
            print(text.encode(encoding, "replace").decode(encoding), file=self.stream, flush=True)
        except (OSError, ValueError):
            pass  # The window of the terminal is already closed.

    def welcome(self, url, keep=False, moved_from=None):
        self.say("", *self.title(), self.style(NAME, "2"), "")
        self.say(f"{'Open':<8}{self.style(url, '1;4')}")
        self.say(f"{'Stop':<8}" + ("press Ctrl+C here" if keep else "close the DISCO tab, or press Ctrl+C here"))
        if moved_from:
            self.say("", self.style(f"Port {moved_from} is busy, perhaps with another DISCO, so this one uses another.", "2"))
        self.say("")
