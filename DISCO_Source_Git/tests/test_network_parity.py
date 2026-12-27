"""The NumPy inference of DISCO must repeat what the network saw in training."""

import sys
from pathlib import Path

import numpy as np
import pytest

from disco.core import cnn_inference

torch = pytest.importorskip("torch")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "training"))
disconet = pytest.importorskip("disconet")


def test_inference_matches_pytorch():
    image = np.random.default_rng(4).gamma(0.5, size=(3, 128, 128)).astype(np.float32)
    beam = [np.array(v, dtype=np.float32) for v in ([0.2, 0.1, 0.3], [0.1, 0.1, 0.2], [25, -80, 140])]
    tensors = [torch.from_numpy(v) for v in (image, *beam)]
    for ours, theirs in zip(cnn_inference.features(image, *beam), disconet.features(*tensors)):
        np.testing.assert_allclose(ours, theirs.numpy(), atol=1e-4)
    weights = Path(disconet.__file__).with_name("disconet2.pth")
    if weights.exists():
        ours = cnn_inference.predict(cnn_inference.load_model(), image, *beam)
        theirs = disconet.predict(disconet.load_weights(weights), *tensors)
        for key, value in ours.items():
            np.testing.assert_allclose(value, theirs[key].numpy(), atol=0.02)
