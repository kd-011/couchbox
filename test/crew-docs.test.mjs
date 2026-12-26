// The privacy page and the decision log say what the crew record keeps and how to delete it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');

test('the privacy page says what the crew record keeps, that nothing leaves the box, and how to delete it', () => {
  const page = read('public/privacy.html');
  const section = page.slice(page.search(/<h2>[^<]*crew/i));
  assert.ok(section.length < page.length, 'a Crew section exists');
  for (const re of [/name/i, /face/i, /games played/i, /wins/i, /drinks|sips/i, /never (leaves|shared)|does not leave|stays on/i, /delete/i, /pass[- ]and[- ]play/i, /host/i]) {
    assert.match(section, re, String(re));
  }
});

test('the decision log records device-remembered profiles, not accounts', () => {
  const log = read('docs/DECISIONS.md');
  assert.match(log, /^- 2026-12-\d\d: .*(device|crew).*not accounts/im);
});

test('the service worker precaches the crew module', () => {
  assert.match(read('public/sw.js'), /'\/js\/crew\.js'/);
});
