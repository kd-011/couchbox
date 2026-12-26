// Imposter: the score deltas, the shared reveal and winner, and the first-speaker copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const noop = () => {};
// The client kit ticks countdowns on an interval; never let it hold the test open.
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realSetInterval(...a); t.unref?.(); return t; };
const el = () => ({ dataset: {}, style: {}, classList: { add: noop, remove: noop, toggle: noop }, appendChild: noop, setAttribute: noop, addEventListener: noop, querySelector: () => null, querySelectorAll: () => [] });
globalThis.document ??= { ...el(), body: el(), documentElement: el(), createElement: el, getElementById: () => null };
globalThis.localStorage ??= { getItem: () => null, setItem: noop, removeItem: noop };
const { makeApi } = await import('../../public/js/surface.js');
const engine = await import('./engine.js');
const client = await import('./client.js');
const rt = await import('../_kit/runtime.js');

const content = JSON.parse(readFileSync(new URL('./content.json', import.meta.url), 'utf8'));
const PLAYERS = ['Ana', 'Ben', 'Cy'].map((name, i) => ({ id: `p${i + 1}`, name, color: '#ff6b6b' }));
const clock = { now: 1_700_000_000_000 };
const ctx = () => ({ players: PLAYERS, content, rng: Math.random, now: clock.now });

function room(options = {}) {
  const r = rt.createGame(engine, { players: PLAYERS, variant: 'standard', mode: 'room', options, content, rng: Math.random, now: clock.now });
  assert.ok(!r.error, r.error);
  return r.state;
}
function act(state, type, payload, from, host = false, system = false) {
  const r = rt.applyAction(engine, state, { type, payload, from, host, system }, ctx());
  assert.ok(r.state, r.error);
  return r.state;
}
function everyoneSeen(state) {
  for (const p of PLAYERS) state = act(state, 'seen', null, p.id);
  return state;
}
const ui = (surface, me) => makeApi({ surface, me, players: PLAYERS, mode: 'room', variant: 'standard', isHost: false });
const text = (h) => String(h).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

test('imposter: views carry the scores from the start of the round for the delta chips', () => {
  let state = room({ rounds: 3 });
  state = everyoneSeen(state);
  state = act(state, 'startVote', null, null, true);
  const crew = PLAYERS.map((p) => p.id).filter((id) => !state.imposters.includes(id));
  state = act(state, 'accuse', state.imposters[0], null, true);
  const v = engine.tvView(state);
  assert.deepEqual(v.prevScores, Object.fromEntries(PLAYERS.map((p) => [p.id, 0])));
  for (const id of crew) assert.equal(v.scores.find((r) => r.id === id).score, 1);
  state = act(state, 'nextRound', null, null, true);
  assert.equal(engine.tvView(state).prevScores[crew[0]], 1, 'round two starts from the banked score');
});

test('imposter: the first speaker is told "you", everyone else is told the name', () => {
  const state = everyoneSeen(room());
  const first = state.firstSpeaker;
  const firstName = PLAYERS.find((p) => p.id === first).name;
  const other = PLAYERS.find((p) => p.id !== first).id;
  const mine = text(client.player(engine.playerView(state, first, ctx()), ui('player', first)));
  assert.match(mine, /You go first/);
  assert.ok(!mine.includes(`${firstName} goes first`), `second-person only on the first speaker's phone: ${mine}`);
  const theirs = text(client.player(engine.playerView(state, other, ctx()), ui('player', other)));
  assert.ok(theirs.includes(`${firstName} goes first`));
  assert.ok(!/You go first/.test(theirs));
  const tv = text(client.tv(engine.tvView(state, ctx()), ui('tv', null)));
  assert.ok(tv.includes(`${firstName} goes first`));
});

test('imposter: the result puts who the imposter was under the shared reveal, and the winner takes the stage at game over', () => {
  let state = room({ rounds: 1 });
  state = everyoneSeen(state);
  state = act(state, 'startVote', null, null, true);
  state = act(state, 'accuse', state.imposters[0], null, true);
  assert.ok(state.$over);
  const tv = String(client.tv(engine.tvView(state, ctx()), ui('tv', null)));
  assert.match(tv, /mt-reveal/);
  assert.match(tv, /mt-winner/);
  const phone = String(client.player(engine.playerView(state, 'p1', ctx()), ui('player', 'p1')));
  assert.match(phone, /mt-reveal/);
  assert.match(phone, /mt-winner/);
});

test('imposter: mid-game results reveal but do not crown anyone', () => {
  let state = room({ rounds: 3 });
  state = everyoneSeen(state);
  state = act(state, 'startVote', null, null, true);
  state = act(state, 'accuse', state.imposters[0], null, true);
  const tv = String(client.tv(engine.tvView(state, ctx()), ui('tv', null)));
  assert.match(tv, /mt-reveal/);
  assert.ok(!/mt-winner/.test(tv));
});
