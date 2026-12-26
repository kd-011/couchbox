// The category library bar: at least 10 themed lists of real size (the
// nearest decks run 40 to 50 entries a pack), an adult list for the Drinking
// tiers, and a built-in list that stands alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import { countItems } from '../../lib/curated.mjs';

const g = await loadGame(fileURLToPath(new URL('../', import.meta.url)), 'categories');
const clean = (p) => countItems(p.content, { spicyKeys: ['spicy'], clean: true });

test('ships at least 10 curated packs, each 40 or more categories, none rejected', () => {
  assert.deepEqual(g.curatedProblems, []);
  const packs = [...g.curated.values()];
  assert.ok(packs.length >= 10, `${packs.length} packs`);
  for (const p of packs) assert.ok(clean(p) >= 40, `${p.id}: ${clean(p)} categories`);
});

test('an adult pack brings its own adult list for the Drinking tiers', () => {
  const adult = [...g.curated.values()].filter((p) => (p.content.spicy || []).length >= 20);
  assert.ok(adult.length >= 1, 'no adult pack');
  for (const p of adult) assert.equal(p.spicy, true, `${p.id} shows as spicy in the picker`);
  assert.ok(g.content.spicy.length >= 25, 'the built-in deck has adult categories too');
});

test('categories are short enough to read at a glance and stand alone as a prompt', () => {
  const all = [...g.content.categories, ...g.content.spicy, ...[...g.curated.values()].flatMap((p) => [...(p.content.categories || []), ...(p.content.spicy || [])])];
  for (const c of all) {
    assert.ok(c.length <= 64, `too long: ${c}`);
    assert.ok(c.length >= 6, `too short: ${c}`);
    assert.equal(c, c.trim());
    assert.ok(!c.endsWith('.'), `no full stop: ${c}`);
  }
});

test('no title or emoji repeats, and the built-in deck stands alone', () => {
  const packs = [...g.curated.values()];
  assert.equal(new Set(packs.map((p) => p.title.toLowerCase())).size, packs.length);
  assert.equal(new Set(packs.map((p) => p.emoji)).size, packs.length);
  assert.ok(g.content.categories.length >= 60, `${g.content.categories.length} built-in categories`);
});

test('a pack plays: the categories a game deals come from that pack only', async () => {
  const rt = await import('../_kit/runtime.js');
  const p = [...g.curated.values()].find((x) => !(x.content.spicy || []).length);
  const players = ['Ana', 'Ben', 'Cy'].map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const created = rt.createGame(g.engine, { players, variant: 'drinking', mode: 'room', options: { rounds: 3, categories: 6 }, content: p.merged, now: 1 });
  assert.ok(!created.error, created.error);
  const pool = [...p.content.categories, ...g.content.spicy];
  for (const c of created.state.cats) assert.ok(pool.includes(c), `${p.id}: ${c}`);
  assert.ok(created.state.cats.filter((c) => p.content.categories.includes(c)).length >= 3, 'mostly the pack\'s own');
});
