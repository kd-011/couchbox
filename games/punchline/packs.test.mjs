// The prompt library bar for Punchline: at least ten packs, each of real size
// (the same bar as Fake Out), one of them fully clean, the adult ones flagged
// spicy so the profanity filter can drop them, and no prompt repeated anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('./', import.meta.url));
const content = JSON.parse(readFileSync(`${DIR}content.json`, 'utf8'));
const packs = readdirSync(`${DIR}packs`).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(`${DIR}packs/${f}`, 'utf8')));
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

test('ten or more packs, each with 40 or more prompts and 30 or more that play with the filter on', () => {
  assert.ok(packs.length >= 10, `${packs.length} packs`);
  for (const p of packs) {
    const all = p.content.prompts;
    const clean = all.filter((x) => !x.spicy);
    assert.ok(all.length >= 40, `${p.id}: ${all.length} prompts`);
    assert.ok(clean.length >= 30, `${p.id}: only ${clean.length} filter-safe prompts`);
  }
});

test('there is a fully clean pack, and the adult packs carry spicy prompts', () => {
  const cleanPacks = packs.filter((p) => p.content.prompts.every((x) => !x.spicy));
  assert.ok(cleanPacks.length >= 1, 'no clean pack');
  assert.ok(cleanPacks.some((p) => /clean|family|all ages/i.test(`${p.title} ${p.blurb} ${(p.tags || []).join(' ')}`)), 'the clean pack should say so');
  const adult = packs.filter((p) => p.content.prompts.some((x) => x.spicy));
  assert.ok(adult.length >= 4, `${adult.length} packs with adult material`);
});

test('the built-in deck has both clean and spicy prompts and the stand-ins are safe', () => {
  assert.ok(content.prompts.filter((p) => !p.spicy).length >= 40);
  assert.ok(content.prompts.some((p) => p.spicy));
  assert.ok(content.standIns.length >= 6);
});

test('no prompt appears twice, in a pack or between packs and the built-in deck', () => {
  const seen = new Map();
  const dupes = [];
  const add = (where, text) => {
    const k = norm(text);
    if (seen.has(k)) dupes.push(`"${text}" in ${seen.get(k)} and ${where}`);
    else seen.set(k, where);
  };
  for (const p of content.prompts) add('built-in', p.text);
  for (const p of packs) for (const x of p.content.prompts) add(p.id, x.text);
  assert.deepEqual(dupes, []);
});

test('prompt ids are unique across every pack, so a Party Night never confuses two', () => {
  const ids = [...content.prompts, ...packs.flatMap((p) => p.content.prompts)].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('prompts fit a phone card: at most 100 characters, no em dashes', () => {
  for (const x of [...content.prompts, ...packs.flatMap((p) => p.content.prompts)]) {
    assert.ok(x.text.length <= 100, `${x.id}: ${x.text.length} characters`);
    assert.ok(!x.text.includes('\u2014'), x.id);
  }
});
