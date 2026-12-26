// Categories rules, driven through the runtime the way a room does: a letter
// is rolled, everyone answers every category, matching answers cancel, the
// room throws out the dodgy ones, and points are paid per category.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import * as rt from '../_kit/runtime.js';
import { AWKWARD } from './match.js';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const g = await loadGame(GAMES_DIR, 'categories');
const engine = g.engine;
const { UNIQUE, ALLITERATION } = engine;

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

function game({ n = 4, variant = 'standard', mode = 'room', options = {}, seed = 5, content = g.content } = {}) {
  const players = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay'].slice(0, n).map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const clock = { now: 1_700_000_000_000 };
  const rng = seeded(seed);
  const ctx = () => ({ players, content, rng, now: clock.now });
  const created = rt.createGame(engine, { players, variant, mode, options, content, rng, now: clock.now });
  assert.ok(!created.error, created.error);
  const h = { clock, players, ctx, state: created.state, mode };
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
  h.host = () => rt.hostActionsOf(engine, h.state, ctx());
  h.turn = () => rt.passTurnOf(engine, h.state, ctx());
  h.lapse = () => {
    const d = rt.deadlineOf(engine, h.state);
    assert.ok(d, 'a deadline is running');
    h.clock.now = d.at;
    h.state = rt.runDeadlines(engine, h.state, ctx());
  };
  h.hostMove = (type, payload = null) => h.ok(type, payload, mode === 'pass' ? null : 'p0', true);
  h.letter = () => h.state.letter;
  // Leave the roll: the clock does it in a room, the host's button on one phone.
  h.toWrite = () => { if (h.state.phase === 'roll') (mode === 'pass' ? h.hostMove('start') : h.lapse()); };
  // answer(id, text(i, id, letter)): one answer per category.
  h.answer = (id, text) => {
    const L = h.letter();
    const answers = h.state.cats.map((_, i) => text(i, id, L));
    return h.ok('answers', { answers }, id, id === 'p0' && mode === 'room');
  };
  h.unique = (i, id, L) => `${L} ${id} ${i}`;
  h.answerAll = (text = h.unique) => { for (const p of players) if (h.state.phase === 'write' && !h.state.submitted[p.id]) h.answer(p.id, text); };
  h.judgeView = (id = 'p0') => h.view(id).judge;
  h.close = () => (mode === 'pass' ? h.hostMove('closeVote') : h.hostMove('closeVote'));
  h.next = () => h.hostMove('next');
  return h;
}

const idsOf = (h) => h.players.map((p) => p.id);
const catResult = (h) => h.view('p0').result;

/* the letter */

test('a letter is rolled for the round, and it is never an awkward one by default', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const h = game({ seed, options: { rounds: 8 } });
    assert.equal(h.state.phase, 'roll');
    assert.match(h.letter(), /^[A-Z]$/);
    for (const l of h.state.letters) assert.ok(!AWKWARD.includes(l), `${l} is awkward`);
    assert.equal(h.view('p1').letter, h.letter());
    assert.equal(h.tv().letter, h.letter());
  }
});

test('the hard letters option lets the awkward ones in', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const h = game({ seed, options: { rounds: 10, hardLetters: true } });
    for (const l of h.state.letters) seen.add(l);
  }
  assert.ok([...AWKWARD].some((l) => seen.has(l)), 'some awkward letter turns up');
});

test('no letter repeats in a game, and a new game deals a fresh run', () => {
  const h = game({ options: { rounds: 10, hardLetters: true, categories: 4 } });
  const used = [];
  for (let r = 0; r < 10; r++) {
    used.push(h.letter());
    h.toWrite();
    h.answerAll();
    while (h.state.phase === 'judge') { h.close(); h.next(); }
    assert.equal(h.state.phase, 'standings');
    h.next();
  }
  assert.equal(h.state.phase, 'final');
  assert.equal(new Set(used).size, 10, used.join(''));
  h.hostMove('playAgain');
  assert.equal(h.state.phase, 'roll');
  assert.equal(new Set(h.state.letters).size, h.state.letters.length);
});

/* the categories */

test('each round deals the number of categories asked for, and none repeat in a game', () => {
  const h = game({ options: { rounds: 5, categories: 6 } });
  const seen = [];
  for (let r = 0; r < 5; r++) {
    assert.equal(h.state.cats.length, 6);
    assert.deepEqual(h.view('p1').cats, h.state.cats);
    seen.push(...h.state.cats);
    h.toWrite();
    h.answerAll();
    while (h.state.phase === 'judge') { h.close(); h.next(); }
    h.next();
  }
  assert.equal(new Set(seen).size, seen.length, 'a category came round twice');
  for (const c of seen) assert.ok(g.content.categories.includes(c) || g.content.spicy.includes(c));
});

const withAdult = { ...g.content, spicy: Array.from({ length: 30 }, (_, i) => `ADULT category ${i}`) };
const adultSeen = (variant) => {
  let n = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const h = game({ variant, seed, content: withAdult, options: { rounds: 3, categories: 6 } });
    n += h.state.cats.filter((c) => c.startsWith('ADULT')).length;
  }
  return n;
};

test('adult categories only come up in the Drinking tiers', () => {
  assert.equal(adultSeen('standard'), 0);
  assert.ok(adultSeen('drinking') >= 10, 'a couple a round');
  assert.ok(adultSeen('deadly') >= 10);
});

test('a custom pack has no adult list, so it plays clean even in Drinking', () => {
  const custom = engine.pack.apply(g.content, Array.from({ length: 20 }, (_, i) => ({ category: `Custom thing ${i}` })), 'mine');
  assert.deepEqual(custom.spicy, []);
  const h = game({ variant: 'drinking', content: custom, options: { rounds: 3, categories: 5 } });
  assert.ok(h.state.cats.every((c) => c.startsWith('Custom thing')));
});

/* the roll and the clock */

test('room: the roll hands over to a timed round by itself', () => {
  const h = game();
  assert.equal(h.state.phase, 'roll');
  assert.ok(h.state.timer, 'the roll has a short clock');
  h.lapse();
  assert.equal(h.state.phase, 'write');
  assert.equal(h.state.timer.total, 90_000, 'default answer time');
  assert.ok(h.tv().timer);
});

test('one phone: the roll waits for the host, and there is no clock', () => {
  const h = game({ mode: 'pass' });
  assert.equal(h.state.phase, 'roll');
  assert.equal(rt.deadlineOf(engine, h.state), null);
  assert.deepEqual(h.host().map((a) => a.type), ['start']);
  assert.equal(h.turn(), null);
  h.hostMove('start');
  assert.equal(h.state.phase, 'write');
  assert.equal(rt.deadlineOf(engine, h.state), null);
});

test('only the host can skip the roll', () => {
  const h = game();
  assert.ok(h.act('start', null, 'p1', false).error);
  assert.equal(h.state.phase, 'roll');
});

/* writing */

test('everyone in: the round goes to judging the first category', () => {
  const h = game();
  h.toWrite();
  h.answer('p1', h.unique);
  assert.equal(h.state.phase, 'write');
  assert.deepEqual(h.view('p0').written, ['p1']);
  h.answerAll();
  assert.equal(h.state.phase, 'judge');
  assert.equal(h.judgeView().i, 0);
  assert.equal(h.judgeView().text, h.state.cats[0]);
});

test('time up moves on, and a player who sent nothing just has blanks', () => {
  const h = game();
  h.toWrite();
  h.answer('p0', h.unique);
  h.answer('p1', h.unique);
  h.lapse();
  assert.equal(h.state.phase, 'judge');
  const ans = h.judgeView().answers;
  assert.deepEqual(ans.map((a) => a.id).sort(), ['p0', 'p1'], 'blanks are not listed');
});

test('answers can be sent as the form posts them, flat, and are tidied', () => {
  const h = game({ options: { categories: 4 } });
  h.toWrite();
  const L = h.letter();
  h.ok('answers', { a0: `  ${L}ig   dog `, a1: `${L}two`, a2: '', a3: `${L}${'x'.repeat(200)}` }, 'p1');
  for (const id of ['p0', 'p2', 'p3']) h.ok('answers', { answers: ['', '', '', ''] }, id, id === 'p0');
  assert.equal(h.state.phase, 'judge');
  const first = h.judgeView().answers.find((a) => a.id === 'p1');
  assert.equal(first.text, `${L}ig dog`);
  h.close(); h.next(); h.close(); h.next();
  assert.equal(h.state.phase, 'scored', 'a category nobody answered has nothing to vote on');
  assert.equal(catResult(h).answers.length, 0);
  h.next();
  const long = h.judgeView().answers[0].text;
  assert.equal(long.length, engine.MAX_ANSWER);
});

test('answers are checked: closed round, strangers, junk payloads', () => {
  const h = game();
  assert.ok(h.act('answers', { answers: [] }, 'p1').error, 'still rolling');
  h.toWrite();
  assert.ok(h.act('answers', { answers: ['x'] }, 'stranger').error, 'not in the game');
  assert.ok(h.act('answers', 'nope', 'p1').error);
  assert.ok(h.act('answers', null, 'p1').error);
  assert.ok(h.act('answers', { answers: [1, 2, 3, 4, 5, 6] }, 'p1').error, 'numbers are not answers');
  assert.ok(h.act('answers', { answers: ['a', 'b'] }, 'p1').error, 'one per category');
  h.answer('p1', h.unique);
  assert.ok(h.act('answers', { answers: Array(6).fill('') }, 'p1').error, 'sent once, locked in');
});

test('only the clock can end the round by timeout', () => {
  const h = game();
  h.toWrite();
  assert.ok(h.act('writeTimeUp', null, 'p1', false, false).error);
  assert.ok(h.act('closeWrite', null, 'p1', false).error, 'host only');
  h.answer('p1', h.unique);
  h.hostMove('closeWrite');
  assert.equal(h.state.phase, 'judge');
});

/* judging: what everyone sees */

test('each category shows everyone\'s answers, and flags the ones that match or break the letter', () => {
  const h = game();
  h.toWrite();
  const L = h.letter();
  const text = { p0: `${L}anana`, p1: `${L}ananas`, p2: `${L}ear`, p3: '7 nope' };
  for (const p of h.players) h.ok('answers', { answers: Array(6).fill(text[p.id]) }, p.id, p.id === 'p0');
  const j = h.judgeView('p2');
  const by = Object.fromEntries(j.answers.map((a) => [a.id, a]));
  assert.equal(by.p0.text, `${L}anana`);
  assert.equal(by.p0.group, by.p1.group, 'plural matches');
  assert.notEqual(by.p0.group, by.p2.group);
  assert.equal(by.p2.group, null, 'a lone answer has no group');
  assert.equal(by.p3.void, true, 'wrong letter is out before anyone votes');
  assert.ok(!by.p0.void);
  assert.deepEqual(h.tv().judge.answers, j.answers, 'the TV shows the same table');
});

test('only the category being judged is on show, never the ones to come', () => {
  const h = game();
  h.toWrite();
  h.answerAll((i, id, L) => `${L} ${id} cat${i}`);
  const shown = JSON.stringify([h.view('p1'), h.tv()]);
  assert.ok(shown.includes('cat0'));
  for (let i = 1; i < 6; i++) assert.ok(!shown.includes(`cat${i}`), `category ${i} is public too early`);
});

/* scoring */

test('a unique answer scores, matching answers cancel, and a blank or wrong letter is nothing', () => {
  const h = game();
  h.toWrite();
  const L = h.letter();
  h.ok('answers', { answers: Array(6).fill(`${L}ear`) }, 'p0', true);
  h.ok('answers', { answers: Array(6).fill(`${L}ears`) }, 'p1');
  h.ok('answers', { answers: Array(6).fill(`${L}adger`) }, 'p2');
  h.ok('answers', { answers: Array(6).fill('') }, 'p3');
  h.close();
  const r = catResult(h);
  assert.equal(r.answers.find((a) => a.id === 'p0').kind, 'match');
  assert.equal(r.answers.find((a) => a.id === 'p1').kind, 'match');
  assert.equal(r.answers.find((a) => a.id === 'p2').kind, 'unique');
  const score = (id) => h.view('p0').scores.find((s) => s.id === id).score;
  assert.equal(score('p2'), UNIQUE);
  assert.equal(score('p0'), 0);
  assert.equal(score('p1'), 0);
  assert.equal(score('p3'), 0);
  assert.deepEqual(r.points, [{ id: 'p2', n: UNIQUE, role: 'unique' }]);
});

test('alliteration earns a bonus, but only on an answer that otherwise scores', () => {
  const h = game();
  h.toWrite();
  const L = h.letter();
  h.ok('answers', { answers: Array(6).fill(`${L}ig ${L}ird`) }, 'p0', true);
  h.ok('answers', { answers: Array(6).fill(`${L}ig ${L}irds`) }, 'p1');
  h.ok('answers', { answers: Array(6).fill(`${L}lue ${L}ucket`) }, 'p2');
  h.ok('answers', { answers: Array(6).fill(`${L}lue sky`) }, 'p3');
  h.close();
  const r = catResult(h);
  const by = Object.fromEntries(r.answers.map((a) => [a.id, a]));
  assert.equal(by.p0.points, 0, 'a matching pair gets no bonus');
  assert.equal(by.p2.points, UNIQUE + ALLITERATION);
  assert.equal(by.p2.alliteration, true);
  assert.equal(by.p3.points, UNIQUE);
  assert.equal(by.p3.alliteration, false);
  assert.ok(r.points.some((p) => p.id === 'p2' && p.role === 'alliteration' && p.n === ALLITERATION));
});

test('a wrong-letter answer cannot be voted on and does not cancel a real one', () => {
  const h = game();
  h.toWrite();
  const L = h.letter();
  h.ok('answers', { answers: Array(6).fill(`${L}ear`) }, 'p0', true);
  h.ok('answers', { answers: Array(6).fill('7 wrong') }, 'p1');
  h.ok('answers', { answers: Array(6).fill('7 wrong') }, 'p2');
  h.ok('answers', { answers: Array(6).fill('') }, 'p3');
  assert.ok(h.act('reject', { id: 'p1', on: true }, 'p2').error, 'nothing to throw out, it is already out');
  h.close();
  const by = Object.fromEntries(catResult(h).answers.map((a) => [a.id, a]));
  assert.equal(by.p0.kind, 'unique');
  assert.equal(by.p1.kind, 'void');
  assert.equal(by.p2.kind, 'void');
});

/* the vote */

function bear(h, who = { p0: 'ear', p1: 'ear', p2: 'adger', p3: 'oar' }) {
  h.toWrite();
  const L = h.letter();
  for (const p of h.players) h.ok('answers', { answers: Array(6).fill(`${L}${who[p.id]}`) }, p.id, p.id === 'p0');
  return L;
}

test('the room throws an answer out when more than half of the others say so', () => {
  const h = game();
  bear(h);
  h.ok('reject', { id: 'p2', on: true }, 'p0', true);
  h.ok('reject', { id: 'p2', on: true }, 'p1');
  assert.equal(h.state.phase, 'judge');
  h.close();
  const by = Object.fromEntries(catResult(h).answers.map((a) => [a.id, a]));
  assert.equal(by.p2.kind, 'struck', '2 of the 3 others is more than half');
  assert.equal(by.p2.points, 0);
});

test('a thrown out answer scores nothing and does not cancel an honest match', () => {
  const h = game();
  bear(h);
  // p1 is the one that matches p0. Both other players throw p1 out.
  h.ok('reject', { id: 'p1', on: true }, 'p2');
  h.ok('reject', { id: 'p1', on: true }, 'p3');
  h.close();
  const by = Object.fromEntries(catResult(h).answers.map((a) => [a.id, a]));
  assert.equal(by.p1.kind, 'struck');
  assert.equal(by.p1.points, 0);
  assert.equal(by.p0.kind, 'unique', 'with p1 gone, p0 stands alone');
  assert.equal(by.p0.points, UNIQUE);
  assert.equal(by.p1.rejects, 2);
  assert.equal(by.p1.of, 3);
});

test('half is not enough, and a vote can be taken back', () => {
  const h = game();
  bear(h);
  h.ok('reject', { id: 'p2', on: true }, 'p0', true);
  h.close();
  assert.equal(catResult(h).answers.find((a) => a.id === 'p2').kind, 'unique', '1 of 3 others');

  const k = game();
  bear(k);
  k.ok('reject', { id: 'p2', on: true }, 'p0', true);
  k.ok('reject', { id: 'p2', on: true }, 'p1');
  k.ok('reject', { id: 'p2', on: false }, 'p1');
  k.close();
  assert.equal(catResult(k).answers.find((a) => a.id === 'p2').kind, 'unique');
});

test('you cannot vote on your own answer, and the votes stay private until the category closes', () => {
  const h = game();
  bear(h);
  assert.ok(h.act('reject', { id: 'p2', on: true }, 'p2').error);
  assert.ok(h.act('reject', { id: 'nobody', on: true }, 'p1').error);
  assert.ok(h.act('reject', { on: true }, 'p1').error);
  assert.ok(h.act('reject', 'p2', 'p1').error);
  assert.ok(h.act('reject', { id: 'p2', on: true }, 'stranger').error);
  h.ok('reject', { id: 'p2', on: true }, 'p1');
  assert.deepEqual(h.view('p1').myRejects, ['p2']);
  assert.deepEqual(h.view('p3').myRejects, []);
  const seen = JSON.stringify([h.view('p3'), h.tv()]);
  assert.ok(!seen.includes('rejects'), 'no tally before the close');
});

test('everyone ready closes the category early, the clock closes it otherwise', () => {
  const h = game();
  bear(h);
  for (const p of h.players) {
    assert.equal(h.state.phase, 'judge');
    h.ok('ready', null, p.id, p.id === 'p0');
  }
  assert.equal(h.state.phase, 'scored');
  const k = game();
  bear(k);
  assert.equal(k.state.timer.total, engine.JUDGE_MS);
  k.lapse();
  assert.equal(k.state.phase, 'scored');
});

test('the result holds a few seconds, then moves itself on; the host can skip it', () => {
  const h = game();
  bear(h);
  h.close();
  assert.equal(h.state.phase, 'scored');
  h.lapse();
  assert.equal(h.state.phase, 'judge');
  assert.equal(h.judgeView().i, 1);
  h.close();
  h.next();
  assert.equal(h.judgeView().i, 2);
  assert.ok(h.act('next', null, 'p1', false).error, 'host only');
});

/* rounds and the end */

test('after the last category the round standings show, then the next letter', () => {
  const h = game({ options: { rounds: 3, categories: 4 } });
  const first = h.letter();
  h.toWrite();
  h.answerAll();
  for (let i = 0; i < 4; i++) { assert.equal(h.state.phase, 'judge'); h.close(); h.next(); }
  assert.equal(h.state.phase, 'standings');
  const v = h.view('p0');
  assert.equal(v.scores.length, 4);
  assert.ok(v.prevScores);
  assert.equal(v.round, 1);
  h.next();
  assert.equal(h.state.phase, 'roll');
  assert.equal(h.view('p0').round, 2);
  assert.notEqual(h.letter(), first);
});

test('the last round ends in a final with a winner, and Party Night gets the board', () => {
  const h = game({ options: { rounds: 3, categories: 4 } });
  for (let r = 0; r < 3; r++) {
    h.toWrite();
    // p1 answers uniquely, everyone else collides.
    h.answerAll((i, id, L) => (id === 'p1' ? `${L} solo ${i}` : `${L} same ${i}`));
    for (let i = 0; i < 4; i++) { h.close(); h.next(); }
    h.next();
  }
  assert.equal(h.state.phase, 'final');
  const f = h.view('p0').final;
  assert.equal(f.board[0].id, 'p1');
  assert.equal(f.board[0].score, UNIQUE * 4 * 3);
  assert.ok(h.state.$over, 'gameOver is called');
  assert.deepEqual(h.host().map((a) => a.type), ['playAgain']);
});

test('scores are kept in every tier', () => {
  for (const variant of ['standard', 'drinking', 'deadly']) {
    const h = game({ variant });
    bear(h);
    h.close();
    assert.equal(h.view('p0').scores.find((s) => s.id === 'p2').score, UNIQUE, variant);
  }
});

/* drinks */

const drinksOf = (h) => catResult(h).drinks;

test('Standard has no drinks at all', () => {
  const h = game();
  bear(h);
  h.close();
  assert.deepEqual(drinksOf(h), []);
});

test('Drinking: a match sips, a thrown out answer sips more, an alliteration gives out', () => {
  const h = game({ variant: 'drinking' });
  h.toWrite();
  const L = h.letter();
  h.ok('answers', { answers: Array(6).fill(`${L}ear`) }, 'p0', true);
  h.ok('answers', { answers: Array(6).fill(`${L}ear`) }, 'p1');
  h.ok('answers', { answers: Array(6).fill(`${L}ig ${L}adger`) }, 'p2');
  h.ok('answers', { answers: Array(6).fill(`${L}ogus`) }, 'p3');
  h.ok('reject', { id: 'p3', on: true }, 'p0', true);
  h.ok('reject', { id: 'p3', on: true }, 'p1');
  h.ok('reject', { id: 'p3', on: true }, 'p2');
  h.close();
  const d = drinksOf(h);
  const of = (id, unit) => d.filter((x) => x.playerId === id && x.unit === unit).reduce((n, x) => n + x.n, 0);
  assert.equal(of('p0', 'sip'), 1, 'matched');
  assert.equal(of('p1', 'sip'), 1, 'matched');
  assert.equal(of('p3', 'sip'), 2, 'thrown out');
  assert.equal(of('p2', 'give'), 2, 'alliteration');
  assert.equal(of('p2', 'sip'), 0);
});

test('Deadly: last place takes a shot at the very end, and the rule is telegraphed', () => {
  const h = game({ variant: 'deadly', options: { rounds: 3, categories: 4 } });
  assert.equal(h.view('p0').deadlyFinal, true);
  assert.equal(h.tv().deadlyFinal, true);
  for (let r = 0; r < 3; r++) {
    h.toWrite();
    h.answerAll((i, id, L) => (id === 'p3' ? `${L} same ${i}` : id === 'p2' ? `${L} same ${i}` : `${L} ${id} ${i}`));
    for (let i = 0; i < 4; i++) { h.close(); assert.ok(!drinksOf(h).some((x) => x.unit === 'shot'), 'no shot mid-game'); h.next(); }
    assert.equal(h.state.phase, 'standings');
    h.next();
  }
  assert.equal(h.state.phase, 'final');
  const f = h.view('p0').final;
  assert.ok(f.drinks.some((x) => x.unit === 'shot'), 'someone takes the last place shot');
  const low = Math.min(...f.board.map((r) => r.score));
  const last = f.board.filter((r) => r.score === low).map((r) => r.id);
  assert.ok(f.drinks.filter((x) => x.unit === 'shot').every((x) => last.includes(x.playerId)));
});

test('the host can drop the tier between categories and the drinks follow', () => {
  const h = game({ variant: 'deadly' });
  bear(h);
  h.state = rt.withDrinkPatch(h.state, { tier: 'standard' });
  h.close();
  assert.deepEqual(drinksOf(h), []);
});

test('award stats: voters who got a dodgy answer thrown out are sleuths', () => {
  const h = game();
  bear(h);
  h.ok('reject', { id: 'p1', on: true }, 'p2');
  h.ok('reject', { id: 'p1', on: true }, 'p3');
  h.close();
  assert.equal(h.state.$stats.p2.sleuth, 1);
  assert.equal(h.state.$stats.p3.sleuth, 1);
  assert.ok(!h.state.$stats.p0 || !h.state.$stats.p0.sleuth);
});

/* one phone */

test('one phone: answers are taken a player at a time, then the table judges together', () => {
  const h = game({ mode: 'pass' });
  h.toWrite();
  const seen = [];
  while (h.turn()) {
    const id = h.turn();
    seen.push(id);
    h.answer(id, h.unique);
  }
  assert.deepEqual(seen, ['p0', 'p1', 'p2', 'p3']);
  assert.equal(h.state.phase, 'judge');
  assert.equal(h.turn(), null, 'judging is on the shared screen');
  assert.deepEqual(h.host().map((a) => a.type), ['closeVote']);
});

test('one phone: the table throws an answer out with one tap, and can take it back', () => {
  const h = game({ mode: 'pass' });
  h.toWrite();
  const L = h.letter();
  const text = { p0: 'ear', p1: 'ear', p2: 'adger', p3: 'oar' };
  for (const p of h.players) h.ok('answers', { answers: Array(6).fill(`${L}${text[p.id]}`) }, p.id);
  assert.ok(h.act('reject', { id: 'p1', on: true }, 'p2').error, 'only the shared screen');
  assert.ok(h.act('ready', null, 'p2').error, 'no per-player ready on one phone');
  h.hostMove('reject', { id: 'p1', on: true });
  assert.deepEqual(h.tv().judge.table, ['p1']);
  h.hostMove('reject', { id: 'p1', on: false });
  assert.deepEqual(h.tv().judge.table, []);
  h.hostMove('reject', { id: 'p1', on: true });
  h.hostMove('closeVote');
  const by = Object.fromEntries(catResult(h).answers.map((a) => [a.id, a]));
  assert.equal(by.p1.kind, 'struck');
  assert.equal(by.p0.kind, 'unique');
});

/* people leaving and joining */

test('a player who leaves while others are writing does not stall the round', () => {
  const h = game();
  h.toWrite();
  h.answer('p0', h.unique); h.answer('p1', h.unique); h.answer('p2', h.unique);
  engine.removePlayer(h.state, 'p3', h.ctx());
  assert.equal(h.state.phase, 'judge');
  assert.ok(!h.judgeView().answers.some((a) => a.id === 'p3'));
});

test('a player who leaves mid-vote does not stall the category', () => {
  const h = game();
  bear(h);
  for (const id of ['p0', 'p1', 'p2']) h.ok('ready', null, id, id === 'p0');
  assert.equal(h.state.phase, 'judge');
  engine.removePlayer(h.state, 'p3', h.ctx());
  assert.equal(h.state.phase, 'scored');
});

test('someone who joins late watches, then plays from the next game', () => {
  const h = game({ options: { rounds: 3, categories: 4 } });
  const late = { id: 'late', name: 'Late', color: '#fff' };
  engine.addPlayer(h.state, late, h.ctx());
  const v = h.view('late');
  assert.equal(v.me, null);
  assert.equal(h.state.players.some((p) => p.id === 'late'), false);
  for (let r = 0; r < 3; r++) {
    h.toWrite(); h.answerAll();
    for (let i = 0; i < 4; i++) { h.close(); h.next(); }
    h.next();
  }
  h.ctx().players.push(late);
  h.hostMove('playAgain');
  assert.equal(h.state.players.some((p) => p.id === 'late'), true);
});

/* the bot, so the matrix can fill seats */

test('bots can play a whole game on their own', () => {
  for (const mode of ['room', 'pass']) {
    const h = game({ mode, options: { rounds: 3, categories: 4 }, seed: 11 });
    for (let step = 0; step < 600 && h.state.phase !== 'final'; step++) {
      const cands = mode === 'pass' ? [h.turn()] : [null, ...idsOf(h)];
      const moves = cands.map((who) => ({ who, a: engine.bot(h.state, who, h.ctx()) })).filter((m) => m.a);
      if (!moves.length) { h.lapse(); continue; }
      const { who, a } = moves[step % moves.length];
      const r = h.act(a.type, a.payload ?? null, who === null ? (mode === 'room' ? 'p0' : null) : who, who === null || who === 'p0');
      assert.ok(!r.error, `${mode}: ${JSON.stringify(a)} rejected: ${r.error}`);
    }
    assert.equal(h.state.phase, 'final', `${mode} finished`);
  }
});
