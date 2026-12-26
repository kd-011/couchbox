// The views are plain functions of (view, ui), so what a screen shows can be
// pinned without a browser: the odd-one-out letters reach the duelist's pad and
// never the TV's, and a live pad's markup ignores what the other player did
// (a rebuild under a held thumb would cancel the press).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as client from './client.js';

class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const part = (v) => (v === null || v === undefined || v === false ? '' : Array.isArray(v) ? v.map(part).join('') : v instanceof Safe ? v.s : esc(v));
const html = (strings, ...vals) => new Safe(strings.reduce((out, s, i) => out + s + (i < vals.length ? part(vals[i]) : ''), ''));
const blank = () => new Safe('');
const ui = (surface = 'player') => ({
  html, raw: (s) => new Safe(s), surface, mode: surface === 'shared' ? 'pass' : 'room', isHost: false,
  avatar: blank, name: (id) => id, icon: blank, countIn: blank, countdown: blank, reveal: (c) => c, winner: blank,
  scores: blank, drinks: blank, roster: blank, deadlyNote: blank, plural: (n, w) => `${n} ${w}`,
});

const CELLS = ['O', 'O', 'O', 'O', 'O', 'O', 'O', 'Q', 'O', 'O', 'O', 'O'];
function view(extra = {}) {
  return {
    phase: 'go', over: false, format: 'bracket', roundName: 'Round 1', players: ['a', 'b', 'c'], scores: [], prevScores: {},
    match: { a: 'a', b: 'b', wins: [0, 0], need: 1, final: false },
    duel: { no: 1, type: 'odd', a: 'a', b: 'b' }, target: null, timer: null, backed: [], locked: [], stakes: false,
    king: null, streak: 0, queue: [], bracket: { rounds: [{ pairs: [['a', 'b']], byes: ['c'], results: [] }] }, result: null,
    me: 'a', side: 'a', backing: null, crowd: false, ...extra,
  };
}
const text = (markup) => String(markup).replace(/<[^>]*>/g, '');

test('the duelist sees the letters, so the odd one can be found', () => {
  const out = String(client.player(view({ cells: CELLS }), ui()));
  assert.equal((out.match(/class="rf-cell"/g) || []).length, 12);
  assert.ok(text(out).includes('Q'), 'the odd letter is drawn');
  assert.equal((out.match(/>O</g) || []).length, 11);
});

test('the room TV gets the same grid with the letters left out', () => {
  const out = String(client.tv(view({ me: undefined, side: undefined }), ui('tv')));
  assert.ok(out.includes('rf-grid blank'));
  assert.ok(!text(out).includes('Q') && !/>O</.test(out), 'no letter is drawn on the TV');
});

test('on one phone the shared screen draws the letters on both halves', () => {
  const out = String(client.tv(view({ cells: CELLS }), ui('shared')));
  assert.equal((out.match(/>Q</g) || []).length, 2);
});

test('a live pad ignores what the other player did, so a rebuild never lands under a thumb', () => {
  for (const type of ['tap', 'odd', 'count', 'hold']) {
    const base = view({ duel: { no: 1, type, a: 'a', b: 'b' }, cells: type === 'odd' ? CELLS : undefined, target: type === 'count' ? { n: 6, ms: 2000, step: 400 } : type === 'hold' ? { ms: 4000 } : null });
    const alone = String(client.player(base, ui()));
    const rival = String(client.player({ ...base, locked: ['b'] }, ui()));
    assert.equal(rival, alone, `${type}: the other player's lock changed my pad`);
    assert.notEqual(String(client.player({ ...base, locked: ['a'] }, ui())), alone, `${type}: my own lock is shown`);
  }
});

test('every phone line is under 48 characters and never blank', () => {
  for (const phase of ['back', 'ready', 'wait', 'decoy', 'go', 'result']) {
    for (const extra of [{ side: 'a' }, { me: 'c', side: null, crowd: true }, { me: null, side: null }]) {
      const n = client.now(view({ phase, result: phase === 'result' ? { kind: 'win', winner: 'a', rows: [], drinks: [], backers: {} } : null, ...extra }), ui());
      assert.ok(n && n.text && n.text.length <= 48, `${phase}: ${n && n.text}`);
    }
  }
});
