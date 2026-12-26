// Forbidden rules: teams take turns, the clue giver sees a target and five
// forbidden words, the other team buzzes the forbidden word it hears, and the
// recap (never the live card) is what the TV shows. Cards are rigged by hand
// so each rule is checked against a known card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import * as rt from '../_kit/runtime.js';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const g = await loadGame(GAMES_DIR, 'forbidden');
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

const CARD = { word: 'Whisk', taboo: ['egg', 'beat', 'cream', 'kitchen', 'mix'] };
const NEXT = { word: 'Parachute', taboo: ['jump', 'plane', 'sky', 'fall', 'silk'] };

function game({ n = 4, variant = 'standard', mode = 'room', options = {}, teams = true } = {}) {
  const players = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay'].slice(0, n).map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const half = Math.ceil(n / 2);
  const teamList = teams && mode === 'room'
    ? [
      { id: 't1', name: 'Red', color: '#ff5d73', memberIds: players.slice(0, half).map((p) => p.id) },
      { id: 't2', name: 'Blue', color: '#5b8cff', memberIds: players.slice(half).map((p) => p.id) },
    ]
    : null;
  const clock = { now: 1_700_000_000_000 };
  const rng = seeded(7);
  const ctx = () => ({ players, content: g.content, rng, now: clock.now });
  const created = rt.createGame(engine, { players, variant, mode, options, content: g.content, rng, now: clock.now, teams: teamList });
  assert.ok(!created.error, created.error);
  const h = { state: created.state, players, clock, ctx };
  h.act = (type, payload, from, host = false, system = false) => {
    const r = rt.applyAction(engine, h.state, { type, payload, from, host, system }, ctx());
    if (r.state) h.state = r.state;
    return r;
  };
  h.view = (id) => rt.playerViewOf(engine, h.state, id, ctx());
  h.tv = () => rt.tvViewOf(engine, h.state, ctx());
  h.ok = (type, payload, from, host) => { const r = h.act(type, payload, from, host); assert.ok(!r.error, `${type}: ${r.error}`); return r; };
  // The giver taps start, then this card is the one in hand.
  h.begin = (card = CARD) => {
    const giver = h.state.giver;
    h.ok('start', null, mode === 'room' ? giver : null, mode === 'pass');
    h.state.turn.card = { ...card, taboo: card.taboo.slice() };
    return giver;
  };
  h.buzz = (from, word) => h.act('buzz', { n: h.state.turn.n, word }, from, mode === 'pass');
  h.timeUp = () => { h.clock.now += 61_000; return h.act('timeUp', null, null, false, true); };
  h.score = (id) => h.state.scores[id] || 0;
  return h;
}

test('a game starts on ready with the first team up and a giver from that team', () => {
  const h = game();
  assert.equal(h.state.phase, 'ready');
  assert.equal(h.state.active, 't1');
  assert.equal(h.state.giver, 'p0');
  assert.equal(h.tv().phase, 'ready');
});

test('the giver sees the target and five forbidden words, and so does the other team, nobody else', () => {
  const h = game();
  h.begin();
  const giver = h.view('p0');
  assert.equal(giver.card.word, 'Whisk');
  assert.deepEqual(giver.card.taboo, CARD.taboo);
  assert.equal(giver.role, 'giver');
  for (const id of ['p2', 'p3']) {
    const v = h.view(id);
    assert.equal(v.role, 'buzzer');
    assert.deepEqual(v.card.taboo, CARD.taboo);
  }
  const mate = h.view('p1');
  assert.equal(mate.role, 'guesser');
  assert.equal(mate.card, undefined, 'a guesser never sees the card');
  assert.ok(!JSON.stringify(mate).includes('Whisk'));
  assert.ok(!JSON.stringify(h.tv()).includes('Whisk'), 'the room TV never shows the live card');
  assert.ok(!JSON.stringify(h.tv()).includes('beat'));
});

test('got it scores the active team a point and deals a new card; only the giver can', () => {
  const h = game();
  h.begin();
  assert.ok(h.act('gotIt', null, 'p1').error, 'a teammate cannot mark it');
  assert.ok(h.act('gotIt', null, 'p2').error, 'a buzzer cannot mark it');
  h.ok('gotIt', null, 'p0');
  assert.equal(h.score('t1'), 1);
  assert.notEqual(h.state.turn.card.word, 'Whisk');
  assert.equal(h.view('p0').got, 1);
});

test('a buzz costs a point, names the word, and the card is gone', () => {
  const h = game();
  h.begin();
  const n = h.state.turn.n;
  const r = h.act('buzz', { n, word: 'cream' }, 'p2');
  assert.ok(!r.error, r.error);
  assert.equal(h.score('t1'), -1);
  assert.notEqual(h.state.turn.card.word, 'Whisk', 'the buzzed card is replaced');
  assert.deepEqual(h.state.turn.log.at(-1), { word: 'Whisk', taboo: CARD.taboo, outcome: 'buzz', said: 'cream' });
  assert.equal(h.view('p0').buzzes, 1);
});

test('the target word itself can be buzzed too', () => {
  const h = game();
  h.begin();
  const r = h.buzz('p3', 'Whisk');
  assert.ok(!r.error, r.error);
  assert.equal(h.state.turn.log.at(-1).said, 'Whisk');
});

test('buzz rules: other team only, a real word on the live card, once per word, stale taps ignored', () => {
  const h = game();
  h.begin();
  const n = h.state.turn.n;
  assert.ok(h.act('buzz', { n, word: 'egg' }, 'p1').error, 'own team cannot buzz');
  assert.ok(h.act('buzz', { n, word: 'egg' }, 'p0').error, 'the giver cannot buzz');
  assert.ok(h.act('buzz', { n, word: 'banana' }, 'p2').error, 'a word that is not on the card');
  assert.ok(h.act('buzz', 'egg', 'p2').error, 'payload must be an object');
  assert.equal(h.score('t1'), 0);
  h.ok('buzz', { n, word: 'egg' }, 'p2');
  const after = h.score('t1');
  const stale = h.act('buzz', { n, word: 'beat' }, 'p3');
  assert.ok(!stale.error, 'a stale buzz from a second phone is ignored quietly');
  assert.equal(h.score('t1'), after, 'and it costs nothing');
});

test('two buzzers hitting the same word at once cost one point', () => {
  const h = game();
  h.begin();
  const n = h.state.turn.n;
  h.ok('buzz', { n, word: 'mix' }, 'p2');
  h.ok('buzz', { n, word: 'mix' }, 'p3');
  assert.equal(h.score('t1'), -1);
});

test('skips: three a turn by default, then refused', () => {
  const h = game();
  h.begin();
  for (let i = 0; i < 3; i++) h.ok('skip', null, 'p0');
  assert.equal(h.score('t1'), 0);
  assert.ok(h.act('skip', null, 'p0').error);
  assert.equal(h.view('p0').skipsLeft, 0);
});

test('skips: the penalty setting lets you skip forever at a point each', () => {
  const h = game({ options: { skips: 'penalty' } });
  h.begin();
  for (let i = 0; i < 5; i++) h.ok('skip', null, 'p0');
  assert.equal(h.score('t1'), -5);
  assert.equal(h.view('p0').skipsLeft, null);
});

test('skips: off means no skipping', () => {
  const h = game({ options: { skips: 'none' } });
  h.begin();
  assert.ok(h.act('skip', null, 'p0').error);
});

test('the turn runs on a timer the length of the setting, and the TV sees it', () => {
  const h = game({ options: { seconds: 45 } });
  h.begin();
  assert.equal(h.state.timer.total, 45_000);
  assert.equal(h.tv().timer.total, 45_000);
  assert.equal(rt.deadlineOf(engine, h.state).type, 'timeUp');
});

test('the buzzer ends the turn: recap lists every card with how it went, TV included', () => {
  const h = game();
  h.begin();
  h.ok('gotIt', null, 'p0');
  h.state.turn.card = { ...NEXT, taboo: NEXT.taboo.slice() };
  h.ok('buzz', { n: h.state.turn.n, word: 'sky' }, 'p2');
  h.state.turn.card = { word: 'Anchor', taboo: ['ship', 'boat', 'sea', 'heavy', 'sail'] };
  const r = h.timeUp();
  assert.ok(!r.error, r.error);
  assert.equal(h.state.phase, 'turnEnd');
  const recap = h.tv().lastTurn;
  assert.deepEqual(recap.cards.map((c) => c.outcome), ['got', 'buzz', 'timeup']);
  assert.equal(recap.cards[0].word, 'Whisk');
  assert.equal(recap.cards[1].said, 'sky');
  assert.equal(recap.cards[2].word, 'Anchor');
  assert.equal(recap.net, 0);
  assert.equal(recap.team, 't1');
  assert.equal(h.tv().timer, null);
  for (const id of ['p0', 'p2']) assert.equal(h.view(id).lastTurn.cards.length, 3);
  assert.equal(h.view('p0').card, undefined, 'no live card between turns');
});

test('turns alternate teams and the giver rotates through each team', () => {
  const h = game({ options: { rounds: 4 } });
  const givers = [];
  for (let i = 0; i < 4; i++) {
    givers.push(`${h.state.active}:${h.state.giver}`);
    h.begin();
    h.timeUp();
    h.ok('nextTurn', null, 'p0', true);
  }
  assert.deepEqual(givers, ['t1:p0', 't2:p2', 't1:p1', 't2:p3']);
});

test('the game ends after the set number of turns each, and the higher team wins', () => {
  const h = game({ options: { rounds: 2 } });
  let turns = 0;
  while (h.state.phase !== 'final' && turns < 20) {
    h.begin();
    if (h.state.active === 't2') h.ok('gotIt', null, h.state.giver);
    h.timeUp();
    h.ok('nextTurn', null, 'p0', true);
    turns += 1;
  }
  assert.equal(turns, 4, 'two turns each');
  assert.equal(h.state.phase, 'final');
  assert.equal(h.score('t2'), 2);
  assert.equal(h.score('t1'), 0);
  assert.ok(h.state.$over, 'gameOver was called');
  assert.equal(h.tv().final.winners[0], 't2');
  const board = h.state.$over.board;
  assert.deepEqual(board.filter((r) => r.score === 2).map((r) => r.id).sort(), ['p2', 'p3']);
  h.ok('playAgain', null, 'p0', true);
  assert.equal(h.state.phase, 'ready');
  assert.equal(h.score('t2'), 0);
});

test('a drawn card does not repeat until the deck is spent', () => {
  const h = game();
  h.ok('start', null, 'p0');
  const seen = new Set([h.state.turn.card.word]);
  const deckSize = g.content.cards.length;
  for (let i = 0; i < deckSize - 1; i++) {
    h.ok('gotIt', null, 'p0');
    seen.add(h.state.turn.card.word);
  }
  assert.equal(seen.size, deckSize);
});

test('pass and play: teams are made for you, the shared screen holds the card and buzzes', () => {
  const h = game({ mode: 'pass' });
  assert.equal(h.state.contestants.length, 2);
  assert.equal(h.state.contestants.flatMap((c) => c.memberIds).length, 4);
  const giver = h.state.giver;
  const team = h.state.contestants.find((c) => c.id === h.state.active);
  assert.ok(team.memberIds.includes(giver));
  assert.ok(h.state.watcher && !team.memberIds.includes(h.state.watcher), 'a watcher from the other team is named');
  assert.equal(h.tv().watcher, h.state.watcher);
  assert.equal(rt.passTurnOf(engine, h.state, h.ctx()), null);
  h.begin();
  assert.equal(h.tv().card.word, 'Whisk', 'the shared phone carries the card');
  h.ok('gotIt', null, null, true);
  assert.equal(h.score(team.id), 1);
  const r = h.act('buzz', { n: h.state.turn.n, word: h.state.turn.card.taboo[0] }, null, true);
  assert.ok(!r.error, r.error);
  assert.equal(h.score(team.id), 0);
  const skip = h.act('skip', null, null, true);
  assert.ok(!skip.error, skip.error);
});

test('drinking: a buzz costs the giver a sip, a turn with nothing guessed costs the team one', () => {
  const h = game({ variant: 'drinking' });
  h.begin();
  h.ok('buzz', { n: h.state.turn.n, word: 'egg' }, 'p2');
  const drinks = h.view('p0').drinks;
  assert.ok(drinks.some((d) => d.playerId === 'p0' && d.unit === 'sip'));
  h.timeUp();
  assert.ok(h.state.lastTurn.drinks.some((d) => d.playerId === 'p1'), 'the whole team sips on a dry turn');
  assert.ok(h.state.$drink.tally.p0.sips >= 2);
});

test('standard: nobody drinks', () => {
  const h = game();
  h.begin();
  h.ok('buzz', { n: h.state.turn.n, word: 'egg' }, 'p2');
  h.timeUp();
  assert.equal(h.state.$drink.tally.p0 ? h.state.$drink.tally.p0.sips : 0, 0);
  assert.deepEqual(h.state.lastTurn.drinks, []);
});

test('deadly: the third buzz in one turn is a shot and a takeover, once', () => {
  const h = game({ variant: 'deadly' });
  h.begin();
  const buzz = (word) => { const r = h.act('buzz', { n: h.state.turn.n, word }, 'p2'); assert.ok(!r.error, r.error); };
  buzz('egg');
  h.state.turn.card = { ...NEXT, taboo: NEXT.taboo.slice() };
  buzz('sky');
  assert.equal(h.state.$drink.tally.p0.shots, 0);
  h.state.turn.card = { ...CARD, taboo: CARD.taboo.slice() };
  buzz('mix');
  assert.equal(h.state.$drink.tally.p0.shots, 1);
  assert.equal(h.state.$drink.moment.kind, 'shot');
  h.state.turn.card = { ...NEXT, taboo: NEXT.taboo.slice() };
  buzz('jump');
  assert.equal(h.state.$drink.tally.p0.shots, 1, 'only the third buzz pours');
  assert.equal(h.view('p0').buzzes, 4);
});

test('the giver leaving mid-turn ends the turn and nothing sticks', () => {
  const h = game();
  h.begin();
  h.ok('gotIt', null, 'p0');
  h.state = rt.removePlayerFrom(engine, h.state, 'p0', h.ctx());
  assert.equal(h.state.phase, 'turnEnd');
  assert.equal(h.state.lastTurn.reason, 'left');
  h.ok('nextTurn', null, 'p2', true);
  assert.equal(h.state.phase, 'ready');
  assert.ok(h.state.players.every((p) => p.id !== 'p0'));
  assert.notEqual(h.state.giver, 'p0');
});

test('the last member of a team leaving ends the game rather than sticking', () => {
  const h = game({ n: 4 });
  h.state = rt.removePlayerFrom(engine, h.state, 'p2', h.ctx());
  h.state = rt.removePlayerFrom(engine, h.state, 'p3', h.ctx());
  assert.equal(h.state.phase, 'final');
});

test('a late joiner is added to the smaller team', () => {
  const h = game({ n: 5 });
  const late = { id: 'late', name: 'Late', color: '#fff' };
  h.state = rt.addPlayerTo(engine, h.state, late, h.ctx());
  const sizes = h.state.contestants.map((c) => c.memberIds.length);
  assert.deepEqual(sizes.sort(), [3, 3]);
  assert.equal(h.view('late').me, 'late');
});

test('only the host pauses, ends early or moves on', () => {
  const h = game();
  h.begin();
  assert.ok(h.act('pause', null, 'p1').error);
  h.ok('pause', null, 'p0', true);
  assert.equal(h.state.timer.paused, true);
  h.ok('resume', null, 'p0', true);
  assert.ok(h.act('endTurn', null, 'p2').error);
  h.ok('endTurn', null, 'p0', true);
  assert.equal(h.state.lastTurn.reason, 'ended');
  assert.ok(h.act('nextTurn', null, 'p2').error);
});

test('options clamp to the declared set', () => {
  const o = rt.normaliseOptions(engine.meta.options, { seconds: 9999, rounds: 0, skips: 'bogus' });
  assert.equal(o.skips, 'three');
  assert.ok(o.seconds >= 30 && o.seconds <= 90);
  assert.ok(o.rounds >= 1);
});

test('three players: a lone team borrows a guesser from the other side, who cannot buzz', () => {
  const h = game({ n: 3 });
  assert.deepEqual(h.state.contestants.map((c) => c.memberIds.length), [2, 1]);
  h.begin();
  h.timeUp();
  h.ok('nextTurn', null, 'p0', true);
  assert.equal(h.state.active, 't2');
  assert.equal(h.state.giver, 'p2');
  assert.ok(['p0', 'p1'].includes(h.state.lent));
  const buzzer = ['p0', 'p1'].find((id) => id !== h.state.lent);
  h.ok('start', null, 'p2');
  assert.equal(h.view(h.state.lent).role, 'guesser');
  assert.equal(h.view(h.state.lent).card, undefined, 'the lent guesser never sees the card');
  assert.equal(h.view(buzzer).role, 'buzzer');
  assert.ok(h.view(buzzer).card);
  const n = h.state.turn.n;
  assert.ok(h.act('buzz', { n, word: h.state.turn.card.taboo[0] }, h.state.lent).error, 'the lent guesser cannot buzz');
  h.ok('buzz', { n, word: h.state.turn.card.taboo[0] }, buzzer);
  assert.equal(h.score('t2'), -1);
});

test('three players: a team of two keeps its own guesser', () => {
  const h = game({ n: 3 });
  assert.equal(h.state.lent, null);
  h.begin();
  assert.equal(h.view('p1').role, 'guesser');
  assert.equal(h.view('p1').card, undefined);
});
