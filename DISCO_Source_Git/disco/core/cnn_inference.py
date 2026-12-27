"""DiscoNet: orientation and centre of a disk from one framed image.

The network sees 128 x 128 pixels with North up and East to the left, in which
the field spans [-1, 1] on each axis. It returns the disk plane as the vector
``i / 90 * (cos 2PA, sin 2PA)``, which stays continuous for face-on disks and
across PA = 0/180, the centre in field units and its own expected errors.

ONNX Runtime runs the network. Its PyTorch definition is in ``training/``.
"""

from __future__ import annotations

import os
import threading

import numpy as np

IMG_SIZE = 128
MODEL_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "models", "disconet2.onnx")

_lock = threading.Lock()
_model = None


def features(image, bmaj, bmin, bpa):
    """Network inputs from a batch of images and their beams.

    The image enters twice: linear, and stretched to show faint emission. The
    beam enters as its size and its elongation, a vector at twice the BPA.
    Beam axes are FWHM in field units, where the whole field is 2 wide.
    """
    flat = image.reshape(len(image), -1)
    low, middle, high = np.quantile(flat, [0.01, 0.5, 0.999], axis=1)[:, :, None, None]
    span = np.maximum(high - low, 1e-12)
    # The network was trained with the lower of the two central values, not their mean.
    centre = (flat.shape[1] - 1) // 2
    spread = 1.4826 * np.partition(np.abs(flat - middle[:, 0]), centre, axis=1)[:, centre, None, None]
    spread = 3 * np.maximum(spread, 1e-3 * span)
    linear = np.clip((image - low) / span, 0, 1)
    faint = np.arcsinh((image - middle) / spread) / np.maximum(np.arcsinh((high - middle) / spread), 0.3)
    angle, elongation = 2 * np.deg2rad(bpa), 1 - bmin / bmaj
    beam = [np.log(bmaj / 0.1) / 1.5, elongation * np.cos(angle), elongation * np.sin(angle)]
    return np.stack([linear, np.clip(faint, -1, 1.5)], 1).astype(np.float32), np.stack(beam, 1).astype(np.float32)


def load_model(path=MODEL_PATH):
    """The packaged network, read once; ``None`` when its file is missing."""
    global _model
    with _lock:
        if _model is None and os.path.exists(path):
            import onnxruntime

            options = onnxruntime.SessionOptions()
            options.intra_op_num_threads = min(4, os.cpu_count() or 1)
            session = onnxruntime.InferenceSession(path, options, providers=["CPUExecutionProvider"])
            _model = lambda image, beam: session.run(None, {"image": image, "beam": beam})[0]  # noqa: E731
        return _model


def predict(model, image, bmaj, bmin, bpa):
    """Mean answer over the eight orientations of the square.

    ``image`` is a batch; the beam holds one value per image, in field units and
    degrees. ``sigma`` is the expected angle between the true and the predicted
    disk planes, from the network's own estimate and from how much the eight
    answers differ.
    """
    image = np.asarray(image, dtype=np.float32)
    bmaj, bmin, bpa = (np.asarray(v, dtype=float) for v in (bmaj, bmin, bpa))
    planes, rest = [], 0
    for flip in (0, 1):
        for turns in range(4):
            view, angle = np.rot90(image, turns, (1, 2)), bpa - 90 * turns
            if flip:
                view, angle = view[:, :, ::-1], -angle
            c, s, x, y, error, _ = np.asarray(model(*features(view, bmaj, bmin, angle)), dtype=float).T
            if flip:
                s, x = -s, -x
            if turns % 2:
                c, s = -c, -s
            for _ in range(turns):
                x, y = -y, x
            planes.append([c, s])
            rest = rest + np.stack([x, y, np.clip(error, -6, 1)]) / 8
    planes = np.array(planes)
    c, s = plane = planes.mean(0)
    x, y, error = rest
    spread = ((planes - plane) ** 2).sum(1).mean(0)
    return dict(
        incl=np.clip(90 * np.hypot(c, s), 0, 87),
        pa=np.rad2deg(np.arctan2(s, c)) / 2 % 180,
        cx=x,
        cy=y,
        sigma=90 * np.sqrt(2 * np.exp(2 * error) + spread),
    )


def tilt_between(incl, pa, other_incl, other_pa):
    """Angle between two disk planes (degrees), blind to which side is nearer."""
    i, p, j, q = (np.radians(np.asarray(v, dtype=float)) for v in (incl, pa, other_incl, other_pa))
    level = np.cos(i) * np.cos(j)
    cosine = level + np.abs(np.sin(i) * np.sin(j) * np.cos(p - q))
    return np.degrees(np.arccos(np.clip(cosine, -1, 1)))
