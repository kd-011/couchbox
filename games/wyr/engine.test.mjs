// Would You Rather: the split is on the TV the moment the last vote lands, and the Deadly "lesser evil" packs exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import * as rt from '../_kit/runtime.js';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const g = await loadGame(GAMES_DIR, 'wyr');
const engine = g.engine;

function game({ variant = 'standard' } = {}) {
  const players = ['Ana', 'Ben', 'Cy'].map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const ctx = () => ({ players, content: g.content, rng: () => 0.3, now: 1_700_000_000_000 });
  const created = rt.createGame(engine, { players, variant, mode: 'room', options: { rounds: 5 }, content: g.content, rng: () => 0.3, now: 1_700_000_000_000 });
  assert.ok(!created.error, created.error);
  const h = { state: created.state, ctx };
  h.act = (type, payload, from, host = false) => {
    const r = rt.applyAction(engine, h.state, { type, payload, from, host, system: false }, ctx());
    if (r.state) h.state = r.state;
    return r;
  };
  h.tv = () => rt.tvViewOf(engine, h.state, ctx());
  return h;
}

test('the TV holds the vote blind, then shows the whole split the moment the last vote lands', () => {
  const h = game();
  h.act('vote', 'a', 'p0');
  h.act('vote', 'a', 'p1');
  assert.equal(h.tv().phase, 'vote');
  assert.equal(h.tv().reveal, null, 'no split before the last vote');
  assert.equal(h.tv().picks, null, 'no picks on a room TV');
  h.act('vote', 'b', 'p2');
  const tv = h.tv();
  assert.equal(tv.phase, 'reveal');
  assert.deepEqual(tv.reveal.a, ['p0', 'p1']);
  assert.deepEqual(tv.reveal.b, ['p2']);
  assert.equal(tv.round, 1, 'the round stays put until the host moves on');
});

test('the reveal carries the scores from before the round, so gains can count up', () => {
  const h = game();
  h.act('vote', 'a', 'p0'); h.act('vote', 'a', 'p1'); h.act('vote', 'b', 'p2');
  h.act('next', null, 'p0', true);
  h.act('vote', 'a', 'p0'); h.act('vote', 'a', 'p1'); h.act('vote', 'b', 'p2');
  assert.deepEqual(h.tv().prevScores, { p0: 1, p1: 1, p2: 0 });
});

test('the final names the people who share the lead', () => {
  const h = game();
  h.state.options.rounds = 1;
  h.act('vote', 'a', 'p0'); h.act('vote', 'a', 'p1'); h.act('vote', 'b', 'p2');
  h.act('finish', null, 'p0', true);
  assert.deepEqual(h.tv().final.winners.sort(), ['p0', 'p1']);
});

test('three "lesser evil" packs for the Deadly tier, both sides bad, deep as the rest', () => {
  const harsh = [...g.curated.values()].filter((p) => p.tags.includes('lesser evil'));
  assert.ok(harsh.length >= 3, `${harsh.length} lesser-evil packs, want 3`);
  for (const p of harsh) assert.ok(p.content.pairs.length >= 40, `${p.id}: ${p.content.pairs.length} pairs`);
});
