// The card library bar for Forbidden: at least 10 themed packs, each of real
// size (Codewords packs run 85+ words; a card here is a target plus five
// forbidden words, so 36+ cards), and every card well formed: five distinct
// forbidden words, none of them the target, a piece of it or a plural of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import { countItems } from '../../lib/curated.mjs';

const g = await loadGame(fileURLToPath(new URL('../', import.meta.url)), 'forbidden');
const packs = [...g.curated.values()];

test('ships at least 10 curated packs, each 36 or more cards, none rejected', () => {
  assert.deepEqual(g.curatedProblems, []);
  assert.ok(packs.length >= 10, `${packs.length} packs`);
  for (const p of packs) assert.ok(countItems(p.content) >= 36, `${p.id}: ${countItems(p.content)} cards`);
  assert.equal(new Set(packs.map((p) => p.title.toLowerCase())).size, packs.length);
  assert.equal(new Set(packs.map((p) => p.emoji)).size, packs.length);
});

test('the built-in deck is a full deck on its own', () => {
  assert.ok(g.content.cards.length >= 36);
});

const stem = (s) => s.toLowerCase().replace(/[^a-z]/g, '');
function problems(card) {
  const out = [];
  const target = stem(card.word);
  if (card.taboo.length !== 5) out.push('needs five forbidden words');
  if (new Set(card.taboo.map(stem)).size !== card.taboo.length) out.push('repeats a forbidden word');
  for (const t of card.taboo.map(stem)) {
    if (!t) out.push('empty forbidden word');
    if (t === target || t.includes(target) || (t.length >= 4 && target.includes(t))) out.push(`"${t}" gives the target away`);
  }
  return out;
}

test('every card in the built-in deck and every pack is well formed', () => {
  const decks = [['built-in', g.content.cards], ...packs.map((p) => [p.id, p.content.cards])];
  for (const [name, cards] of decks) {
    const seen = new Set();
    for (const c of cards) {
      assert.deepEqual(problems(c), [], `${name}: ${c.word}`);
      const key = stem(c.word);
      assert.ok(!seen.has(key), `${name}: ${c.word} twice`);
      seen.add(key);
    }
  }
});

test('a pack that plays: a game with it only ever deals that pack\'s cards', async () => {
  const rt = await import('../_kit/runtime.js');
  const p = packs[0];
  const players = ['Ana', 'Ben', 'Cy', 'Dee'].map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const created = rt.createGame(g.engine, { players, variant: 'standard', mode: 'pass', options: {}, content: p.merged, now: 1 });
  assert.ok(!created.error, created.error);
  const ctx = { players, content: p.merged, rng: Math.random, now: 2 };
  let state = created.state;
  state = rt.applyAction(g.engine, state, { type: 'start', payload: null, from: null, host: true }, ctx).state;
  const words = new Set(p.content.cards.map((c) => c.word));
  for (let i = 0; i < 10; i++) {
    assert.ok(words.has(state.turn.card.word), state.turn.card.word);
    state = rt.applyAction(g.engine, state, { type: 'gotIt', payload: null, from: null, host: true }, ctx).state;
  }
});
