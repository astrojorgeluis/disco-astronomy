import test from 'node:test';
import assert from 'node:assert/strict';
import { curves, guess, measured, table } from '../src/widgets/gaussians.js';

const ring = { kind: 'ring', amplitude: 2, peak_radius: 1, fwhm: 0.4, errors: { amplitude: 0.01, peak_radius: 0.002, fwhm: null }, fixed: ['fwhm'] };

test('The table draws the curve that the fit would give', () => {
  const { parts, model, residual } = curves([ring], { background: 0.5, slope: 0.1 }, [1, 1.2, 9], [2.6, NaN, 1.4]);
  assert.ok(Math.abs(model[0] - 2.6) < 1e-12 && Math.abs(model[1] - (0.62 + 1)) < 1e-12);
  assert.deepEqual(parts[0], model);
  assert.equal(residual[1], null);
  assert.ok(Math.abs(residual[2]) < 1e-9);
});
test('Values keep the digits their error supports, and held values survive', () => {
  assert.equal(measured(1.23456, 0.0123), '1.235');
  assert.equal(measured(2e-14, 0.01), '0');
  assert.equal(measured(0.000012345, null), '0.00001234');
  assert.deepEqual(guess(ring), { kind: 'ring', amplitude: 2, peak_radius: 1, fwhm: 0.4, fixed: ['fwhm'] });
  assert.equal(table([ring], 'mJy/beam').split('\n')[1], '1,ring,1,0.002,0.4,,2,0.01,fwhm');
});
