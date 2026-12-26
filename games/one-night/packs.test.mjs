// Role sets are curated packs: a classic set and themed variants. Pins the
// depth and the table fit so a thin or lopsided pack cannot slip in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import { buildDeck, ROLES } from './engine.js';

const g = await loadGame(fileURLToPath(new URL('../', import.meta.url)), 'one-night');
const sets = () => [['built-in', g.content], ...[...g.curated.values()].map((p) => [p.id, p.merged])];

test('every pack validates', () => {
  assert.deepEqual(g.curatedProblems, []);
});

test('ten or more packs, the classic set among them', () => {
  assert.ok(g.curated.size >= 10, `only ${g.curated.size} packs`);
  assert.ok(g.curated.has('classic'));
});

test('every role in every pack is a real role, listed once', () => {
  for (const [name, c] of sets()) {
    const roles = c.rolePool.map((e) => e.role);
    for (const r of roles) assert.ok(ROLES[r], `${name}: unknown role ${r}`);
    assert.equal(new Set(roles).size, roles.length, `${name}: a role listed twice`);
  }
});

test('every pack fills a table of 12 and deals a wolf at every table size', () => {
  for (const [name, c] of sets()) {
    const total = c.rolePool.reduce((n, e) => n + e.n, 0);
    assert.ok(total >= 15, `${name}: ${total} cards, a table of 12 needs 15`);
    for (let n = 3; n <= 12; n++) {
      const deck = buildDeck(c.rolePool, n);
      assert.equal(deck.length, n + 3, `${name} at ${n}`);
      assert.ok(deck.includes('wolf'), `${name} at ${n} has no wolf`);
      assert.notEqual(deck.filter((r) => r === 'twin').length, 1, `${name} at ${n}: a lone twin`);
    }
  }
});

test('every pack puts a wolf in the first six cards and keeps the middle interesting', () => {
  for (const [name, c] of sets()) {
    const small = buildDeck(c.rolePool, 3);
    assert.ok(small.filter((r) => r === 'wolf').length >= 1, name);
    const acting = small.filter((r) => ROLES[r].order > 0).length;
    assert.ok(acting >= 3, `${name}: only ${acting} roles with a night step at 3 players`);
  }
});

test('the packs are not clones: each one is its own mix', () => {
  const sig = (p) => buildDeck(p.content.rolePool, 6).slice().sort().join(',') + '|' + buildDeck(p.content.rolePool, 10).slice().sort().join(',');
  const sigs = new Set([...g.curated.values()].map(sig));
  assert.ok(sigs.size >= 9, `only ${sigs.size} distinct mixes`);
  const covered = new Set([...g.curated.values()].flatMap((p) => p.content.rolePool.map((e) => e.role)));
  for (const r of Object.keys(ROLES)) assert.ok(covered.has(r), `no pack uses ${r}`);
});

test('a pack that names an unknown role or has no wolf is refused', async () => {
  const bad = (rolePool) => g.engine.curated.check({ rolePool }, { rolePool });
  assert.ok(bad([{ role: 'wolf', n: 2 }, { role: 'dragon', n: 1 }]).length > 0);
  assert.ok(bad([{ role: 'oracle', n: 2 }, { role: 'villager', n: 3 }]).length > 0);
  assert.ok(bad([{ role: 'wolf', n: 2 }, { role: 'villager', n: 3 }]).length > 0, 'too few cards for a table of 12');
});
