// public/js/clock.js: estimating the server's clock from ping round trips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClock } from '../public/js/clock.js';

test('no samples, no offset', () => {
  const c = createClock();
  assert.equal(c.offset(), null);
  assert.equal(c.rtt(), null);
});

test('the offset is the server time plus half the round trip, minus when the answer landed', () => {
  const c = createClock();
  // The phone's clock reads 10_000 less than the server's; the link is 300 ms each way.
  c.sample({ sent: 1_000, recv: 1_600, server: 1_000 + 10_000 + 300 });
  assert.equal(c.offset(), 10_000);
  assert.equal(c.rtt(), 600);
});

test('the fastest recent round trip wins: a spike does not move the clock', () => {
  const c = createClock();
  c.sample({ sent: 0, recv: 80, server: 5_040 });
  c.sample({ sent: 10_000, recv: 12_000, server: 15_000 + 1_900 });
  assert.equal(c.offset(), 5_000);
  assert.equal(c.rtt(), 2_000, 'the latest round trip is still the one reported');
});

test('old samples age out, so a phone that changed network re-learns its clock', () => {
  const c = createClock({ keep: 3 });
  c.sample({ sent: 0, recv: 20, server: 1_010 });
  for (let i = 1; i <= 3; i++) c.sample({ sent: i * 1_000, recv: i * 1_000 + 200, server: i * 1_000 + 2_000 + 100 });
  assert.equal(c.offset(), 2_000);
});

test('nonsense samples are dropped', () => {
  const c = createClock();
  c.sample({ sent: 100, recv: 50, server: 0 });
  c.sample({ sent: NaN, recv: 5, server: 5 });
  assert.equal(c.offset(), null);
});
