// Tune In improve pass: spectrums that split the room, every guess shown on
// the reveal, and the scores from before the round.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as engine from './engine.js';
import * as rt from '../_kit/runtime.js';

const dir = new URL('./', import.meta.url);
const content = JSON.parse(readFileSync(new URL('content.json', dir), 'utf8'));
const PLAYERS = ['Ana', 'Ben', 'Cy', 'Di'].map((name, i) => ({ id: `p${i + 1}`, name, color: '#f08c00' }));

function packs() {
  return readdirSync(new URL('packs/', dir)).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(`packs/${f}`, dir), 'utf8')));
}

test('tune-in: the three room-splitting packs exist with 40 or more spectrums each', () => {
  const byId = Object.fromEntries(packs().map((p) => [p.id, p]));
  for (const id of ['aussie-places', 'age-and-stage', 'food-fights']) {
    assert.ok(byId[id], `pack ${id}`);
    assert.ok(byId[id].content.spectrums.length >= 40, `${id} has ${byId[id].content.spectrums.length}`);
  }
});

test('tune-in: no spectrum repeats across the built-in deck and every pack', () => {
  const seen = new Map();
  const dupes = [];
  const add = (where, s) => {
    const k = `${s.left}|${s.right}`.toLowerCase();
    if (seen.has(k)) dupes.push(`${where} repeats ${seen.get(k)}: ${k}`);
    else seen.set(k, where);
  };
  content.spectrums.forEach((s) => add('content', s));
  for (const p of packs()) p.content.spectrums.forEach((s) => add(p.id, s));
  assert.deepEqual(dupes, []);
});

function newRoomGame(rounds = 4) {
  const t = { now: 3_000_000 };
  const ctx = () => ({ players: PLAYERS, content, rng: () => 0.5, now: t.now });
  const { state } = rt.createGame(engine, { players: PLAYERS, variant: 'standard', mode: 'room', options: { rounds }, content, rng: () => 0.5, now: t.now });
  const g = { state };
  g.act = (type, payload = null, from = null, host = false) => {
    const r = rt.applyAction(engine, g.state, { type, payload, from, host }, ctx());
    assert.ok(!r.error, r.error);
    g.state = r.state;
  };
  return g;
}

test('tune-in: the reveal shows where every guesser put their dial, and the scores from before', () => {
  const g = newRoomGame();
  const psy = g.state.order[g.state.psychicIndex];
  g.act('giveClue', { text: 'warm' }, psy);
  const guessers = PLAYERS.map((p) => p.id).filter((id) => id !== psy);
  const target = g.state.target;
  const values = { [guessers[0]]: target, [guessers[1]]: target, [guessers[2]]: target };
  for (const id of guessers) g.act('setDial', { value: values[id] }, id);
  assert.equal(g.state.phase, 'result');
  const tv = engine.tvView(g.state, {});
  assert.deepEqual(tv.result.dials, values);
  assert.deepEqual(tv.prevScores, { p1: 0, p2: 0, p3: 0, p4: 0 });
  assert.equal(tv.scores.find((s) => s.id === psy).score, 3);
});

test('tune-in: dials stay private until the reveal', () => {
  const g = newRoomGame();
  const psy = g.state.order[g.state.psychicIndex];
  g.act('giveClue', { text: 'warm' }, psy);
  const [a, b] = PLAYERS.map((p) => p.id).filter((id) => id !== psy);
  g.act('setDial', { value: 77 }, a);
  const view = JSON.stringify(engine.playerView(g.state, b, {}));
  assert.ok(!view.includes('77'), 'another guesser dial must not leak');
  assert.equal(engine.tvView(g.state, {}).result, null);
});
