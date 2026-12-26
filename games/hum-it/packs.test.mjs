// Hum It's decks are song titles and artists and nothing else: no lyrics, no
// audio. This pins the depth (10 or more packs, 40 or more songs each), the
// shape (title and artist only, short enough that a lyric line cannot hide in
// one) and the lean towards songs an Australian crowd can hum. The shared
// validator (test/curated.test.mjs) checks length caps and profanity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';

const dir = new URL('./packs/', import.meta.url);
const packs = existsSync(dir)
  ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ file: f, ...JSON.parse(readFileSync(new URL(f, dir), 'utf8')) }))
  : [];
const builtin = JSON.parse(readFileSync(new URL('./content.json', import.meta.url), 'utf8'));
const norm = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const decks = [{ id: 'built-in', content: builtin }, ...packs];

test('hum-it ships at least 10 curated packs of 40 or more songs', () => {
  assert.ok(packs.length >= 10, `${packs.length} packs`);
  for (const p of packs) {
    assert.ok(p.content.songs.length >= 40, `${p.id}: ${p.content.songs.length} songs`);
    assert.equal(p.file, `${p.id}.json`);
  }
  assert.ok(builtin.songs.length >= 80, `the built-in mix has ${builtin.songs.length} songs`);
});

test('a song is a title and an artist, and nothing that could carry a lyric', () => {
  for (const p of decks) {
    assert.deepEqual(Object.keys(p.content), ['songs'], `${p.id}: only a songs list`);
    for (const s of p.content.songs) {
      assert.deepEqual(Object.keys(s).sort(), ['artist', 'title'], `${p.id}: ${JSON.stringify(s)}`);
      assert.ok(s.title.trim() && s.artist.trim(), `${p.id}: blank field`);
      assert.ok(s.title.length <= 48, `${p.id}: "${s.title}" is too long for a title`);
      assert.ok(s.title.split(/\s+/).length <= 8, `${p.id}: "${s.title}" reads like a lyric line`);
      assert.ok(s.artist.length <= 48, `${p.id}: "${s.artist}"`);
      assert.doesNotMatch(`${s.title} ${s.artist}`, /—|\n/, `${p.id}: no em dashes or line breaks`);
    }
  }
});

test('no song sits in two packs, in the built-in mix, or twice in one deck', () => {
  const seen = new Map();
  const dupes = [];
  for (const p of decks) {
    for (const s of p.content.songs) {
      const key = `${norm(s.title)}|${norm(s.artist)}`;
      if (seen.has(key)) dupes.push(`"${s.title}" in ${seen.get(key)} and ${p.id}`);
      else seen.set(key, p.id);
    }
  }
  assert.deepEqual(dupes, []);
});

test('no two packs share a title or an emoji, and each has a blurb and tags for the filter chips', () => {
  assert.equal(new Set(packs.map((p) => p.title)).size, packs.length);
  assert.equal(new Set(packs.map((p) => p.emoji)).size, packs.length);
  for (const p of packs) {
    assert.ok(p.blurb && p.blurb.length <= 100, `${p.id}: blurb`);
    assert.ok(Array.isArray(p.tags) && p.tags.length >= 1, `${p.id}: needs tags`);
  }
});

test('the library covers decades and genres and leans Australian', () => {
  const has = (tag) => packs.filter((p) => (p.tags || []).includes(tag));
  assert.ok(has('decade').length >= 5, 'decade packs');
  assert.ok(has('genre').length >= 3, 'genre packs');
  assert.ok(has('aussie').length >= 3, 'packs an Australian crowd can hum');
});
