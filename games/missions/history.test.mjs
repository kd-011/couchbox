// The TV must keep every team, vote and result in view: no row limit, in play
// or at the final, however long the record gets (five missions with four
// rejected teams each is 25 rows).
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

function longGame(rows) {
  const players = ['Ana', 'Ben', 'Cy', 'Dee', 'Eve', 'Fin', 'Gus', 'Hal', 'Ivy', 'Jo'].map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const { state } = rt.createGame(engine, { players, variant: 'standard', mode: 'room', options: {}, content: {}, rng: Math.random, now: 1 });
  const votes = Object.fromEntries(players.map((p, i) => [p.id, i % 2 ? 'approve' : 'reject']));
  state.log = Array.from({ length: rows }, (_, i) => ({ mission: Math.floor(i / 5), leader: 'p0', team: ['p1', 'p2', 'p3', 'p4', 'p5'], votes, approved: false, result: null }));
  return { state, players };
}
const render = (state, players, phase) => {
  state.phase = phase;
  if (phase === 'final') state.final = { winner: 'crew', reason: 'missions', roles: state.roles, hunt: null, drinks: [] };
  const view = engine.tvView(state);
  return String(client.tv(view, makeApi({ surface: 'tv', players, mode: 'room', variant: 'standard' })));
};

test('missions TV: every history row is on screen, in play and at the final', () => {
  const { state, players } = longGame(25);
  for (const phase of ['team', 'vote', 'mission', 'hunt', 'final']) {
    const html = render(state, players, phase);
    if (phase === 'mission') state.team = ['p1', 'p2'];
    assert.equal((html.match(/class="mi-row /g) || []).length, 25, `${phase}: rows shown`);
  }
});

test('missions TV: the history column is not clipped', () => {
  assert.doesNotMatch(readFileSync(new URL('./style.css', import.meta.url), 'utf8'), /\.mi-side\s*\{[^}]*overflow:\s*hidden/);
});

test('missions TV: faces are sized by the widest row so a 10-player row fits the column', () => {
  const { state, players } = longGame(3);
  const html = render(state, players, 'team');
  assert.match(html, /--seats:16"/, 'leader + team of 5 + 10 votes');
  const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');
  assert.match(css, /\.tv-surface \.mi-hist \.av \{[^}]*var\(--seats/);
  assert.doesNotMatch(css, /\.tv-surface \.mi-row-votes[^{]*\{[^}]*nowrap/, 'votes wrap rather than run past the column');
});
