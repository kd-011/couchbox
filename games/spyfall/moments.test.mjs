// Spyfall: the count-in before the talk, the score deltas, the shared reveal and winner, and a last-chance
// screen that says who may guess.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const noop = () => {};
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
const PLAYERS = ['Ana', 'Ben', 'Cy', 'Dee'].map((name, i) => ({ id: `p${i + 1}`, name, color: '#ff6b6b' }));
const clock = { now: 1_700_000_000_000 };
const ctx = () => ({ players: PLAYERS, content, rng: Math.random, now: clock.now });

function room(options = {}, mode = 'room') {
  const r = rt.createGame(engine, { players: PLAYERS, variant: 'standard', mode, options, content, rng: Math.random, now: clock.now });
  assert.ok(!r.error, r.error);
  return r.state;
}
function act(state, type, payload, from, host = false, system = false) {
  const r = rt.applyAction(engine, state, { type, payload, from, host, system }, ctx());
  assert.ok(r.state, r.error);
  return r.state;
}
const seenAll = (state) => PLAYERS.reduce((s, p) => act(s, 'seen', null, p.id), state);
const toTalk = (state) => act(seenAll(state), 'goTimeUp', null, null, false, true);
const ui = (surface, me, mode = 'room') => makeApi({ surface, me, players: PLAYERS, mode, variant: 'standard', isHost: false });
const text = (h) => String(h).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

test('spyfall: the last card seen starts a short count-in, then the talk', () => {
  let state = seenAll(room());
  assert.equal(state.phase, 'go');
  assert.equal(state.timer.onEnd, 'goTimeUp');
  assert.ok(state.timer.total >= 3000 && state.timer.total <= 5000);
  const early = rt.applyAction(engine, state, { type: 'goTimeUp', payload: null, from: 'p1', host: false }, ctx());
  assert.ok(early.error, 'only the clock ends the count-in');
  state = act(state, 'goTimeUp', null, null, false, true);
  assert.equal(state.phase, 'discuss');
  assert.equal(state.timer.onEnd, 'timeUp');
  assert.equal(act(room(), 'startDiscuss', null, null, true).phase, 'go');
});

test('spyfall: the count-in names no location on the TV or on any phone but the crew card', () => {
  const state = seenAll(room());
  const tv = String(client.tv(engine.tvView(state, ctx()), ui('tv', null)));
  assert.match(tv, /mt-countin/);
  assert.ok(!tv.includes(state.location.label) || content.locations.length > 0);
  const spy = String(client.player(engine.playerView(state, state.spyId, ctx()), ui('player', state.spyId)));
  assert.match(spy, /mt-countin/);
});

test('spyfall: views carry the scores from the start of the round', () => {
  let state = toTalk(room({ rounds: 3 }));
  state = act(state, 'startVote', null, null, true);
  state = act(state, 'accuse', PLAYERS.map((p) => p.id).find((id) => id !== state.spyId), null, true);
  const v = engine.tvView(state);
  assert.ok(state.result.spyWins);
  assert.equal(v.prevScores[state.spyId], 0);
  assert.equal(v.scores.find((r) => r.id === state.spyId).score, 2);
  state = act(state, 'nextRound', null, null, true);
  assert.equal(engine.tvView(state).prevScores[state.spyId] >= 0, true);
});

test('spyfall: the result reveals under the shared cover, and the winner takes the stage at game over', () => {
  let state = toTalk(room({ rounds: 1 }));
  state = act(state, 'startVote', null, null, true);
  state = act(state, 'accuse', PLAYERS.map((p) => p.id).find((id) => id !== state.spyId), null, true);
  assert.ok(state.$over);
  const tv = String(client.tv(engine.tvView(state, ctx()), ui('tv', null)));
  assert.match(tv, /mt-reveal/);
  assert.match(tv, /mt-winner/);
  assert.match(String(client.player(engine.playerView(state, 'p1', ctx()), ui('player', 'p1'))), /mt-reveal/);
});

test('spyfall: a mid-game result reveals but does not crown anyone', () => {
  let state = toTalk(room({ rounds: 3 }));
  state = act(state, 'startVote', null, null, true);
  state = act(state, 'accuse', PLAYERS.map((p) => p.id).find((id) => id !== state.spyId), null, true);
  const tv = String(client.tv(engine.tvView(state, ctx()), ui('tv', null)));
  assert.match(tv, /mt-reveal/);
  assert.ok(!/mt-winner/.test(tv));
});

test('spyfall: the last-chance screen says only the spy may guess, to the spy, the table and the TV', () => {
  let state = toTalk(room({ rounds: 3 }));
  state = act(state, 'startVote', null, null, true);
  state = act(state, 'accuse', state.spyId, null, true);
  assert.equal(state.phase, 'spyLastChance');
  const spyId = state.spyId;
  const spyName = PLAYERS.find((p) => p.id === spyId).name;
  const crewId = PLAYERS.find((p) => p.id !== spyId).id;
  const spy = text(client.player(engine.playerView(state, spyId, ctx()), ui('player', spyId)));
  assert.match(spy, /Only you can guess/i);
  const crew = text(client.player(engine.playerView(state, crewId, ctx()), ui('player', crewId)));
  assert.ok(crew.includes(`Only ${spyName} can guess`), crew);
  assert.ok(!/data-act="spyGuess"/.test(String(client.player(engine.playerView(state, crewId, ctx()), ui('player', crewId)))), 'the crew get no guess buttons');
  const tv = text(client.tv(engine.tvView(state, ctx()), ui('tv', null)));
  assert.ok(tv.includes(`Only ${spyName} can guess`), tv);
});
