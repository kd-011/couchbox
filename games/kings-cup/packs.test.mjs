// Rule sets are curated packs: a classic set and themed variants. Pins the
// depth so a thin pack cannot slip in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';

const g = await loadGame(fileURLToPath(new URL('../', import.meta.url)), 'kings-cup');
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const DECKS = ['categories', 'rhymes', 'points', 'traits'];

test('every pack validates', () => {
  assert.deepEqual(g.curatedProblems, []);
});

test('ten or more packs, the classic set among them', () => {
  assert.ok(g.curated.size >= 10, `only ${g.curated.size} packs`);
  assert.ok(g.curated.has('classic'));
});

test('every rank has a rule, in the built-in set and in every pack, and the king pours', () => {
  const sets = [['built-in', g.content], ...[...g.curated.values()].map((p) => [p.id, p.merged])];
  for (const [name, c] of sets) {
    assert.deepEqual(c.rules.map((r) => r.rank), RANKS, `${name}: one rule per rank, in order`);
    assert.equal(c.rules.find((r) => r.rank === 'K').kind, 'pour', `${name}: the king pours`);
    for (const r of c.rules.filter((x) => x.kind === 'race')) assert.ok(r.action, `${name}: a race needs an action`);
  }
});

test('every pack brings its own prompt decks, deep enough to last a round', () => {
  for (const p of g.curated.values()) {
    for (const k of DECKS) assert.ok((p.content[k] || []).length >= 10, `${p.id}: ${k} has ${(p.content[k] || []).length}`);
    assert.ok(p.content.rules.length === 13, `${p.id}: rules`);
    assert.ok(p.count >= 55, `${p.id}: ${p.count} items`);
  }
});

test('the packs are not clones: each one remaps the ranks', () => {
  const sig = (p) => p.content.rules.map((r) => r.kind).join(',');
  const sigs = new Set([...g.curated.values()].map(sig));
  assert.ok(sigs.size >= 6, `only ${sigs.size} distinct rule layouts`);
});
