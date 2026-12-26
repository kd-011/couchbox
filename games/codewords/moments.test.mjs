// Codewords: the final verdict under the shared reveal, the winning team on the
// shared stage, and long words at the same size as every other word on the TV.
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

const WORDS = ['Screensaver', 'Clapperboard', 'Hailstone', 'Fax', 'Lego', ...Array.from({ length: 40 }, (_, i) => `Word${String.fromCharCode(65 + (i % 26))}${i}`)];
const content = { words: WORDS };
const PLAYERS = ['Ana', 'Ben', 'Cy', 'Dee'].map((name, i) => ({ id: `p${i}`, name, color: '#ff6b6b' }));
const clock = { now: 1_700_000_000_000 };
const ctx = () => ({ players: PLAYERS, content, rng: Math.random, now: clock.now });
const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');

function game(mode = 'room') {
  const r = rt.createGame(engine, { players: PLAYERS, variant: 'standard', mode, options: {}, content, rng: Math.random, now: clock.now });
  assert.ok(!r.error, r.error);
  return r.state;
}
function act(state, type, payload, from, host = false, system = false) {
  const r = rt.applyAction(engine, state, { type, payload, from, host, system }, ctx());
  assert.ok(r.state, r.error);
  return r.state;
}
const ui = (surface, me, mode = 'room') => makeApi({ surface, me, players: PLAYERS, mode, variant: 'standard', isHost: false });

function finished() {
  let state = game('pass');
  const winner = state.active;
  state.remaining[winner] = 1;
  state.phase = 'guess';
  state.clue = { word: 'x', count: 1 };
  state.turnGuessesLeft = 2;
  const word = state.tiles.find((t) => t.color === winner && !t.revealed).word;
  state = act(state, 'guess', word, null, true);
  assert.equal(state.phase, 'final');
  return { state, winner };
}

test('codewords: the final verdict is under the shared cover, the winning team takes the stage and its score ticks up', () => {
  const { state, winner } = finished();
  const team = state.contestants.find((c) => c.id === winner);
  for (const markup of [client.tv(engine.tvView(state), ui('tv', null)), client.player(engine.playerView(state, 'p1'), ui('player', 'p1'))].map(String)) {
    assert.match(markup, /mt-reveal/);
    assert.match(markup, /mt-winner/);
    assert.match(markup, /mt-delta/);
    assert.ok(markup.includes(team.name));
    for (const id of team.memberIds) assert.ok(markup.includes(PLAYERS.find((p) => p.id === id).name), 'the team members are on the stage');
  }
});

test('codewords: a long word is the same size as every other word on the TV, and wraps instead of shrinking', () => {
  const state = game();
  const html = String(client.tv(engine.tvView(state, ctx()), ui('tv', null)));
  for (const t of state.tiles) {
    const m = new RegExp(`class="cw-tile[^"]*"[^>]*data-arg="${t.word}"`).exec(html);
    assert.ok(m, `tile for ${t.word}`);
    assert.ok(!/cw-long|cw-xlong/.test(m[0]), `${t.word} gets no size class: ${m[0]}`);
  }
  assert.ok(!/\.tv-surface \.cw-tile\.cw-(x)?long/.test(css), 'no TV rule shrinks a long word');
  assert.match(css, /\.cw-word\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css, /\.tv-surface \.cw-tile\s*\{[^}]*font-size:\s*[^;]*vw/);
  // A phone's narrow five-column board still shrinks a word over 10 letters a step, rather than break it mid-word.
  const phone = String(client.tv(engine.tvView(state, ctx()), ui('shared', null, 'pass')));
  for (const t of state.tiles) {
    const m = new RegExp(`class="cw-tile[^"]*"[^>]*data-arg="${t.word}"`).exec(phone);
    assert.equal(/cw-xlong/.test(m[0]), t.word.length > 10, `${t.word} on a phone: ${m[0]}`);
  }
  assert.match(css, /\.cw-tile\.cw-xlong\s*\{/);
});
