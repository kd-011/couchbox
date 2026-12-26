// Fake Out improve pass: the reveal can count scores up from where they were
// before the round.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as engine from './engine.js';
import * as rt from '../_kit/runtime.js';

const content = JSON.parse(readFileSync(new URL('./content.json', import.meta.url), 'utf8'));
const PLAYERS = ['Ana', 'Ben', 'Cy'].map((name, i) => ({ id: `p${i + 1}`, name, color: '#4dabf7' }));

test('fake-out: the reveal carries the scores from before the round', () => {
  const t = { now: 5_000_000 };
  const ctx = () => ({ players: PLAYERS, content, rng: () => 0.3, now: t.now });
  let { state } = rt.createGame(engine, { players: PLAYERS, variant: 'standard', mode: 'room', options: {}, content, rng: () => 0.3, now: t.now });
  const act = (type, payload, from, host = false) => {
    const r = rt.applyAction(engine, state, { type, payload, from, host }, ctx());
    assert.ok(!r.error, r.error);
    state = r.state;
  };
  for (const p of PLAYERS) act('write', { text: `Fake from ${p.name}` }, p.id);
  assert.equal(state.phase, 'vote');
  const truth = state.voteOptions.find((o) => o.truth).id;
  for (const p of PLAYERS) {
    const choice = p.id === 'p1' ? truth : state.voteOptions.find((o) => !o.truth && o.authorId !== p.id).id;
    act('vote', choice, p.id);
  }
  assert.equal(state.phase, 'result');
  const tv = engine.tvView(state, ctx());
  assert.deepEqual(tv.prevScores, { p1: 0, p2: 0, p3: 0 });
  assert.ok(tv.scores.some((s) => s.score > 0));
  act('nextRound', null, 'p1', true);
  const next = engine.tvView(state, ctx());
  assert.deepEqual(next.prevScores, Object.fromEntries(tv.scores.map((s) => [s.id, s.score])), 'round two starts from the round-one totals');
});
