"""Write the page of Python functions from the docstrings, without importing DISCO.

Run it with ``npm run reference``; the build does it too.
"""

import ast
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1]
CORE = DOCS.parent / "disco" / "core"
MODULES = ["disk_measure", "science", "gaussians", "profiles", "dust", "fits_io", "geometry", "units", "beams", "regions", "optimization", "cnn_inference"]  # fmt: skip
HEAD = """---
title: Python functions
description: The functions of disco.core, for use in your own scripts.
---

The science of DISCO can be used from Python. This measures and deprojects a disk:

```python
from disco.core.cnn_inference import load_model
from disco.core.disk_measure import measure_disk
from disco.core.fits_io import open_continuum
from disco.core.profiles import run_measured_analysis

image = open_continuum("disk.fits")
disk = measure_disk(image["data"], image["header"], load_model())
print(disk["incl"], disk["incl_err"], disk["pa"], disk["r90"])

result = run_measured_analysis(
    image["data"], image["header"],
    cx=disk["cx"], cy=disk["cy"], incl=disk["incl"], pa=disk["pa"], rout=disk["rout"],
)
print(result["profile"].keys())
```

Only the documented functions are listed. They may change between versions.
"""


def entry(node):
    text = ast.get_docstring(node)
    if not text or node.name.startswith("_"):
        return ""
    head = node.name if isinstance(node, ast.ClassDef) else f"{node.name}({ast.unparse(node.args)})"
    return f"\n### `{node.name}`\n\n```python\n{head}\n```\n\n" + text.replace("``", "`") + "\n"


def page():
    parts = [HEAD]
    for name in MODULES:
        tree = ast.parse((CORE / f"{name}.py").read_text(encoding="utf-8"))
        body = "".join(entry(n) for n in tree.body if isinstance(n, (ast.FunctionDef, ast.ClassDef)))
        if body:
            about = (ast.get_docstring(tree) or "").replace("``", "`")
            parts.append(f"\n## `disco.core.{name}`\n\n{about}\n{body}")
    return "".join(parts)


if __name__ == "__main__":
    (DOCS / "content/docs/reference/python.md").write_text(page(), encoding="utf-8")
