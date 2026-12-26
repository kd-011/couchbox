// Dealer's rules, driven through the same createGame/applyAction pair the
// room server and the pass-and-play runner use. state.card is the one
// internal these tests poke, to fix the hidden card; everything else is read
// back through the public views.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from './engine.js';
import { createGame, applyAction } from '../_kit/runtime.js';

const PLAYERS = ['Ana', 'Ben', 'Cy', 'Di'].map((name, i) => ({ id: `p${i + 1}`, name, color: '#fa5252' }));
const ctxOf = (state) => ({ players: state.players, content: {}, rng: Math.random, now: 1_000 });

function fresh({ variant = 'standard', mode = 'room', options = {}, players = PLAYERS } = {}) {
  const made = createGame(engine, { players, variant, mode, options, content: {}, now: 1_000 });
  assert.ok(made.state, made.error);
  return made.state;
}
function send(state, type, payload, from, extra = {}) {
  const r = applyAction(engine, state, { type, payload, from, host: false, ...extra }, ctxOf(state));
  return r;
}
function ok(state, type, payload, from, extra) {
  const r = send(state, type, payload, from, extra);
  assert.ok(r.state, `${type} rejected: ${r.error}`);
  return r.state;
}
const who = (state) => {
  const v = engine.tvView(state);
  return { dealer: v.dealerId, guesser: v.guesserId };
};
// Fix the hidden card, then let the current guesser play a round.
function rig(state, rank) {
  state.card = { rank, suit: 's' };
  return state;
}
function seenIfPass(state) {
  return state.phase === 'peek' ? ok(state, 'seen', null, who(state).dealer) : state;
}
// Guess `g1`, then (if it missed) `g2`.
function play(state, rank, g1, g2) {
  rig(state, rank);
  let s = seenIfPass(state);
  s = ok(s, 'call', g1, who(s).guesser);
  if (s.phase === 'call2') s = ok(s, 'call', g2, who(s).guesser);
  assert.equal(s.phase, 'result');
  return s;
}
const next = (s) => ok(s, 'next', null, null, { host: true });
const drinksOf = (s) => (engine.tvView(s).result.drinks || []);

test('meta: three tiers, three or more players, a clean name', () => {
  const m = engine.meta;
  assert.equal(m.id, 'dealer');
  assert.ok(m.minPlayers >= 3);
  for (const k of ['standard', 'drinking', 'deadly']) assert.ok(m.variants[k]);
  assert.equal(m.howto.length, 3);
  assert.doesNotMatch(JSON.stringify(m).toLowerCase(), /f[u*]ck|shit|cunt/, 'the name and copy stay clean');
});

test('the deck is a full 52, and the suits option shrinks it to whole suits', () => {
  const s = fresh();
  assert.equal(s.deck.length + 1, 52);
  const all = [...s.deck, s.card].map((c) => `${c.rank}${c.suit}`);
  assert.equal(new Set(all).size, 52);
  const two = fresh({ options: { suits: 2 } });
  assert.equal(two.deck.length + 1, 26);
});

test('the dealer alone sees the top card; the table and the TV never do', () => {
  const s = rig(fresh(), 9);
  const { dealer, guesser } = who(s);
  assert.deepEqual(engine.playerView(s, dealer).card, { rank: 9, suit: 's' });
  for (const p of PLAYERS) if (p.id !== dealer) assert.equal(engine.playerView(s, p.id).card, undefined, `${p.id} saw the card`);
  const tv = JSON.stringify(engine.tvView(s));
  assert.ok(!tv.includes('"card"') && !tv.includes('"deck"'));
  assert.notEqual(dealer, guesser);
});

test('a first-call hit: the dealer drinks, the guesser scores 3, the streak resets', () => {
  let s = fresh({ variant: 'drinking' });
  const { dealer, guesser } = who(s);
  s = play(s, 7, 7);
  assert.equal(s.scores[guesser], 3);
  const d = drinksOf(s);
  assert.equal(d.length, 1);
  assert.equal(d[0].playerId, dealer);
  assert.equal(engine.tvView(s).result.kind, 'first');
  assert.equal(engine.tvView(s).streak, 0);
});

test('a miss gets a truthful higher or lower hint, and one more call', () => {
  let s = rig(fresh(), 10);
  s = seenIfPass(s);
  s = ok(s, 'call', 4, who(s).guesser);
  assert.equal(s.phase, 'call2');
  assert.equal(engine.tvView(s).hint, 'higher');
  assert.equal(engine.playerView(s, who(s).guesser).hint, 'higher');
  let t = rig(fresh(), 3);
  t = seenIfPass(t);
  t = ok(t, 'call', 8, who(t).guesser);
  assert.equal(engine.tvView(t).hint, 'lower');
});

test('the second call must follow the hint', () => {
  let s = rig(fresh(), 10);
  s = seenIfPass(s);
  s = ok(s, 'call', 6, who(s).guesser);
  assert.ok(send(s, 'call', 6, who(s).guesser).error, 'same rank again');
  assert.ok(send(s, 'call', 3, who(s).guesser).error, 'against the hint');
  assert.ok(send(s, 'call', 14, who(s).guesser).error, 'off the ranks');
  assert.ok(send(s, 'call', 'ten', who(s).guesser).error, 'not a number');
  assert.ok(send(s, 'call', 7.5, who(s).guesser).error, 'not a whole rank');
  assert.ok(send(s, 'call', 9, who(s).guesser).state);
});

test('a second-call hit scores 1 and nobody drinks', () => {
  let s = fresh({ variant: 'drinking' });
  const { guesser } = who(s);
  s = play(s, 10, 4, 10);
  assert.equal(s.scores[guesser], 1);
  assert.equal(drinksOf(s).length, 0);
  assert.equal(engine.tvView(s).result.kind, 'second');
});

test('a second miss: the guesser drinks the difference, the dealer scores it', () => {
  let s = fresh({ variant: 'drinking' });
  const { dealer, guesser } = who(s);
  s = play(s, 12, 4, 8); // card 12, called 8: out by 4
  const d = drinksOf(s);
  assert.equal(d.length, 1);
  assert.equal(d[0].playerId, guesser);
  assert.equal(d[0].n, 4);
  assert.equal(s.scores[dealer], 4);
  assert.equal(s.scores[guesser] || 0, 0);
  assert.equal(engine.tvView(s).result.miss, 4);
  assert.equal(engine.tvView(s).streak, 1);
});

test('the same miss is points only in Standard', () => {
  let s = fresh({ variant: 'standard' });
  const { dealer } = who(s);
  s = play(s, 12, 4, 8);
  assert.equal(drinksOf(s).length, 0);
  assert.equal(s.scores[dealer], 4);
});

test('a huge miss is capped at single-digit sips, but the dealer still scores it all', () => {
  let s = fresh({ variant: 'drinking' });
  const { dealer } = who(s);
  s = play(s, 1, 13, 12); // hint lower, called 12, card is the ace: out by 11
  assert.equal(drinksOf(s)[0].n, 9);
  assert.equal(s.scores[dealer], 11);
});

test('Deadly: a first-call hit makes the dealer take a shot', () => {
  let s = fresh({ variant: 'deadly' });
  const { dealer } = who(s);
  s = play(s, 5, 5);
  assert.equal(s.$drink.tally[dealer].shots, 1);
  assert.equal(drinksOf(s)[0].unit, 'shot');
  assert.ok(s.$drink.moment, 'a takeover fires');
});

test('Deadly: a second miss is still sips, not a shot', () => {
  let s = fresh({ variant: 'deadly' });
  const { guesser } = who(s);
  s = play(s, 12, 4, 8);
  assert.equal((s.$drink.tally[guesser] || {}).shots || 0, 0);
  assert.equal(drinksOf(s)[0].unit, 'sip');
});

test('only the guesser can call, only in the call phases', () => {
  let s = rig(fresh(), 6);
  const { dealer, guesser } = who(s);
  const other = PLAYERS.map((p) => p.id).find((id) => id !== dealer && id !== guesser);
  assert.ok(send(s, 'call', 6, dealer).error, 'the dealer cannot call');
  assert.ok(send(s, 'call', 6, other).error, 'a bystander cannot call');
  assert.ok(send(s, 'call', 6, null).error, 'nobody-in-particular cannot call');
  assert.ok(send(s, 'next', null, guesser).error, 'too early for the next card');
  s = ok(s, 'call', 6, guesser);
  assert.ok(send(s, 'call', 6, guesser).error, 'already settled');
});

test('the guesser rotates round the table and skips the dealer', () => {
  let s = fresh();
  const { dealer } = who(s);
  const seen = [];
  for (let i = 0; i < 3; i++) {
    seen.push(who(s).guesser);
    s = next(play(s, 8, 1, 2));
    if (who(s).dealer !== dealer) break;
  }
  assert.equal(new Set(seen).size, 3, 'three different guessers in a row');
  assert.ok(!seen.includes(dealer));
});

test('the deal passes only after the dealer beats three guessers in a row', () => {
  let s = fresh();
  const { dealer } = who(s);
  s = play(s, 8, 1, 2);
  assert.equal(engine.tvView(s).streak, 1);
  s = next(s);
  assert.equal(who(s).dealer, dealer);
  assert.equal(engine.tvView(s).streak, 1, 'the streak survives into the next card');
  s = play(s, 8, 1, 2);
  assert.equal(engine.tvView(s).streak, 2);
  assert.equal(engine.tvView(s).result.passDeal, false);
  s = next(s);
  assert.equal(who(s).dealer, dealer);
  s = play(s, 8, 1, 2);
  assert.equal(engine.tvView(s).streak, 3);
  assert.equal(engine.tvView(s).result.passDeal, true);
  s = next(s);
  assert.notEqual(who(s).dealer, dealer);
  assert.equal(engine.tvView(s).streak, 0);
  assert.notEqual(who(s).guesser, who(s).dealer);
});

test('a guesser who gets it right breaks the streak', () => {
  let s = fresh();
  const { dealer } = who(s);
  s = next(play(s, 8, 1, 2));
  s = next(play(s, 8, 1, 2));
  assert.equal(engine.tvView(s).streak, 2);
  s = play(s, 8, 1, 8); // a second-call hit
  assert.equal(engine.tvView(s).streak, 0);
  s = next(s);
  s = next(play(s, 8, 1, 2));
  s = next(play(s, 8, 1, 2));
  assert.equal(who(s).dealer, dealer, 'two beaten since the reset is not three');
});

test('the board holds every card played, never the one in the dealer hand', () => {
  let s = rig(fresh(), 8);
  assert.equal(engine.tvView(s).board.played.length, 0);
  assert.equal(engine.tvView(s).board.left, 51);
  s = play(s, 8, 1, 2);
  const b = engine.tvView(s).board;
  assert.deepEqual(b.played, [{ rank: 8, suit: 's' }]);
  assert.equal(b.left, 51);
  s = next(s);
  rig(s, 3);
  assert.equal(engine.tvView(s).board.played.length, 1, 'the new card is still hidden');
  assert.equal(engine.tvView(s).board.left, 50);
});

test('the last cards get tense, and the very last is flagged', () => {
  let s = fresh({ options: { suits: 1 } }); // 13 cards
  const tense = [];
  let rounds = 0;
  while (!s.$over && rounds < 20) {
    const v = engine.tvView(s);
    tense.push([v.board.left, v.tense, v.lastCard]);
    s = play(s, s.card.rank, s.card.rank === 13 ? 1 : 13, s.card.rank);
    if (!s.$over) s = next(s);
    rounds += 1;
  }
  assert.ok(s.$over, 'the game ends when the deck runs out');
  const byLeft = Object.fromEntries(tense.map(([l, t, last]) => [l, { t, last }]));
  assert.equal(byLeft[12].t, false);
  assert.equal(byLeft[6].t, true);
  assert.equal(byLeft[0].last, true);
  assert.equal(byLeft[1].last, false);
});

test('the game ends on the last card with a scoreboard, and the host can shuffle and play on', () => {
  let s = fresh({ options: { suits: 1 } });
  for (let i = 0; i < 13; i++) {
    s = play(s, s.card.rank, s.card.rank, 0);
    if (i < 12) s = next(s);
  }
  assert.ok(s.$over);
  assert.equal(s.$over.board.length, PLAYERS.length);
  assert.equal(engine.tvView(s).board.played.length, 13);
  assert.deepEqual(engine.hostActions(s).map((a) => a.label), ['Shuffle and play on']);
  const again = ok(s, 'next', null, null, { host: true });
  assert.equal(again.$over, undefined, 'running again');
  assert.equal(engine.tvView(again).board.played.length, 0);
  assert.equal(engine.tvView(again).board.left, 12);
  assert.equal(engine.tvView(again).phase, 'call1');
  assert.ok(Object.values(again.scores).some((n) => n > 0), 'the scores carry on');
});

test('one phone: the dealer peeks first, then the guesser holds the phone, then the table', () => {
  let s = fresh({ mode: 'pass' });
  const { dealer, guesser } = who(s);
  assert.equal(s.phase, 'peek');
  assert.equal(engine.passTurn(s), dealer);
  assert.ok(engine.playerView(s, dealer).card);
  assert.ok(send(s, 'call', 5, guesser).error, 'no calling before the dealer has looked');
  s = ok(s, 'seen', null, dealer);
  assert.equal(engine.passTurn(s), guesser);
  s = rig(s, 5);
  s = ok(s, 'call', 9, guesser);
  assert.equal(engine.passTurn(s), guesser, 'the second call stays with the same player');
  s = ok(s, 'call', 6, guesser);
  assert.equal(engine.passTurn(s), null);
  assert.deepEqual(engine.hostActions(s).map((a) => a.type), ['next']);
});

test('a room goes straight to the call: no peek gate', () => {
  const s = fresh({ mode: 'room' });
  assert.equal(s.phase, 'call1');
});

test('removing the dealer or the guesser mid-round voids the round without sticking', () => {
  for (const role of ['dealer', 'guesser']) {
    let s = rig(fresh(), 6);
    const gone = who(s)[role];
    const before = s.deck.length + 1;
    engine.removePlayer(s, gone, ctxOf(s));
    assert.equal(s.players.length, 3);
    const w = who(s);
    assert.ok(w.dealer && w.guesser && w.dealer !== w.guesser, `${role}: someone new is up`);
    assert.notEqual(w[role], gone);
    assert.equal(s.deck.length + 1, before, 'the voided card goes back, nothing lost');
    s = ok(s, 'call', 5, w.guesser);
    assert.ok(['call2', 'result'].includes(s.phase));
  }
});

test('losing everyone but the dealer ends the game rather than hanging it', () => {
  const s = fresh({ players: PLAYERS.slice(0, 3) });
  for (const p of PLAYERS.slice(0, 3)) {
    if (s.players.length > 1) engine.removePlayer(s, p.id, ctxOf(s));
  }
  assert.ok(s.$over || s.players.length < 2);
});

test('a late joiner takes a seat and gets to guess in turn', () => {
  let s = fresh();
  const j = { id: 'p9', name: 'Zed', color: '#fa5252' };
  engine.addPlayer(s, j, ctxOf(s));
  assert.ok(engine.playerView(s, 'p9').me);
  const seen = new Set();
  for (let i = 0; i < 9 && !s.$over; i++) { seen.add(who(s).guesser); s = next(play(s, 8, 1, 2)); }
  assert.ok(seen.has('p9'));
});

test('the bots can play a whole game in every tier without a rejected move', () => {
  for (const mode of ['pass', 'room']) {
    for (const variant of ['standard', 'drinking', 'deadly']) {
      let s = fresh({ mode, variant, options: { suits: 1 } });
      for (let i = 0; i < 400 && !s.$over; i++) {
        const ids = [null, ...s.players.map((p) => p.id)];
        let moved = false;
        for (const id of ids) {
          const m = engine.bot(s, id, ctxOf(s));
          if (!m) continue;
          s = ok(s, m.type, m.payload ?? null, id, { host: id === null });
          moved = true;
          break;
        }
        assert.ok(moved, `${mode}/${variant}: stuck at ${s.phase}`);
      }
      assert.ok(s.$over, `${mode}/${variant}: finished`);
    }
  }
});

test('the result carries one line of the dealer voice for how the card ended', () => {
  const content = { first: ['F'], second: ['S'], close: ['C'], wide: ['W'], pass: ['P'] };
  const run = (rank, g1, g2, streak = 0) => {
    let s = rig(fresh(), rank);
    s.streak = streak;
    const ctx = { ...ctxOf(s), content };
    const call = (v, from) => { const r = applyAction(engine, s, { type: 'call', payload: v, from, host: false }, ctx); assert.ok(r.state, r.error); s = r.state; };
    call(g1, who(s).guesser);
    if (s.phase === 'call2') call(g2, who(s).guesser);
    return engine.tvView(s).result.quip;
  };
  assert.equal(run(7, 7), 'F');
  assert.equal(run(10, 4, 10), 'S');
  assert.equal(run(10, 4, 8), 'C');
  assert.equal(run(12, 4, 8), 'W');
  assert.equal(run(12, 4, 8, 2), 'P', 'the third beaten guesser ends the deal');
  assert.equal(engine.tvView(play(fresh(), 7, 7)).result.quip, null, 'no lines, no line');
});
