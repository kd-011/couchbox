// Salad Bowl improve pass: the bowl starts stocked from a themed starter set,
// writing is optional, a count-in opens each turn, and the recap carries the
// scores from before the turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from './engine.js';
import * as rt from '../_kit/runtime.js';
import { STARTERS } from './starters.js';

const PLAYERS = ['Ana', 'Ben', 'Cy'].map((name, i) => ({ id: `p${i + 1}`, name, color: '#82c91e' }));

function newGame(mode = 'room', options = {}) {
  const t = { now: 2_000_000 };
  const ctx = () => ({ players: PLAYERS, content: {}, rng: () => 0.42, now: t.now });
  const { state } = rt.createGame(engine, { players: PLAYERS, variant: 'standard', mode, options, content: {}, rng: () => 0.42, now: t.now });
  const g = { state, t };
  g.act = (type, payload = null, from = null, host = false) => {
    const r = rt.applyAction(engine, g.state, { type, payload, from, host }, ctx());
    if (!r.error) g.state = r.state;
    return r;
  };
  g.tick = (ms) => { t.now += ms; g.state = rt.runDeadlines(engine, g.state, ctx()); };
  g.active = () => g.state.order[g.state.turnIndex];
  return g;
}

test('salad-bowl: with no writing the first turn is ready straight away from the starter bowl', () => {
  const g = newGame('room', { wordsPerPlayer: 0, starters: 10 });
  assert.equal(g.state.phase, 'ready');
  assert.equal(engine.tvView(g.state, {}).potLeft, 10);
});

test('salad-bowl: the host can skip the writing and play on the starter bowl alone', () => {
  const g = newGame('room');
  assert.equal(g.state.phase, 'submit');
  assert.equal(g.state.starters.length, 15);
  const skip = engine.hostActions(g.state, {}).find((a) => a.type === 'forceStart');
  assert.ok(skip, 'a Start now button with nothing written yet');
  assert.equal(skip.tone, 'primary');
  assert.ok(!g.act('forceStart', null, 'p1', true).error);
  assert.equal(g.state.phase, 'ready');
  assert.equal(engine.tvView(g.state, {}).potLeft, 15);
});

test('salad-bowl: the starter theme decides where the starters come from', () => {
  const g = newGame('room', { bowl: 'aussie', starters: 20 });
  assert.equal(g.state.starters.length, 20);
  for (const s of g.state.starters) assert.ok(STARTERS.aussie.includes(s), s);
  assert.equal(new Set(g.state.starters).size, 20, 'no repeats');
});

test('salad-bowl: written phrases join the starters, and a player can say they are done', () => {
  const g = newGame('room', { wordsPerPlayer: 2, starters: 5 });
  assert.ok(!g.act('submitWords', { text: 'Rubber chicken' }, 'p1').error);
  for (const id of ['p1', 'p2', 'p3']) assert.ok(!g.act('doneWriting', null, id).error);
  assert.equal(g.state.phase, 'ready');
  assert.equal(engine.tvView(g.state, {}).potLeft, 6);
});

test('salad-bowl: zero starters and zero writing still gets a bowl', () => {
  const g = newGame('room', { wordsPerPlayer: 0, starters: 0 });
  assert.equal(g.state.phase, 'ready');
  assert.ok(engine.tvView(g.state, {}).potLeft >= 10);
});

test('salad-bowl: no view but the clue-giver ever carries the bowl, starters included', () => {
  const g = newGame('room', { wordsPerPlayer: 0, starters: 10 });
  const a = g.active();
  assert.ok(!g.act('start', null, a, a === 'p1').error);
  g.tick(3_500);
  assert.equal(g.state.phase, 'turn');
  const card = g.state.turn.card;
  for (const p of PLAYERS) {
    const v = JSON.stringify(engine.playerView(g.state, p.id, {}));
    assert.equal(v.includes(card), p.id === a, `${p.id} ${p.id === a ? 'must' : 'must not'} see the card`);
    for (const s of g.state.pot) assert.ok(!v.includes(JSON.stringify(s)), 'a pot phrase leaked');
  }
  const tv = JSON.stringify(engine.tvView(g.state, {}));
  assert.ok(!tv.includes(card));
  for (const s of g.state.pot) assert.ok(!tv.includes(JSON.stringify(s)));
});

test('salad-bowl: a count-in opens the turn and the card only appears at Go', () => {
  const g = newGame('room', { wordsPerPlayer: 0, starters: 10, turnSeconds: 30 });
  const a = g.active();
  assert.ok(!g.act('start', null, a, a === 'p1').error);
  assert.equal(g.state.phase, 'countIn');
  assert.equal(g.state.timer.onEnd, 'go');
  assert.equal(engine.playerView(g.state, a, {}).card, undefined, 'no card yet');
  assert.ok(g.act('gotIt', null, a).error, 'nothing to get before Go');
  g.tick(3_500);
  assert.equal(g.state.phase, 'turn');
  assert.equal(g.state.timer.total, 30_000, 'the turn clock starts at Go');
  assert.ok(engine.playerView(g.state, a, {}).card);
});

test('salad-bowl: the recap carries the scores from before the turn', () => {
  const g = newGame('room', { wordsPerPlayer: 0, starters: 10 });
  const a = g.active();
  g.act('start', null, a, a === 'p1');
  g.tick(3_500);
  g.act('gotIt', null, a);
  g.act('endTurn', null, null, true);
  assert.equal(g.state.phase, 'turnEnd');
  const lt = engine.tvView(g.state, {}).lastTurn;
  assert.deepEqual(lt.prevScores, { p1: 0, p2: 0, p3: 0 });
  assert.equal(engine.tvView(g.state, {}).scores.find((s) => s.id === a).score, 1);
});

test('salad-bowl: the active player leaving during the count-in puts them back to ready', () => {
  const g = newGame('room', { wordsPerPlayer: 0, starters: 10 });
  const a = g.active();
  g.act('start', null, a, a === 'p1');
  assert.equal(g.state.phase, 'countIn');
  g.state = rt.removePlayerFrom(engine, g.state, a, { players: PLAYERS.filter((p) => p.id !== a), content: {}, rng: () => 0.4, now: g.t.now });
  assert.equal(g.state.phase, 'ready');
  assert.equal(g.state.pot.length, 10, 'nothing lost from the bowl');
});

test('salad-bowl: everyone saying they are done with zero starters never leaves the bowl empty', () => {
  const g = newGame('room', { wordsPerPlayer: 2, starters: 0 });
  assert.equal(g.state.phase, 'submit');
  for (const id of ['p1', 'p2', 'p3']) assert.ok(!g.act('doneWriting', null, id).error);
  assert.equal(g.state.phase, 'ready');
  assert.ok(engine.tvView(g.state, {}).potLeft >= 10);
});

test('salad-bowl: a leaver finishing the writing with an empty bowl still gets a stocked one', () => {
  const g = newGame('room', { wordsPerPlayer: 2, starters: 0 });
  g.act('doneWriting', null, 'p1');
  g.act('doneWriting', null, 'p2');
  g.state = rt.removePlayerFrom(engine, g.state, 'p3', { players: PLAYERS.slice(0, 2), content: {}, rng: () => 0.4, now: g.t.now });
  assert.equal(g.state.phase, 'ready');
  assert.ok(engine.tvView(g.state, {}).potLeft >= 10);
});
