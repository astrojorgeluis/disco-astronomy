#!/usr/bin/env python3
"""Convert trained DiscoNet weights to the file that DISCO runs.

    pip install onnx onnxscript
    python export_onnx.py runs/v1/disconet2.pth ../disco/models/disconet2.onnx
"""

from __future__ import annotations

import sys

import onnx
import torch
from disconet import IMG_SIZE, load_weights


def main(weights, output):
    example = (torch.rand(2, 2, IMG_SIZE, IMG_SIZE), torch.rand(2, 3))
    count = torch.export.Dim("count", min=1)
    program = torch.onnx.export(
        load_weights(weights), example, dynamo=True, opset_version=18,
        input_names=["image", "beam"], output_names=["answer"],
        dynamic_shapes=({0: count}, {0: count}),
    )  # fmt: skip
    model = program.model_proto
    # The exporter notes the source files of every operation, with their local paths.
    for node in model.graph.node:
        del node.metadata_props[:]
        node.doc_string = ""
    for value in [*model.graph.value_info, *model.graph.input, *model.graph.output, *model.graph.initializer]:
        del value.metadata_props[:]
    del model.graph.metadata_props[:]
    onnx.checker.check_model(model)
    onnx.save(model, output)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
