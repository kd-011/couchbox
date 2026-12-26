// Paranoia: the named player scores (so the board is not a flat line), the result carries a running tally of
// who gets named, and the deck does not open every question the same way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import * as rt from '../_kit/runtime.js';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const g = await loadGame(GAMES_DIR, 'paranoia');
const engine = g.engine;

function game({ variant = 'standard', mode = 'room', rounds = 4, coin = 0.9 } = {}) {
  const players = ['Ana', 'Ben', 'Cy', 'Dee'].map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const h = { players, coin };
  const ctx = () => ({ players, content: g.content, rng: () => h.coin, now: 1_700_000_000_000 });
  const created = rt.createGame(engine, { players, variant, mode, options: { rounds, spicy: false }, content: g.content, rng: () => h.coin, now: 1_700_000_000_000 });
  assert.ok(!created.error, created.error);
  h.state = created.state;
  h.ctx = ctx;
  h.act = (type, payload, from, host = false) => {
    const r = rt.applyAction(engine, h.state, { type, payload, from, host, system: false }, ctx());
    if (r.state) h.state = r.state;
    assert.ok(!r.error, r.error);
    return r;
  };
  h.tv = () => rt.tvViewOf(engine, h.state, ctx());
  // One whole round: the Asker reads, asks `target`, and `named` is the name said out loud.
  h.round = (named) => {
    const asker = h.state.askerId;
    const target = h.players.find((p) => p.id !== asker).id;
    h.act('read', null, asker);
    h.act('chooseTarget', target, asker);
    h.act('recordAnswer', named, asker);
  };
  h.next = () => h.act('nextRound', null, 'p0', true);
  return h;
}

test('the player who is named scores a point, whether or not the coin reveals the question', () => {
  for (const coin of [0.1, 0.9]) {
    const h = game({ coin });
    h.round('p2');
    const score = Object.fromEntries(h.tv().scores.map((r) => [r.id, r.score]));
    assert.equal(score.p2, 1, `coin ${coin}`);
    assert.equal(Object.values(score).reduce((a, b) => a + b, 0), 1, 'nobody else scores');
  }
});

test('the Asker does not score just for asking', () => {
  const h = game();
  const asker = h.state.askerId;
  h.round(asker === 'p0' ? 'p1' : 'p0');
  assert.equal(h.tv().scores.find((r) => r.id === asker).score, 0);
});

test('the result says how many times the named player has been named this game', () => {
  const h = game({ rounds: 6 });
  h.round('p3');
  assert.equal(h.tv().result.namedCount, 1);
  h.next();
  h.round('p1');
  assert.equal(h.tv().result.namedCount, 1);
  h.next();
  h.round('p3');
  assert.equal(h.tv().result.namedCount, 2);
});

test('the reveal carries the scores from before the round, so the gain can count up', () => {
  const h = game({ rounds: 6 });
  h.round('p3'); h.next();
  h.round('p3');
  assert.deepEqual(h.tv().prevScores, { p0: 0, p1: 0, p2: 0, p3: 1 });
});

test('game over names the most-named players as the winners', () => {
  const h = game({ rounds: 4 });
  for (let i = 0; i < 3; i++) { h.round('p3'); h.next(); }
  h.round('p3');
  assert.equal(h.tv().over, true);
  assert.deepEqual(h.tv().winners, ['p3']);
});

test('before the last round nobody is crowned', () => {
  const h = game({ rounds: 3 });
  h.round('p3');
  assert.equal(h.tv().over, false);
  assert.deepEqual(h.tv().winners, []);
});

test('the question still reaches nobody but the Asker until the coin reveals it', () => {
  const h = game({ coin: 0.9 });
  h.round('p2');
  assert.equal(h.tv().result.question, null);
});

/* the deck */

function allQuestions() {
  const out = g.content.questions.map((q) => ({ where: 'content.json', ...q }));
  const dir = `${GAMES_DIR}paranoia/packs`;
  for (const f of readdirSync(dir)) {
    for (const q of JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).content.questions) out.push({ where: f, ...q });
  }
  return out;
}

const opener = (t) => t.toLowerCase().split(/\s+/).slice(0, 4).join(' ');

test('no one opening carries more than a quarter of the deck', () => {
  const qs = allQuestions();
  const counts = {};
  for (const q of qs) counts[opener(q.text)] = (counts[opener(q.text)] || 0) + 1;
  const [top, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  assert.ok(n <= qs.length * 0.25, `"${top}" opens ${n} of ${qs.length} questions`);
});

test('the deck has at least 40 different openings, not one template with the nouns swapped', () => {
  const shapes = new Set(allQuestions().map((q) => opener(q.text)));
  assert.ok(shapes.size >= 40, `${shapes.size} different openings`);
});

test('every pack has some questions that are not a "most likely" at all', () => {
  const dir = `${GAMES_DIR}paranoia/packs`;
  for (const f of readdirSync(dir)) {
    const qs = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).content.questions;
    const other = qs.filter((q) => !/most likely|likeliest/i.test(q.text));
    assert.ok(other.length >= 12, `${f}: ${other.length} questions are not "most likely"`);
  }
});

test('nothing risque slips into a question that Standard can draw', () => {
  const bad = /\b(kiss(?:es|ed)? (?:someone|a stranger)|hook(?:ed)? up|make out|flirt\w*|crush(?:es)?|naked|nude|one.night|sneak\w* someone|wake up (?:next to|with someone)|swap numbers|best kisser)\b/i;
  const leaks = allQuestions().filter((q) => !q.spicy && bad.test(q.text)).map((q) => `${q.where}: ${q.text}`);
  assert.deepEqual(leaks, []);
});

test('no question appears twice, even with different punctuation', () => {
  const seen = new Map();
  const dupes = [];
  for (const q of allQuestions()) {
    const k = q.text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(k)) dupes.push(`${q.where} repeats ${seen.get(k)}: ${q.text}`);
    else seen.set(k, q.where);
  }
  assert.deepEqual(dupes, []);
});
