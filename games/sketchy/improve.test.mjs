// Sketchy improve pass: phrase packs, a count-in before the pen goes down,
// the first-guess points visible on the TV, one word swap, and the drawing
// plus points carried into the recap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as engine from './engine.js';
import * as rt from '../_kit/runtime.js';

const dir = new URL('./', import.meta.url);
const content = JSON.parse(readFileSync(new URL('content.json', dir), 'utf8'));
const PLAYERS = ['Ana', 'Ben', 'Cy'].map((name, i) => ({ id: `p${i + 1}`, name, color: '#ff6b6b' }));

function newGame(mode = 'room', options = {}) {
  const t = { now: 1_000_000 };
  const ctx = () => ({ players: PLAYERS, content, rng: () => 0.37, now: t.now });
  const { state } = rt.createGame(engine, { players: PLAYERS, variant: 'standard', mode, options, content, rng: () => 0.37, now: t.now });
  const g = { state, t };
  g.act = (type, payload = null, from = null, host = false) => {
    const r = rt.applyAction(engine, g.state, { type, payload, from, host }, ctx());
    if (!r.error) g.state = r.state;
    return r;
  };
  g.tick = (ms) => { t.now += ms; g.state = rt.runDeadlines(engine, g.state, ctx()); };
  g.drawer = () => g.state.order[g.state.turnIndex];
  g.start = () => {
    const d = g.drawer();
    const r = g.act('start', null, d, d === 'p1');
    assert.ok(!r.error, r.error);
    g.tick(3_500);
    assert.equal(g.state.phase, 'draw');
  };
  return g;
}

function packFiles() {
  const files = readdirSync(new URL('packs/', dir)).filter((f) => f.endsWith('.json'));
  return files.map((f) => ({ f, pack: JSON.parse(readFileSync(new URL(`packs/${f}`, dir), 'utf8')) }));
}
const words = (s) => s.trim().split(/\s+/).length;

test('sketchy: every pack and the built-in deck are phrases of two to five words, 40 to 60 per pack', () => {
  const bad = [];
  for (const [tier, list] of Object.entries(content)) for (const w of list) if (words(w) < 2 || words(w) > 5) bad.push(`content/${tier}: ${w}`);
  for (const { f, pack } of packFiles()) {
    let n = 0;
    for (const [tier, list] of Object.entries(pack.content)) {
      for (const w of list) {
        n += 1;
        if (words(w) < 2 || words(w) > 5) bad.push(`${f}/${tier}: ${w}`);
      }
    }
    if (n < 40 || n > 60) bad.push(`${f}: ${n} phrases, want 40 to 60`);
  }
  assert.deepEqual(bad.slice(0, 20), [], `${bad.length} problems`);
});

test('sketchy: a count-in sits between Start and the first stroke, in both modes', () => {
  for (const mode of ['room', 'pass']) {
    const g = newGame(mode, { drawSeconds: 45 });
    const d = g.drawer();
    assert.ok(!g.act('start', null, d, d === 'p1').error);
    assert.equal(g.state.phase, 'countIn');
    assert.equal(g.state.timer.onEnd, 'go');
    const tv = engine.tvView(g.state, {});
    assert.equal(tv.phase, 'countIn');
    assert.ok(!JSON.stringify(tv).includes(g.state.word), 'the word never reaches the TV');
    const r = g.act('startStroke', { color: '#000000', width: 4 }, d, true);
    assert.ok(r.error, 'nobody draws during the count-in');
    g.tick(3_500);
    assert.equal(g.state.phase, 'draw');
    assert.equal(g.state.timer.total, 45_000, 'the draw clock starts at Go');
    assert.ok(!g.act('startStroke', { color: '#000000', width: 4 }, d, true).error);
  }
});

test('sketchy: the first correct guess shows on the TV with its points while the turn runs on', () => {
  const g = newGame('room');
  g.start();
  const guesser = PLAYERS.map((p) => p.id).find((id) => id !== g.drawer());
  assert.ok(!g.act('guess', { text: g.state.word }, guesser).error);
  assert.equal(g.state.phase, 'draw');
  const tv = engine.tvView(g.state, {});
  assert.deepEqual(tv.correct, [{ id: guesser, points: 3 }]);
  assert.ok(!JSON.stringify(tv).includes(g.state.word), 'the word stays off the TV until the recap');
});

test('sketchy: the drawer may swap the word once before drawing, nobody else may', () => {
  const g = newGame('room');
  const d = g.drawer();
  const other = PLAYERS.map((p) => p.id).find((id) => id !== d);
  const before = g.state.word;
  assert.ok(g.act('swapWord', null, other).error, 'only the drawer');
  assert.ok(!g.act('swapWord', null, d).error);
  assert.notEqual(g.state.word, before);
  assert.equal(engine.playerView(g.state, d, {}).word, g.state.word);
  assert.ok(g.act('swapWord', null, d).error, 'only once');
  g.start();
  assert.ok(g.act('swapWord', null, d).error, 'not once drawing');
});

test('sketchy: the recap carries the drawing, the word and the scores from before the turn', () => {
  const g = newGame('room');
  g.start();
  const d = g.drawer();
  const guesser = PLAYERS.map((p) => p.id).find((id) => id !== d);
  g.act('startStroke', { color: '#ff5d73', width: 6 }, d);
  g.act('addPoints', { points: [[10, 10], [200, 200]] }, d);
  g.act('endStroke', null, d);
  const word = g.state.word;
  g.act('guess', { text: word }, guesser);
  g.act('endTurn', null, null, true);
  assert.equal(g.state.phase, 'turnEnd');
  const tv = engine.tvView(g.state, {});
  assert.equal(tv.canvas.strokes.length, 1, 'the drawing is still on the TV');
  assert.equal(tv.recap.lastWord, word);
  assert.deepEqual(tv.recap.prevScores, { p1: 0, p2: 0, p3: 0 });
  assert.equal(tv.scores.find((s) => s.id === guesser).score, 3);
});
