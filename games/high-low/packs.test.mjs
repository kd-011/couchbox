// The forfeit library bar for High Low: at least 10 themed packs, each of
// real size (the nearest decks, Would You Rather and Most Likely To, run 40+
// entries per pack), with all three sizes of forfeit in every one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import { countItems } from '../../lib/curated.mjs';

const g = await loadGame(fileURLToPath(new URL('../', import.meta.url)), 'high-low');

test('ships at least 10 curated packs, each 40 or more forfeits, none rejected', () => {
  assert.deepEqual(g.curatedProblems, []);
  const packs = [...g.curated.values()];
  assert.ok(packs.length >= 10, `${packs.length} packs`);
  for (const p of packs) assert.ok(countItems(p.content) >= 40, `${p.id}: ${countItems(p.content)} forfeits`);
});

test('every pack brings all three sizes, at least 12 each, and no title or emoji repeats', () => {
  const packs = [...g.curated.values()];
  for (const p of packs) {
    for (const size of ['small', 'medium', 'big']) assert.ok((p.content[size] || []).length >= 12, `${p.id}.${size}: ${(p.content[size] || []).length}`);
  }
  assert.equal(new Set(packs.map((p) => p.title.toLowerCase())).size, packs.length);
  assert.equal(new Set(packs.map((p) => p.emoji)).size, packs.length);
});

test('the built-in deck has every size too, so a game with no pack still has forfeits', () => {
  for (const size of ['small', 'medium', 'big']) assert.ok(g.content[size].length >= 12, size);
});

test('a pack that plays: a Standard game with it deals forfeits from that pack only', async () => {
  const rt = await import('../_kit/runtime.js');
  const p = [...g.curated.values()][0];
  const players = ['Ana', 'Ben'].map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const created = rt.createGame(g.engine, { players, variant: 'standard', mode: 'room', options: { rule: 'classic' }, content: p.merged, now: 1 });
  const state = created.state;
  state.streak.p0 = 6;
  state.shoe = ['12D', ...state.shoe.filter((c) => c !== '12D')];
  state.table = ['5S', '9H'];
  const ctx = { players, content: p.merged, rng: Math.random, now: 2 };
  rt.applyAction(g.engine, state, { type: 'call', payload: 'lower', from: 'p1', host: false }, ctx);
  const r1 = rt.applyAction(g.engine, state, { type: 'call', payload: 'lower', from: 'p0', host: false }, ctx);
  assert.ok(!r1.error);
  const r2 = rt.applyAction(g.engine, r1.state, { type: 'call', payload: 'lower', from: 'p1', host: false }, ctx);
  assert.ok(!r2.error, r2.error);
  const f = r2.state.result.outcomes.p0.forfeit;
  assert.ok(p.content.big.includes(f), `got ${f}`);
});
