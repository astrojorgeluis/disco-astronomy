"""DiscoNet in PyTorch, for training. DISCO itself runs the exported ``disconet2.onnx``.

``features`` and ``predict`` do the same as their NumPy versions in
``disco/core/cnn_inference.py``: a change here needs the same change there.
"""

from __future__ import annotations

import torch
import torch.nn as nn

IMG_SIZE = 128
WIDTHS = (40, 80, 160, 256, 384)


def features(image, bmaj, bmin, bpa):
    """Network inputs from a batch of images and their beams.

    The image enters twice: linear, and stretched to show faint emission. The
    beam enters as its size and its elongation, a vector at twice the BPA.
    Beam axes are FWHM in field units, where the whole field is 2 wide.
    """
    flat = image.reshape(len(image), -1)
    levels = torch.tensor([0.01, 0.5, 0.999], device=image.device, dtype=flat.dtype)
    low, middle, high = torch.quantile(flat, levels, dim=1)[:, :, None, None]
    span = (high - low).clamp(min=1e-12)
    spread = 1.4826 * (flat - middle[:, 0]).abs().median(1)[0][:, None, None]
    spread = 3 * torch.maximum(spread, 1e-3 * span)
    linear = ((image - low) / span).clamp(0, 1)
    faint = torch.asinh((image - middle) / spread) / torch.asinh((high - middle) / spread).clamp(min=0.3)
    angle, elongation = 2 * torch.deg2rad(bpa), 1 - bmin / bmaj
    beam = [torch.log(bmaj / 0.1) / 1.5, elongation * angle.cos(), elongation * angle.sin()]
    return torch.stack([linear, faint.clamp(-1, 1.5)], 1).float(), torch.stack(beam, 1).float()


class Block(nn.Module):
    """Residual block whose response is scaled and shifted by the beam."""

    def __init__(self, a, b, stride):
        super().__init__()
        self.f = nn.Sequential(
            nn.Conv2d(a, b, 3, stride, 1, bias=False), nn.BatchNorm2d(b), nn.SiLU(),
            nn.Conv2d(b, b, 3, 1, 1, bias=False), nn.BatchNorm2d(b),
        )  # fmt: skip
        if a == b and stride == 1:
            self.k = nn.Identity()
        else:
            pool = nn.AvgPool2d(stride) if stride > 1 else nn.Identity()
            self.k = nn.Sequential(pool, nn.Conv2d(a, b, 1, bias=False), nn.BatchNorm2d(b))
        self.film = nn.Linear(3, 2 * b)
        nn.init.zeros_(self.film.weight)
        nn.init.zeros_(self.film.bias)
        self.act = nn.SiLU()

    def forward(self, x, beam):
        gain, shift = self.film(beam)[:, :, None, None].chunk(2, 1)
        return self.act(self.k(x) + self.f(x) * (1 + gain) + shift)


class DiscoNet(nn.Module):
    def __init__(self, widths=WIDTHS):
        super().__init__()
        t = (torch.arange(IMG_SIZE) + 0.5) / (IMG_SIZE / 2) - 1
        self.register_buffer("xy", torch.stack(torch.meshgrid(t, t, indexing="ij"))[None], persistent=False)
        self.stem = nn.Sequential(nn.Conv2d(4, widths[0], 5, 2, 2, bias=False), nn.BatchNorm2d(widths[0]), nn.SiLU())
        blocks = [Block(widths[0], widths[0], 1)]
        for a, b in zip(widths, widths[1:]):
            blocks += [Block(a, b, 2), Block(b, b, 1)]
        self.blocks = nn.ModuleList(blocks)
        self.neck = nn.Sequential(nn.Conv2d(widths[-1], 96, 1), nn.SiLU(), nn.Flatten())
        self.head = nn.Sequential(nn.Linear(96 * 64 + 3, 384), nn.SiLU(), nn.Linear(384, 6))

    def forward(self, x, beam):
        x = self.stem(torch.cat([x, self.xy.expand(x.shape[0], -1, -1, -1).to(x.dtype)], 1))
        for block in self.blocks:
            x = block(x, beam)
        x = nn.functional.interpolate(x, size=8)
        return self.head(torch.cat([self.neck(x), beam], 1))


def load_weights(path):
    """The trained network, from the file written by ``train_model.py``."""
    stored = torch.load(path, map_location="cpu", weights_only=True)
    model = DiscoNet(tuple(stored["widths"]))
    model.load_state_dict(stored["model_state"])
    return model.eval()


@torch.no_grad()
def predict(model, image, bmaj, bmin, bpa):
    """Mean answer over the eight orientations of the square.

    ``image`` is a batch; the beam holds one value per image, in field units and
    degrees. ``sigma`` is the expected angle between the true and the predicted
    disk planes, from the network's own estimate and from how much the eight
    answers differ.
    """
    model.eval()
    planes, rest = [], 0
    for flip in (0, 1):
        for turns in range(4):
            view, angle = torch.rot90(image, turns, (1, 2)), bpa - 90 * turns
            if flip:
                view, angle = view.flip(2), -angle
            c, s, x, y, error, _ = model(*features(view, bmaj, bmin, angle)).float().T.clone()
            if flip:
                s, x = -s, -x
            if turns % 2:
                c, s = -c, -s
            for _ in range(turns):
                x, y = -y, x
            planes.append(torch.stack([c, s]))
            rest = rest + torch.stack([x, y, error.clamp(-6, 1)]) / 8
    planes = torch.stack(planes)
    c, s = plane = planes.mean(0)
    x, y, error = rest
    spread = ((planes - plane) ** 2).sum(1).mean(0)
    return dict(
        incl=(90 * torch.hypot(c, s)).clamp(0, 87),
        pa=torch.rad2deg(torch.atan2(s, c)) / 2 % 180,
        cx=x,
        cy=y,
        sigma=90 * torch.sqrt(2 * torch.exp(2 * error) + spread),
    )
