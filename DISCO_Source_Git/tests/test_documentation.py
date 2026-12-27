"""What is written twice must agree."""

import runpy
from pathlib import Path

import pytest

from disco import __version__

SOURCE = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(not (SOURCE.parent / "CITATION.cff").exists(), reason="outside the repository")


def read(path):
    return path.read_text(encoding="utf-8")


@pytest.mark.parametrize("name", ["README.md", "LICENSE.md", "THIRD_PARTY_NOTICES.md"])
def test_the_package_has_the_files_of_the_repository(name):
    assert read(SOURCE / name) == read(SOURCE.parent / name)


def test_the_version_is_the_same_everywhere():
    citation = read(SOURCE.parent / "CITATION.cff")
    assert f"version: {__version__}\n" in citation and f'version: "v{__version__}"' in citation
    assert f"## {__version__}\n" in read(SOURCE / "docs/content/docs/reference/changelog.mdx")


def test_every_option_and_function_is_documented():
    options = read(SOURCE / "docs/content/docs/cli/options.mdx")
    code = read(SOURCE / "disco/cli.py")
    names = [line.split('"')[1] for line in code.splitlines() if 'add_argument("--' in line]
    assert len(names) > 10 and [name for name in names if f"`{name}" not in options] == []
    page = runpy.run_path(str(SOURCE / "docs/scripts/python_reference.py"))["page"]()
    assert read(SOURCE / "docs/content/docs/reference/python.md") == page, "run npm run reference in docs/"
