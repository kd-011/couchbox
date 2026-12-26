// Kings Cup rules: every rank is a rule the phones run. Drives the engine
// through the runtime like a room would, with the next card forced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import * as rt from '../_kit/runtime.js';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const g = await loadGame(GAMES_DIR, 'kings-cup');
const engine = g.engine;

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

function game({ n = 4, variant = 'drinking', mode = 'room', options = {} } = {}) {
  const players = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay'].slice(0, n).map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const clock = { now: 1_700_000_000_000 };
  const h = { clock, rng: seeded(11) };
  const rng = () => h.rng();
  const ctx = () => ({ players, content: g.content, rng, now: clock.now });
  const created = rt.createGame(engine, { players, variant, mode, options, content: g.content, rng, now: clock.now });
  assert.ok(!created.error, created.error);
  Object.assign(h, { state: created.state, players, ctx });
  h.act = (type, payload, from, host = false, system = false) => {
    const r = rt.applyAction(engine, h.state, { type, payload, from, host, system }, ctx());
    if (r.state) h.state = r.state;
    return r;
  };
  h.ok = (type, payload, from, host) => {
    const r = h.act(type, payload, from, host);
    assert.ok(!r.error, `${type}: ${r.error} ${r.detail || ''}`);
    return r;
  };
  h.view = (id) => rt.playerViewOf(engine, h.state, id, ctx());
  h.tv = () => rt.tvViewOf(engine, h.state, ctx());
  // Force the next card, then draw it as the current drawer.
  h.draw = (rank, drawer = h.state.drawer) => {
    h.state.drawer = drawer;
    h.state.deck = [{ rank, suit: 'S' }, ...h.state.deck];
    h.ok('draw', null, mode === 'pass' ? null : drawer, mode === 'pass');
  };
  h.tally = (id) => (h.state.$drink.tally[id] || { sips: 0 }).sips;
  h.fire = () => { // run the timer that is due
    const d = rt.deadlineOf(engine, h.state);
    assert.ok(d, 'a timer should be running');
    h.clock.now = Math.max(h.clock.now, d.at);
    h.state = rt.runDeadlines(engine, h.state, ctx());
  };
  return h;
}

test('a new game: 4 kings in a shuffled deck, first player draws, the deck is sized by the option', () => {
  const h = game({ options: { cards: 24 } });
  assert.equal(h.state.phase, 'draw');
  assert.equal(h.state.drawer, 'p0');
  assert.equal(h.state.deck.length, 24);
  assert.equal(h.state.deck.filter((c) => c.rank === 'K').length, 4);
  assert.equal(h.tv().kings, 0);
});

test('only the drawer (or the host) draws; a draw runs the rule for that rank', () => {
  const h = game();
  h.state.deck = [{ rank: '3', suit: 'H' }, ...h.state.deck];
  assert.ok(h.act('draw', null, 'p2').error, 'someone else cannot draw');
  h.ok('draw', null, 'p0');
  assert.equal(h.view('p1').card.rank, '3');
  assert.equal(h.state.phase, 'result');
});

test('the classic set puts a phone-run rule behind every rank', () => {
  const kinds = { A: 'waterfall', 2: 'pick', 3: 'self', 4: 'race', 5: 'point', 6: 'trait', 7: 'race', 8: 'mate', 9: 'rhyme', 10: 'category', J: 'rule', Q: 'master', K: 'pour' };
  for (const [rank, kind] of Object.entries(kinds)) {
    const h = game();
    h.draw(rank);
    assert.equal(h.view('p1').card.kind, kind, `rank ${rank}`);
  }
});

test('waterfall: the chain starts at the drawer and nobody stops before the player ahead', () => {
  const h = game();
  h.draw('A', 'p0');
  assert.deepEqual(h.view('p1').play.order, ['p0', 'p1', 'p2', 'p3']);
  assert.ok(h.act('stop', null, 'p2').error, 'p2 may not stop before p1');
  h.ok('stop', null, 'p0');
  h.ok('stop', null, 'p1');
  assert.deepEqual(h.view('p2').play.stopped, ['p0', 'p1']);
  h.ok('stop', null, 'p2');
  assert.equal(h.state.phase, 'play');
  h.ok('stop', null, 'p3');
  assert.equal(h.state.phase, 'result');
  assert.ok(h.state.result.drinks.some((d) => d.unit === 'waterfall'));
});

test('waterfall: a clock ends it if somebody wanders off', () => {
  const h = game();
  h.draw('A');
  h.ok('stop', null, 'p0');
  h.fire();
  assert.equal(h.state.phase, 'result');
});

test('You: only the drawer picks, never themselves, and the pick drinks', () => {
  const h = game();
  h.draw('2', 'p0');
  assert.ok(h.act('choose', 'p2', 'p1').error);
  assert.ok(h.act('choose', 'p0', 'p0').error);
  h.ok('choose', 'p2', 'p0');
  assert.equal(h.tally('p2'), 2);
  assert.equal(h.state.phase, 'result');
});

test('Me: the drawer drinks straight away', () => {
  const h = game();
  h.draw('3', 'p1');
  assert.equal(h.tally('p1'), 2);
  assert.deepEqual(h.state.result.penalised, ['p1']);
});

test('reaction race: an early tap is a false start, the slowest phone drinks', () => {
  const h = game();
  h.draw('4');
  assert.equal(h.view('p1').play.step, 'wait');
  h.ok('tap', null, 'p3'); // jumped the gun
  h.fire();
  assert.equal(h.view('p1').play.step, 'go');
  h.ok('tap', null, 'p1');
  h.ok('tap', null, 'p0');
  assert.ok(h.act('tap', null, 'p3').error, 'a false start cannot tap again');
  h.ok('tap', null, 'p2');
  assert.equal(h.state.phase, 'result');
  assert.deepEqual(h.state.result.penalised.sort(), ['p2', 'p3']);
  assert.equal(h.tally('p2'), 2);
  assert.equal(h.tally('p3'), 1);
});

test('reaction race: a phone that never taps is the slowest when the clock runs out', () => {
  const h = game();
  h.draw('7');
  h.fire();
  h.ok('tap', null, 'p0');
  h.ok('tap', null, 'p1');
  h.ok('tap', null, 'p2');
  h.fire();
  assert.deepEqual(h.state.result.penalised, ['p3']);
});

test('reaction race on one phone: the group calls it and the host taps the slowest', () => {
  const h = game({ mode: 'pass' });
  h.draw('4');
  assert.equal(h.view(null).play.step, 'judge');
  h.ok('callSlowest', 'p2', null, true);
  assert.deepEqual(h.state.result.penalised, ['p2']);
});

test('pointing vote: most pointed-at drinks, never yourself, a tie shares it', () => {
  const h = game();
  h.draw('5');
  assert.ok(h.act('vote', 'p1', 'p1').error);
  h.ok('vote', 'p2', 'p0');
  h.ok('vote', 'p2', 'p1');
  h.ok('vote', 'p0', 'p2');
  assert.ok(!JSON.stringify(h.view('p3')).includes('"votes"'), 'votes stay secret until the reveal');
  h.ok('vote', 'p0', 'p3');
  assert.equal(h.state.phase, 'result');
  assert.deepEqual(h.state.result.penalised.sort(), ['p0', 'p2']);
  assert.equal(h.tally('p0'), 1);
});

test('pointing vote: half the table in starts a clock so a locked phone cannot stall it', () => {
  const h = game();
  h.draw('5');
  h.ok('vote', 'p2', 'p0');
  h.ok('vote', 'p2', 'p1');
  h.fire();
  assert.equal(h.state.phase, 'result');
  assert.deepEqual(h.state.result.penalised, ['p2']);
});

test('pointing vote on one phone: the host taps who the group pointed at', () => {
  const h = game({ mode: 'pass' });
  h.draw('5');
  h.ok('accuse', 'p3', null, true);
  assert.deepEqual(h.state.result.penalised, ['p3']);
});

test('confess: only the players who tap "me" pay up', () => {
  const h = game();
  h.draw('6');
  h.ok('answer', true, 'p0');
  h.ok('answer', false, 'p1');
  h.ok('answer', true, 'p2');
  assert.ok(!('answers' in h.view('p1').play) && h.view('p1').play.mine === false, 'answers stay hidden until the reveal');
  h.ok('answer', false, 'p3');
  assert.deepEqual(h.state.result.penalised.sort(), ['p0', 'p2']);
});

test('confess on one phone: the host ticks everyone it is true for', () => {
  const h = game({ mode: 'pass' });
  h.draw('6');
  h.ok('toggle', 'p1', null, true);
  h.ok('toggle', 'p3', null, true);
  h.ok('toggle', 'p3', null, true); // untick
  h.ok('confirm', null, null, true);
  assert.deepEqual(h.state.result.penalised, ['p1']);
});

test('drinking mates: the chosen mate is tracked and drinks whenever their mate does', () => {
  const h = game();
  h.draw('8', 'p0');
  h.ok('choose', 'p3', 'p0');
  assert.deepEqual(h.tv().mates, [['p0', 'p3']]);
  assert.equal(h.tally('p3'), 0);
  h.draw('3', 'p1');
  assert.equal(h.tally('p1'), 2);
  assert.equal(h.tally('p3'), 0, 'not their mate');
  h.draw('3', 'p0');
  assert.equal(h.tally('p0'), 2);
  assert.equal(h.tally('p3'), 1, 'the mate drinks too');
  assert.ok(h.state.result.drinks.some((d) => d.playerId === 'p3' && /mate/i.test(d.why)));
});

test('rhyme and categories: a turn timer, a pass moves on, a bust ends the round', () => {
  const h = game();
  h.draw('10', 'p0');
  const v = h.view('p1').play;
  assert.equal(v.mode, 'category');
  assert.ok(v.subject);
  assert.equal(v.at, 'p0');
  assert.ok(h.act('said', null, 'p1').error, 'only the speaker passes the turn');
  h.ok('said', null, 'p0');
  assert.equal(h.view('p1').play.at, 'p1');
  assert.ok(h.act('bust', null, 'p1').error, 'you cannot bust yourself');
  h.ok('bust', null, 'p0');
  assert.deepEqual(h.state.result.penalised, ['p1']);
});

test('rhyme: running out of time busts the speaker', () => {
  const h = game();
  h.draw('9');
  h.ok('said', null, 'p0');
  h.ok('said', null, 'p1');
  h.fire();
  assert.deepEqual(h.state.result.penalised, ['p2']);
});

test('a rhyme or category that nobody cracks ends after three laps', () => {
  const h = game({ n: 3 });
  h.draw('9');
  for (let i = 0; i < 9; i++) h.ok('said', null, h.state.play.order[i % 3]);
  assert.equal(h.state.phase, 'result');
  assert.deepEqual(h.state.result.penalised, []);
});

test('a rule the drawer types is pinned for the rest of the round, and only its owner catches people', () => {
  const h = game();
  h.draw('J', 'p1');
  assert.ok(h.act('makeRule', { text: 'No pointing' }, 'p0').error);
  assert.ok(h.act('makeRule', { text: '  ' }, 'p1').error);
  assert.ok(h.act('makeRule', { text: 'x'.repeat(200) }, 'p1').error);
  h.ok('makeRule', { text: ' No pointing ' }, 'p1');
  const rule = h.tv().rules[0];
  assert.equal(rule.text, 'No pointing');
  assert.equal(rule.owner, 'p1');
  h.draw('3', 'p2');
  assert.equal(h.tv().rules.length, 1, 'still pinned on the TV');
  assert.ok(h.act('caught', { rule: rule.id, player: 'p3' }, 'p3').error, 'not the owner');
  h.ok('caught', { rule: rule.id, player: 'p3' }, 'p1');
  assert.equal(h.tally('p3'), 1);
});

test('rules are capped, newest kept', () => {
  const h = game();
  for (let i = 0; i < 6; i++) { h.draw('J', 'p0'); h.ok('makeRule', { text: `Rule ${i}` }, 'p0'); }
  const texts = h.tv().rules.map((r) => r.text);
  assert.equal(texts.length, 4);
  assert.equal(texts[3], 'Rule 5');
  assert.ok(!texts.includes('Rule 0'));
});

test('Question Master: pinned, and a new one replaces the old', () => {
  const h = game();
  h.draw('Q', 'p0');
  assert.equal(h.tv().rules.find((r) => r.kind === 'master').owner, 'p0');
  h.draw('Q', 'p1');
  const masters = h.tv().rules.filter((r) => r.kind === 'master');
  assert.equal(masters.length, 1);
  assert.equal(masters[0].owner, 'p1');
});

test('kings fill the cup; the fourth king ends the round with a finale on the TV', () => {
  const h = game();
  for (let i = 1; i <= 3; i++) {
    h.draw('K');
    h.ok('pour', null, h.state.drawer);
    assert.equal(h.tv().cup, i);
    assert.equal(h.state.phase, 'result');
  }
  h.draw('K', 'p3');
  h.ok('pour', null, 'p3');
  assert.equal(h.state.phase, 'final');
  const tv = h.tv();
  assert.equal(tv.final.drawer, 'p3');
  assert.ok(tv.final.drinks.some((d) => d.playerId === 'p3'));
  assert.ok(h.state.$over, 'the game is over for Party Night');
});

test('Deadly: the fourth king is a shot', () => {
  const h = game({ variant: 'deadly' });
  h.state.kings = 3;
  h.state.cup = 3;
  h.draw('K', 'p2');
  h.ok('pour', null, 'p2');
  assert.ok(h.state.final.drinks.some((d) => d.unit === 'shot' && d.playerId === 'p2'));
});

test('Classic: forfeits, not drinks, and everyone who dodges one scores', () => {
  const h = game({ variant: 'standard' });
  h.draw('3', 'p0');
  const e = h.state.result.drinks[0];
  assert.equal(e.unit, 'forfeit');
  assert.ok(e.text && e.text.length > 3);
  assert.equal(h.tally('p0'), 0, 'nothing is drunk in Classic');
  assert.deepEqual(h.tv().scores.filter((r) => r.score === 1).map((r) => r.id).sort(), ['p1', 'p2', 'p3']);
});

test('Deadly: the slowest phone takes a shot, then sips inside the 3 minute gap', () => {
  const h = game({ variant: 'deadly' });
  h.rng = () => 0.99;
  const race = () => { h.draw('4'); h.fire(); for (const id of ['p0', 'p1', 'p2']) h.ok('tap', null, id); h.fire(); };
  race();
  assert.ok(h.state.result.drinks.some((d) => d.unit === 'shot' && d.playerId === 'p3'));
  h.clock.now += 30_000;
  race();
  assert.ok(h.state.result.drinks.every((d) => d.unit !== 'shot'));
});

test('leaving never leaves a card stuck', () => {
  const h = game();
  h.draw('A');
  h.ok('stop', null, 'p0');
  h.ok('stop', null, 'p1');
  h.ok('stop', null, 'p2');
  engine.removePlayer(h.state, 'p3', h.ctx());
  assert.equal(h.state.phase, 'result');

  const v = game();
  v.draw('5');
  v.ok('vote', 'p1', 'p0');
  v.ok('vote', 'p0', 'p1');
  v.ok('vote', 'p0', 'p2');
  engine.removePlayer(v.state, 'p3', v.ctx());
  assert.equal(v.state.phase, 'result');

  const d = game();
  d.draw('2', 'p0');
  engine.removePlayer(d.state, 'p0', d.ctx());
  assert.notEqual(d.state.phase, 'play', 'the picker left: the card is dropped');
  assert.notEqual(d.state.drawer, 'p0');
});

test('late joiners are dealt in from the next card', () => {
  const h = game();
  engine.addPlayer(h.state, { id: 'late', name: 'Late', color: '#fff' }, h.ctx());
  assert.ok(!h.state.players.some((p) => p.id === 'late'));
  h.draw('3');
  h.draw('3');
  assert.ok(h.state.players.some((p) => p.id === 'late'));
});

test('the deck never leaks: no view carries upcoming cards', () => {
  const h = game();
  const next = h.state.deck[1];
  const s = JSON.stringify([h.view('p1'), h.tv()]);
  assert.ok(!s.includes('"deck"'));
  assert.equal(h.tv().left, h.state.deck.length);
  assert.ok(next);
});

test('bots can play a whole round to the fourth king', () => {
  for (const mode of ['room', 'pass']) {
    const h = game({ mode, options: { cards: 16 } });
    for (let step = 0; step < 4000 && h.state.phase !== 'final'; step++) {
      const turn = mode === 'pass' ? rt.passTurnOf(engine, h.state, h.ctx()) : null;
      const who = mode === 'pass' ? [turn] : [null, ...h.players.map((p) => p.id)];
      const moves = who.map((w) => ({ w, a: engine.bot(h.state, w, h.ctx()) })).filter((m) => m.a);
      const d = rt.deadlineOf(engine, h.state);
      if (!moves.length || (d && h.rng() < 0.3)) { h.fire(); continue; }
      const { w, a } = moves[Math.floor(h.rng() * moves.length)];
      h.ok(a.type, a.payload ?? null, w === null ? (mode === 'room' ? 'p0' : null) : w, w === null);
      h.clock.now += 400;
    }
    assert.equal(h.state.phase, 'final', `${mode} reached the finale`);
  }
});
