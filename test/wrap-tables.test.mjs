// The per-game tables that live outside the game folders must cover every game
// on the site: a game added without a row in them is checked by nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadGames } from '../lib/registry.mjs';
import { ITEM } from '../e2e/matrix-lib.mjs';
import { countItems } from '../lib/curated.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const games = await loadGames(`${ROOT}games`, { strict: true });
const read = (f) => readFileSync(`${ROOT}${f}`, 'utf8');

// Games whose deck is not a stream of text items in the state (a voice, playing
// cards, roles, a letter, a per-match prompt, a grid), so the matrix has no
// "dealt twice" check for them.
const NO_ITEM = new Set(['categories', 'codewords', 'dealer', 'high-low', 'kings-cup', 'mashup', 'missions', 'one-night', 'punchline', 'reflex', 'salad-bowl', 'werewolf']);

test('the matrix item table covers every game with a text deck', () => {
  const missing = [...games.keys()].filter((id) => !ITEM[id] && !NO_ITEM.has(id));
  assert.deepEqual(missing, [], 'add these to ITEM in e2e/matrix-lib.mjs (or to NO_ITEM here, with the reason)');
  for (const id of Object.keys(ITEM)) assert.ok(games.has(id), `ITEM names ${id}, which is not a game`);
});

test('every game plays in at least one Party Night of the matrix', () => {
  const src = read('e2e/matrix.mjs');
  const nights = src.slice(src.indexOf('const nights = ['), src.indexOf('].filter((n)'));
  const inNight = new Set([...nights.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]));
  const missing = [...games.keys()].filter((id) => !inNight.has(id));
  assert.deepEqual(missing, [], 'a game is in no Party Night of e2e/matrix.mjs');
});

test('the audit is gone and the docs index does not point at it', () => {
  assert.ok(!existsSync(`${ROOT}docs/AUDIT-2026-12.md`));
  assert.ok(!/AUDIT-2026-12/.test(read('docs/README.md')));
});

test('the docs name every game and none still says fifteen', () => {
  const names = [...games.values()].map((g) => g.engine.meta.name);
  assert.equal(games.size, 30);
  for (const f of ['README.md', 'docs/PRD.md']) {
    const text = read(f);
    for (const n of names) assert.ok(text.includes(n), `${f} does not name ${n}`);
  }
  for (const f of ['README.md', 'docs/PRD.md', 'docs/ARCHITECTURE.md', 'docs/README.md', 'dossiers/games.md']) {
    assert.ok(!/\bfifteen\b|\b15 games\b/i.test(read(f)), `${f} still says fifteen games`);
  }
  assert.match(read('README.md'), /\bThirty games\b/);
  assert.match(read('docs/PRD.md'), /\bthirty games\b/);
  const unreleased = read('CHANGELOG.md').split(/^## /m)[1];
  assert.match(unreleased, /thirty games/i, 'the Unreleased changelog entry covers the upgrade');
  assert.ok(!/fifteen/i.test(unreleased), 'the Unreleased changelog entry still says fifteen');
});

test('the pack table in GAME-MODULES names every game that ships packs', () => {
  const doc = read('docs/GAME-MODULES.md');
  const table = doc.slice(doc.indexOf('| Game | A pack brings'), doc.indexOf('The `curated` export is optional'));
  const missing = [...games.values()].filter((g) => g.curated.size && !table.includes(g.engine.meta.name)).map((g) => g.engine.meta.name);
  assert.deepEqual(missing, []);
});

test('the service worker cache moved on from the build before the upgrade', () => {
  const v = Number(/const CACHE = 'games-v(\d+)'/.exec(read('public/sw.js'))[1]);
  assert.ok(v >= 18, `CACHE is games-v${v}`);
});

// The library bar for the games added in the December upgrade (test/curated-library.test.mjs
// holds the older rows). Their own packs.test.mjs files pin the same bars.
const NEW_BAR = {
  categories: { packs: 10, items: 40 },
  charades: { packs: 12, items: 40 },
  dealer: { packs: 10, items: 40 },
  forbidden: { packs: 10, items: 36 },
  'high-low': { packs: 10, items: 40 },
  'hot-potato': { packs: 10, items: 30 },
  'hum-it': { packs: 10, items: 40 },
  'kings-cup': { packs: 10, items: 55 },
  mashup: { packs: 10, items: 40 },
  'one-night': { packs: 10, items: 10 },
  'pecking-order': { packs: 10, items: 40 },
  punchline: { packs: 10, items: 40 },
  reflex: { packs: 10, items: 40 },
  'who-said-it': { packs: 10, items: 40 },
};
const DECKLESS = ['salad-bowl', 'werewolf', 'missions'];
const OWN_CHECKS = ['imposter', 'heads', 'wyr', 'nhie', 'tod', 'paranoia'];

for (const [id, bar] of Object.entries(NEW_BAR)) {
  test(`${id}: ships at least ${bar.packs} curated packs of ${bar.items}+ items, with distinct titles and emoji`, () => {
    const packs = [...games.get(id).curated.values()];
    assert.ok(packs.length >= bar.packs, `${packs.length} packs`);
    for (const p of packs) assert.ok(countItems(p.content) >= bar.items, `${p.id}: ${countItems(p.content)} items`);
    assert.equal(new Set(packs.map((p) => p.title.toLowerCase())).size, packs.length, 'duplicate pack titles');
    assert.equal(new Set(packs.map((p) => p.emoji)).size, packs.length, 'two packs share an emoji');
  });
}

test('every game with packs has a library bar row, and the deckless ones have no packs', () => {
  const older = new Set([...read('test/curated-library.test.mjs').matchAll(/^ {2}'?([a-z-]+)'?: \{ packs: \d+/gm)].map((m) => m[1]));
  const missing = [];
  for (const [id, g] of games) {
    if (DECKLESS.includes(id)) {
      assert.deepEqual(g.content, {}, `${id}: content.json is no longer empty, so it needs packs`);
      assert.equal(g.curated.size, 0, `${id} ships packs`);
    } else if (!older.has(id) && !NEW_BAR[id] && !OWN_CHECKS.includes(id)) missing.push(id);
  }
  assert.deepEqual(missing, [], 'these games ship packs but have no bar row');
});
