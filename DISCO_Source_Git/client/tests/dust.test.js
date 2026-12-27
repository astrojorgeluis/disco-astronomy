import test from 'node:test';
import assert from 'node:assert/strict';
import { dustMass, dustMassError, fluxError, headerFrequency, withError } from '../src/viewer/dust.js';
test('Dust mass agrees with the command line and needs every value', () => {
  // AS 209 as measured by disco-start: 0.2549779 Jy, 121.245 pc, 231.2207 GHz.
  assert.ok(Math.abs(dustMass(0.2549779, 121.245, 231.2207e9) - 105.2) < 0.1);
  assert.equal(dustMass(-1, 140, 230e9), null);
  assert.equal(dustMass(0.1, 140, null), null);
  assert.equal(dustMass(0.1, undefined, 230e9), null);
});
test('The frequency comes from the header or is missing, never assumed', () => {
  assert.equal(headerFrequency([{ key: 'RESTFRQ', value: '231e9' }]), 231e9);
  assert.equal(headerFrequency([{ key: 'CTYPE3', value: 'FREQ' }, { key: 'CRVAL3', value: '3.4e11' }]), 3.4e11);
  assert.equal(headerFrequency([{ key: 'CTYPE3', value: 'STOKES' }, { key: 'CRVAL3', value: '1' }]), null);
  const both = [{ key: 'RESTFRQ', value: '231e9' }, { key: 'CTYPE3', value: 'FREQ' }, { key: 'CRVAL3', value: '239' }, { key: 'CUNIT3', value: 'GHz' }];
  assert.equal(headerFrequency(both), 239e9);
  assert.equal(headerFrequency([...both, { key: 'DISCO FREQUENCY', value: '240e9' }]), 240e9);
  assert.equal(headerFrequency(null), null);
});
test('Errors of flux and mass, and the digits they support', () => {
  const error = fluxError(0.257, 0.0005, 10);
  assert.ok(Math.abs(error - 0.0257) < 1e-4);
  assert.equal(fluxError(0.257, undefined, 10), null);
  assert.ok(Math.abs(dustMassError(100, 0.257, error, 121, 1.21) - Math.hypot(10, 2)) < 0.05);
  assert.equal(dustMassError(100, 0.257, null, 121, 1), null);
  assert.equal(withError(105.6, 10.7), '106 ± 11');
  assert.equal(withError(0.66203, 0.0143), '0.662 ± 0.014');
  assert.equal(withError(105.6, null), '106');
});
