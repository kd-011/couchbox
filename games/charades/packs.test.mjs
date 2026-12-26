// Charades ships its decks as packs, and the pack is also the way to play:
// act it out, describe it, or sounds only. This pins the depth (at least
// twelve packs, every way to play well covered) so a pack cannot quietly
// thin out. The shared validator (test/curated.test.mjs) checks shape,
// length and profanity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const STYLES = ['act', 'describe', 'sounds'];
const dir = new URL('./packs/', import.meta.url);
const packs = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
const builtin = JSON.parse(readFileSync(new URL('./content.json', import.meta.url), 'utf8'));

test('charades ships at least 12 original packs', () => {
  assert.ok(packs.length >= 12, `${packs.length} packs`);
});

test('every pack, and the built-in deck, names one way to play', () => {
  for (const p of [{ id: 'built-in', content: builtin }, ...packs]) assert.ok(STYLES.includes(p.content.style), `${p.id}: style ${p.content.style}`);
});

test('each way to play has at least 4 packs', () => {
  for (const s of STYLES) assert.ok(packs.filter((p) => p.content.style === s).length >= 4, `${s}: ${packs.filter((p) => p.content.style === s).length}`);
});

test('every pack has at least 40 words, and the built-in deck at least 60', () => {
  for (const p of packs) assert.ok(p.content.words.length >= 40, `${p.id}: ${p.content.words.length}`);
  assert.ok(builtin.words.length >= 60, `built-in: ${builtin.words.length}`);
});

test('no two packs share a title or an emoji', () => {
  assert.equal(new Set(packs.map((p) => p.title)).size, packs.length);
  assert.equal(new Set(packs.map((p) => p.emoji)).size, packs.length);
});

test('a word reads aloud from across a room: short, no digits, no line breaks', () => {
  for (const p of [{ id: 'built-in', content: builtin }, ...packs]) {
    for (const w of p.content.words) {
      assert.ok(w.length <= 28, `${p.id}: "${w}" is too long for a forehead`);
      assert.ok(!/\d|\n/.test(w), `${p.id}: "${w}"`);
    }
  }
});
