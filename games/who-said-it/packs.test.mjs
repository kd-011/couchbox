// The prompt library bar for Who Said It: at least 10 themed packs, each the
// size of the nearest decks (Most Likely To, Paranoia run 40+ a pack), mild
// first with a minority of spicy prompts that only play with Spicy on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import { countItems } from '../../lib/curated.mjs';

const g = await loadGame(fileURLToPath(new URL('../', import.meta.url)), 'who-said-it');
const packs = [...g.curated.values()];

test('ships at least 10 curated packs, none rejected by the validator', () => {
  assert.deepEqual(g.curatedProblems, []);
  assert.ok(packs.length >= 10, `${packs.length} packs`);
  const titles = packs.map((p) => p.title.toLowerCase());
  assert.equal(new Set(titles).size, titles.length, 'duplicate titles');
  assert.equal(new Set(packs.map((p) => p.emoji)).size, packs.length, 'two packs share an emoji');
});

test('every pack has 40 or more prompts, 30 or more of them mild, spicy a minority', () => {
  for (const p of packs) {
    const all = p.content.prompts;
    const spicy = all.filter((q) => q.spicy).length;
    assert.ok(all.length >= 40, `${p.id}: ${all.length} prompts`);
    assert.ok(all.length - spicy >= 30, `${p.id}: ${all.length - spicy} mild prompts`);
    assert.ok(spicy <= all.length * 0.3, `${p.id}: ${spicy} spicy of ${all.length}`);
    assert.equal(countItems(p.content), all.length);
  }
});

test('the built-in deck is a real deck too, with some spicy ones', () => {
  const all = g.content.prompts;
  assert.ok(all.length - all.filter((q) => q.spicy).length >= 30);
  assert.ok(all.some((q) => q.spicy));
});

test('no prompt repeats across packs or the built-in deck, and each fits a phone card', () => {
  const seen = new Map();
  const all = [...g.content.prompts.map((q) => ['built-in', q.text]), ...packs.flatMap((p) => p.content.prompts.map((q) => [p.id, q.text]))];
  for (const [src, text] of all) {
    const k = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    assert.ok(!seen.has(k), `"${text}" is in ${src} and ${seen.get(k)}`);
    seen.set(k, src);
    assert.ok(text.length <= 90, `${src}: too long for a card: ${text}`);
  }
});

test('a pack plays: a game with it deals only that pack, mild unless Spicy is on', async () => {
  const rt = await import('../_kit/runtime.js');
  const p = packs[0];
  const players = ['Ana', 'Ben', 'Cy'].map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const mild = new Set(p.content.prompts.filter((q) => !q.spicy).map((q) => q.text));
  for (let i = 0; i < 10; i++) {
    const { state } = rt.createGame(g.engine, { players, variant: 'standard', mode: 'room', options: {}, content: p.merged, now: 1 });
    assert.ok(mild.has(state.prompt), state.prompt);
  }
});
