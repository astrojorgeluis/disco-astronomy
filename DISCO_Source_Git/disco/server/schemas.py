"""Pydantic request/response schemas for the DISCO API."""

from __future__ import annotations

from typing import Annotated, Any, Literal, Optional

from pydantic import BaseModel, Field


class Gaussian(BaseModel):
    """A ring to start the fit from; the values named in ``fixed`` do not change."""

    amplitude: float = Field(allow_inf_nan=False)
    peak_radius: float = Field(ge=0, allow_inf_nan=False)
    fwhm: float = Field(gt=0, allow_inf_nan=False)
    kind: Literal["centre", "ring", "extended"] = "ring"
    fixed: list[Literal["amplitude", "peak_radius", "fwhm"]] = []


Guesses = Annotated[list[Gaussian], Field(min_length=1, max_length=20)]


class PipelineParams(BaseModel):
    image_id: Optional[str] = None
    cx: float = Field(allow_inf_nan=False)
    cy: float = Field(allow_inf_nan=False)
    pa: float = Field(allow_inf_nan=False)
    incl: float = Field(ge=0, lt=90, allow_inf_nan=False)
    rout: float = Field(gt=0, allow_inf_nan=False)
    fov_arcsec: Optional[float] = Field(default=None, gt=0, allow_inf_nan=False)
    fit_rmin: float = Field(default=0.0, ge=0, allow_inf_nan=False)
    fit_rmax: float = Field(default=0.0, ge=0, allow_inf_nan=False)
    fit_components: int = Field(default=1, ge=0, le=10, description="0 finds the number of Gaussians")
    fit_guesses: Optional[Guesses] = None
    fit_baseline: Literal["none", "constant", "linear"] = "constant"
    incl_err: Optional[float] = Field(default=None, ge=0, le=90, allow_inf_nan=False)
    pa_err: Optional[float] = Field(default=None, ge=0, le=90, allow_inf_nan=False)
    centre_err: Optional[float] = Field(default=None, ge=0, allow_inf_nan=False)


class OptimizeParams(BaseModel):
    image_id: Optional[str] = None
    cx: float = Field(allow_inf_nan=False)
    cy: float = Field(allow_inf_nan=False)
    pa: float = Field(allow_inf_nan=False)
    incl: float = Field(ge=0, lt=90, allow_inf_nan=False)
    rout: float = Field(gt=0, allow_inf_nan=False)
    fov_arcsec: Optional[float] = Field(default=None, gt=0, allow_inf_nan=False)
    fit_rmin: float = Field(default=0.0, ge=0, allow_inf_nan=False)
    fit_rmax: float = Field(default=0.0, ge=0, allow_inf_nan=False)


class LoadLocalParams(BaseModel):
    filename: str


class PlotParams(BaseModel):
    image_id: Optional[str] = None
    type: str
    bias: float = Field(default=0.5, ge=0, le=1)
    contrast: float = Field(default=1.0, gt=0, le=10)
    invert: bool = False
    nan_color: str = "#242a30"
    cmap: str = "magma"
    stretch: str = "asinh"
    vmax_percentile: Optional[float] = None
    vmin: Optional[float] = None
    vmax: Optional[float] = None
    contours: bool = False
    contour_levels: int = 5
    show_beam: bool = False
    show_grid: bool = False
    show_axes: bool = True
    show_colorbar: bool = True
    title: Optional[str] = ""
    dpi: int = 150
    format: str = "png"  # png | pdf | svg


class PixelProbeParams(BaseModel):
    image_id: Optional[str] = None
    x: float
    y: float
    product: str = "data"  # data uses original; others use results


class RegionStatsParams(BaseModel):
    image_id: Optional[str] = None
    region: dict[str, Any]
    product: str = "data"


class SetActiveParams(BaseModel):
    image_id: str


class SessionRestoreParams(BaseModel):
    state: dict[str, Any]


class FigurePanel(BaseModel):
    type: str
    cmap: str = "magma"
    stretch: str = "asinh"
    vmin: Optional[float] = None
    vmax: Optional[float] = None
    title: str = ""
    show_beam: bool = True
    show_colorbar: bool = True
    show_axes: bool = True


class FigureRequest(BaseModel):
    image_id: Optional[str] = None
    panels: list[FigurePanel] = Field(default_factory=list)
    ncols: int = 2
    dpi: int = 150
    format: str = "png"
    title: str = ""
