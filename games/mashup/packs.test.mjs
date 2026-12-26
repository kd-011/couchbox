// The prompt library bar for Mashup: at least 10 themed packs of real size
// (the nearest decks run 40 to 50 entries a pack), each steering both kinds
// of writing: slogans and things.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import { countItems } from '../../lib/curated.mjs';

const g = await loadGame(fileURLToPath(new URL('../', import.meta.url)), 'mashup');

test('ships at least 10 curated packs, each 40 or more prompts, none rejected', () => {
  assert.deepEqual(g.curatedProblems, []);
  const packs = [...g.curated.values()];
  assert.ok(packs.length >= 10, `${packs.length} packs`);
  for (const p of packs) assert.ok(countItems(p.content) >= 40, `${p.id}: ${countItems(p.content)} prompts`);
});

test('every pack brings both decks, at least 20 slogan prompts and 20 thing prompts', () => {
  for (const p of g.curated.values()) {
    assert.ok((p.content.lines || []).length >= 20, `${p.id}.lines: ${(p.content.lines || []).length}`);
    assert.ok((p.content.things || []).length >= 20, `${p.id}.things: ${(p.content.things || []).length}`);
    assert.ok(p.content.kind, `${p.id} names what the billboard is`);
  }
});

test('the four themes the brief names are there: movie pitches, bad products, band names, tourism ads', () => {
  for (const id of ['movie-pitches', 'bad-products', 'band-names', 'tourism-ads']) assert.ok(g.curated.has(id), id);
});

test('no title or emoji repeats, and the built-in deck stands alone with house parts', () => {
  const packs = [...g.curated.values()];
  assert.equal(new Set(packs.map((p) => p.title.toLowerCase())).size, packs.length);
  assert.equal(new Set(packs.map((p) => p.emoji)).size, packs.length);
  for (const k of ['lines', 'things', 'houseLines', 'houseThings']) assert.ok(g.content[k].length >= 12, `${k}: ${g.content[k].length}`);
});

test('a pack plays: the prompts a game deals come from that pack only', async () => {
  const rt = await import('../_kit/runtime.js');
  const p = [...g.curated.values()][0];
  const players = ['Ana', 'Ben', 'Cy'].map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const created = rt.createGame(g.engine, { players, variant: 'standard', mode: 'room', options: {}, content: p.merged, now: 1 });
  assert.ok(!created.error, created.error);
  const ctx = { players, content: p.merged, rng: Math.random, now: 1 };
  for (const pl of players) {
    const v = rt.playerViewOf(g.engine, created.state, pl.id, ctx);
    for (const t of v.prompts.lines) assert.ok(p.content.lines.includes(t), `${p.id}: ${t}`);
    for (const t of v.prompts.things) assert.ok(p.content.things.includes(t), `${p.id}: ${t}`);
    assert.equal(v.kind, p.content.kind);
  }
});
