// Truth or Dare: skipping must read as a choice with a price, on every tier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import * as rt from '../_kit/runtime.js';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const g = await loadGame(GAMES_DIR, 'tod');
const engine = g.engine;

function game(variant) {
  const players = ['Ana', 'Ben', 'Cy'].map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const ctx = () => ({ players, content: g.content, rng: () => 0.9, now: 1_700_000_000_000 });
  const created = rt.createGame(engine, { players, variant, mode: 'room', options: { spice: 'mild', turnsEach: 2 }, content: g.content, rng: () => 0.9, now: 1_700_000_000_000 });
  assert.ok(!created.error, created.error);
  const h = { state: created.state, ctx };
  h.act = (type, payload, from, host = true) => {
    const r = rt.applyAction(engine, h.state, { type, payload, from, host, system: false }, ctx());
    if (r.state) h.state = r.state;
    assert.ok(!r.error, r.error);
    return r;
  };
  h.tv = () => rt.tvViewOf(engine, h.state, ctx());
  h.bar = () => rt.hostActionsOf(engine, h.state, ctx());
  h.turn = (outcome) => { h.act('choose', 'dare'); h.act('resolve', outcome); };
  return h;
}

test('the skip button says it is a skip and what it costs, per tier', () => {
  for (const [variant, line] of [['standard', 'Skip it'], ['drinking', 'Skip, drink 2'], ['deadly', 'Skip, drink 2']]) {
    const h = game(variant);
    h.act('choose', 'truth');
    const skip = h.bar().find((a) => a.type === 'resolve' && a.payload === 'skip');
    assert.equal(skip.label, line, variant);
    assert.equal(h.tv().skipLine, line, `${variant}: the view carries the same line for the phone`);
  }
});

test('Deadly: once the free skip is spent the button says it is a shot', () => {
  const h = game('deadly');
  const first = h.state.order[0];
  h.turn('skip'); h.act('next', null, null);
  h.turn('did'); h.act('next', null, null);
  h.turn('did'); h.act('next', null, null);
  h.act('choose', 'truth');
  assert.equal(h.tv().current, first, 'second lap, the same player is up');
  assert.equal(h.bar().find((a) => a.payload === 'skip').label, 'Skip, take a shot');
  assert.equal(h.tv().skipLine, 'Skip, take a shot');
});

test('the card is drawn once per turn: the view carries a prompt id the client can key a reveal on', () => {
  const h = game('standard');
  h.act('choose', 'dare');
  const id1 = h.tv().prompt.promptId;
  h.act('resolve', 'did'); h.act('next', null, null);
  h.act('choose', 'dare');
  assert.notEqual(h.tv().prompt.promptId, id1);
});

test('the reveal carries the scores from before the turn, so gains can count up', () => {
  const h = game('standard');
  h.turn('did');
  assert.deepEqual(Object.values(h.tv().prevScores).sort(), [0, 0, 0]);
  h.act('next', null, null);
  h.turn('did');
  assert.deepEqual(Object.values(h.tv().prevScores).sort(), [0, 0, 1]);
});

test('the final names the people who share the lead', () => {
  const h = game('standard');
  h.state.options.turnsEach = 1;
  for (let i = 0; i < 3; i++) { h.turn(i === 2 ? 'skip' : 'did'); h.act('next', null, null); }
  assert.equal(h.tv().phase, 'final');
  assert.equal(h.tv().final.winners.length, 2);
});
