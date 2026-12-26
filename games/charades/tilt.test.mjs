// The tilt maths is the whole feel of Charades, so it is a pure function:
// device angles in, "got" or "skip" out, with the calibration and debounce
// that make one nod one answer. No sensor, no DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elevation, calibrate, newTilt, step, DOWN_DEG, UP_DEG, LOCK_MS } from './tilt.js';

const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${a} is not within ${eps} of ${b}`);

// Feed a list of [ms, elevation] samples, collect the events with their time.
function run(tilt, samples) {
  const events = [];
  for (const [t, e] of samples) {
    const r = step(tilt, e, t);
    tilt = r.state;
    if (r.event) events.push([t, r.event]);
  }
  return { tilt, events };
}

test('elevation: where the screen faces, whatever way the phone is turned', () => {
  near(elevation(0, 0), 90); // flat, screen to the ceiling
  near(elevation(180, 0), -90); // flat, screen to the floor
  near(elevation(90, 0), 0); // upright portrait
  near(elevation(0, 90), 0); // upright landscape
  near(elevation(0, -90), 0); // upright landscape the other way up
  near(elevation(60, 0), 30);
  near(elevation(120, 0), -30);
  near(elevation(60, 45), Math.asin(Math.cos(Math.PI / 3) * Math.cos(Math.PI / 4)) * 180 / Math.PI);
});

test('elevation: a missing or broken reading is null, never a number', () => {
  assert.equal(elevation(null, 0), null);
  assert.equal(elevation(0, undefined), null);
  assert.equal(elevation(NaN, 10), null);
  assert.equal(elevation('x', 10), null);
});

test('calibrate: a steady hold gives its average as the neutral', () => {
  const r = calibrate([3, 4, 3, 5, 4, 3, 4, 4]);
  assert.equal(r.steady, true);
  near(r.base, 3.75);
});

test('calibrate: a shaky hold, or too few readings, falls back to upright', () => {
  assert.deepEqual(calibrate([-20, 30, 0, 12, -8, 25, 3, -15]), { base: 0, steady: false });
  assert.deepEqual(calibrate([4, 4, 4]), { base: 0, steady: false });
  assert.deepEqual(calibrate([]), { base: 0, steady: false });
});

test('calibrate: a hold that is not near upright is clamped, not trusted', () => {
  assert.equal(calibrate([70, 71, 70, 69, 70, 71, 70, 70]).base, 30);
  assert.equal(calibrate([-70, -71, -70, -69, -70, -71, -70, -70]).base, -30);
});

test('tilting the screen to the floor is correct, to the ceiling is a pass', () => {
  let r = run(newTilt(0), [[0, 0], [20, -DOWN_DEG - 5], [40, -DOWN_DEG - 8]]);
  assert.deepEqual(r.events.map((e) => e[1]), ['got']);
  r = run(newTilt(0), [[0, 0], [20, UP_DEG + 5], [40, UP_DEG + 8]]);
  assert.deepEqual(r.events.map((e) => e[1]), ['skip']);
});

test('the thresholds are relative to the calibrated neutral', () => {
  const none = run(newTilt(20), [[0, 20], [20, -10], [40, -10], [60, -10]]);
  assert.equal(none.events.length, 0, '30 degrees below a neutral of 20 is not enough');
  const got = run(newTilt(20), [[0, 20], [20, -DOWN_DEG + 20 - 2], [40, -DOWN_DEG + 20 - 2]]);
  assert.deepEqual(got.events.map((e) => e[1]), ['got']);
});

test('a single noisy reading never counts', () => {
  const r = run(newTilt(0), [[0, 0], [20, -80], [40, 0], [60, 80], [80, 0], [100, 0]]);
  assert.deepEqual(r.events, []);
});

test('one nod is one answer: holding the tilt does not repeat', () => {
  const r = run(newTilt(0), [[0, 0], [20, -50], [40, -50], [60, -50], [500, -50], [2000, -50], [4000, -50]]);
  assert.deepEqual(r.events.map((e) => e[1]), ['got']);
});

test('the swing back, and any overshoot, inside the lockout is ignored', () => {
  const r = run(newTilt(0), [
    [0, 0], [20, -50], [40, -50], // the nod: got
    [200, -10], [300, 10], // coming back up
    [400, UP_DEG + 10], [420, UP_DEG + 12], // overshoot into the pass zone, well inside the lockout
    [500, 0],
  ]);
  assert.deepEqual(r.events.map((e) => e[1]), ['got']);
});

test('after the lockout it re-arms once the phone is back at neutral, and not before', () => {
  const nod = [[0, 0], [20, -50], [40, -50]];
  // Still tilted down after the lockout: no second answer, however long.
  let r = run(newTilt(0), [...nod, [40 + LOCK_MS + 100, -50], [40 + LOCK_MS + 200, -50]]);
  assert.equal(r.events.length, 1);
  // Back to neutral after the lockout, then a pass.
  const t = 40 + LOCK_MS + 100;
  r = run(newTilt(0), [...nod, [t, 0], [t + 20, 0], [t + 100, UP_DEG + 6], [t + 120, UP_DEG + 6]]);
  assert.deepEqual(r.events.map((e) => e[1]), ['got', 'skip']);
});

test('back at neutral inside the lockout does not re-arm early', () => {
  const r = run(newTilt(0), [[0, 0], [20, -50], [40, -50], [100, 0], [150, 0], [200, UP_DEG + 6], [220, UP_DEG + 6]]);
  assert.deepEqual(r.events.map((e) => e[1]), ['got']);
});

test('step is pure: it never changes the state it was given', () => {
  const s = newTilt(5);
  const copy = structuredClone(s);
  step(s, -60, 10);
  step(s, -60, 20);
  assert.deepEqual(s, copy);
});

test('a reading that is not a number is skipped, not treated as a tilt', () => {
  const r = step(newTilt(0), null, 10);
  assert.equal(r.event, null);
});
