// Pecking Order's rules, driven through the same createGame/applyAction pair
// the room server and the pass-and-play runner use. Numbers are rigged by
// writing state.cards directly; everything else is read back through views.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as engine from './engine.js';
import { createGame, applyAction, removePlayerFrom, addPlayerTo } from '../_kit/runtime.js';

const content = JSON.parse(readFileSync(new URL('./content.json', import.meta.url), 'utf8'));
const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: ['Ana', 'Ben', 'Cy', 'Di', 'Ed', 'Flo', 'Gus', 'Hal', 'Ivy', 'Jo'][i], color: '#fa5252' }));
// ctx.players is the room roster, which can include people not in the game yet.
const ctxOf = (state, extra = []) => ({ players: [...state.players, ...extra], content, rng: Math.random, now: 1_000 });

function fresh({ variant = 'standard', mode = 'room', options = {}, n = 4 } = {}) {
  const made = createGame(engine, { players: mk(n), variant, mode, options, content, now: 1_000 });
  assert.ok(made.state, made.error);
  return made.state;
}
const send = (state, type, payload, from, extra = {}) => applyAction(engine, state, { type, payload, from, host: false, ...extra }, ctxOf(state));
function ok(state, type, payload, from, extra) {
  const r = send(state, type, payload, from, extra);
  assert.ok(r.state, `${type} rejected: ${r.error}`);
  return r.state;
}
const tv = (s) => engine.tvView(s, ctxOf(s));
const view = (s, id) => engine.playerView(s, id, ctxOf(s));
const next = (s) => ok(s, 'next', null, 'p1', { host: true });

// Pin the numbers (in card order) and the table's arrangement.
function rig(state, nums, placed) {
  state.cards.forEach((c, i) => { c.n = nums[i]; });
  if (placed) state.placed = placed.map((i) => state.cards[i].id);
  return state;
}
// Everyone readies up, so the group is arranging.
function toOrder(state) {
  let s = state;
  for (const p of s.players) if (s.phase === 'clue') s = ok(s, 'ready', {}, p.id);
  assert.equal(s.phase, 'order');
  return s;
}
const lockIt = (s) => ok(s, 'lock', null, 'p2');
const drinksOf = (s) => tv(s).result.drinks || [];

test('meta: three tiers, three or more players, both modes, a clean name', () => {
  const m = engine.meta;
  assert.equal(m.id, 'pecking-order');
  assert.ok(m.minPlayers >= 3);
  assert.deepEqual([...m.modes].sort(), ['pass', 'room']);
  for (const k of ['standard', 'drinking', 'deadly']) assert.ok(m.variants[k]);
  assert.equal(m.howto.length, 3);
  assert.ok(m.options.some((o) => o.key === 'lives') && m.options.some((o) => o.key === 'rounds'));
});

test('round 1 deals one number to each player, all different and well apart, 1 to 100', () => {
  for (let i = 0; i < 20; i++) {
    const s = fresh({ n: 5 });
    assert.equal(s.cards.length, 5);
    assert.deepEqual(s.cards.map((c) => c.owner).sort(), s.players.map((p) => p.id).sort());
    const nums = s.cards.map((c) => c.n).sort((a, b) => a - b);
    assert.ok(nums[0] >= 1 && nums[nums.length - 1] <= 100);
    for (let j = 1; j < nums.length; j++) assert.ok(nums[j] - nums[j - 1] >= 3, `too close: ${nums}`);
  }
});

test('every round adds numbers, everyone holds at least one, and the pile stops at 14', () => {
  let s = fresh({ n: 4, options: { rounds: 7, lives: 10 } });
  const counts = [];
  for (let r = 0; r < 7; r++) {
    counts.push(s.cards.length);
    for (const p of s.players) assert.ok(s.cards.some((c) => c.owner === p.id), `${p.id} holds nothing in round ${r + 1}`);
    s = toOrder(s);
    rig(s, s.cards.map((_, i) => 10 + i * 6), s.cards.map((_, i) => i));
    s = lockIt(s);
    if (r < 6) s = next(s);
  }
  assert.deepEqual(counts, [4, 6, 8, 10, 12, 14, 14]);
});

test('your numbers reach your phone only; the table and the TV see owners and clues, never a number', () => {
  const s = fresh();
  rig(s, [11, 33, 55, 77]);
  const [a, b] = s.cards;
  const mine = view(s, a.owner).mine;
  assert.deepEqual(mine.map((c) => c.n), [11]);
  assert.ok(!JSON.stringify(view(s, b.owner)).includes('"n":11'));
  assert.equal(view(s, 'late-joiner').mine, undefined);
  for (const blob of [tv(s), view(s, b.owner), view(s, 'late-joiner')]) {
    const text = JSON.stringify(blob);
    assert.ok(!/"n":/.test(text.replace(/"mine":\[[^\]]*\]/g, '')), 'a number leaked');
  }
  assert.ok(!JSON.stringify(tv(s)).includes('"mine"'));
});

test('a clue is typed or said out loud; numbers are refused, number words too', () => {
  const s = fresh();
  const [c1] = s.cards;
  const bad = (text) => assert.ok(send(s, 'ready', { [c1.id]: text }, c1.owner).error, `"${text}" should be refused`);
  bad('about 40');
  bad('forty');
  bad('Fifty-fifty');
  bad('a hundred');
  bad('x'.repeat(41));
  assert.ok(send(s, 'ready', { [c1.id]: 'no one cares' }, c1.owner).state, 'plain words, "no one" included, pass');
  assert.ok(send(s, 'ready', {}, c1.owner).state, 'saying it out loud is fine');
  assert.ok(send(s, 'ready', { nope: 'hi' }, c1.owner).error, 'not your card');
  const other = s.cards.find((c) => c.owner !== c1.owner);
  assert.ok(send(s, 'ready', { [other.id]: 'steal' }, c1.owner).error, "someone else's card");
  assert.ok(send(s, 'ready', {}, 'ghost').error, 'not in the game');
});

test('typed clues go public on the card; the round moves on when everyone is ready', () => {
  let s = fresh();
  const [c1, c2, c3, c4] = s.cards;
  s = ok(s, 'ready', { [c1.id]: 'a sad trombone' }, c1.owner);
  assert.equal(s.phase, 'clue');
  assert.deepEqual(tv(s).ready, [c1.owner]);
  assert.equal(tv(s).cards.find((c) => c.id === c1.id).clue, 'a sad trombone');
  assert.equal(tv(s).cards.find((c) => c.id === c2.id).clue, null);
  s = ok(s, 'ready', {}, c2.owner);
  s = ok(s, 'ready', {}, c3.owner);
  s = ok(s, 'ready', {}, c4.owner);
  assert.equal(s.phase, 'order');
  assert.equal(tv(s).placed.length, 4);
});

test('the host can start ordering early, nobody else can', () => {
  const s = fresh();
  assert.ok(send(s, 'startOrder', null, 'p2').error);
  assert.equal(ok(s, 'startOrder', null, 'p1', { host: true }).phase, 'order');
});

test('anyone in the room can drag a card; strangers and bad moves are refused', () => {
  let s = toOrder(fresh());
  const ids = tv(s).placed;
  const moved = ok(s, 'move', { id: ids[0], to: 3 }, 'p3');
  assert.deepEqual(tv(moved).placed, [ids[1], ids[2], ids[3], ids[0]]);
  assert.ok(send(s, 'move', { id: ids[0], to: 3 }, 'ghost').error);
  assert.ok(send(s, 'move', { id: 'nope', to: 1 }, 'p3').error);
  assert.ok(send(s, 'move', { id: ids[0], to: 4 }, 'p3').error);
  assert.ok(send(s, 'move', { id: ids[0], to: -1 }, 'p3').error);
  assert.ok(send(s, 'move', { id: ids[0], to: 1.5 }, 'p3').error);
  assert.ok(send(s, 'move', { id: ids[0], to: '2' }, 'p3').error);
  assert.ok(send(s, 'move', null, 'p3').error);
  assert.ok(send(fresh(), 'move', { id: ids[0], to: 1 }, 'p3').error, 'not during the clue phase');
});

test('one phone: the shared screen drags and locks, a player id cannot', () => {
  let s = toOrder(fresh({ mode: 'pass' }));
  const ids = tv(s).placed;
  assert.ok(send(s, 'move', { id: ids[0], to: 2 }, 'p3').error, 'a player id is not the shared screen');
  s = ok(s, 'move', { id: ids[0], to: 2 }, null, { host: true });
  assert.deepEqual(tv(s).placed, [ids[1], ids[2], ids[0], ids[3]]);
  assert.ok(send(s, 'lock', null, null).error, 'the shared screen locks as host only');
  assert.equal(ok(s, 'lock', null, null, { host: true }).phase, 'result');
});

test('passTurn hands the phone to each player who has not looked yet', () => {
  let s = fresh({ mode: 'pass' });
  const seen = [];
  while (s.phase === 'clue') {
    const who = engine.passTurn(s, ctxOf(s));
    assert.ok(who && !seen.includes(who));
    seen.push(who);
    s = ok(s, 'ready', {}, who);
  }
  assert.equal(seen.length, 4);
  assert.equal(engine.passTurn(s, ctxOf(s)), null);
});

test('a perfect order costs nothing and scores a point a card to its holder', () => {
  let s = toOrder(fresh());
  rig(s, [20, 80, 50, 35], [0, 3, 2, 1]);
  assert.deepEqual(s.placed.map((id) => s.cards.find((c) => c.id === id).n), [20, 35, 50, 80]);
  s = lockIt(s);
  const r = tv(s).result;
  assert.equal(r.lost, 0);
  assert.equal(r.perfect, true);
  assert.equal(tv(s).lives, 6);
  for (const c of s.cards) assert.equal(s.scores[c.owner], 1);
  assert.deepEqual(r.cards.map((c) => c.n), [20, 35, 50, 80], 'the reveal runs lowest to highest');
  assert.ok(r.cards.every((c) => c.ok));
});

test('each card out of place costs a shared life: one swap is two', () => {
  let s = toOrder(fresh());
  rig(s, [20, 35, 50, 80], [1, 0, 2, 3]);
  s = lockIt(s);
  const r = tv(s).result;
  assert.equal(r.lost, 2);
  assert.equal(tv(s).lives, 4);
  assert.deepEqual(r.cards.map((c) => c.ok), [false, false, true, true]);
  assert.equal(r.cards[0].blocker, s.cards[1].owner, 'the card sitting in its place');
  assert.equal(s.scores[s.cards[0].owner] || 0, 0);
  assert.equal(s.scores[s.cards[2].owner], 1);
});

test('the numbers are public only at the result', () => {
  let s = toOrder(fresh());
  rig(s, [20, 35, 50, 80], [0, 1, 2, 3]);
  assert.equal(tv(s).result, null);
  s = lockIt(s);
  assert.deepEqual(view(s, 'p2').result.cards.map((c) => c.n), [20, 35, 50, 80]);
  assert.equal(view(s, 'p2').mine, undefined);
});

test('standard: no drinks. Drinking: the pair that was out of order sips once per lost life', () => {
  let s = toOrder(fresh());
  rig(s, [20, 35, 50, 80], [1, 0, 2, 3]);
  assert.deepEqual(drinksOf(lockIt(s)), []);

  s = toOrder(fresh({ variant: 'drinking' }));
  rig(s, [20, 35, 50, 80], [1, 0, 2, 3]);
  s = lockIt(s);
  const d = drinksOf(s);
  const byWho = {};
  for (const x of d) byWho[x.playerId] = (byWho[x.playerId] || 0) + x.n;
  assert.deepEqual(byWho, { [s.cards[0].owner]: 2, [s.cards[1].owner]: 2 });
  assert.ok(!(s.cards[2].owner in byWho));
});

test('a perfect round pours nothing, in any tier', () => {
  let s = toOrder(fresh({ variant: 'deadly' }));
  rig(s, [20, 35, 50, 80], [0, 1, 2, 3]);
  s = lockIt(s);
  assert.deepEqual(drinksOf(s), []);
});

test('deadly: the card that takes the last life sends its pair for a shot', () => {
  let s = toOrder(fresh({ variant: 'deadly', options: { lives: 2 } }));
  rig(s, [20, 35, 50, 80], [1, 0, 2, 3]);
  s = lockIt(s);
  const shots = drinksOf(s).filter((x) => x.unit === 'shot');
  assert.deepEqual(shots.map((x) => x.playerId).sort(), [s.cards[0].owner, s.cards[1].owner].sort());
  assert.equal(tv(s).outcome, 'lost');
});

test('out of lives ends the game; clearing the last round wins it', () => {
  let s = toOrder(fresh({ options: { lives: 2 } }));
  rig(s, [20, 35, 50, 80], [1, 0, 2, 3]);
  s = lockIt(s);
  assert.equal(tv(s).lives, 0);
  assert.equal(tv(s).outcome, 'lost');
  assert.ok(s.$over, 'the platform marks the game over');

  s = fresh({ options: { rounds: 3 } });
  for (let r = 1; r <= 3; r++) {
    s = toOrder(s);
    rig(s, s.cards.map((_, i) => 5 + i * 9), s.cards.map((_, i) => i));
    s = lockIt(s);
    assert.equal(!!s.$over, r === 3, `over after round ${r}`);
    if (r < 3) s = next(s);
  }
  assert.equal(tv(s).outcome, 'won');
});

test('play again after the end starts fresh with full lives; mid-game it deals the next round', () => {
  let s = toOrder(fresh({ options: { lives: 2 } }));
  rig(s, [20, 35, 50, 80], [1, 0, 2, 3]);
  s = next(lockIt(s));
  assert.equal(tv(s).round, 1);
  assert.equal(tv(s).lives, 2);
  assert.equal(tv(s).outcome, null);
  assert.equal(s.phase, 'clue');
  assert.ok(send(fresh(), 'next', null, 'p1', { host: true }).error, 'not before the result');
  const t = toOrder(fresh());
  assert.ok(send(lockIt(rig(t, [20, 35, 50, 80], [0, 1, 2, 3])), 'next', null, 'p2').error, 'host only');
});

test('lock is refused until the group is arranging', () => {
  assert.ok(send(fresh(), 'lock', null, 'p2').error);
});

test('someone leaving mid clue cannot hold the round up; their numbers go with them', () => {
  let s = fresh();
  for (const id of ['p1', 'p2', 'p3']) s = ok(s, 'ready', {}, id);
  const r = removePlayerFrom(engine, s, 'p4', ctxOf(s));
  s = r.state || r;
  assert.equal(s.phase, 'order');
  assert.equal(s.cards.length, 3);
  assert.equal(s.placed.length, 3);
  assert.ok(!s.cards.some((c) => c.owner === 'p4'));
});

test('someone leaving mid order is dropped from the line-up', () => {
  let s = toOrder(fresh());
  const r = removePlayerFrom(engine, s, 'p2', ctxOf(s));
  s = r.state || r;
  assert.equal(s.placed.length, 3);
  assert.ok(!s.cards.some((c) => c.owner === 'p2'));
  rig(s, [20, 35, 50], [0, 1, 2]);
  assert.equal(tv(ok(s, 'lock', null, 'p3')).result.perfect, true, 'the three left can still finish');
});

test('a late joiner watches this round and is dealt in the next', () => {
  let s = fresh();
  const late = { id: 'p9', name: 'Late', color: '#fff' };
  const r = addPlayerTo(engine, s, late, ctxOf(s, [late]));
  s = r.state || r;
  assert.ok(!s.cards.some((c) => c.owner === 'p9'));
  assert.equal(view(s, 'p9').me, null);
  s = toOrder(s);
  rig(s, s.cards.map((_, i) => 10 + i * 9), s.cards.map((_, i) => i));
  s = applyAction(engine, lockIt(s), { type: 'next', payload: null, from: 'p1', host: true }, ctxOf(s, [late])).state;
  assert.ok(s.cards.some((c) => c.owner === 'p9'));
});
