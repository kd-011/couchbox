// Hot Potato's deck is its categories: twelve themed packs from easy to nasty.
// This pins the depth so a pack cannot quietly thin out. The shared validator
// (test/curated.test.mjs) checks shape, length and profanity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const dir = new URL('./packs/', import.meta.url);
const packs = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
const builtin = JSON.parse(readFileSync(new URL('./content.json', import.meta.url), 'utf8'));
const LEVELS = ['easy', 'medium', 'nasty'];
const levelOf = (p) => LEVELS.find((l) => (p.tags || []).includes(l));

test('hot potato ships at least 10 curated packs', () => {
  assert.ok(packs.length >= 10, `${packs.length} packs`);
});

test('every pack, and the built-in deck, has 30 or more categories', () => {
  for (const p of [{ id: 'built-in', content: builtin }, ...packs]) {
    assert.ok(Array.isArray(p.content.categories), `${p.id}: categories`);
    assert.ok(p.content.categories.length >= 30, `${p.id}: ${p.content.categories.length} categories`);
  }
});

test('the packs run from easy to nasty, with at least two of each, in that order', () => {
  for (const l of LEVELS) assert.ok(packs.filter((p) => levelOf(p) === l).length >= 2, `${l} packs`);
  for (const p of packs) assert.ok(levelOf(p), `${p.id} is tagged easy, medium or nasty`);
  const sorted = [...packs].sort((a, b) => a.order - b.order).map(levelOf);
  assert.deepEqual(sorted, [...sorted].sort((a, b) => LEVELS.indexOf(a) - LEVELS.indexOf(b)), 'ordered easy first, nasty last');
});

test('no two packs share a title or an emoji, and no category is in two packs', () => {
  assert.equal(new Set(packs.map((p) => p.title)).size, packs.length);
  assert.equal(new Set(packs.map((p) => p.emoji)).size, packs.length);
  const all = packs.flatMap((p) => p.content.categories.map((c) => c.toLowerCase()));
  assert.equal(new Set(all).size, all.length, 'a category repeats across packs');
});
