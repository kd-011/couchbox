// Tilt maths for the forehead phone: sensor angles in, "got" or "skip" out.
// Pure and DOM-free so it can be tested to the degree.
//
// "Elevation" is where the screen faces: +90 at the ceiling, -90 at the
// floor, 0 for a phone held upright. It is the vertical part of the screen's
// normal, which does not depend on how the phone is turned, so portrait and
// landscape (and a locked rotation) all read the same.

export const DOWN_DEG = 35; // this far below neutral is a nod to the floor: got it
export const UP_DEG = 35; // this far above neutral is a look at the ceiling: pass
export const NEUTRAL_DEG = 15; // back inside this band, the phone is ready for the next answer
export const LOCK_MS = 900; // after an answer nothing counts for this long
const CONFIRM = 2; // consecutive readings past a threshold; one noisy reading is nothing
const STEADY_DEG = 12; // a hold-still wobbles less than this
const MIN_SAMPLES = 5;
const BASE_LIMIT = 30; // a neutral further from upright than this is not a forehead hold

const rad = Math.PI / 180;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// beta and gamma are the deviceorientation front-back and left-right angles in degrees.
export function elevation(beta, gamma) {
  if (!isNum(beta) || !isNum(gamma)) return null;
  const up = Math.cos(beta * rad) * Math.cos(gamma * rad);
  return Math.asin(Math.max(-1, Math.min(1, up))) / rad;
}

// The hold-still before a round: `samples` are elevations. Steady gives the
// average as the player's own neutral; anything else falls back to upright.
export function calibrate(samples) {
  const s = (samples || []).filter(isNum);
  if (s.length < MIN_SAMPLES || Math.max(...s) - Math.min(...s) > STEADY_DEG) return { base: 0, steady: false };
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return { base: Math.max(-BASE_LIMIT, Math.min(BASE_LIMIT, mean)), steady: true };
}

export function newTilt(base = 0) {
  return { base, armed: true, lockedUntil: 0, run: 0, dir: null };
}

// One sensor reading at time `now` (ms). Returns the next state and the
// event, if any. One nod is one answer: after an event nothing counts until
// the lockout is over and the phone has come back to neutral.
export function step(state, elev, now) {
  const next = { ...state };
  if (!isNum(elev)) return { state: next, event: null };
  const d = elev - state.base;
  if (!state.armed) {
    if (now >= state.lockedUntil && Math.abs(d) <= NEUTRAL_DEG) next.armed = true;
    next.run = 0;
    next.dir = null;
    return { state: next, event: null };
  }
  const dir = d <= -DOWN_DEG ? 'got' : d >= UP_DEG ? 'skip' : null;
  if (!dir) {
    next.run = 0;
    next.dir = null;
    return { state: next, event: null };
  }
  next.run = dir === state.dir ? state.run + 1 : 1;
  next.dir = dir;
  if (next.run < CONFIRM) return { state: next, event: null };
  return { state: { ...next, armed: false, lockedUntil: now + LOCK_MS, run: 0, dir: null }, event: dir };
}
