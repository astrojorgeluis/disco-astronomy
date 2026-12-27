"""The page of PyPI: the README without its logo for dark mode.

PyPI is always white, but a browser in dark mode would still pick the white letters.
Everything else about the package is in pyproject.toml.
"""

import re
from pathlib import Path

from setuptools import setup

readme = (Path(__file__).parent / "README.md").read_text(encoding="utf-8")
setup(
    long_description=re.sub(r"[ \t]*<source [^>]*>\n", "", readme),
    long_description_content_type="text/markdown",
)
