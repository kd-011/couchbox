// Hot Potato's rules, driven through the same createGame/applyAction pair the
// room server and the pass-and-play runner use. state.fuse is the one internal
// these tests read (the hidden fuse is the whole game); everything else goes
// through the public views.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from './engine.js';
import { createGame, applyAction, deadlineOf, runDeadlines } from '../_kit/runtime.js';

const PLAYERS = ['Ana', 'Ben', 'Cy', 'Di'].map((name, i) => ({ id: `p${i + 1}`, name, color: '#fa5252' }));
const CONTENT = { categories: Array.from({ length: 40 }, (_, i) => `Things in room ${i + 1}`) };
const clock = { now: 1_000 };

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = seeded(7);
const ctxOf = (state) => ({ players: state.players, content: CONTENT, rng, now: clock.now });

// Straight into the first hold: created, then the count-in runs out.
function fresh({ variant = 'standard', mode = 'room', options = {}, players = PLAYERS, seed = 7 } = {}) {
  rng = seeded(seed);
  clock.now = 1_000;
  const made = createGame(engine, { players, variant, mode, options, content: CONTENT, rng, now: clock.now });
  assert.ok(made.state, made.error);
  return countIn(made.state);
}
function countIn(state) {
  assert.equal(state.phase, 'ready');
  const d = deadlineOf(engine, state);
  assert.ok(d, 'the count-in has a deadline');
  clock.now = d.at;
  return runDeadlines(engine, state, ctxOf(state));
}
function send(state, type, payload, from, extra = {}) {
  return applyAction(engine, state, { type, payload, from, host: false, ...extra }, ctxOf(state));
}
function ok(state, type, payload, from, extra) {
  const r = send(state, type, payload, from, extra);
  assert.ok(r.state, `${type} rejected: ${r.error}`);
  return r.state;
}
const holder = (s) => engine.tvView(s).holder;
const alive = (s) => engine.tvView(s).alive;
const nextAfter = (s, id) => { const a = alive(s); return a[(a.indexOf(id) + 1) % a.length]; };
const fuseMs = (s) => s.fuse.total;
// Let the fuse burn out.
function blow(state) {
  assert.equal(state.phase, 'hold');
  let s = state;
  for (let i = 0; i < 8 && s.phase === 'hold'; i++) {
    const d = deadlineOf(engine, s);
    clock.now = Math.max(clock.now, d.at);
    s = runDeadlines(engine, s, ctxOf(s));
  }
  assert.equal(s.phase, 'boom');
  return s;
}
const drinksOf = (s) => (engine.tvView(s).result.drinks || []);
const nextRound = (s) => countIn(ok(s, 'next', null, null, { host: true }));

test('meta: three tiers, three or more players, a clean name, the settings the brief names', () => {
  const m = engine.meta;
  assert.equal(m.id, 'hot-potato');
  assert.ok(m.minPlayers >= 3);
  for (const k of ['standard', 'drinking', 'deadly']) assert.ok(m.variants[k]);
  assert.equal(m.howto.length, 3);
  const keys = m.options.map((o) => o.key);
  for (const k of ['passing', 'format', 'fuse']) assert.ok(keys.includes(k), `option ${k}`);
  const passing = m.options.find((o) => o.key === 'passing');
  assert.deepEqual(passing.choices.map((c) => c.value).sort(), ['choose', 'circle']);
  const fmt = m.options.find((o) => o.key === 'format');
  assert.deepEqual(fmt.choices.map((c) => c.value).sort(), ['lives', 'points']);
  assert.doesNotMatch(JSON.stringify(m), /\u2014/, 'no em dashes in copy');
});

test('a game opens on a count-in, then the first hold begins with a category and a holder', () => {
  rng = seeded(3);
  clock.now = 1_000;
  const made = createGame(engine, { players: PLAYERS, variant: 'standard', mode: 'room', options: {}, content: CONTENT, rng, now: clock.now });
  assert.equal(made.state.phase, 'ready');
  assert.ok(engine.tvView(made.state).category, 'the category shows during the count-in');
  const s = countIn(made.state);
  const v = engine.tvView(s);
  assert.equal(s.phase, 'hold');
  assert.ok(CONTENT.categories.includes(v.category));
  assert.ok(PLAYERS.some((p) => p.id === v.holder));
  assert.equal(v.passes, 0);
});

test('the fuse is random: different seeds give different lengths, always inside the setting', () => {
  const lengths = new Set();
  for (let seed = 1; seed <= 12; seed++) {
    const s = fresh({ seed });
    const ms = fuseMs(s);
    lengths.add(ms);
    assert.ok(ms >= 12_000 && ms <= 35_000, `normal fuse ${ms}`);
  }
  assert.ok(lengths.size >= 8, `only ${lengths.size} different fuses in 12 games`);
  for (const [fuse, lo, hi] of [['short', 8_000, 20_000], ['long', 20_000, 50_000]]) {
    for (let seed = 1; seed <= 6; seed++) {
      const ms = fuseMs(fresh({ seed, options: { fuse } }));
      assert.ok(ms >= lo && ms <= hi, `${fuse} fuse ${ms}`);
    }
  }
});

test('the fuse stays hidden: only the holder gets a heat level, never a time, and the TV gets nothing', () => {
  const s = fresh();
  const h = holder(s);
  const hv = engine.playerView(s, h);
  assert.equal(typeof hv.heat, 'number');
  for (const p of PLAYERS) {
    const v = engine.playerView(s, p.id);
    assert.ok(!('fuse' in v), `${p.id} view carries the fuse`);
    if (p.id !== h) assert.ok(!('heat' in v), `${p.id} is not holding but sees the heat`);
  }
  const tv = JSON.stringify(engine.tvView(s));
  assert.ok(!tv.includes('heat') && !tv.includes('fuse'), 'the room TV carries no fuse or heat');
  assert.ok(!JSON.stringify(hv).includes(String(s.fuse.at)) && !JSON.stringify(hv).includes(String(fuseMs(s))), 'the holder gets a level, not the time');
  const late = engine.playerView(s, 'nobody');
  assert.equal(late.me, null);
  assert.ok(!('heat' in late));
});

test('on one phone the shared screen is the potato, so it carries the heat', () => {
  const s = fresh({ mode: 'pass' });
  assert.equal(typeof engine.tvView(s).heat, 'number');
  assert.equal(engine.passTurn?.(s) ?? null, null, 'the phone is handed hand to hand, never gated');
});

test('heat climbs as the fuse burns down, then it blows', () => {
  let s = fresh();
  const seen = [engine.playerView(s, holder(s)).heat];
  assert.equal(seen[0], 0);
  for (let i = 0; i < 8 && s.phase === 'hold'; i++) {
    const d = deadlineOf(engine, s);
    clock.now = d.at;
    s = runDeadlines(engine, s, ctxOf(s));
    if (s.phase === 'hold') seen.push(engine.playerView(s, holder(s)).heat);
  }
  assert.equal(s.phase, 'boom');
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b), 'heat never drops');
  assert.ok(seen.at(-1) >= 3 && seen.at(-1) <= 4, `last heat before the blast was ${seen.at(-1)}`);
  assert.ok(new Set(seen).size >= 4, 'the holder feels several steps');
});

test('the fuse keeps burning across passes: it is one fuse for the whole potato', () => {
  let s = fresh();
  const at = s.fuse.at;
  s = ok(s, 'pass', alive(s).find((id) => id !== holder(s)), holder(s));
  assert.equal(s.fuse.at, at);
  const d = deadlineOf(engine, s);
  assert.ok(d.at <= at);
});

test('system moves are for the clock only: nobody can set the fuse off or skip the count-in', () => {
  const s = fresh();
  for (const type of ['boom', 'heat', 'start', 'voteEnd']) {
    assert.ok(send(s, type, null, holder(s)).error, `${type} from a player`);
    assert.ok(send(s, type, null, null, { host: true }).error, `${type} from the host`);
  }
});

test('circle passing: the potato goes to the next in the circle and a target is ignored', () => {
  let s = fresh({ options: { passing: 'circle' } });
  const first = holder(s);
  const wrong = alive(s).find((id) => id !== first && id !== nextAfter(s, first));
  s = ok(s, 'pass', wrong, first);
  assert.equal(holder(s), alive(s)[(alive(s).indexOf(first) + 1) % alive(s).length]);
  assert.equal(engine.tvView(s).passes, 1);
});

test('choose passing: the holder picks anyone alive, but not themselves or a stranger', () => {
  let s = fresh();
  const me = holder(s);
  assert.ok(send(s, 'pass', me, me).error, 'to yourself');
  assert.ok(send(s, 'pass', 'ghost', me).error, 'to a stranger');
  assert.ok(send(s, 'pass', null, me).error, 'with no one picked');
  const target = alive(s).filter((id) => id !== me)[1];
  s = ok(s, 'pass', target, me);
  assert.equal(holder(s), target);
  assert.equal(engine.tvView(s).passes, 1);
});

test('only the holder can pass it, and not from the wrong phase', () => {
  const s = fresh();
  const other = alive(s).find((id) => id !== holder(s));
  assert.ok(send(s, 'pass', holder(s), other).error);
  assert.ok(send(s, 'pass', other, null).error, 'in a room the shared screen is nobody');
});

test('no straight pass back to whoever just handed it to you, unless only two are left', () => {
  let s = fresh();
  const a = holder(s);
  const b = alive(s).find((id) => id !== a);
  s = ok(s, 'pass', b, a);
  assert.ok(send(s, 'pass', a, b).error, 'ping-pong is refused');
  const c = alive(s).find((id) => id !== a && id !== b);
  s = ok(s, 'pass', c, b);
  s = ok(s, 'pass', a, c);
  assert.equal(holder(s), a);
});

test('on one phone, the shared screen passes for the holder', () => {
  let s = fresh({ mode: 'pass', options: { passing: 'circle' } });
  const first = holder(s);
  s = ok(s, 'pass', null, null, { host: true });
  assert.equal(holder(s), nextAfter(s, first));
});

test('a challenge needs a pass to challenge, and the passer cannot call their own', () => {
  let s = fresh();
  const a = holder(s);
  assert.ok(send(s, 'challenge', null, alive(s).find((id) => id !== a)).error, 'nothing passed yet');
  const b = alive(s).find((id) => id !== a);
  s = ok(s, 'pass', b, a);
  assert.ok(send(s, 'challenge', null, a).error, 'the passer');
  const view = engine.playerView(s, a);
  assert.equal(view.canChallenge, false);
  assert.equal(engine.playerView(s, b).canChallenge, true);
});

function challenged(opts) {
  let s = fresh(opts);
  const a = holder(s);
  const b = alive(s).find((id) => id !== a);
  s = ok(s, 'pass', b, a);
  const caller = alive(s).find((id) => id !== a);
  s = ok(s, 'challenge', null, caller);
  return { s, passer: a, receiver: b, caller };
}

test('a challenge freezes the fuse and opens a quick vote', () => {
  const { s, passer, caller } = challenged();
  assert.equal(s.phase, 'vote');
  const d = deadlineOf(engine, s);
  assert.equal(d.type, 'voteEnd');
  assert.ok(d.at - clock.now <= 10_000, 'a quick vote');
  const v = engine.tvView(s);
  assert.equal(v.vote.accused, passer);
  assert.ok(v.vote.voted.includes(caller), 'the challenger has voted');
  assert.ok(send(s, 'pass', passer, holder(s)).error, 'no passing during a vote');
});

test('the vote: a majority for "dud" hands the potato back and the fuse resumes where it was', () => {
  const { s: start, passer, receiver, caller } = challenged();
  const left = start.fuse.left;
  assert.ok(left > 0);
  const voters = alive(start).filter((id) => id !== passer);
  let s = start;
  for (const id of voters) if (id !== caller) s = ok(s, 'vote', 'bad', id);
  assert.equal(s.phase, 'hold', 'resolved as soon as everyone voted');
  assert.equal(holder(s), passer);
  assert.equal(engine.tvView(s).passes, 0);
  assert.equal(s.fuse.at, clock.now + left, 'the fuse picks up with what it had');
  assert.notEqual(holder(s), receiver);
  assert.equal(engine.tvView(s).ruled.outcome, 'bad');
  assert.equal(engine.playerView(s, passer).canChallenge, false, 'no second challenge on the pass before');
});

test('a tie or a majority for "fine" leaves the potato where it is, and that pass is closed', () => {
  const { s: start, passer, receiver, caller } = challenged();
  let s = start;
  const rest = alive(start).filter((id) => id !== passer && id !== caller);
  for (const id of rest) s = ok(s, 'vote', 'ok', id);
  assert.equal(s.phase, 'hold');
  assert.equal(holder(s), receiver);
  assert.equal(engine.tvView(s).ruled.outcome, 'ok');
  assert.equal(engine.playerView(s, rest[0]).canChallenge, false, 'one challenge per pass');
  const next = alive(s).find((id) => id !== receiver && id !== passer);
  s = ok(s, 'pass', next, receiver);
  assert.equal(engine.playerView(s, passer).canChallenge, true, 'the next pass can be challenged again');
});

test('the vote ends on its own timer with the votes cast so far', () => {
  const { s: start, passer, receiver } = challenged();
  clock.now = deadlineOf(engine, start).at;
  const s = runDeadlines(engine, start, ctxOf(start));
  assert.equal(s.phase, 'hold');
  assert.equal(holder(s), passer, 'the challenger alone is a majority when nobody else votes');
  assert.notEqual(holder(s), receiver);
});

test('vote rules: no double votes, the accused sits it out, bad payloads bounce', () => {
  const { s, passer, caller } = challenged();
  assert.ok(send(s, 'vote', 'bad', passer).error, 'the accused');
  assert.ok(send(s, 'vote', 'bad', caller).error, 'the challenger already voted');
  const other = alive(s).find((id) => id !== passer && id !== caller);
  assert.ok(send(s, 'vote', 'maybe', other).error);
  assert.ok(send(s, 'vote', 'bad', 'ghost').error);
  const once = ok(s, 'vote', 'ok', other);
  if (once.phase === 'vote') assert.ok(send(once, 'vote', 'bad', other).error, 'one vote each');
});

test('Drinking: a dud costs the passer a sip, a false alarm costs the challenger one', () => {
  const dud = challenged({ variant: 'drinking' });
  let s = dud.s;
  for (const id of alive(s).filter((x) => x !== dud.passer && x !== dud.caller)) s = ok(s, 'vote', 'bad', id);
  assert.equal(s.$drink.tally[dud.passer].sips, 1);
  assert.deepEqual(engine.tvView(s).ruled.drinks.map((d) => d.playerId), [dud.passer]);
  const fine = challenged({ variant: 'drinking' });
  s = fine.s;
  for (const id of alive(s).filter((x) => x !== fine.passer && x !== fine.caller)) s = ok(s, 'vote', 'ok', id);
  assert.equal(s.$drink.tally[fine.caller].sips, 1);
  const std = challenged();
  s = std.s;
  for (const id of alive(s).filter((x) => x !== std.passer && x !== std.caller)) s = ok(s, 'vote', 'ok', id);
  assert.equal(Object.keys(s.$drink.tally).length, 0, 'Standard drinks nothing');
});

test('on one phone, the room votes out loud and the shared screen records the ruling', () => {
  let s = fresh({ mode: 'pass', options: { passing: 'circle' } });
  const a = holder(s);
  s = ok(s, 'pass', null, null, { host: true });
  const b = holder(s);
  s = ok(s, 'challenge', null, null, { host: true });
  assert.equal(s.phase, 'vote');
  assert.equal(deadlineOf(engine, s), null, 'no timer: the table decides');
  assert.ok(send(s, 'ruling', 'bad', 'p1').error, 'a player id is not the shared screen');
  s = ok(s, 'ruling', 'bad', null, { host: true });
  assert.equal(s.phase, 'hold');
  assert.equal(holder(s), a);
  assert.notEqual(holder(s), b);
});

test('rulings are only for the shared screen on one phone, never in a room', () => {
  const { s, caller } = challenged();
  assert.ok(send(s, 'ruling', 'bad', caller).error);
  assert.ok(send(s, 'ruling', 'bad', null, { host: true }).error);
});

test('out players are the jury: they vote but cannot challenge', () => {
  let s = fresh({ options: { lives: 1 } });
  s = blow(s);
  const out = engine.tvView(s).result.holder;
  s = nextRound(s);
  assert.ok(!alive(s).includes(out));
  assert.ok(send(s, 'challenge', null, out).error);
  const a = holder(s);
  const b = alive(s).find((id) => id !== a);
  s = ok(s, 'pass', b, a);
  s = ok(s, 'challenge', null, alive(s).find((id) => id !== a));
  assert.ok(engine.playerView(s, out).canVote, 'the jury is called');
  s = ok(s, 'vote', 'bad', out);
  assert.ok(engine.tvView(s).vote === null || engine.tvView(s).vote.voted.includes(out));
});

test('the blast: the holder loses a life, everyone else scores a point', () => {
  let s = fresh({ options: { lives: 3 } });
  const h = holder(s);
  s = blow(s);
  const v = engine.tvView(s);
  assert.equal(v.result.holder, h);
  assert.equal(v.lives[h], 2);
  for (const p of PLAYERS) assert.equal(v.scores.find((r) => r.id === p.id).score, p.id === h ? 0 : 1);
  assert.equal(v.result.out, false);
  assert.deepEqual(drinksOf(s), []);
});

test('losing the last life puts you out, and the circle closes over you', () => {
  let s = fresh({ options: { lives: 1 } });
  const h = holder(s);
  s = blow(s);
  assert.equal(engine.tvView(s).result.out, true);
  assert.ok(!alive(s).includes(h));
  s = nextRound(s);
  assert.equal(s.phase, 'hold');
  assert.notEqual(holder(s), h);
  assert.equal(engine.playerView(s, h).out, true);
});

test('last one standing wins: the game ends, the winner tops the board', () => {
  let s = fresh({ options: { lives: 1 } });
  for (let i = 0; i < 3; i++) {
    s = blow(s);
    if (i < 2) s = nextRound(s);
  }
  assert.ok(s.$over, 'three players out of four, game over');
  assert.equal(alive(s).length, 1);
  const board = s.$over.board;
  assert.equal(board[0].id, alive(s)[0]);
  assert.ok(board[0].score > board[1].score, 'the winner is strictly top, so the TV names exactly one');
  assert.equal(engine.tvView(s).over, true);
  assert.deepEqual(engine.tvView(s).winners, [alive(s)[0]]);
  assert.ok(send(s, 'next', null, null, { host: true }).error, 'no next potato once someone has won');
});

test('points format: nobody sits out, the first to the goal wins', () => {
  let s = fresh({ options: { format: 'points', goal: 3 } });
  let rounds = 0;
  while (!s.$over && rounds < 12) {
    s = blow(s);
    rounds++;
    if (!s.$over) s = nextRound(s);
  }
  assert.ok(s.$over, 'the goal was reached');
  assert.equal(alive(s).length, PLAYERS.length, 'nobody was knocked out');
  const top = engine.tvView(s).scores[0].score;
  assert.ok(top >= 3);
  assert.ok(engine.tvView(s).winners.includes(engine.tvView(s).scores[0].id));
  assert.ok(rounds >= 3 && rounds <= 5, `3 points takes 3 to 5 blasts, took ${rounds}`);
});

test('Drinking: the holder drinks 3 when it goes off', () => {
  const s = blow(fresh({ variant: 'drinking' }));
  const d = drinksOf(s);
  assert.equal(d.length, 1);
  assert.equal(d[0].n, 3);
  assert.equal(d[0].playerId, engine.tvView(s).result.holder);
});

test('Deadly: a blast is sips, the knockout blast is a shot, and the last life is telegraphed', () => {
  let s = fresh({ variant: 'deadly', options: { lives: 2, passing: 'circle' } });
  const h = holder(s);
  assert.equal(engine.tvView(s).shotLive, false);
  s = blow(s);
  assert.equal(drinksOf(s)[0].unit, 'sip');
  // Same player blows up again: this one knocks them out.
  s = nextRound(s);
  while (holder(s) !== h) s = ok(s, 'pass', null, holder(s));
  assert.equal(engine.tvView(s).shotLive, true, 'on the last life the note shows');
  s = blow(s);
  assert.equal(drinksOf(s)[0].unit, 'shot');
  assert.equal(drinksOf(s)[0].playerId, h);
  assert.equal(engine.tvView(s).result.out, true);
});

test('Deadly, points format: every third burn is a shot', () => {
  let s = fresh({ variant: 'deadly', options: { format: 'points', goal: 20 } });
  const burns = {};
  let shots = 0;
  for (let i = 0; i < 12; i++) {
    const h = holder(s);
    burns[h] = (burns[h] || 0) + 1;
    s = blow(s);
    const unit = drinksOf(s)[0].unit;
    assert.equal(unit, burns[h] % 3 === 0 ? 'shot' : 'sip', `burn ${burns[h]} for ${h}`);
    if (unit === 'shot') shots++;
    s = nextRound(s);
  }
  assert.ok(shots >= 1);
});

test('next round: the host or the one who blew up starts it, with a fresh category and the next hand in the circle', () => {
  let s = fresh();
  const h = holder(s);
  const cat = engine.tvView(s).category;
  s = blow(s);
  const other = alive(s).find((id) => id !== h && id !== nextAfter(s, h));
  assert.ok(send(s, 'next', null, other).error, 'a bystander cannot start it');
  s = ok(s, 'next', null, h);
  assert.equal(s.phase, 'ready');
  assert.notEqual(engine.tvView(s).category, cat);
  s = countIn(s);
  assert.equal(holder(s), nextAfter(s, h));
  assert.equal(engine.tvView(s).round, 2);
  assert.ok(send(s, 'next', null, null, { host: true }).error, 'not mid-potato');
});

test('categories do not repeat until the deck is spent', () => {
  let s = fresh({ options: { format: 'points', goal: 20, lives: 5 } });
  const seen = new Set([engine.tvView(s).category]);
  for (let i = 0; i < 20; i++) {
    s = nextRound(blow(s));
    seen.add(engine.tvView(s).category);
  }
  assert.equal(seen.size, 21);
});

test('the holder leaving hands the potato on, and the fuse carries on', () => {
  let s = fresh();
  const h = holder(s);
  const at = s.fuse.at;
  s = engine.removePlayer(s, h, ctxOf(s)) || s;
  assert.notEqual(holder(s), h);
  assert.ok(!alive(s).includes(h));
  assert.equal(s.phase, 'hold');
  assert.equal(s.fuse.at, at);
});

test('the accused leaving mid-vote calls it off and the receiver keeps the potato', () => {
  const { s: start, passer, receiver } = challenged();
  const s = structuredClone(start);
  engine.removePlayer(s, passer, ctxOf(s));
  assert.equal(s.phase, 'hold');
  assert.equal(holder(s), receiver);
  assert.ok(s.fuse.at > clock.now, 'the fuse resumed');
});

test('down to one player ends the game', () => {
  const s = fresh();
  engine.removePlayer(s, 'p1', ctxOf(s));
  engine.removePlayer(s, 'p2', ctxOf(s));
  engine.removePlayer(s, 'p3', ctxOf(s));
  assert.ok(s.$over);
});

test('a late joiner is dealt in with full lives', () => {
  const s = fresh();
  engine.addPlayer(s, { id: 'late', name: 'Late', color: '#fff' }, ctxOf(s));
  const v = engine.tvView(s);
  assert.ok(v.alive.includes('late'));
  assert.equal(v.lives.late, 3);
  assert.ok(engine.playerView(s, 'late').me);
});

test('every view survives a JSON round trip', () => {
  const s = fresh();
  for (const p of PLAYERS) assert.deepEqual(JSON.parse(JSON.stringify(engine.playerView(s, p.id))), engine.playerView(s, p.id));
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
});

test('the bot only ever plays legal moves', () => {
  let s = fresh({ variant: 'drinking' });
  for (let i = 0; i < 300 && !s.$over; i++) {
    const who = [null, ...PLAYERS.map((p) => p.id)][Math.floor(rng() * 5)];
    const a = engine.bot(s, who, ctxOf(s));
    if (a) {
      const r = send(s, a.type, a.payload ?? null, who === null ? 'p1' : who, { host: who === null || who === 'p1' });
      assert.ok(r.state, `bot move ${JSON.stringify(a)} by ${who} in ${s.phase}: ${r.error}`);
      s = r.state;
      clock.now += 400;
    } else {
      const d = deadlineOf(engine, s);
      if (d) { clock.now = Math.max(clock.now, d.at); s = runDeadlines(engine, s, ctxOf(s)); }
    }
  }
});

test('Play again starts a new game key, so once-only moments fire again on the same screen', () => {
  let s = fresh({ options: { lives: 1 } });
  const first = engine.tvView(s).gameKey;
  assert.ok(first, 'the view carries a game key');
  for (let i = 0; i < 3; i++) {
    s = blow(s);
    if (i < 2) s = nextRound(s);
  }
  assert.ok(s.$over);
  assert.equal(engine.tvView(s).gameKey, first, 'the key holds for the whole game');
  clock.now += 5_000;
  s = ok(s, 'again', null, null, { host: true });
  assert.equal(engine.tvView(s).round, 1);
  assert.notEqual(engine.tvView(s).gameKey, first);
});
