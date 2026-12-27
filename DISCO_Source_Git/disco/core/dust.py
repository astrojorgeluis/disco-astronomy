"""Dust mass from the continuum flux, for emission that is optically thin."""

from __future__ import annotations

import astropy.constants as const
import astropy.units as u
import numpy as np

TEMPERATURE = 20.0  # K
KAPPA = 2.3  # cm^2 per gram of dust at 230 GHz (Beckwith et al. 1990)
KAPPA_FREQ = 230e9
BETA = 1.0


def dust_mass_error(mass, flux_jy, flux_err, distance_pc, distance_err=None):
    """Error of the mass from the flux and the distance alone.

    Temperature, opacity and optical depth can change the mass far more.
    """
    if not mass or not flux_err:
        return None
    return float(mass * np.hypot(flux_err / flux_jy, 2 * (distance_err or 0) / distance_pc))


def dust_mass(flux_jy, distance_pc, freq_hz, temperature=TEMPERATURE, kappa=KAPPA):
    """Dust mass in Earth masses: F d^2 / (kappa B(T)), a lower limit where the disk is thick.

    ``kappa`` is the opacity at 230 GHz in cm^2 per gram of dust and grows linearly with
    frequency. Returns ``None`` unless every quantity is positive.
    """
    values = (flux_jy, distance_pc, freq_hz, temperature, kappa)
    if any(v is None or not np.isfinite(v) or v <= 0 for v in values):
        return None
    freq = freq_hz * u.Hz
    planck = 2 * const.h * freq**3 / const.c**2 / np.expm1((const.h * freq / const.k_B / (temperature * u.K)).to_value(""))
    opacity = kappa * (freq_hz / KAPPA_FREQ) ** BETA * u.cm**2 / u.g
    mass = flux_jy * u.Jy * (distance_pc * u.pc) ** 2 / (opacity * planck)
    return float(mass.to_value(u.M_earth))
