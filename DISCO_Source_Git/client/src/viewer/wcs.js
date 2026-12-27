/**
 * Lightweight celestial WCS (TAN/SIN) from FITS header keyword list.
 * Expects header rows: [{key, value, comment}, ...] from /api/header.
 */

function hdrMap(headerList) {
  const m = {};
  for (const row of headerList || []) {
    if (row?.key) m[String(row.key).trim().toUpperCase()] = row.value;
  }
  return m;
}

function num(v, fallback = NaN) {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

function degToHms(raDeg) {
  let h = ((raDeg / 15) % 24 + 24) % 24;
  const hh = Math.floor(h);
  h = (h - hh) * 60;
  const mm = Math.floor(h);
  const ss = (h - mm) * 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${ss.toFixed(3).padStart(6, '0')}`;
}

function degToDms(decDeg) {
  const sign = decDeg < 0 ? '-' : '+';
  let d = Math.abs(decDeg);
  const dd = Math.floor(d);
  d = (d - dd) * 60;
  const mm = Math.floor(d);
  const ss = (d - mm) * 60;
  return `${sign}${String(dd).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${ss.toFixed(2).padStart(5, '0')}`;
}

/**
 * Build a simple 2D celestial WCS from header keywords.
 * Returns null if insufficient keywords.
 */
export function parseWcs(headerList) {
  const h = hdrMap(headerList);
  const crval1 = num(h.CRVAL1);
  const crval2 = num(h.CRVAL2);
  const crpix1 = num(h.CRPIX1, 1);
  const crpix2 = num(h.CRPIX2, 1);
  if (!Number.isFinite(crval1) || !Number.isFinite(crval2)) return null;

  let cd11; let cd12; let cd21; let cd22;
  if (h.CD1_1 != null || h.CD2_2 != null) {
    cd11 = num(h.CD1_1, 0);
    cd12 = num(h.CD1_2, 0);
    cd21 = num(h.CD2_1, 0);
    cd22 = num(h.CD2_2, 0);
  } else {
    const cdelt1 = num(h.CDELT1, NaN);
    const cdelt2 = num(h.CDELT2, NaN);
    if (!Number.isFinite(cdelt1) || !Number.isFinite(cdelt2)) return null;
    const pc11 = num(h.PC1_1, 1);
    const pc12 = num(h.PC1_2, 0);
    const pc21 = num(h.PC2_1, 0);
    const pc22 = num(h.PC2_2, 1);
    cd11 = cdelt1 * pc11;
    cd12 = cdelt1 * pc12;
    cd21 = cdelt2 * pc21;
    cd22 = cdelt2 * pc22;
  }

  const frame = celestialFrame(h);
  if (!frame) return null;
  const ctype1 = String(h.CTYPE1 || 'RA---TAN').toUpperCase();
  if (/^(GLON|GLAT|ELON|ELAT)/.test(ctype1)) return null;
  if (!ctype1.includes('TAN') && !ctype1.includes('SIN')) return null;
  const projection = ctype1.includes('SIN') ? 'SIN' : 'TAN';
  const pixelScale = Math.sqrt(Math.abs(cd11*cd22-cd12*cd21)) * 3600; // arcsec

  return {
    crval1, crval2, crpix1, crpix2,
    cd11, cd12, cd21, cd22,
    projection,
    pixelScale,
    frame,
  };
}

/** FITS defaults: an explicit RADESYS wins, otherwise EQUINOX decides. */
function celestialFrame(h) {
  const equinox = num(h.EQUINOX ?? h.EPOCH, NaN);
  const name = String(h.RADESYS ?? h.RADECSYS ?? '').trim().toUpperCase()
    || (Number.isFinite(equinox) ? (equinox < 1984 ? 'FK4' : 'FK5') : 'ICRS');
  if (name === 'ICRS') return 'ICRS';
  // Other equinoxes need precession; those files use the calibrated matrix.
  if (name === 'FK5' && (!Number.isFinite(equinox) || equinox === 2000)) return 'FK5';
  return null;
}

// IAU frame bias between ICRS and FK5 J2000 (about 23 mas).
const ICRS_TO_FK5 = [
  [0.99999999999999278, -1.1102233297408340e-7, -4.4118044980967761e-8],
  [1.1102233723050031e-7, 0.99999999999998912, 9.6477922540797404e-8],
  [4.4118034269763241e-8, -9.6477927438885184e-8, 0.99999999999999434],
];
function rotateWorld({ ra, dec }, transpose) {
  const d = Math.PI / 180, c = Math.cos(dec * d);
  const v = [c * Math.cos(ra * d), c * Math.sin(ra * d), Math.sin(dec * d)];
  const r = [0, 1, 2].map(i => v.reduce(
    (sum, value, j) => sum + value * (transpose ? ICRS_TO_FK5[j][i] : ICRS_TO_FK5[i][j]), 0));
  return {
    ra: (Math.atan2(r[1], r[0]) / d + 360) % 360,
    dec: Math.atan2(r[2], Math.hypot(r[0], r[1])) / d,
  };
}
/** Physical positions are exchanged in ICRS, like the server's disk centre. */
export function pixToIcrs(wcs, x, y) {
  const world = pixToWorld(wcs, x, y);
  return world && wcs.frame === 'FK5' ? rotateWorld(world, true) : world;
}
export function icrsToPix(wcs, ra, dec) {
  const world = wcs?.frame === 'FK5' ? rotateWorld({ ra, dec }, false) : { ra, dec };
  return worldToPix(wcs, world.ra, world.dec);
}

/** Pixel (0-based array coords) → RA/Dec degrees in the header's own frame. */
export function pixToWorld(wcs, x, y) {
  if (!wcs) return null;
  // FITS CRPIX is 1-based
  const dx = (x + 1) - wcs.crpix1;
  const dy = (y + 1) - wcs.crpix2;
  const xi = (wcs.cd11 * dx + wcs.cd12 * dy) * (Math.PI / 180);
  const eta = (wcs.cd21 * dx + wcs.cd22 * dy) * (Math.PI / 180);
  const ra0 = wcs.crval1 * (Math.PI / 180);
  const dec0 = wcs.crval2 * (Math.PI / 180);

  let ra; let dec;
  if (wcs.projection === 'SIN') {
    const rho = Math.hypot(xi, eta);
    const c = Math.asin(Math.min(1, rho));
    if (rho < 1e-12) {
      ra = ra0;
      dec = dec0;
    } else {
      dec = Math.asin(Math.cos(c) * Math.sin(dec0) + (eta * Math.sin(c) * Math.cos(dec0)) / rho);
      ra = ra0 + Math.atan2(xi * Math.sin(c), rho * Math.cos(dec0) * Math.cos(c) - eta * Math.sin(dec0) * Math.sin(c));
    }
  } else {
    // TAN
    const r = Math.hypot(xi, eta);
    const c = Math.atan(r);
    if (r < 1e-12) {
      ra = ra0;
      dec = dec0;
    } else {
      dec = Math.asin(Math.cos(c) * Math.sin(dec0) + (eta * Math.sin(c) * Math.cos(dec0)) / r);
      ra = ra0 + Math.atan2(xi * Math.sin(c), r * Math.cos(dec0) * Math.cos(c) - eta * Math.sin(dec0) * Math.sin(c));
    }
  }
  let raDeg = (ra * 180) / Math.PI;
  const decDeg = (dec * 180) / Math.PI;
  raDeg = ((raDeg % 360) + 360) % 360;
  return { ra: raDeg, dec: decDeg, raStr: degToHms(raDeg), decStr: degToDms(decDeg) };
}

export function formatOffsetArcsec(dxPix, dyPix, pixelScale) {
  if (!pixelScale) return null;
  return {
    x: dxPix * pixelScale,
    y: dyPix * pixelScale,
  };
}

/** Nice tick generator for axis labels. */
export function niceTicks(lo, hi, target = 5) {
  if (!(hi > lo)) return [lo];
  const span = hi - lo;
  const step0 = span / Math.max(target, 1);
  const mag = 10 ** Math.floor(Math.log10(step0));
  const norm = step0 / mag;
  let step;
  if (norm < 1.5) step = mag;
  else if (norm < 3) step = 2 * mag;
  else if (norm < 7) step = 5 * mag;
  else step = 10 * mag;
  const start = Math.ceil(lo / step) * step;
  const ticks = [];
  for (let v = start; v <= hi + step * 0.5; v += step) ticks.push(v);
  return ticks;
}

export { degToHms, degToDms };

/** Header-frame RA/Dec to zero-based pixels, inverse of pixToWorld for TAN/SIN. */
export function worldToPix(wcs, ra, dec) {
  if (!wcs) return null;
  const d = Math.PI / 180, dra = (ra - wcs.crval1) * d;
  const lat = dec*d, lat0 = wcs.crval2*d;
  const l = Math.cos(lat)*Math.sin(dra);
  const m = Math.sin(lat)*Math.cos(lat0)-Math.cos(lat)*Math.sin(lat0)*Math.cos(dra);
  const n = Math.sin(lat)*Math.sin(lat0)+Math.cos(lat)*Math.cos(lat0)*Math.cos(dra);
  if (n <= 0) return null;
  const xi = (wcs.projection === 'SIN' ? l : l/n)/d;
  const eta = (wcs.projection === 'SIN' ? m : m/n)/d;
  const det = wcs.cd11*wcs.cd22-wcs.cd12*wcs.cd21;
  if (Math.abs(det) < 1e-20) return null;
  return { x: (wcs.cd22*xi-wcs.cd12*eta)/det+wcs.crpix1-1,
           y: (-wcs.cd21*xi+wcs.cd11*eta)/det+wcs.crpix2-1 };
}
