// Dealer's deck is its voice: lines for every way a card can end, in a dozen
// styles. This pins the depth so a pack cannot quietly thin out. The shared
// validator (test/curated.test.mjs) checks shape, length and profanity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const KEYS = ['first', 'second', 'close', 'wide', 'pass'];
const dir = new URL('./packs/', import.meta.url);
const packs = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
const builtin = JSON.parse(readFileSync(new URL('./content.json', import.meta.url), 'utf8'));

test('dealer ships at least 10 curated voices', () => {
  assert.ok(packs.length >= 10, `${packs.length} packs`);
});

test('every voice brings all five outcomes, 8 lines each (40 in all)', () => {
  for (const p of [{ id: 'built-in', content: builtin }, ...packs]) {
    for (const k of KEYS) assert.ok(Array.isArray(p.content[k]) && p.content[k].length >= 8, `${p.id}: ${k} has ${(p.content[k] || []).length}`);
    const total = KEYS.reduce((n, k) => n + p.content[k].length, 0);
    assert.ok(total >= 40, `${p.id}: ${total} lines`);
  }
});

test('no two voices share a title or an emoji', () => {
  assert.equal(new Set(packs.map((p) => p.title)).size, packs.length);
  assert.equal(new Set(packs.map((p) => p.emoji)).size, packs.length);
});
