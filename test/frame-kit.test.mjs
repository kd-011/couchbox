// Guards for the in-game redesign (plan step visual-2): the shared moments are documented where game
// authors look, motion has a reduced-motion answer, the frame keeps every class name a game may use, and
// the service worker's cache name moved so phones drop the old shell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(`${ROOT}${rel}`, 'utf8');
const css = read('public/style.css');

test('GAME-MODULES documents the four shared moments on the ui object', () => {
  const doc = read('docs/GAME-MODULES.md');
  for (const name of ['ui.reveal', 'ui.countIn', 'ui.scoreDelta', 'ui.winner']) {
    assert.ok(doc.includes(`\`${name}(`), `${name} is in the ui object table`);
  }
});

test('the surface hands games the moments', () => {
  const src = read('public/js/surface.js');
  for (const name of ['reveal', 'countIn', 'scoreDelta', 'winner']) {
    assert.match(src, new RegExp(`\\n    ${name}\\(`), `makeApi has ${name}()`);
  }
});

test('every moment has a reduced-motion rule', () => {
  const blocks = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');
  for (const cls of ['.mt-reveal', '.mt-countin', '.mt-delta', '.mt-winner']) {
    assert.ok(blocks.includes(cls), `${cls} is handled under prefers-reduced-motion`);
  }
});

test('the frame keeps the class names games already use', () => {
  const kit = read('public/kit/kit.css');
  for (const cls of ['tv-stage', 'tv-big', 'tv-sub', 'lead-line', 'waiting-line', 'roster', 'scores', 'drinks', 'pick-grid', 'pick', 'state-card', 'cd-ring', 'flash', 'now', 'playbar', 'hostbar', 'gate', 'tv-surface', 'tv-foot', 'tv-bar']) {
    assert.ok(new RegExp(`\\.${cls}[\\s,{.:\\[>~+-]`).test(css) || new RegExp(`\\.${cls}[\\s,{.:\\[>~+-]`).test(kit), `.${cls} is still styled`);
  }
});

test('the service worker cache name moved past games-v14', () => {
  const n = Number(read('public/sw.js').match(/const CACHE = 'games-v(\d+)'/)[1]);
  assert.ok(n >= 15, `CACHE is games-v${n}`);
});

test('the TV type floor is written down', () => {
  assert.match(read('DESIGN.md'), /TV floor/i);
});
