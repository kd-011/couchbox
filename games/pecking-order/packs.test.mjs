// Pecking Order is only as funny as its scales. This pins the depth so a pack
// cannot quietly thin out; the shared validator (test/curated.test.mjs)
// checks shape, length, duplicates and profanity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const dir = new URL('./packs/', import.meta.url);
const packs = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
const builtin = JSON.parse(readFileSync(new URL('./content.json', import.meta.url), 'utf8'));

test('pecking order ships at least 10 curated packs', () => {
  assert.ok(packs.length >= 10, `${packs.length} packs`);
});

test('every pack, and the built-in deck, brings 40 or more themes with two different ends', () => {
  for (const p of [{ id: 'built-in', content: builtin }, ...packs]) {
    const themes = p.content.themes;
    assert.ok(Array.isArray(themes) && themes.length >= 40, `${p.id}: ${(themes || []).length} themes`);
    for (const t of themes) {
      assert.ok(t.topic && t.low && t.high, `${p.id}: incomplete theme ${JSON.stringify(t)}`);
      assert.notEqual(t.low.toLowerCase(), t.high.toLowerCase(), `${p.id}: ${t.topic} has one end`);
    }
  }
});

test('no two packs share a title or an emoji, and no theme topic repeats across the game', () => {
  assert.equal(new Set(packs.map((p) => p.title)).size, packs.length);
  assert.equal(new Set(packs.map((p) => p.emoji)).size, packs.length);
  const topics = [...builtin.themes, ...packs.flatMap((p) => p.content.themes)].map((t) => t.topic.toLowerCase());
  assert.equal(new Set(topics).size, topics.length, 'a topic appears twice');
});
