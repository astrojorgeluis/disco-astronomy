"""Synthetic protoplanetary disks as DiscoNet sees them: x to the right (West), y up (North), field [-1, 1] on each axis.

Position angles, of disk and beam, follow FITS: from North through East. Everything runs on the generator's device.
"""

import math

import torch


def make(n, g, S=128, os=2, imax=87.0):
    dev = g.device
    pad = S * os // 8
    N = S * os + 2 * pad
    w = N / (S * os)  # computed on a wider field so that blurring does not wrap around

    def U(a, b):
        return a + (b - a) * torch.rand(n, 1, 1, generator=g, device=dev)

    def on(p):
        return (torch.rand(n, 1, 1, generator=g, device=dev) < p).float()

    def logU(a, b):
        return torch.exp(U(math.log(a), math.log(b)))

    t = ((torch.arange(N, device=dev) + 0.5) / N * 2 - 1) * w
    y, x = torch.meshgrid(t, t, indexing="ij")
    x, y = x[None], y[None]
    # half isotropic orientations, half uniform in inclination
    inc = torch.where(on(0.5) > 0, torch.rad2deg(torch.arccos(U(math.cos(math.radians(imax)), 1.0))), U(0.0, imax))
    pa = U(0.0, 180.0)
    cx, cy = U(-0.15, 0.15), U(-0.15, 0.15)
    R = logU(0.2, 0.95)
    p, ir = torch.deg2rad(pa), torch.deg2rad(inc)
    q0 = on(0.4) * U(0.0, 0.1)  # vertical thickness: an edge-on disk never becomes a line
    ratio = torch.sqrt(ir.cos() ** 2 + (q0 * ir.sin()) ** 2)
    e, no = -(x - cx), y - cy
    ma = (e * p.sin() + no * p.cos()) / R
    mi = (e * p.cos() - no * p.sin()) / ratio / R
    r = torch.hypot(ma, mi)
    th = torch.atan2(mi, ma)
    image = on(0.85) * U(0.0, 1.0) * (r + 0.03) ** (-U(0.0, 1.2)) * torch.exp(
        -((r / U(0.3, 0.95)) ** U(1.0, 8.0))
    ) + 0.02 * torch.exp(-((r / 0.8) ** 2))
    image = image / image.amax((1, 2), True)
    for k, prob in enumerate((0.8, 0.55, 0.35, 0.2, 0.1)):  # rings and gaps
        image = image + on(prob) * U(0.1, 1.0) * torch.exp(-((r - U(0.12, 0.97)) ** 2) / 2 / logU(0.015, 0.15) ** 2)
        if k < 3:
            image = image * (
                1 - on(0.35) * U(0.3, 0.97) * torch.exp(-((r - U(0.1, 0.9)) ** 2) / 2 / logU(0.015, 0.1) ** 2)
            )
    image = image * (1 - on(0.25) * U(0.6, 1.0) * torch.sigmoid((U(0.08, 0.6) - r) / U(0.01, 0.06)))  # inner cavity
    asym = on(0.4)
    kind = U(0.0, 1.0)
    a1 = asym * (kind < 0.4)
    a2 = asym * (kind >= 0.4) * (kind < 0.75)
    a3 = asym * (kind >= 0.75)
    image = image * (1 + a1 * U(0.05, 0.5) * torch.cos(th - U(0.0, 6.2832)))  # lopsided
    d = torch.remainder(th - U(0.0, 6.2832) + math.pi, 2 * math.pi) - math.pi
    image = image + a2 * U(0.2, 2.0) * torch.exp(
        -(d**2) / 2 / U(0.15, 0.9) ** 2 - (r - U(0.25, 0.92)) ** 2 / 2 / U(0.03, 0.12) ** 2
    )  # crescent
    wind = U(2.0, 8.0) * torch.sign(U(-1.0, 1.0))
    image = image * (
        1 + a3 * U(0.1, 0.8) * torch.cos(2 * th - wind * torch.log(r + 0.05) - U(0.0, 6.2832))
    )  # two-armed spiral
    image = image.clamp(min=0)
    image = image / image.amax((1, 2), True)
    image = image + on(0.2) * U(0.1, 1.5) * torch.exp(
        -((x - cx) ** 2 + (y - cy) ** 2) / 2 / 0.008**2
    )  # compact central source
    comp = on(0.2)
    a = U(0.0, 6.2832)
    D = U(0.6, 1.3)
    image = image + comp * U(0.05, 0.9) * torch.exp(
        -((x - D * a.cos()) ** 2 + (y - D * a.sin()) ** 2) / 2 / U(0.008, 0.06) ** 2
    )
    # beam: FWHM in field units (the field is 2 wide)
    bm = logU(0.01, 0.7)
    ax = U(0.4, 1.0)
    bpa = U(0.0, 180.0)
    b = torch.deg2rad(bpa)
    fy, fx = torch.meshgrid(
        torch.fft.fftfreq(N, 2 * w / N, device=dev), torch.fft.rfftfreq(N, 2 * w / N, device=dev), indexing="ij"
    )
    fe, fn = -fx[None], fy[None]
    s = bm / 2.3548
    K = torch.exp(
        -2 * math.pi**2 * ((s * (fe * b.sin() + fn * b.cos())) ** 2 + (s * ax * (fe * b.cos() - fn * b.sin())) ** 2)
    )

    def blur(v):
        return torch.fft.irfft2(torch.fft.rfft2(v) * K, s=(N, N))

    image = blur(image)
    image = image / image.amax((1, 2), True)
    W = blur(torch.randn(n, N, N, generator=g, device=dev))
    W = W / W.std((1, 2), keepdim=True).clamp(min=1e-6)
    sn = 10 ** U(0.7, 3.0)
    lf = torch.nn.functional.interpolate(
        torch.randn(n, 1, 9, 9, generator=g, device=dev), size=(N, N), mode="bicubic", align_corners=False
    )[:, 0]
    image = image + W / sn + on(0.4) * U(0.2, 2.0) * lf / sn  # large-scale imaging residuals
    image = torch.nn.functional.avg_pool2d(image[:, None, pad:-pad, pad:-pad], os)[:, 0]
    # field running past the edge of the FITS: filled with zeros, as in inference
    cut = on(0.08)
    lim = U(0.65, 1.0)
    side = torch.randint(4, (n, 1, 1), generator=g, device=dev)
    ts = (torch.arange(S, device=dev) + 0.5) / S * 2 - 1
    Y, X = torch.meshgrid(ts, ts, indexing="ij")
    coord = torch.where(side == 0, X[None], torch.where(side == 1, -X[None], torch.where(side == 2, Y[None], -Y[None])))
    image = torch.where((cut > 0) & (coord > lim), torch.zeros_like(image), image)
    truth = dict(i=inc, pa=pa, cx=cx, cy=cy, R=R, bm=bm, bmin=bm * ax, bpa=bpa, sn=sn, asym=asym, comp=comp)
    return image, {key: value[:, 0, 0] for key, value in truth.items()}
