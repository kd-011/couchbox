// Quiz Show improve pass: a count-in before every question, the scores from
// before each round for the standings to count up from, and phone and TV
// always agreeing on the points.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as engine from './engine.js';
import * as rt from '../_kit/runtime.js';

const content = JSON.parse(readFileSync(new URL('content.json', import.meta.url), 'utf8'));
const PLAYERS = ['Ana', 'Ben', 'Cy'].map((name, i) => ({ id: `p${i + 1}`, name, color: '#5b8cff' }));

function newGame(mode = 'room', options = {}) {
  const t = { now: 4_000_000 };
  const rng = (() => { let s = 7; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
  const ctx = () => ({ players: PLAYERS, content, rng, now: t.now });
  const { state } = rt.createGame(engine, { players: PLAYERS, variant: 'standard', mode, options: { length: 'quick', ...options }, content, rng, now: t.now });
  const g = { state, t, rng };
  g.act = (type, payload = null, from = null, host = false) => {
    const r = rt.applyAction(engine, g.state, { type, payload, from, host }, ctx());
    if (!r.error) g.state = r.state;
    return r;
  };
  g.tick = (ms) => { t.now += ms; g.state = rt.runDeadlines(engine, g.state, ctx()); };
  return g;
}

function pickTile(g, type) {
  const tile = g.state.board.find((x) => !x.used && (!type || x.type === type));
  const r = g.act('pickTile', tile.id, 'p1', true);
  assert.ok(!r.error, r.error);
  return tile;
}

test('quiz-show: a count-in comes before every round, with no question text yet', () => {
  for (const type of ['multiple', 'buzzer', 'truefalse', 'emoji']) {
    const g = newGame('room');
    const tile = g.state.board.find((x) => x.type === type);
    if (!tile) continue;
    assert.ok(!g.act('pickTile', tile.id, 'p1', true).error);
    assert.equal(g.state.phase, 'countIn', type);
    assert.equal(g.state.timer.onEnd, 'go');
    const q = g.state.round.question;
    for (const v of [engine.tvView(g.state, {}), engine.playerView(g.state, 'p2', {})]) {
      assert.equal(v.phase, 'countIn');
      assert.equal(v.round.categoryLabel, tile.label);
      assert.ok(!JSON.stringify(v).includes(JSON.stringify(q.text)), 'the question waits for Go');
    }
    assert.ok(g.act('answer', 0, 'p1').error, 'no answers before Go');
    assert.ok(g.act('buzz', null, 'p1').error, 'no buzzing before Go');
    g.tick(3_500);
    assert.equal(g.state.phase, type === 'buzzer' ? 'buzzer' : 'question', type);
  }
});

test('quiz-show: speed scoring runs from Go, not from the tile pick', () => {
  const g = newGame('room');
  pickTile(g, 'multiple');
  g.tick(3_500);
  const q = g.state.round.question;
  for (const id of ['p1', 'p2', 'p3']) g.act('answer', q.answer, id);
  assert.equal(g.state.phase, 'reveal');
  const pts = engine.tvView(g.state, {}).round.results.map((r) => r.points);
  assert.ok(pts.every((p) => p === 1000), `instant answers after Go score full marks, got ${pts}`);
});

test('quiz-show: the standings carry the scores from before the round', () => {
  const g = newGame('room');
  pickTile(g, 'multiple');
  g.tick(3_500);
  const q = g.state.round.question;
  g.act('answer', q.answer, 'p1');
  g.act('answer', (q.answer + 1) % q.options.length, 'p2');
  g.act('answer', (q.answer + 1) % q.options.length, 'p3');
  g.act('continue', null, 'p1', true);
  assert.equal(g.state.phase, 'leaderboard');
  const tv = engine.tvView(g.state, {});
  assert.deepEqual(tv.prevScores, { p1: 0, p2: 0, p3: 0 });
  assert.equal(tv.scores.find((s) => s.id === 'p1').score, 1000);
});

test('quiz-show: the phone and the TV show the same points in every phase of a bot game', () => {
  const g = newGame('room');
  const ctx = () => ({ players: PLAYERS, content, rng: g.rng, now: g.t.now });
  for (let i = 0; i < 400 && g.state.phase !== 'final'; i++) {
    const tv = engine.tvView(g.state, ctx());
    for (const p of PLAYERS) {
      const pv = engine.playerView(g.state, p.id, ctx());
      assert.deepEqual(pv.scores, tv.scores, `${g.state.phase}: phone ${p.id} disagrees with the TV`);
      assert.deepEqual(pv.prevScores, tv.prevScores);
    }
    let moved = false;
    for (const id of [null, ...PLAYERS.map((p) => p.id)]) {
      const a = engine.bot(g.state, id, ctx());
      if (a && !g.act(a.type, a.payload, id, id === null).error) { moved = true; break; }
    }
    if (!moved) g.tick(21_000);
  }
  assert.equal(g.state.phase, 'final');
});
