// Celebrity Heads: the recap under the shared reveal with score chips, and the winner on the shared stage.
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
const PLAYERS = ['Ana', 'Ben', 'Cy'].map((name, i) => ({ id: `p${i + 1}`, name, color: '#ff6b6b' }));
const clock = { now: 1_700_000_000_000 };
const ctx = () => ({ players: PLAYERS, content, rng: Math.random, now: clock.now });

function game(mode = 'room', options = {}) {
  const r = rt.createGame(engine, { players: PLAYERS, variant: 'standard', mode, options, content, rng: Math.random, now: clock.now });
  assert.ok(!r.error, r.error);
  return r.state;
}
function act(state, type, payload, from, host = false, system = false) {
  const r = rt.applyAction(engine, state, { type, payload, from, host, system }, ctx());
  assert.ok(r.state, r.error);
  return r.state;
}
const ui = (surface, me, mode = 'room') => makeApi({ surface, me, players: PLAYERS, mode, variant: 'standard', isHost: false });
const guesserOf = (state) => state.order[state.turnIndex];

function playTurn(state, got) {
  state = act(state, 'start', null, guesserOf(state));
  const marker = PLAYERS.find((p) => p.id !== guesserOf(state)).id;
  for (let i = 0; i < got; i++) state = act(state, 'got', state.wordId, marker);
  return act(state, 'endTurn', null, null, true);
}

test('heads: the recap is under the shared cover and the guesser\'s score counts up from where it was', () => {
  const state = playTurn(game(), 2);
  assert.equal(state.phase, 'turnEnd');
  for (const markup of [client.tv(engine.tvView(state), ui('tv', null)), client.player(engine.playerView(state, 'p1'), ui('player', 'p1'))].map(String)) {
    assert.match(markup, /mt-reveal/);
    assert.match(markup, /mt-delta/);
    assert.match(markup, new RegExp(`data-count-from="0"`));
  }
});

test('heads: the winner takes the shared stage at the end', () => {
  let state = game('room', { turns: 1 });
  for (let i = 0; i < 3; i++) {
    state = playTurn(state, i === 0 ? 3 : 1);
    state = act(state, 'nextTurn', null, null, true);
  }
  assert.equal(state.phase, 'final');
  assert.match(String(client.tv(engine.tvView(state), ui('tv', null))), /mt-winner/);
  assert.match(String(client.player(engine.playerView(state, 'p1'), ui('player', 'p1'))), /mt-winner/);
});
