"""Automatic geometry and size of a disk, shared by the interface and the CLI.

``find_disk`` frames the disk, DiscoNet measures its orientation and centre in
that frame, and the radii are measured in the resulting geometry.
"""

from __future__ import annotations

import numpy as np
from scipy.ndimage import map_coordinates

from disco.core.cnn_inference import IMG_SIZE, load_model, predict, tilt_between
from disco.core.science import DiskFrame, background_noise, find_disk

FRAME = 1.65  # half-width of the network's field, in outline radii
MIN_BEAMS = 3.0  # diameter, in beams, below which the beam hides the size
UNCERTAIN = 8.0  # degrees
# Emission below this fraction of the peak is taken for imaging artefacts. Disks with a
# bright core and a wide faint halo, such as IM Lup, need it far below 1%.
FAINTEST = 0.001
# Real disks are less regular than the simulated ones behind the expected error. With this
# term the 18 DSHARP disks scatter about their published planes as the errors say.
SYSTEMATIC = 1.0  # degrees
EDGE_ON = 68.0  # degrees; from here a thick disk looks like a thin one that is less tilted
NEIGHBOUR = 0.18  # of the radius; the least regular DSHARP disk, IM Lup, reaches 0.13
HIDDEN = 0.25  # share of the flux that may be under the noise before the size is doubtful


def beam_axes(header):
    """BMAJ and BMIN in arcsec and BPA in degrees; zeros without a beam."""
    major = float(header.get("BMAJ", 0) or 0) * 3600
    minor = float(header.get("BMIN", 0) or 0) * 3600
    if not (np.isfinite(major) and major > 0):
        return 0.0, 0.0, 0.0
    return major, minor if 0 < minor <= major else major, float(header.get("BPA", 0) or 0)


def _framed(source, frame, half):
    """The sky around the centre of ``frame``: North up, East left, 2 x ``half`` arcsec wide.

    Each output pixel averages several samples, so that reducing the image
    neither skips pixels nor adds their noise.
    """
    ny, nx = source.shape
    fine = max(1, int(np.ceil(2 * half / IMG_SIZE / frame.scale)))
    t = ((np.arange(IMG_SIZE * fine) + 0.5) / (IMG_SIZE * fine) * 2 - 1) * half
    x, y = (a * -t[None] + b * t[:, None] + c for (a, b), c in zip(frame.inverse, (frame.cx, frame.cy)))
    x0, x1 = max(0, int(x.min()) - 1), min(nx, int(x.max()) + 3)
    y0, y1 = max(0, int(y.min()) - 1), min(ny, int(y.max()) + 3)
    if x1 - x0 < 2 or y1 - y0 < 2:
        return None
    window = np.nan_to_num(np.asarray(source[y0:y1, x0:x1], dtype=np.float32), posinf=0, neginf=0)
    sampled = map_coordinates(window, [y - y0, x - x0], order=1, mode="constant", cval=0.0)
    return sampled.reshape(IMG_SIZE, fine, IMG_SIZE, fine).mean(axis=(1, 3))


def measure_orientation(source, header, cx, cy, rout, model):
    """Disk plane and centre from the network, framing twice to centre the disk."""
    major, minor, bpa = beam_axes(header)
    if not major:
        return None
    half = FRAME * rout
    for _ in range(2):
        frame = DiskFrame(header, cx, cy, 0, 0)
        image = _framed(source, frame, half)
        if image is None or not np.ptp(image) > 0:
            return None
        found = predict(model, image[None], [major / half], [minor / half], [bpa])
        found = {key: float(value[0]) for key, value in found.items()}
        if not all(np.isfinite(list(found.values()))):
            return None
        dx, dy = frame.inverse @ np.array([-found["cx"] * half, found["cy"] * half])
        cx, cy = float(cx + dx), float(cy + dy)
    return dict(incl=found["incl"], pa=found["pa"], cx=cx, cy=cy, sigma=found["sigma"])


def disk_radii(source, header, cx, cy, incl, pa, guess, noise=None):
    """How far the emission reaches, and the size of the disk without the beam.

    ``rout`` is where the azimuthal mean sinks into the noise: the radius for
    profiles and fluxes, which the beam widens. ``r68`` and ``r90`` enclose 68%
    and 90% of the flux. They follow the major axis, the direction the beam
    widens least once deprojected, and have the beam subtracted; ``None`` when
    the disk is less than three beams across. Their errors hold 68% of a set of
    simulated disks, and count the flux that may be ``hidden`` in the noise.
    """
    noise = noise or background_noise(source, header, cx, cy, incl, pa, guess)
    if not noise:
        return None
    frame = DiskFrame(header, cx, cy, min(incl, 85.0), pa)
    major, minor, bpa = beam_axes(header)
    ny, nx = source.shape
    reach = int(np.ceil(2.3 * guess / frame.scale)) + 2
    x0, y0 = max(0, int(cx) - reach), max(0, int(cy) - reach)
    window = np.asarray(source[y0 : min(ny, int(cy) + reach + 1), x0 : min(nx, int(cx) + reach + 1)], dtype=np.float64)
    if not window.size:
        return None
    across, along = frame.disk_grid(x0, y0, window.shape)
    distance = np.sqrt(across**2 + along**2)
    inside = np.isfinite(window) & (distance < 2.2 * guess)
    beam_area = max(np.pi / (4 * np.log(2)) * major * minor, frame.area)

    def profile(pixels, width):
        bins = (distance[pixels] / width).astype(int)
        counts = np.maximum(np.bincount(bins), 1)
        return np.bincount(bins, weights=window[pixels] - noise["mean"]) / counts, counts

    def edge(pixels, width, sigmas):
        mean, counts = profile(pixels, width)
        beams = np.maximum(1, counts * frame.area / beam_area)
        limit = np.maximum(sigmas * noise["stddev"] / np.sqrt(beams), FAINTEST * mean.max())
        seen = np.flatnonzero(mean > limit)
        last = 0
        for index in seen:
            # Gaps may be as wide as a third of the radius; beyond that the disk ends.
            if index - last > max(3, 0.3 * index) and index * width > 0.6 * guess:
                break
            last = int(index)
        return (last + 1) * width, limit[last]

    if not inside.any():
        return None
    width = max(major / 2, 2 * frame.scale)
    found = dict(rout=float(edge(inside, width, 5)[0]), r68=None, r90=None, r68_err=None, r90_err=None, hidden=None)
    wedge = inside & (np.abs(across) < 0.5 * distance)
    if not major or not wedge.any():
        return found
    fine = max(major / 6, frame.scale)
    mean, _ = profile(wedge, fine)
    radius = (np.arange(len(mean)) + 0.5) * fine
    end, limit = edge(wedge, width, 4)
    within = radius < end
    growth = np.cumsum((mean * radius)[within])
    if not len(growth) or not growth[-1] > 0:
        return found
    turn = np.deg2rad(pa - bpa)
    beam = 1 / np.hypot(np.cos(turn) / major, np.sin(turn) / minor)
    r68, r90 = (radius[within][np.argmax(growth >= level * growth[-1])] + fine / 2 for level in (0.68, 0.9))
    if 2 * r90 >= MIN_BEAMS * major:
        # What may lie hidden just under the detection limit, out to 1.3 radii.
        hidden = limit * 0.345 * end**2 / (fine * growth[-1])
        share = growth / growth[-1]
        # The beam to subtract, and the weight of what is hidden, recover the known sizes
        # of simulated disks. The outer radius is the one that the beam widens most.
        for key, level, raw, smear, weight in (("r68", 0.68, r68, 0.6, 1.0), ("r90", 0.9, r90, 1.0, 0.6)):
            grown = level * (1 + hidden)
            shift = (np.interp(grown, share, radius[within]) if grown < 1 else end * (1 + hidden)) - raw
            found[key] = float(np.sqrt(max(raw**2 - (smear * beam) ** 2, (0.3 * raw) ** 2)))
            found[f"{key}_err"] = float(np.sqrt((0.1 * beam) ** 2 + (0.02 * raw) ** 2 + (weight * max(shift, 0)) ** 2))
        found["r68"] = min(found["r68"], found["r90"])
        found["hidden"] = float(hidden)
    return found


def one_sided_reach(source, header, found, noise):
    """How much further the emission reaches on one side than on the opposite one, in radii.

    A disk seen from any angle reaches as far on both sides. A neighbour that
    touches it does not, even when it is part of the same outline. Four of the
    72 directions must agree, and a beam of difference is allowed.
    """
    frame = DiskFrame(header, found["cx"], found["cy"], 0, 0)
    major = beam_axes(header)[0]
    radius = np.arange(0.02, 2.2, 0.02) * found["rout"]
    turn, pa = np.deg2rad(np.arange(0, 360, 5)), np.deg2rad(found["pa"])
    squeeze = max(np.cos(np.deg2rad(found["incl"])), 0.05)
    along, across = np.outer(radius, np.cos(turn)), np.outer(radius, np.sin(turn) * squeeze)
    sky = np.stack([along * np.sin(pa) + across * np.cos(pa), along * np.cos(pa) - across * np.sin(pa)])
    x, y = np.tensordot(frame.inverse, sky, 1) + np.array([found["cx"], found["cy"]])[:, None, None]
    x0, y0 = max(0, int(x.min()) - 2), max(0, int(y.min()) - 2)
    window = np.nan_to_num(np.asarray(source[y0 : int(y.max()) + 3, x0 : int(x.max()) + 3], dtype=np.float32))
    light = map_coordinates(window, [y - y0, x - x0], order=1) - noise["mean"]
    seen = light > max(5 * noise["stddev"], 0.03 * np.median(light, axis=1).max())
    reach = np.where(seen.any(axis=0), radius[len(radius) - 1 - np.argmax(seen[::-1], axis=0)], 0)
    beam = major / np.hypot(np.cos(turn), np.sin(turn) * squeeze)
    return float(np.sort(reach - np.roll(reach, len(turn) // 2) - beam)[-4] / max(np.median(reach), 1e-9))


def measure_disk(source, header, model=None):
    """Centre, orientation, radii and expected errors of the brightest disk.

    Without a network or a beam the orientation is the one of the outline, with
    no errors. Returns ``None`` when no emission stands out from the noise.
    """
    outline = find_disk(source, header)
    if not outline:
        return None
    found = dict(outline, method="outline", incl_err=None, pa_err=None, centre_err=None)
    found.update(r68=None, r90=None, r68_err=None, r90_err=None)
    notes = [outline["warning"]] if outline["warning"] else []
    measured = (
        measure_orientation(source, header, outline["cx"], outline["cy"], outline["rout"], model) if model else None
    )
    scale = DiskFrame(header, outline["cx"], outline["cy"], 0, 0).scale
    if measured:
        moved = np.hypot(measured["cx"] - outline["cx"], measured["cy"] - outline["cy"]) * scale
        if moved > 0.5 * outline["rout"]:
            notes.append("The network lost the disk; this is only its outline.")
            measured = None
    if measured:
        sigma = measured.pop("sigma")
        found.update(measured, method="network")
        # The angle between planes has two components, one along each parameter.
        found["incl_err"] = float(np.hypot(sigma / np.sqrt(2), SYSTEMATIC))
        found["pa_err"] = float(min(90.0, found["incl_err"] / max(np.sin(np.deg2rad(found["incl"])), 1e-3)))
        # The centre fails with the plane: a quarter of that angle, in radii.
        found["centre_err"] = float(0.25 * np.deg2rad(found["incl_err"]) * outline["rout"])
        # A size near the beam misleads the outline, not the network.
        notes = [note for note in notes if "barely wider" not in note]
        apart = float(tilt_between(found["incl"], found["pa"], outline["incl"], outline["pa"]))
        if sigma > UNCERTAIN:
            notes.append(f"The orientation is uncertain (about {sigma:.0f}°).")
        elif not notes and apart > 20 and outline["rout"] > 2 * beam_axes(header)[0]:
            notes.append(f"The outline suggests an orientation {apart:.0f}° away.")
    place = (found["cx"], found["cy"], found["incl"], found["pa"], outline["rout"])
    noise = background_noise(source, header, *place)
    radii = disk_radii(source, header, *place, noise)
    if radii:
        if (radii.pop("hidden") or 0) > HIDDEN:
            notes.append("The outer disk may be lost in the noise: its size could be larger.")
        found.update(radii)
    if measured and noise:
        if not outline["warning"] and one_sided_reach(source, header, found, noise) > NEIGHBOUR:
            notes.append("One side reaches further: another disk may touch this one and change its shape.")
        if found["incl"] > EDGE_ON:
            notes.append("Seen almost edge-on: if the disk is thick, its real inclination is higher.")
    found["warning"] = " ".join(notes) or None
    return found


__all__ = ["beam_axes", "disk_radii", "load_model", "measure_disk", "measure_orientation"]
