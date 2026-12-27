#!/usr/bin/env python3
"""Train DiscoNet on synthetic disks drawn as it learns.

    python train_model.py --out runs/v1 --steps 150000

No image is seen twice. A run that stops continues from its checkpoint when the
same command is repeated. Install the result with
``python export_onnx.py runs/v1/disconet2.pth ../disco/models/disconet2.onnx``.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import time

import torch
from disconet import WIDTHS, DiscoNet, features, predict
from disks import make


def target(truth):
    angle, tilt = 2 * torch.deg2rad(truth["pa"]), truth["i"] / 90
    return torch.stack([tilt * angle.cos(), tilt * angle.sin(), truth["cx"], truth["cy"]], 1).float()


def loss(out, truth):
    """Two-dimensional Laplace likelihoods: the network also states its own errors."""
    out = out.float()
    plane = torch.sqrt(((out[:, :2] - truth[:, :2]) ** 2).sum(1) + 1e-6)
    centre = torch.sqrt(((out[:, 2:4] - truth[:, 2:4]) ** 2).sum(1) + 1e-7)
    s, r = out[:, 4].clamp(-6, 1), out[:, 5].clamp(-7, 1)
    return (plane * torch.exp(-s) + 2 * s + 0.5 * (centre * torch.exp(-r) + 2 * r)).mean()


def tilt(i, p, j, q):
    i, p, j, q = (torch.deg2rad(v.double()) for v in (i, p, j, q))
    cosine = i.cos() * j.cos() + (i.sin() * j.sin() * (p - q).cos()).abs()
    return torch.rad2deg(torch.arccos(cosine.clamp(-1, 1)))


def validate(model, batches):
    found = [predict(model, image, t["bm"], t["bmin"], t["bpa"]) for image, t in batches]
    found = {k: torch.cat([f[k] for f in found]) for k in found[0]}
    truth = {k: torch.cat([t[k] for _, t in batches]) for k in batches[0][1]}
    error = tilt(found["incl"], found["pa"], truth["i"], truth["pa"])
    sharp = 2 * truth["R"] / truth["bm"] > 8  # disks more than eight beams across
    sure = found["sigma"] < 6
    scores = dict(
        median=error.median(),
        p90=error.quantile(0.9),
        over10=100 * (error > 10).float().mean(),
        sharp_median=error[sharp].median(),
        sharp_p90=error[sharp].quantile(0.9),
        sharp_over10=100 * (error[sharp] > 10).float().mean(),
        bias_edge_on=(found["incl"] - truth["i"])[truth["i"] > 65].mean(),
        centre=torch.hypot(found["cx"] - truth["cx"], found["cy"] - truth["cy"]).median(),
        sure=100 * sure.float().mean(),
        sure_over10=100 * (error[sure] > 10).float().mean(),
    )
    return {k: round(float(v), 4) for k, v in scores.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", required=True)
    parser.add_argument("--steps", type=int, default=150000)
    parser.add_argument("--batch", type=int, default=256)
    parser.add_argument("--lr", type=float, default=2e-3)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--every", type=int, default=3000, help="Steps between validations and checkpoints")
    parser.add_argument("--validation", type=int, default=4096, help="Disks in the validation set")
    args = parser.parse_args()

    device = "cuda" if torch.cuda.is_available() else "cpu"
    os.makedirs(args.out, exist_ok=True)
    torch.manual_seed(args.seed)
    model = DiscoNet().to(device, memory_format=torch.channels_last)
    average = DiscoNet().to(device)
    average.load_state_dict(model.state_dict())
    optimizer = torch.optim.AdamW(model.parameters(), args.lr, weight_decay=0.02)
    print(device, f"{sum(p.numel() for p in model.parameters()) / 1e6:.2f}M parameters", vars(args), flush=True)

    step, checkpoint = 0, os.path.join(args.out, "checkpoint.pt")
    if os.path.exists(checkpoint):
        stored = torch.load(checkpoint, map_location=device, weights_only=True)
        model.load_state_dict(stored["model"])
        average.load_state_dict(stored["ema"])
        optimizer.load_state_dict(stored["opt"])
        step = stored["step"]
        print("resuming at", step, flush=True)
    draws = torch.Generator(device).manual_seed(1000 * args.seed + step)  # a resumed run draws new disks
    fixed = torch.Generator(device).manual_seed(987654)
    held = [make(min(256, args.validation), fixed) for _ in range(max(1, args.validation // 256))]

    start, first, running = time.time(), step, None
    while step < args.steps:
        cosine = 0.5 * (1 + math.cos(math.pi * step / args.steps))
        for group in optimizer.param_groups:
            group["lr"] = args.lr * min(1, (step + 1) / 1000) * (0.005 + 0.995 * cosine)
        with torch.no_grad():
            image, truth = make(args.batch, draws)
            x, beam = features(image, truth["bm"], truth["bmin"], truth["bpa"])
        model.train()
        optimizer.zero_grad(set_to_none=True)
        with torch.autocast(device, dtype=torch.bfloat16, enabled=device == "cuda"):
            out = model(x.contiguous(memory_format=torch.channels_last), beam)
        value = loss(out, target(truth))
        value.backward()
        if torch.isfinite(torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)):
            optimizer.step()
        step += 1
        running = value.detach() if running is None else running.lerp(value.detach(), 0.01)
        with torch.no_grad():
            decay = min(0.9995, (1 + step) / (10 + step))
            pairs = zip(average.state_dict().values(), model.state_dict().values())
            for kept, new in pairs:
                kept.lerp_(new, 1 - decay) if kept.is_floating_point() else kept.copy_(new)
        if step % args.every == 0 or step == args.steps:
            seconds = time.time() - start
            row = dict(step=step, seconds=round(seconds), per_second=round((step - first) * args.batch / seconds))
            print(json.dumps(dict(row, loss=round(float(running), 3), **validate(average, held))), flush=True)
            state = dict(model=model.state_dict(), ema=average.state_dict(), opt=optimizer.state_dict(), step=step)
            torch.save(state, checkpoint + ".tmp")
            os.replace(checkpoint + ".tmp", checkpoint)
    weights = {k: v.cpu() for k, v in average.state_dict().items()}
    torch.save(dict(model_state=weights, widths=list(WIDTHS), step=step, version=2), os.path.join(args.out, "disconet2.pth"))


if __name__ == "__main__":
    main()
