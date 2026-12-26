// One Night rules, driven through the same runtime the room server and the
// pass-and-play phone use. Views are the contract: tests read what a phone or
// the TV would be given, and only peek at state to rig the deal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as engine from './engine.js';
import * as rt from '../_kit/runtime.js';

const content = JSON.parse(readFileSync(new URL('./content.json', import.meta.url), 'utf8'));
const NAMES = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jo', 'Kit', 'Lou'];
const mk = (n) => NAMES.slice(0, n).map((name, i) => ({ id: `p${i + 1}`, name, color: '#ff6b6b' }));
const STEP_MS = 10_000;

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

function start({ n = 5, mode = 'room', variant = 'standard', options = {}, seed = 7, c = content } = {}) {
  const players = mk(n);
  const rng = seeded(seed);
  let now = 1_000_000;
  const ctx = () => ({ players, content: c, rng, now });
  const created = rt.createGame(engine, { players, variant, mode, options, content: c, rng, now });
  assert.ok(!created.error, created.error);
  const g = {
    players,
    state: created.state,
    ctx,
    advance(ms) { now += ms; g.state = rt.runDeadlines(engine, g.state, ctx()); },
    try(type, payload = null, from = 'p1', host = from === 'p1') {
      const r = rt.applyAction(engine, g.state, { type, payload, from, host }, ctx());
      if (!r.error) g.state = r.state;
      return r;
    },
    do(type, payload, from, host) {
      const r = g.try(type, payload, from, host);
      assert.ok(!r.error, `${type} by ${from}: ${r.error}`);
      return r;
    },
    view: (id) => rt.playerViewOf(engine, g.state, id, ctx()),
    tv: () => rt.tvViewOf(engine, g.state, ctx()),
    turn: () => rt.passTurnOf(engine, g.state, ctx()),
    lookAll() { for (const p of players) g.do('look', null, p.id); },
    // Deadlines fire at the time they are read, so a long jump only moves one step: walk it.
    steps(k) { for (let i = 0; i < k; i++) g.advance(STEP_MS); },
  };
  return g;
}

// Replace the deal: hands is { p1: role, ... } for every player, middle the 3 face-down cards.
function rig(g, hands, middle) {
  const s = g.state;
  assert.deepEqual(Object.keys(hands).sort(), g.players.map((p) => p.id).sort());
  s.dealt = { ...hands };
  s.hands = { ...hands };
  s.dealtMiddle = [...middle];
  s.middle = [...middle];
  s.deck = [...Object.values(hands), ...middle];
}

// Room: run the whole night with one scripted choice per player id (others do nothing).
function runNight(g, choices = {}) {
  g.lookAll();
  assert.equal(g.state.phase, 'night');
  for (let guard = 0; guard < 12 && g.state.phase === 'night'; guard++) {
    const role = g.tv().step.role;
    for (const p of g.players) {
      if (choices[p.id] && g.state.dealt[p.id] === role) g.do('night', choices[p.id], p.id);
    }
    g.advance(STEP_MS);
  }
  assert.equal(g.state.phase, 'day');
}

const hostDo = (g, type, payload = null) => g.do(type, payload, 'p1', true);

// Vote, then walk the reveal to the result.
function endRound(g, votes) {
  hostDo(g, 'startVote');
  for (const [from, target] of Object.entries(votes)) g.do('vote', target, from);
  for (const p of g.players) if (g.state.phase === 'vote' && !g.state.votes[p.id]) g.do('vote', p.id === 'p1' ? 'p2' : 'p1', p.id);
  assert.equal(g.state.phase, 'reveal');
  for (let i = 0; i < 40 && g.state.phase === 'reveal'; i++) hostDo(g, 'nextBeat');
  assert.equal(g.state.phase, 'result');
}

const BASE = { p1: 'wolf', p2: 'villager', p3: 'villager', p4: 'villager', p5: 'villager' };
const MID = ['villager', 'villager', 'villager'];
const seen = (g, id) => g.view(id).seen || [];

test('meta: 3 to 12 players, both modes, three tier lines, rounds and discussion options', () => {
  const m = engine.meta;
  assert.equal(m.id, 'one-night');
  assert.equal(m.minPlayers, 3);
  assert.ok(m.maxPlayers >= 10);
  assert.deepEqual(m.modes, ['pass', 'room']);
  for (const k of ['standard', 'drinking', 'deadly']) assert.ok(m.variants[k]);
  assert.equal(m.howto.length, 3);
  assert.ok(m.pitch.length <= 60);
  assert.ok(m.options.find((o) => o.key === 'rounds'));
});

test('deck: n players get n + 3 cards, a wolf, twins in pairs, padded with villagers', () => {
  for (let n = 3; n <= 12; n++) {
    const deck = engine.buildDeck(content.rolePool, n);
    assert.equal(deck.length, n + 3, `${n} players`);
    assert.ok(deck.includes('wolf'), `${n} players have a wolf`);
    assert.notEqual(deck.filter((r) => r === 'twin').length, 1, `${n} players: a lone twin`);
  }
  const padded = engine.buildDeck([{ role: 'wolf', n: 1 }, { role: 'oracle', n: 1 }], 4);
  assert.deepEqual(padded.slice(2), ['villager', 'villager', 'villager', 'villager', 'villager']);
  assert.deepEqual(engine.buildDeck([{ role: 'wolf', n: 1 }, { role: 'twin', n: 1 }, { role: 'oracle', n: 1 }], 3).sort(), ['oracle', 'villager', 'villager', 'villager', 'villager', 'wolf']);
});

test('the deal: everyone gets a role, three cards sit face down, nothing else is public', () => {
  const g = start({ n: 5 });
  assert.equal(g.state.phase, 'look');
  const roles = Object.keys(engine.ROLES);
  for (const p of g.players) {
    const v = g.view(p.id);
    assert.ok(roles.includes(v.myRole), `${p.id} has a role`);
    assert.equal(v.me, p.id);
  }
  assert.equal(g.state.middle.length, 3);
  const counts = g.tv().deck;
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 8);
  const dealt = [...Object.values(g.state.dealt), ...g.state.dealtMiddle].sort();
  assert.deepEqual(dealt, Object.entries(counts).flatMap(([r, k]) => Array(k).fill(r)).sort());
  assert.equal(g.view('stranger').me, null);
});

test('looking: everyone taps their card and the night begins; the host can start it early', () => {
  const g = start({ n: 4 });
  g.do('look', null, 'p1');
  assert.equal(g.state.phase, 'look');
  assert.deepEqual(g.tv().looked, ['p1']);
  g.do('look', null, 'p1');
  assert.ok(g.try('beginNight', null, 'p2', false).error, 'only the host starts the night');
  hostDo(g, 'beginNight');
  assert.equal(g.state.phase, 'night');
  const h = start({ n: 3, seed: 3 });
  h.lookAll();
  assert.equal(h.state.phase, 'night');
});

test('the night calls roles in order, one timed step each, and the TV never names who acts', () => {
  const g = start({ n: 5 });
  rig(g, { p1: 'prankster', p2: 'wolf', p3: 'oracle', p4: 'pickpocket', p5: 'villager' }, ['villager', 'wolf', 'sleepwalker']);
  g.lookAll();
  const order = [];
  for (let i = 0; i < 12 && g.state.phase === 'night'; i++) {
    const tv = g.tv();
    order.push(tv.step.role);
    assert.ok(tv.timer && tv.timer.total === STEP_MS);
    assert.equal(JSON.stringify(tv).includes('"p4":'), false, 'no per-player data in the night TV view');
    g.advance(STEP_MS);
  }
  assert.deepEqual(order, ['wolf', 'oracle', 'pickpocket', 'prankster', 'sleepwalker']);
  assert.equal(g.state.phase, 'day');
});

test('a step lasts its full time even when the actor is quick, so timing gives nothing away', () => {
  const g = start({ n: 5 });
  rig(g, { p1: 'oracle', p2: 'wolf', p3: 'villager', p4: 'villager', p5: 'villager' }, MID);
  g.lookAll();
  assert.equal(g.tv().step.role, 'wolf');
  g.advance(STEP_MS);
  assert.equal(g.tv().step.role, 'oracle');
  g.do('night', { player: 'p2' }, 'p1');
  g.advance(STEP_MS - 1);
  assert.equal(g.state.phase, 'night');
  g.advance(1);
  assert.equal(g.state.phase, 'day');
});

test('wolves see each other; a lone wolf may look at one middle card', () => {
  const g = start({ n: 5 });
  rig(g, { p1: 'wolf', p2: 'wolf', p3: 'villager', p4: 'villager', p5: 'villager' }, ['oracle', 'villager', 'twin']);
  g.lookAll();
  assert.deepEqual(seen(g, 'p1'), [{ kind: 'wolves', ids: ['p2'] }]);
  assert.deepEqual(seen(g, 'p2'), [{ kind: 'wolves', ids: ['p1'] }]);
  assert.deepEqual(seen(g, 'p3'), []);
  assert.ok(g.try('night', { middle: [0] }, 'p1').error, 'a pair of wolves cannot look at the middle');

  const lone = start({ n: 5 });
  rig(lone, { p1: 'wolf', p2: 'villager', p3: 'villager', p4: 'villager', p5: 'villager' }, ['oracle', 'villager', 'wolf']);
  lone.lookAll();
  assert.deepEqual(seen(lone, 'p1'), [{ kind: 'wolves', ids: [] }]);
  lone.do('night', { middle: [0] }, 'p1');
  assert.deepEqual(seen(lone, 'p1').at(-1), { kind: 'peekMid', slots: [0], roles: ['oracle'] });
  assert.ok(lone.try('night', { middle: [1] }, 'p1').error, 'one look per night');
});

test('a sidekick learns the wolves, twins learn each other, and nobody else learns anything', () => {
  const g = start({ n: 5 });
  rig(g, { p1: 'wolf', p2: 'sidekick', p3: 'twin', p4: 'twin', p5: 'villager' }, ['wolf', 'villager', 'villager']);
  g.lookAll();
  g.steps(3);
  assert.deepEqual(seen(g, 'p2'), [{ kind: 'wolves', ids: ['p1'] }]);
  assert.deepEqual(seen(g, 'p3'), [{ kind: 'twins', ids: ['p4'] }]);
  assert.deepEqual(seen(g, 'p4'), [{ kind: 'twins', ids: ['p3'] }]);
  assert.deepEqual(seen(g, 'p5'), []);
});

test('the oracle looks at one player or at two middle cards', () => {
  const a = start();
  rig(a, { ...BASE, p1: 'oracle', p2: 'wolf' }, ['villager', 'jester', 'villager']);
  runNight(a, { p1: { player: 'p2' } });
  assert.deepEqual(seen(a, 'p1'), [{ kind: 'peek', target: 'p2', role: 'wolf' }]);

  const b = start();
  rig(b, { ...BASE, p1: 'oracle', p2: 'wolf' }, ['villager', 'jester', 'avenger']);
  runNight(b, { p1: { middle: [1, 2] } });
  assert.deepEqual(seen(b, 'p1'), [{ kind: 'peekMid', slots: [1, 2], roles: ['jester', 'avenger'] }]);

  const c = start();
  rig(c, { ...BASE, p1: 'oracle', p2: 'wolf' }, MID);
  c.lookAll();
  c.advance(STEP_MS);
  assert.ok(c.try('night', { player: 'p1' }, 'p1').error, 'not yourself');
  assert.ok(c.try('night', { middle: [0, 0] }, 'p1').error, 'two different cards');
  assert.ok(c.try('night', { middle: [0, 3] }, 'p1').error, 'only three middle cards');
  assert.ok(c.try('night', { player: 'p2', middle: [0, 1] }, 'p1').error, 'one or the other');
  assert.ok(c.try('night', { player: 'nobody' }, 'p1').error);
  assert.ok(c.try('night', 'p2', 'p1').error, 'payload must be an object');
});

test('the pickpocket swaps with a player and sees the card they now hold', () => {
  const g = start();
  rig(g, { ...BASE, p1: 'pickpocket', p2: 'wolf' }, MID);
  runNight(g, { p1: { player: 'p2' } });
  assert.deepEqual(seen(g, 'p1'), [{ kind: 'swapSaw', target: 'p2', role: 'wolf' }]);
  assert.equal(g.state.hands.p1, 'wolf');
  assert.equal(g.state.hands.p2, 'pickpocket');
  assert.equal(g.view('p1').myRole, 'pickpocket', 'the phone still names the card you were dealt');
});

test('the prankster swaps two other players and sees nothing', () => {
  const g = start();
  rig(g, { ...BASE, p1: 'prankster', p2: 'wolf', p3: 'oracle' }, MID);
  runNight(g, { p1: { players: ['p2', 'p3'] } });
  assert.equal(g.state.hands.p2, 'oracle');
  assert.equal(g.state.hands.p3, 'wolf');
  assert.deepEqual(seen(g, 'p1'), [{ kind: 'swapped', a: 'p2', b: 'p3' }]);
  const c = start();
  rig(c, { ...BASE, p1: 'prankster' }, MID);
  c.lookAll();
  assert.ok(c.try('night', { players: ['p1', 'p2'] }, 'p1').error, 'not yourself');
  assert.ok(c.try('night', { players: ['p2', 'p2'] }, 'p1').error, 'two different players');
});

test('the prankster\'s phone form sends ticked boxes, which count as the two players', () => {
  const g = start();
  rig(g, { ...BASE, p1: 'prankster', p2: 'wolf', p3: 'oracle' }, MID);
  runNight(g, { p1: { 'pick:p2': 'on', 'pick:p3': 'on' } });
  assert.equal(g.state.hands.p2, 'oracle');
  const c = start();
  rig(c, { ...BASE, p1: 'prankster' }, MID);
  c.lookAll();
  assert.ok(c.try('night', { 'pick:p2': 'on' }, 'p1').error, 'one box is not enough');
  assert.ok(c.try('night', { 'pick:p2': 'on', 'pick:p3': 'on', 'pick:p4': 'on' }, 'p1').error, 'three is too many');
});

test('the sleepwalker swaps with a middle card without looking', () => {
  const g = start();
  rig(g, { ...BASE, p1: 'sleepwalker' }, ['wolf', 'villager', 'villager']);
  runNight(g, { p1: { middle: [0] } });
  assert.equal(g.state.hands.p1, 'wolf');
  assert.equal(g.state.middle[0], 'sleepwalker');
  assert.deepEqual(seen(g, 'p1'), [{ kind: 'swappedMid', slot: 0 }]);
  assert.equal(JSON.stringify(g.view('p1')).includes('"wolf"'), true, 'only the public deck list names it');
  assert.equal(seen(g, 'p1').some((e) => e.role), false);
});

test('swaps happen in role order: the night owl sees the card she ends up with', () => {
  const g = start();
  rig(g, { ...BASE, p1: 'pickpocket', p2: 'night-owl', p3: 'prankster', p4: 'wolf' }, MID);
  runNight(g, { p1: { player: 'p2' }, p3: { players: ['p1', 'p4'] } });
  // pickpocket p1 <-> owl p2, then prankster swaps p1 and p4: p2 holds pickpocket, p1 holds wolf... p4 holds the owl card
  assert.deepEqual(g.state.hands, { p1: 'wolf', p2: 'pickpocket', p3: 'prankster', p4: 'night-owl', p5: 'villager' });
  assert.deepEqual(seen(g, 'p2'), [{ kind: 'owl', role: 'pickpocket' }]);
  assert.equal(g.view('p2').myRole, 'night-owl');
});

test('a role only acts in its own step, once, and only the right role', () => {
  const g = start();
  rig(g, { ...BASE, p1: 'oracle', p2: 'pickpocket', p3: 'wolf' }, MID);
  g.lookAll();
  assert.equal(g.tv().step.role, 'wolf');
  assert.ok(g.try('night', { player: 'p2' }, 'p1').error, 'the oracle waits for her step');
  g.advance(STEP_MS);
  assert.ok(g.try('night', { player: 'p1' }, 'p2').error, 'the pickpocket is not the oracle');
  assert.ok(g.try('night', { player: 'p3' }, 'p4').error, 'a villager has no night action');
  g.do('night', { player: 'p2' }, 'p1');
  assert.ok(g.try('night', { player: 'p3' }, 'p1').error, 'once per night');
  assert.ok(g.try('night', { player: 'p2' }, 'p1', true).error);
  g.steps(5);
  assert.equal(g.state.phase, 'day');
  assert.ok(g.try('night', { player: 'p3' }, 'p1').error, 'the night is over');
});

test('skipping is allowed and changes nothing', () => {
  const g = start();
  rig(g, { ...BASE, p1: 'pickpocket', p2: 'wolf' }, MID);
  runNight(g, { p1: { skip: true } });
  assert.equal(g.state.hands.p1, 'pickpocket');
  assert.deepEqual(seen(g, 'p1'), []);
});

test('players can end the night as something else without knowing it', () => {
  const g = start();
  rig(g, { ...BASE, p1: 'prankster', p2: 'wolf', p3: 'oracle' }, MID);
  runNight(g, { p1: { players: ['p2', 'p3'] } });
  assert.equal(g.view('p2').myRole, 'wolf', 'p2 still believes they are the wolf');
  assert.equal(g.state.hands.p2, 'oracle', 'but the table says otherwise');
  assert.equal(JSON.stringify(g.view('p2')).includes('"p2":"oracle"'), false);
});

test('the day clock runs on the TV, the host can pause and extend it, and it ends in the vote', () => {
  const g = start();
  rig(g, BASE, MID);
  runNight(g);
  assert.equal(g.tv().timer.total, 3 * 60_000);
  hostDo(g, 'pause');
  assert.ok(g.tv().timer.paused);
  g.advance(10 * 60_000);
  assert.equal(g.state.phase, 'day');
  hostDo(g, 'resume');
  hostDo(g, 'addMinute');
  assert.equal(g.tv().timer.total, 4 * 60_000);
  g.advance(4 * 60_000);
  assert.equal(g.state.phase, 'vote');
  assert.ok(g.try('pause', null, 'p2', false).error, 'host only');
});

test('discussion length is an option', () => {
  const g = start({ options: { discussMinutes: 5 } });
  rig(g, BASE, MID);
  runNight(g);
  assert.equal(g.tv().timer.total, 5 * 60_000);
});

test('the vote is simultaneous and secret: nobody sees a vote until all are in', () => {
  const g = start();
  rig(g, BASE, MID);
  runNight(g);
  hostDo(g, 'startVote');
  assert.ok(g.try('vote', 'p1', 'p1').error, 'not for yourself');
  assert.ok(g.try('vote', 'ghost', 'p1').error);
  g.do('vote', 'p2', 'p1');
  g.do('vote', 'p3', 'p2');
  assert.deepEqual(g.tv().voted, ['p1', 'p2']);
  assert.equal(g.view('p3').myVote, null);
  assert.equal(g.view('p1').myVote, 'p2');
  assert.equal(JSON.stringify(g.tv()).includes('"p2":"p3"'), false);
  g.do('vote', 'p1', 'p3');
  g.do('vote', 'p1', 'p4');
  assert.equal(g.state.phase, 'vote');
  g.do('vote', 'p1', 'p5');
  assert.equal(g.state.phase, 'reveal');
  assert.ok(g.try('vote', 'p2', 'p1').error, 'voting is closed');
});

test('the host can close the vote, and missing votes count for nobody', () => {
  const g = start();
  rig(g, BASE, MID);
  runNight(g);
  hostDo(g, 'startVote');
  g.do('vote', 'p1', 'p2');
  g.do('vote', 'p1', 'p3');
  assert.ok(g.try('closeVote', null, 'p2', false).error);
  hostDo(g, 'closeVote');
  assert.equal(g.state.phase, 'reveal');
  assert.deepEqual(g.state.result.dead, ['p1']);
});

test('judge: a wolf dying wins it for the village, no wolf dying wins it for the wolves', () => {
  const hands = { a: 'wolf', b: 'villager', c: 'oracle', d: 'villager' };
  assert.equal(engine.judge(hands, ['a']).village, true);
  assert.equal(engine.judge(hands, ['b']).village, false);
  assert.equal(engine.judge(hands, ['b']).wolves, true);
  assert.equal(engine.judge(hands, []).village, false, 'nobody died with a wolf at the table');
  assert.equal(engine.judge(hands, []).wolves, true);
});

test('judge: no wolf among the players means the village wins only if nobody dies', () => {
  const hands = { a: 'villager', b: 'villager', c: 'oracle' };
  assert.equal(engine.judge(hands, []).village, true);
  assert.equal(engine.judge(hands, ['a']).village, false);
  const side = { a: 'sidekick', b: 'villager', c: 'oracle' };
  assert.equal(engine.judge(side, ['a']).village, true, 'catching the lone sidekick counts');
  assert.equal(engine.judge(side, ['b']).village, false);
  assert.equal(engine.judge(side, ['b']).wolves, true);
});

test('judge: the jester wins by dying, and a dead jester denies the wolves their win', () => {
  const hands = { a: 'wolf', b: 'jester', c: 'villager' };
  const j = engine.judge(hands, ['b']);
  assert.deepEqual(j.jester, ['b']);
  assert.equal(j.village, false);
  assert.equal(j.wolves, false);
  const both = engine.judge(hands, ['a', 'b']);
  assert.equal(both.village, true);
  assert.deepEqual(both.jester, ['b']);
  assert.deepEqual(engine.judge(hands, ['c']).jester, []);
});

test('ties: everyone on the top count dies, and a vote where nobody has two votes kills nobody', () => {
  const tie = engine.tally({ p1: 'p2', p2: 'p1', p3: 'p2', p4: 'p1' }, ['p1', 'p2', 'p3', 'p4']);
  assert.deepEqual(tie.sort(), ['p1', 'p2']);
  const none = engine.tally({ p1: 'p2', p2: 'p3', p3: 'p1' }, ['p1', 'p2', 'p3']);
  assert.deepEqual(none, []);
  assert.deepEqual(engine.tally({ p1: 'p2', p2: 'p1', p3: 'p1' }, ['p1', 'p2', 'p3']), ['p1']);
});

test('the avenger takes the player they voted for down with them', () => {
  const g = start();
  rig(g, { p1: 'villager', p2: 'avenger', p3: 'wolf', p4: 'villager', p5: 'villager' }, MID);
  runNight(g);
  endRound(g, { p2: 'p3', p1: 'p2', p3: 'p2', p4: 'p2', p5: 'p2' });
  assert.deepEqual([...g.state.result.dead].sort(), ['p2', 'p3']);
  assert.equal(g.state.result.verdict.kind, 'village');
});

test('the reveal walks the night step by step before it names a winner', () => {
  const g = start();
  rig(g, { ...BASE, p1: 'prankster', p2: 'wolf', p3: 'oracle' }, MID);
  runNight(g, { p1: { players: ['p2', 'p3'] }, p3: { player: 'p4' } });
  hostDo(g, 'startVote');
  for (const p of g.players) g.do('vote', p.id === 'p2' ? 'p1' : 'p2', p.id);
  assert.equal(g.state.phase, 'reveal');
  const kinds = [];
  for (let i = 0; i < 20 && g.state.phase === 'reveal'; i++) {
    const v = g.tv().reveal;
    kinds.push(v.beats.at(-1).kind);
    assert.equal(v.beats.length, i + 1, 'only the beats shown so far are sent');
    if (i % 2) g.advance(5000);
    else hostDo(g, 'nextBeat');
  }
  const last = g.tv().reveal.beats.at(-1);
  assert.equal(g.state.phase, 'result');
  assert.deepEqual(kinds.slice(0, 1), ['dealt']);
  assert.ok(kinds.includes('event'));
  assert.equal(last.kind, 'verdict');
  const finalAt = g.tv().reveal.beats.findIndex((b) => b.kind === 'final');
  const votesAt = g.tv().reveal.beats.findIndex((b) => b.kind === 'votes');
  assert.ok(finalAt > 0 && votesAt > finalAt, 'dealt, events, final cards, votes, verdict');
  assert.ok(g.tv().reveal.beats.slice(0, finalAt).every((b) => b.kind === 'dealt' || b.kind === 'event'));
  assert.equal(g.tv().reveal.beats[finalAt].hands.p2, 'oracle');
  assert.equal(g.tv().reveal.beats[0].hands.p2, 'wolf');
});

test('reveal: only the host skips ahead, and the timer pauses', () => {
  const g = start();
  rig(g, BASE, MID);
  runNight(g);
  hostDo(g, 'startVote');
  for (const p of g.players) g.do('vote', p.id === 'p2' ? 'p1' : 'p2', p.id);
  assert.ok(g.try('nextBeat', null, 'p2', false).error);
  hostDo(g, 'pause');
  g.advance(60_000);
  assert.equal(g.tv().reveal.beats.length, 1);
  hostDo(g, 'resume');
  g.advance(10_000);
  assert.ok(g.tv().reveal.beats.length > 1);
});

test('scoring: the village scores 2 each when a wolf dies, the wolf side 3 each when none does', () => {
  const g = start();
  rig(g, { ...BASE, p2: 'oracle' }, MID);
  runNight(g);
  endRound(g, { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p1', p5: 'p1' });
  assert.deepEqual(g.state.result.verdict.kind, 'village');
  const s = g.state.scores;
  assert.deepEqual([s.p1 || 0, s.p2, s.p3, s.p4, s.p5], [0, 2, 2, 2, 2]);

  const w = start();
  rig(w, { ...BASE, p2: 'sidekick' }, MID);
  runNight(w);
  endRound(w, { p1: 'p3', p2: 'p3', p3: 'p4', p4: 'p3', p5: 'p3' });
  assert.equal(w.state.result.verdict.kind, 'wolves');
  assert.deepEqual([w.state.scores.p1, w.state.scores.p2, w.state.scores.p3 || 0], [3, 3, 0]);
});

test('scoring: a swapped player scores for the side they end the night on', () => {
  const g = start();
  rig(g, { p1: 'wolf', p2: 'pickpocket', p3: 'villager', p4: 'villager', p5: 'villager' }, MID);
  runNight(g, { p2: { player: 'p1' } });
  // p2 now holds the wolf card; the table votes out p1 (now a pickpocket): the wolf survives
  endRound(g, { p1: 'p3', p2: 'p3', p3: 'p1', p4: 'p1', p5: 'p1' });
  assert.equal(g.state.result.verdict.kind, 'wolves');
  assert.equal(g.state.scores.p2, 3);
  assert.equal(g.state.scores.p1 || 0, 0);
});

test('scoring: the jester who gets voted out scores 4', () => {
  const g = start();
  rig(g, { ...BASE, p2: 'jester' }, MID);
  runNight(g);
  endRound(g, { p1: 'p2', p2: 'p1', p3: 'p2', p4: 'p2', p5: 'p2' });
  assert.deepEqual(g.state.result.verdict.jester, ['p2']);
  assert.equal(g.state.scores.p2, 4);
  assert.equal(g.state.scores.p1 || 0, 0, 'the wolves do not win when the jester steals the night');
});

test('rounds: next round deals again, the last one ends the game with a winner and play again resets', () => {
  const g = start({ options: { rounds: 2 } });
  assert.equal(g.tv().rounds, 2);
  rig(g, { ...BASE, p2: 'oracle' }, MID);
  runNight(g);
  endRound(g, { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p1', p5: 'p1' });
  assert.deepEqual(g.tv().prevScores, {});
  assert.ok(g.try('nextRound', null, 'p2', false).error);
  hostDo(g, 'nextRound');
  assert.equal(g.state.phase, 'look');
  assert.equal(g.tv().round, 2);
  assert.equal(g.state.looked && Object.keys(g.state.looked).length, 0);
  assert.equal(g.state.scores.p2, 2, 'scores carry across rounds');
  rig(g, { ...BASE, p3: 'oracle' }, MID);
  runNight(g);
  endRound(g, { p1: 'p3', p2: 'p1', p3: 'p1', p4: 'p1', p5: 'p1' });
  assert.deepEqual(g.tv().prevScores.p2, 2);
  hostDo(g, 'nextRound');
  assert.equal(g.state.phase, 'final');
  assert.ok(g.state.$over, 'gameOver was called');
  assert.equal(g.state.scores.p2, 4);
  assert.ok(g.tv().scores.length === 5);
  hostDo(g, 'playAgain');
  assert.equal(g.state.phase, 'look');
  assert.deepEqual(g.state.scores, {});
  assert.equal(g.tv().round, 1);
});

test('tiers: standard has no drinks, drinking makes the losers sip, deadly shoots whoever dies', () => {
  const run = (variant) => {
    const g = start({ variant });
    rig(g, { ...BASE, p2: 'oracle' }, MID);
    runNight(g);
    endRound(g, { p1: 'p5', p2: 'p5', p3: 'p5', p4: 'p5', p5: 'p1' });
    return g;
  };
  const std = run('standard');
  assert.deepEqual(Object.values(std.state.$drink.tally).filter((t) => t.sips + t.shots > 0), []);
  assert.deepEqual(std.state.result.drinks, []);

  const drinking = run('drinking');
  // p5 dies, no wolf dies: the village loses and sips 2 each, the wolf wins
  assert.equal(drinking.state.result.verdict.kind, 'wolves');
  for (const id of ['p2', 'p3', 'p4', 'p5']) assert.equal(drinking.state.$drink.tally[id].sips, 2, id);
  assert.equal(drinking.state.$drink.tally.p1?.sips || 0, 0);

  const deadly = run('deadly');
  assert.equal(deadly.state.$drink.tally.p5.shots, 1, 'the player the table killed takes a shot');
  assert.ok(deadly.state.result.drinks.some((d) => d.playerId === 'p5'));
});

test('drinking: a jester who gets voted out gives the table a round of sips', () => {
  const g = start({ variant: 'drinking' });
  rig(g, { ...BASE, p2: 'jester' }, MID);
  runNight(g);
  endRound(g, { p1: 'p2', p2: 'p1', p3: 'p2', p4: 'p2', p5: 'p2' });
  assert.ok(g.state.result.drinks.some((d) => d.playerId === 'p2' && d.unit === 'give'), 'the jester hands out sips');
});

test('drinks land at the verdict, not when the vote closes', () => {
  const g = start({ variant: 'deadly' });
  rig(g, BASE, MID);
  runNight(g);
  hostDo(g, 'startVote');
  for (const p of g.players) g.do('vote', p.id === 'p2' ? 'p1' : 'p2', p.id);
  assert.equal(g.state.phase, 'reveal');
  assert.equal(Object.values(g.state.$drink.tally).reduce((n, t) => n + t.shots + t.sips, 0), 0, 'nothing yet: the reveal has not named the dead');
  for (let i = 0; i < 40 && g.state.phase === 'reveal'; i++) hostDo(g, 'nextBeat');
  assert.ok(Object.values(g.state.$drink.tally).some((t) => t.shots > 0));
});

test('stats: the sleuth and the liar are recorded once the roles are public', () => {
  const g = start();
  rig(g, { ...BASE, p2: 'oracle' }, MID);
  runNight(g);
  endRound(g, { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p1', p5: 'p1' });
  assert.equal(g.state.$stats.p3.sleuth, 1);
  assert.equal(g.state.$stats.p1?.sleuth || 0, 0);
});

test('pass and play: every player gets a private look, a private night and a private dawn, then a private vote', () => {
  const g = start({ mode: 'pass', n: 4 });
  rig(g, { p1: 'oracle', p2: 'wolf', p3: 'pickpocket', p4: 'villager' }, ['villager', 'villager', 'villager']);
  const gates = [];
  const seenTurn = () => { const t = g.turn(); gates.push(`${g.state.phase}:${t}`); return t; };
  for (let i = 0; i < 4; i++) g.do('look', null, seenTurn());
  assert.equal(g.state.phase, 'night');
  assert.equal(g.state.timer ?? null, null, 'one phone: no step clock');
  // gate order is seat order, villagers included
  assert.deepEqual(gates.slice(0, 4), ['look:p1', 'look:p2', 'look:p3', 'look:p4']);
  assert.deepEqual(g.view('p1').intro, []);
  assert.deepEqual(g.view('p2').intro, [{ kind: 'wolves', ids: [] }]);
  g.do('night', { player: 'p3' }, seenTurn()); // p1 oracle looks at p3 (a pickpocket)
  g.do('night', { skip: true }, seenTurn()); // p2 the lone wolf
  g.do('night', { player: 'p2' }, seenTurn()); // p3 pickpocket takes the wolf card
  assert.equal(g.state.phase, 'night');
  assert.deepEqual(seen(g, 'p1'), [], 'results wait for the dawn');
  g.do('night', { skip: true }, seenTurn()); // p4 villager
  assert.equal(g.state.phase, 'dawn');
  // the oracle acts before the pickpocket, so she saw a pickpocket, not the wolf
  assert.deepEqual(seen(g, 'p1'), [{ kind: 'peek', target: 'p3', role: 'pickpocket' }]);
  assert.deepEqual(seen(g, 'p3'), [{ kind: 'swapSaw', target: 'p2', role: 'wolf' }]);
  assert.equal(g.state.hands.p3, 'wolf');
  for (let i = 0; i < 4; i++) g.do('dawnSeen', null, g.turn());
  assert.equal(g.state.phase, 'day');
  assert.equal(g.turn(), null);
  hostDo(g, 'startVote');
  const voters = [];
  for (let i = 0; i < 4; i++) { const t = g.turn(); voters.push(t); g.do('vote', t === 'p1' ? 'p2' : 'p1', t); }
  assert.deepEqual(voters, ['p1', 'p2', 'p3', 'p4']);
  assert.equal(g.state.phase, 'reveal');
  assert.equal(g.turn(), null);
});

test('pass and play: a role with no power and a role with one look exactly alike at the gate', () => {
  const g = start({ mode: 'pass', n: 3 });
  rig(g, { p1: 'villager', p2: 'oracle', p3: 'wolf' }, ['villager', 'villager', 'villager']);
  g.lookAll();
  assert.ok(g.try('night', { player: 'p2' }, 'p1', false).error, 'a villager can only continue');
  g.do('night', { skip: true }, 'p1');
  assert.ok(g.try('night', { player: 'p1' }, 'p1', false).error, 'once');
  assert.equal(g.view('p1').act.kind, 'none');
  assert.equal(g.view('p2').act.kind, 'oracle');
});

test('pass and play: choices are validated at the gate, before anything resolves', () => {
  const g = start({ mode: 'pass', n: 3 });
  rig(g, { p1: 'prankster', p2: 'oracle', p3: 'wolf' }, ['villager', 'villager', 'villager']);
  g.lookAll();
  assert.ok(g.try('night', { players: ['p1', 'p2'] }, 'p1', false).error);
  assert.ok(g.try('night', {}, 'p1', false).error);
  g.do('night', { players: ['p2', 'p3'] }, 'p1');
  assert.equal(g.state.hands.p2, 'oracle', 'nothing is swapped until every choice is in');
});

test('leaving: a mid-round leaver redeals the round, and under three players the game ends', () => {
  const g = start({ n: 4 });
  rig(g, { p1: 'wolf', p2: 'villager', p3: 'oracle', p4: 'villager' }, MID);
  runNight(g);
  g.state = rt.removePlayerFrom(engine, g.state, 'p4', { ...g.ctx(), players: g.players.slice(0, 3) });
  assert.equal(g.state.phase, 'look');
  assert.equal(g.state.players.length, 3);
  assert.equal(Object.keys(g.state.hands).length, 3);
  assert.equal(g.state.middle.length, 3);
  assert.equal(g.tv().round, 1, 'the round is replayed, not skipped');
  g.state = rt.removePlayerFrom(engine, g.state, 'p3', { ...g.ctx(), players: g.players.slice(0, 2) });
  assert.equal(g.state.phase, 'final');
  assert.ok(g.state.$over);
});

test('leaving during the vote cannot strand the round', () => {
  const g = start({ n: 4 });
  rig(g, { p1: 'wolf', p2: 'villager', p3: 'oracle', p4: 'villager' }, MID);
  runNight(g);
  hostDo(g, 'startVote');
  g.do('vote', 'p2', 'p1');
  g.state = rt.removePlayerFrom(engine, g.state, 'p4', { ...g.ctx(), players: g.players.slice(0, 3) });
  assert.notEqual(g.state.phase, 'vote');
  assert.ok(g.turn() === null || g.state.players.some((p) => p.id === g.turn()));
});

test('a late joiner watches this round and is dealt in at the next', () => {
  const g = start({ n: 4, options: { rounds: 3 } });
  rig(g, { p1: 'wolf', p2: 'villager', p3: 'oracle', p4: 'villager' }, MID);
  const late = { id: 'late', name: 'Late', color: '#fff' };
  g.state = rt.addPlayerTo(engine, g.state, late, { ...g.ctx(), players: [...g.players, late] });
  assert.equal(g.view('late').me, null);
  assert.equal(g.state.players.length, 4);
  runNight(g);
  endRound(g, { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p1' });
  const ctx = { ...g.ctx(), players: [...g.players, late] };
  const r = rt.applyAction(engine, g.state, { type: 'nextRound', payload: null, from: 'p1', host: true }, ctx);
  assert.ok(!r.error, r.error);
  assert.equal(r.state.players.length, 5);
  assert.equal(Object.keys(r.state.hands).length, 5);
});

test('every player count deals a legal table', () => {
  for (let n = 3; n <= 12; n++) {
    for (const seed of [1, 2, 3]) {
      const g = start({ n, seed });
      assert.equal(g.state.deck.length, n + 3);
      assert.equal(g.state.phase, 'look');
    }
  }
});
