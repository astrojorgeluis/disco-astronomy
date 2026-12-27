<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/astrojorgeluis/disco-astronomy/main/DISCO_Source_Git/assets/disco-logo-dark.svg">
    <img src="https://raw.githubusercontent.com/astrojorgeluis/disco-astronomy/main/DISCO_Source_Git/assets/disco-logo.svg" alt="DISCO" width="420">
  </picture>
</p>

<h3 align="center"><b>D</b>eprojection <b>I</b>mage <b>S</b>oftware for <b>C</b>ircumstellar <b>O</b>bjects</h3>

<p align="center">See protoplanetary disks face-on, and measure their rings, size and flux.</p>

<p align="center">
  <a href="https://pypi.org/project/disco-astronomy/"><img src="https://img.shields.io/pypi/v/disco-astronomy?color=7a2fe0" alt="PyPI version"></a>
  <a href="https://pypi.org/project/disco-astronomy/"><img src="https://img.shields.io/badge/python-3.10%2B-7a2fe0" alt="Python 3.10 or newer"></a>
  <a href="https://doi.org/10.5281/zenodo.19999239"><img src="https://img.shields.io/badge/DOI-10.5281%2Fzenodo.19999239-e0369a" alt="DOI"></a>
  <a href="https://github.com/astrojorgeluis/disco-astronomy/blob/main/LICENSE.md"><img src="https://img.shields.io/badge/license-MIT-ff9a1f" alt="MIT licence"></a>
</p>

<p align="center">
  <a href="https://astrojorgeluis.github.io/disco-astronomy/"><b>Documentation</b></a> ·
  <a href="https://astrojorgeluis.github.io/disco-astronomy/docs/start/first-disk/">Your first disk</a> ·
  <a href="https://astrojorgeluis.github.io/disco-astronomy/docs/science/validation/">Accuracy</a> ·
  <a href="https://astrojorgeluis.github.io/disco-astronomy/docs/reference/changelog/">Changes</a>
</p>

<p align="center">
  <a href="https://astrojorgeluis.github.io/disco-astronomy/videos/demo.mp4"><img src="https://raw.githubusercontent.com/astrojorgeluis/disco-astronomy/main/DISCO_Source_Git/assets/disco_demo.webp" alt="DISCO at work: it finds a disk, shows it from above, measures its rings, and measures a whole folder from the command line" width="880"></a>
</p>

<p align="center"><sub>Images: DSHARP, <a href="https://doi.org/10.3847/2041-8213/aaf741">Andrews et al. 2018</a></sub></p>

Most disks around young stars are tilted, so their round rings look like ellipses. DISCO takes a continuum image, measures the tilt, removes it, and measures the disk that appears.

## Two ways to use it

| | Interface | Command line |
|---|---|---|
| Start it with | `disco-start gui` | `disco-start image.fits --csv on` |
| Best for | Looking at one disk, checking it, making figures | Measuring many disks in the same way |
| Only here | Deprojected image, polar map, residuals, regions, contours, figures | Whole folders, one table for all, several bands at one common beam |

Both come with the same installation, share the same code and give the same numbers. [See what each one has](https://astrojorgeluis.github.io/disco-astronomy/docs/start/two-ways/).

## What you get

![The results for HD 143006: deprojected disk, axisymmetric model, residuals, polar map, radial profile and flux inside each radius](https://raw.githubusercontent.com/astrojorgeluis/disco-astronomy/main/DISCO_Source_Git/docs/public/images/products.webp)

| Result | What it tells you | Interface | Command line |
|---|---|:---:|:---:|
| **Geometry** | Centre, inclination and position angle | ✓ | ✓ |
| **Deprojected image** | The disk as seen from above | ✓ | |
| **Polar map** | Whether the rings are round, and where they are not | ✓ | |
| **Axisymmetric model** | The disk if every ring were even | ✓ | |
| **Residuals** | Arcs, spirals and other asymmetries | ✓ | |
| **Radial profile** | Mean intensity or brightness temperature at each radius | ✓ | ✓ |
| **Rings** | Radius, width and brightness of each one | ✓ | ✓ |
| **Size** | R68 and R90, with the beam removed | ✓ | ✓ |
| **Flux** | Total, and inside each radius | ✓ | ✓ |
| **Dust mass** | From the flux, distance and temperature | ✓ | ✓ |

**[Try it in your browser](https://astrojorgeluis.github.io/disco-astronomy/docs/start/demo/)**, without installing anything.

## Install

```bash
pip install disco-astronomy
```

DISCO needs Python 3.10 or newer, on Linux, macOS or Windows. No GPU is needed.

> **Coming from version 1?** Version 2 is a new program. Remove the old one first, then read [what changed](https://astrojorgeluis.github.io/disco-astronomy/docs/reference/changelog/) and [how to start](https://astrojorgeluis.github.io/disco-astronomy/docs/start/first-disk/):
>
> ```bash
> pip uninstall -y disco-astronomy
> pip install disco-astronomy
> ```

## Use it

### In the interface

```bash
disco-start gui
```

1. **Open** a FITS image. DISCO only reads it, and it stays on your computer.
2. **Find disk** draws the ellipse of the disk and gives its orientation and size. Drag it if you want to change it.
3. **Deproject** shows the disk from above, with its polar map, a symmetric model and the residuals.
4. **Measure** the radial profile, the rings, the flux and the dust mass.
5. **Export** figures, tables and FITS files.

The panels can be moved, and there are seven colour themes, in dark and light.

![The radial analysis: the profile of HD 163296 with its rings fitted by Gaussians, beside the disk](https://raw.githubusercontent.com/astrojorgeluis/disco-astronomy/main/DISCO_Source_Git/docs/public/images/radial.webp)

Close the tab or the window when you finish, and the program stops by itself a few seconds later.

### On the command line

To measure one image, or every image in a folder:

```bash
disco-start AS209_continuum.fits --csv on
```

```text
[RESULT] Reference : AS209_continuum.fits  |  SNR: 97.9  |  Beam: 0.038"
         Geometry  : i = 34.9° ± 1.0°  |  PA = 85.8° ± 1.8°
         Disk size : R68 = 0.662 ± 0.289"  |  R90 = 1.044 ± 0.087"  (beam removed)
         Distance  : 121.2 ± 0.4 pc  (Gaia DR3 parallax)
         Flux      : 257.2 ± 26 mJy
         Dust mass : 106 ± 11 M_earth  (20 K, if optically thin)
```

It writes the profiles of each disk and one table with all of them, `DISCO_summary.csv`. See [how to measure a survey](https://astrojorgeluis.github.io/disco-astronomy/docs/cli/usage/).

## Can you trust the numbers?

- On the 18 single disks of DSHARP, the orientation agrees with the published one within **1.1°** (median). [See the tests, and when it fails](https://astrojorgeluis.github.io/disco-astronomy/docs/science/validation/).
- Finding and measuring a disk in a 3000 × 3000 image takes about **one second** on a laptop. The 18 disks took 30 s from the command line.
- Geometry, sizes, fluxes and masses come with an error, and the documentation says [what each error leaves out](https://astrojorgeluis.github.io/disco-astronomy/docs/science/errors/).
- DISCO warns when a result is doubtful, and says so when it finds no disk. Check thick disks near edge-on and overlapping disks yourself: most of them get a warning, but not all.

**Deprojection does not add detail.** It assumes a flat disk and stretches the image along the minor axis, with its beam and noise, and it interpolates between pixels. Check narrow or faint features in the original image. [What is lost, with numbers](https://astrojorgeluis.github.io/disco-astronomy/docs/interface/geometry/#limits).

DISCO works with continuum images. It is not made for spectral cubes, visibilities or disks seen almost edge-on.

## Cite

If DISCO helps your research, please cite it and name the version you used:

> Guzmán-Lazo, J. L. (2026). *DISCO: Deprojection Image Software for Circumstellar Objects*. Zenodo. https://doi.org/10.5281/zenodo.19999239

The [BibTeX entry](https://astrojorgeluis.github.io/disco-astronomy/docs/reference/citation/) is in the documentation.

## Help and contribute

- Something does not work? See [common problems](https://astrojorgeluis.github.io/disco-astronomy/docs/reference/troubleshooting/), or [open an issue](https://github.com/astrojorgeluis/disco-astronomy/issues). You can also write to jorge.guzman.l@usach.cl.
- Want to change the code? See [how it is organized](https://astrojorgeluis.github.io/disco-astronomy/docs/reference/architecture/).

## Credits

DISCO was developed by [**Jorge Luis Guzmán-Lazo**](https://astrojorgeluis.github.io/) within the [YEMS Millennium Nucleus](https://www.milenioyems.cl/), under the supervision of **Sebastián Pérez** and **Camilo González-Ruilova**. The images shown here are public data from the [DSHARP](https://almascience.eso.org/almadata/lp/DSHARP/) survey.

**Thanks to CARTA.** The design of the interface is inspired by [CARTA](https://cartavis.org/), the Cube Analysis and Rendering Tool for Astronomy ([Comrie et al.](https://doi.org/10.5281/zenodo.3377984)). DISCO is a separate project: it does not use CARTA's code, and the CARTA team does not endorse it. For spectral cubes and general image analysis, use CARTA.

**Use of AI.** Parts of the code, the documentation and the videos were made with the help of AI models. We say so because responsible use of AI starts with being open about it. The scientific calculations were checked against simulated disks with known answers, the published values of the DSHARP disks, and automated tests. [How they were checked](https://astrojorgeluis.github.io/disco-astronomy/docs/science/validation/).

DISCO is free software under the [MIT licence](https://github.com/astrojorgeluis/disco-astronomy/blob/main/LICENSE.md).
