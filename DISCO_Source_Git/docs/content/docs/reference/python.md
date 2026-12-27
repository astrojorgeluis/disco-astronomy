---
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

## `disco.core.disk_measure`

Automatic geometry and size of a disk, shared by the interface and the CLI.

`find_disk` frames the disk, DiscoNet measures its orientation and centre in
that frame, and the radii are measured in the resulting geometry.

### `beam_axes`

```python
beam_axes(header)
```

BMAJ and BMIN in arcsec and BPA in degrees; zeros without a beam.

### `measure_orientation`

```python
measure_orientation(source, header, cx, cy, rout, model)
```

Disk plane and centre from the network, framing twice to centre the disk.

### `disk_radii`

```python
disk_radii(source, header, cx, cy, incl, pa, guess, noise=None)
```

How far the emission reaches, and the size of the disk without the beam.

`rout` is where the azimuthal mean sinks into the noise: the radius for
profiles and fluxes, which the beam widens. `r68` and `r90` enclose 68%
and 90% of the flux. They follow the major axis, the direction the beam
widens least once deprojected, and have the beam subtracted; `None` when
the disk is less than three beams across. Their errors hold 68% of a set of
simulated disks, and count the flux that may be `hidden` in the noise.

### `one_sided_reach`

```python
one_sided_reach(source, header, found, noise)
```

How much further the emission reaches on one side than on the opposite one, in radii.

A disk seen from any angle reaches as far on both sides. A neighbour that
touches it does not, even when it is part of the same outline. Four of the
72 directions must agree, and a beam of difference is allowed.

### `measure_disk`

```python
measure_disk(source, header, model=None)
```

Centre, orientation, radii and expected errors of the brightest disk.

Without a network or a beam the orientation is the one of the outline, with
no errors. Returns `None` when no emission stands out from the noise.

## `disco.core.science`

Physical coordinate and unit contracts for the interactive disk workflow.

Disk x is the minor axis (positive towards west at PA=0); y is the major
axis. PA is east of north. All transforms use zero-based pixel centres.

### `smooth_map`

```python
smooth_map(transform, a, b, tolerance)
```

Evaluate a smooth coordinate transform on many points at once.

Over a small field the projection is almost linear, so a cubic fitted to exact
values follows it far below a pixel. Its error is checked at other points; when
it exceeds the tolerance, every point is transformed exactly.

### `sample_source`

```python
sample_source(source, x, y)
```

Sample a bounded source section; unknown coverage remains NaN.

### `unit_contract`

```python
unit_contract(header, pixel_area)
```

No assumed frequency/beam: missing physical metadata disables conversions.

### `geometry_error`

```python
geometry_error(source, header, cx, cy, incl, pa, radius, mean, incl_err=None, pa_err=None, centre_err=None)
```

Change of the azimuthal mean when the geometry moves within its errors.

Inclination, position angle and both axes of the centre move one at a time by one
error in each direction. The root mean square of the two changes is kept, because
at the top of a ring both lower the profile, and the four are added in quadrature.
`None` without errors: a geometry set by hand declares none.

### `independent_samples`

```python
independent_samples(radius, header, incl, pa, count)
```

How many independent measurements the mean of `count` points around each ring holds.

Noise is shared between points that lie within about a beam on the sky, where an
inclined ring is an ellipse and the beam may be another. `count` without a beam.

### `ring_error`

```python
ring_error(variance, independent, noise=None)
```

Error of the mean around a ring from the scatter of its points.

Near the centre all the points are the same measurement and do not scatter: there the
noise of the image is what counts.

### `background_noise`

```python
background_noise(source, header, cx, cy, incl, pa, rout)
```

Noise around the disk: median and spread of the pixels outside it.

Three-sigma clipping about the median drops emission beyond the radius.

### `find_disk`

```python
find_disk(source, header)
```

Outline of the brightest extended source: centre, tilt, PA and radius.

Moments of the area above the noise, with its holes filled, so rings and
bright spots weigh the same as faint emission. A uniform ellipse has
semi-axes of twice the square root of those moments.

### `add_flux_noise`

```python
add_flux_noise(cumulative, header, frame, noise)
```

Error of every aperture from the `noise` around the disk, as `flux_noise_jy`.

Neighbouring pixels share the beam, so they are not independent: smoothed noise is
correlated over twice the area of its beam. The calibration of the flux scale,
usually 5-10%, is not included.

### `aperture_noise`

```python
aperture_noise(npix, header, pixel_area, noise, flux_factor)
```

Noise of the flux in an aperture of `npix` pixels, in Jy.

## `disco.core.gaussians`

Gaussian rings of a radial profile: found automatically, or started from given values.

Every point counts by its own error plus a few per cent of its value. A plain
least-squares fit follows only the bright centre and misses the faint outer rings.

### `fit_profile`

```python
fit_profile(radius, intensity, rmin, rmax, components=1, resolution=0.0, errors=None, guesses=None, baseline='constant')
```

Fit rings plus a background to the part of a profile between two radii.

`components=0` finds how many are needed. `guesses` starts from given
rings instead: dictionaries with `amplitude`, `peak_radius`, `fwhm` and,
in `fixed`, the names of the values that must not change.

## `disco.core.profiles`

Radial profiles, model/residuals, Gaussian ring fit, and analysis pipeline.

### `extract_profile`

```python
extract_profile(data, header, incl, pa, pixel_scale, cx, cy, limit_arcsec, noise=None)
```

Azimuthally-averaged brightness-temperature profile (CLI-compatible).

### `run_analysis_pipeline`

```python
run_analysis_pipeline(data, header, cx, cy, pa, incl, rout, fit_rmin=0.0, fit_rmax=0.0, display_dim=None, fov_margin=1.15, fov_arcsec=None, fit_components=1, fit_guesses=None, fit_baseline='constant', noise=None)
```

Shared interactive science pipeline with explicit physical coordinates.

### `run_measured_analysis`

```python
run_measured_analysis(data, header, incl_err=None, pa_err=None, centre_err=None, **params)
```

The interactive analysis, with the error of the flux from the sky around the disk.

Given the errors of the geometry, the profile also says how much it depends on them.

The noise needs pixels beyond the crop that the analysis reads.

### `make_result_header`

```python
make_result_header(base_header, array_2d, product: str, extent=None, pixel_scale=None)
```

Build a FITS header suitable for a derived 2D product (avoids invalid WCS).

### `radial_pixel_grid`

```python
radial_pixel_grid(max_radius_pix)
```

Integer-pixel radial sample grid `0, 1, …, N-1` (1 px spacing).

Avoids `linspace(0, N, N)`, whose step is `N/(N-1) ≈ 1.002`.

## `disco.core.dust`

Dust mass from the continuum flux, for emission that is optically thin.

### `dust_mass_error`

```python
dust_mass_error(mass, flux_jy, flux_err, distance_pc, distance_err=None)
```

Error of the mass from the flux and the distance alone.

Temperature, opacity and optical depth can change the mass far more.

### `dust_mass`

```python
dust_mass(flux_jy, distance_pc, freq_hz, temperature=TEMPERATURE, kappa=KAPPA)
```

Dust mass in Earth masses: F d^2 / (kappa B(T)), a lower limit where the disk is thick.

`kappa` is the opacity at 230 GHz in cm^2 per gram of dust and grows linearly with
frequency. Returns `None` unless every quantity is positive.

## `disco.core.fits_io`

FITS loading, WCS helpers, and center finding.

### `FitsSource`

```python
FitsSource
```

Read-only continuum image. Only requested sections are converted/scaled.

No persistent HDU handles: many open workspace images cost metadata, not RAM
or descriptors. Compressed/scaled FITS use Astropy's section reader.

### `load_fits`

```python
load_fits(path: str)
```

Eager compatibility loader for the science core. Preserve missing pixels.

### `default_rmin`

```python
default_rmin(header)
```

Inner radius that leaves out the centre blurred by the beam (arcsec).

### `pixel_to_world_strings`

```python
pixel_to_world_strings(header, x, y)
```

Return sexagesimal RA/Dec strings for a pixel (origin=0).

### `query_gaia_source`

```python
query_gaia_source(ra_deg, dec_deg, search_radius_arcsec=3.0)
```

The nearest Gaia DR3 star with proper motion: `pmra` and `pmdec` in mas/yr,
`separation` in arcsec, and `distance` and `distance_err` in pc.

The distance is the inverse of the parallax, only given when the parallax is
ten times its error or better and the astrometric fit is good. `None` means that Gaia has no such star there.
A query that could not be made raises `ConnectionError`: that is another answer.

### `query_gaia_proper_motion`

```python
query_gaia_proper_motion(ra_deg, dec_deg, search_radius_arcsec=3.0)
```

Proper motion (mas/yr) of the nearest Gaia star and its separation, or three `None`.

## `disco.core.geometry`

Deprojection and polar remapping (shared by CLI and GUI).

### `deproject_image`

```python
deproject_image(data, cx, cy, incl, pa, dim=1000, order=3, cval=0.0)
```

Deproject a disk image centered at (cx, cy) in array coordinates.
Note: cy is in array/FITS y (origin lower), matching CLI usage.

PA is the position angle of the major axis measured East of North with
East = -x, i.e. output offset (s, t) maps to the sky offset
(dx, dy) = R(pa) . (s cos incl, t). Returns a dim x dim image whose pixel
scale equals the input pixel scale (radii are true disk radii).

### `deprojection_crop_size`

```python
deprojection_crop_size(dim, incl, margin=8)
```

Smallest even crop size that fully covers the sampling footprint of a
dim x dim deprojection: the grid corner (dim/2, dim/2) is sampled at a
sky distance of (dim/2) * hypot(cos incl, 1) from the center.

### `to_polar`

```python
to_polar(deproj, n_theta=181, order=1)
```

Convert square deprojected image to polar (theta, radius).

Returns an array of shape (n_theta, n_r) with azimuth along rows and
radius along columns (R → +x, θ → +y after display flip).

### `widen_polar`

```python
widen_polar(polar, min_aspect=2.2)
```

Upsample the radius axis so the polar map is wider than it is tall.

### `crop_around_center`

```python
crop_around_center(data, cx, cy, crop_size)
```

Pad and crop a square around (cx, cy) with sub-pixel offsets preserved.
cx/cy are in array coordinates (origin lower-left for FITS-style).
Returns (crop, local_cx, local_cy).

### `adaptive_crop_size`

```python
adaptive_crop_size(data_shape, rout_pix, min_size=256, max_size=2000)
```

Choose crop size based on Rout and image size (avoids fixed 2000).

## `disco.core.units`

Unit conversions and FITS header scalar helpers (no matplotlib / FastAPI).

### `get_pixel_scale_arcsec`

```python
get_pixel_scale_arcsec(header)
```

Return pixel scale in arcsec from CDELT, CD, or PC matrices.

### `header_frequency`

```python
header_frequency(header)
```

Frequency of the image in Hz and the key that gives it, or `(None, None)`.

The frequency axis goes first: it says where a continuum image was observed, while
`RESTFRQ` is often that of a line in the same data. `DISCO FREQUENCY` is
written in the images that DISCO saves without that axis.

### `get_rest_frequency_hz`

```python
get_rest_frequency_hz(header)
```

Frequency of the image in Hz, or 230 GHz when the header has none.

### `normalize_bunit_to_mjy`

```python
normalize_bunit_to_mjy(data: np.ndarray, header)
```

Convert Jy/beam data to mJy/beam when needed.
Returns (data, updated_header_copy-like header).

### `mjy_to_tb`

```python
mjy_to_tb(intensity_mjy: np.ndarray, header)
```

Convert mJy/beam intensity to brightness temperature [K].

### `resolve_restfrq`

```python
resolve_restfrq(header)
```

Frequency of the image in Hz, whether 230 GHz was assumed, and where it came from.

See :func:`header_frequency` for the order in which the header is read.

### `normalize_flux_units`

```python
normalize_flux_units(data, header, heuristic_max=BUNIT_HEURISTIC_MAX)
```

Normalize image flux toward mJy/beam using `BUNIT`.

* `JY/BEAM` → ×1000 and set `BUNIT` to `mJy/beam`.
* Empty `BUNIT` and `max(data) < heuristic_max` → ×1000 heuristic + warn.
* Empty `BUNIT` otherwise → warn only.

Returns
-------
data : ndarray
header : header-like (mutated in place when BUNIT is updated)
warnings : list[str]

## `disco.core.beams`

Beam convolution / deconvolution helpers.

### `make_gaussian_kernel_casa`

```python
make_gaussian_kernel_casa(bmaj_c, bmin_c, pa_c, pixel_scale)
```

Unit-sum Gaussian for a sky image: PA from North through East, East to the left.

### `smooth_image`

```python
smooth_image(image, kernel, scale=1.0, rows=1024)
```

Convolve and scale an image by strips: a large one at once needs several GB.

## `disco.core.regions`

Region masks and statistics — cropped bounding-box implementation.

### `region_mask_cropped`

```python
region_mask_cropped(shape, region: dict)
```

Build a boolean mask only inside the region's bounding box.

Returns (mask, (ys, ye, xs, xe)) or (None, None) if the region is empty / off-image.

### `region_mask`

```python
region_mask(shape, region: dict)
```

Full-size boolean mask (compat). Prefer region_mask_cropped for large images.

## `disco.core.optimization`



### `estimate_geometry_errors`

```python
estimate_geometry_errors(data, pixel_scale, cx, cy, incl, pa, rmin, rmax)
```

Parabolic curvature σ on incl/PA around a solution (degrees).

## `disco.core.cnn_inference`

DiscoNet: orientation and centre of a disk from one framed image.

The network sees 128 x 128 pixels with North up and East to the left, in which
the field spans [-1, 1] on each axis. It returns the disk plane as the vector
`i / 90 * (cos 2PA, sin 2PA)`, which stays continuous for face-on disks and
across PA = 0/180, the centre in field units and its own expected errors.

ONNX Runtime runs the network. Its PyTorch definition is in `training/`.

### `features`

```python
features(image, bmaj, bmin, bpa)
```

Network inputs from a batch of images and their beams.

The image enters twice: linear, and stretched to show faint emission. The
beam enters as its size and its elongation, a vector at twice the BPA.
Beam axes are FWHM in field units, where the whole field is 2 wide.

### `load_model`

```python
load_model(path=MODEL_PATH)
```

The packaged network, read once; `None` when its file is missing.

### `predict`

```python
predict(model, image, bmaj, bmin, bpa)
```

Mean answer over the eight orientations of the square.

`image` is a batch; the beam holds one value per image, in field units and
degrees. `sigma` is the expected angle between the true and the predicted
disk planes, from the network's own estimate and from how much the eight
answers differ.

### `tilt_between`

```python
tilt_between(incl, pa, other_incl, other_pa)
```

Angle between two disk planes (degrees), blind to which side is nearer.
