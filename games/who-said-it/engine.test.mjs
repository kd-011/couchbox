// Who Said It acceptance tests: everyone answers one prompt about themselves
// in secret, the room guesses the authors one answer at a time (or votes on
// the answers first), and points go to right guesses and to authors who fool
// the room. The authorship of an answer never leaves the server before its
// reveal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import * as rt from '../_kit/runtime.js';

const g = await loadGame(fileURLToPath(new URL('../', import.meta.url)), 'who-said-it');
const engine = g.engine;

const NAMES = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jo', 'Kit', 'Lou'];

function game({ n = 4, variant = 'standard', mode = 'room', options = {}, content = g.content, seed = 0.5 } = {}) {
  const players = NAMES.slice(0, n).map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const clock = { now: 1_700_000_000_000 };
  let t = Math.floor(seed * 2 ** 32) >>> 0;
  const h = { clock, players };
  // A seeded rng; `h.fixed` pins it (0.99 keeps Deadly cards out of the way).
  const rng = () => {
    if (h.fixed !== undefined) return h.fixed;
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), t | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const ctx = () => ({ players, content, rng, now: clock.now });
  const created = rt.createGame(engine, { players, variant, mode, options: { rounds: 6, ...options }, content, rng, now: clock.now });
  assert.ok(!created.error, created.error);
  h.state = created.state;
  h.ctx = ctx;
  h.act = (type, payload, from, host = false, system = false) => {
    const r = rt.applyAction(engine, h.state, { type, payload, from, host, system }, ctx());
    if (r.state) h.state = r.state;
    return r;
  };
  h.ok = (...a) => { const r = h.act(...a); assert.ok(!r.error, r.error); return r; };
  h.view = (id) => rt.playerViewOf(engine, h.state, id, ctx());
  h.tv = () => rt.tvViewOf(engine, h.state, ctx());
  h.host = () => rt.hostActionsOf(engine, h.state, ctx());
  h.writeAll = () => { for (const p of players) h.ok('write', { text: `${p.name} wrote this` }, p.id); };
  h.cur = () => h.state.order[h.state.cur];
  // Everyone but the author guesses `who` for the current answer.
  h.guessAll = (whoFn) => {
    const a = h.cur();
    for (const p of players) if (p.id !== a.authorId) h.ok('guess', { a: a.id, who: whoFn(p.id, a) }, p.id);
  };
  return h;
}

test('meta: three to twelve players, both modes, three tier lines, a spicy toggle', () => {
  const m = engine.meta;
  assert.equal(m.id, 'who-said-it');
  assert.equal(m.minPlayers, 3);
  assert.ok(m.maxPlayers >= 8);
  assert.deepEqual(m.modes, ['pass', 'room']);
  for (const k of ['standard', 'drinking', 'deadly']) assert.ok(m.variants[k]);
  assert.equal(m.howto.length, 3);
  assert.ok(m.options.some((o) => o.key === 'spicy' && o.type === 'toggle'));
});

test('everyone answers the same prompt privately; the last answer opens the guessing', () => {
  const h = game();
  assert.equal(h.state.phase, 'write');
  const prompt = h.view('p0').prompt;
  assert.ok(prompt && prompt === h.tv().prompt);
  h.ok('write', { text: 'secret one' }, 'p0');
  assert.equal(h.view('p0').myAnswer, 'secret one');
  assert.equal(h.view('p1').myAnswer ?? null, null);
  assert.ok(!JSON.stringify(h.tv()).includes('secret one'), 'TV shows nothing during writing');
  assert.ok(!JSON.stringify(h.view('p1')).includes('secret one'));
  assert.equal(h.act('write', { text: '   ' }, 'p1').error ? 'rejected' : 'ok', 'rejected');
  assert.ok(h.act('write', { text: 'x' }, 'nobody').error);
  for (const id of ['p1', 'p2']) h.ok('write', { text: `from ${id}` }, id);
  assert.equal(h.state.phase, 'write');
  h.ok('write', { text: 'from p3' }, 'p3');
  assert.equal(h.state.phase, 'guess');
});

test('two identical answers are refused so the TV never shows a pair', () => {
  const h = game();
  h.ok('write', { text: 'Pineapple pizza' }, 'p0');
  assert.ok(h.act('write', { text: ' pineapple PIZZA! ' }, 'p1').error);
});

test('different emoji, non-Latin or symbol answers are different answers; the same one twice is not', () => {
  const h = game();
  h.ok('write', { text: '😂' }, 'p0');
  h.ok('write', { text: '💀' }, 'p1');
  h.ok('write', { text: 'ピザ' }, 'p2');
  assert.ok(h.act('write', { text: ' 😂 ' }, 'p3').error, 'the same emoji twice is refused');
  h.ok('write', { text: '?!' }, 'p3');
  assert.equal(h.state.phase, 'guess');
});

test('answers reach the TV one at a time with no author; the author is told it is theirs', () => {
  const h = game();
  h.writeAll();
  const a = h.cur();
  const tv = h.tv();
  assert.equal(tv.phase, 'guess');
  assert.equal(tv.answer.text, a.text);
  assert.equal(tv.answer.index, 0);
  assert.equal(tv.answer.total, 4);
  const json = JSON.stringify(tv);
  assert.ok(!json.includes('authorId'));
  for (const o of h.state.order.filter((x) => x.id !== a.id)) assert.ok(!json.includes(o.text), 'only the current answer is public');
  assert.equal(h.view(a.authorId).mine, true);
  const other = h.players.find((p) => p.id !== a.authorId).id;
  assert.equal(h.view(other).mine, false);
  assert.ok(!JSON.stringify(h.view(other)).includes('authorId'));
  assert.ok(h.act('guess', { a: a.id, who: other }, a.authorId).error, 'authors never guess their own answer');
});

test('a guess needs the current answer, a real player and never yourself', () => {
  const h = game();
  h.writeAll();
  const a = h.cur();
  const guesser = h.players.find((p) => p.id !== a.authorId).id;
  assert.ok(h.act('guess', { a: a.id, who: guesser }, guesser).error, 'not yourself');
  assert.ok(h.act('guess', { a: a.id, who: 'ghost' }, guesser).error);
  assert.ok(h.act('guess', { a: 'a99', who: a.authorId }, guesser).error);
  assert.ok(h.act('guess', 'p1', guesser).error);
  h.ok('guess', { a: a.id, who: a.authorId }, guesser);
});

test('the reveal shows every guess, then the truth, and scores right guesses', () => {
  const h = game();
  h.writeAll();
  const a = h.cur();
  const [r1, r2, w] = h.players.filter((p) => p.id !== a.authorId).map((p) => p.id);
  const wrong = h.players.find((p) => p.id !== a.authorId && p.id !== w).id;
  assert.equal(h.state.phase, 'guess');
  h.ok('guess', { a: a.id, who: a.authorId }, r1);
  h.ok('guess', { a: a.id, who: a.authorId }, r2);
  assert.equal(h.state.phase, 'guess', 'still waiting on one guesser');
  h.ok('guess', { a: a.id, who: wrong }, w);
  assert.equal(h.state.phase, 'reveal');
  const res = h.tv().result;
  assert.equal(res.authorId, a.authorId);
  assert.equal(res.text, a.text);
  assert.deepEqual(res.guesses, { [r1]: a.authorId, [r2]: a.authorId, [w]: wrong });
  assert.equal(h.state.scores[r1], 1);
  assert.equal(h.state.scores[r2], 1);
  assert.ok(!h.state.scores[w]);
  assert.ok(h.act('guess', { a: a.id, who: a.authorId }, w).error, 'guessing is closed after the reveal');
});

test('an author the room cannot find scores for fooling it: more if nobody got it', () => {
  const h = game({ n: 5 });
  h.writeAll();
  let a = h.cur();
  // Nobody finds it: everyone picks the same wrong player.
  h.guessAll((id, ans) => h.players.find((p) => p.id !== ans.authorId && p.id !== id).id);
  assert.equal(h.state.phase, 'reveal');
  const total = h.state.scores[a.authorId];
  assert.equal(total, 2, 'total mystery');
  assert.equal(h.tv().result.fooled, true);
  h.ok('next', null, null, true);
  a = h.cur();
  // Exactly one of four finds it: still fooled the room (fewer than half).
  const [first] = h.players.filter((p) => p.id !== a.authorId);
  h.guessAll((id, ans) => (id === first.id ? ans.authorId : h.players.find((p) => p.id !== ans.authorId && p.id !== id).id));
  assert.equal(h.state.scores[a.authorId] || 0, 1, 'found by one of four: fooled, one point');
  h.ok('next', null, null, true);
  a = h.cur();
  const before = h.state.scores[a.authorId] || 0;
  // Everyone finds it: the author scores nothing, the finders score.
  h.guessAll((id, ans) => ans.authorId);
  assert.equal(h.state.scores[a.authorId] || 0, before);
  assert.equal(h.tv().result.fooled, false);
});

test('the host steps through the answers, then the next round writes a fresh prompt', () => {
  const h = game({ n: 3 });
  h.writeAll();
  const first = h.view('p0').prompt;
  for (let i = 0; i < 3; i++) {
    assert.equal(h.tv().answer.index, i);
    h.guessAll((id, a) => a.authorId);
    assert.equal(h.state.phase, 'reveal');
    assert.equal(h.tv().result.last, i === 2);
    assert.ok(h.act('next', null, 'p0', false).error, 'only the host moves on');
    h.ok('next', null, null, true);
  }
  assert.equal(h.state.phase, 'write');
  assert.equal(h.state.round, 2);
  assert.notEqual(h.view('p0').prompt, first);
});

test('the reveal moves on by itself in a room, but never after the last answer', () => {
  const h = game({ n: 3 });
  h.writeAll();
  h.guessAll((id, a) => a.authorId);
  const t = h.state.timer;
  assert.equal(t.onEnd, 'timeUp');
  h.clock.now = t.endsAt;
  h.ok('timeUp', null, null, false, true);
  assert.equal(h.state.phase, 'guess');
  assert.equal(h.state.cur, 1);
  h.guessAll((id, a) => a.authorId);
  h.ok('next', null, null, true);
  h.guessAll((id, a) => a.authorId);
  assert.equal(h.state.phase, 'reveal');
  assert.equal(h.state.timer, null, 'the last reveal waits for the host');
});

test('a slow guesser cannot hold the room: the clock resolves with the guesses cast', () => {
  const h = game();
  h.writeAll();
  const a = h.cur();
  const [g1, g2] = h.players.filter((p) => p.id !== a.authorId);
  h.ok('guess', { a: a.id, who: a.authorId }, g1.id);
  assert.ok(h.act('timeUp', null, 'p0', true).error, 'only the clock fires timeUp');
  h.clock.now = h.state.timer.endsAt;
  h.ok('timeUp', null, null, false, true);
  assert.equal(h.state.phase, 'reveal');
  assert.deepEqual(Object.keys(h.tv().result.guesses), [g1.id]);
  assert.ok(g2);
});

test('the host can close writing early; answers in so far are played', () => {
  const h = game();
  h.ok('write', { text: 'one' }, 'p0');
  h.ok('write', { text: 'two' }, 'p1');
  assert.ok(h.act('skip', null, 'p0', false).error);
  h.ok('skip', null, null, true);
  assert.equal(h.state.phase, 'guess');
  assert.equal(h.state.order.length, 2);
});

test('fewer than two answers cancel the round instead of stalling it', () => {
  const h = game();
  h.ok('write', { text: 'only me' }, 'p0');
  h.clock.now = h.state.timer.endsAt;
  h.ok('timeUp', null, null, false, true);
  assert.equal(h.state.phase, 'tally');
  assert.equal(h.tv().result.empty, true);
  h.ok('next', null, null, true);
  assert.equal(h.state.phase, 'write');
});

test('a big table only guesses six answers a round, and nobody sits out twice running', () => {
  const h = game({ n: 10 });
  h.writeAll();
  assert.equal(h.state.order.length, 6);
  const featured1 = new Set(h.state.order.map((o) => o.authorId));
  // Skip through the round to the next one.
  for (let i = 0; i < 6; i++) { h.guessAll((id, a) => a.authorId); h.ok('next', null, null, true); }
  assert.equal(h.state.phase, 'write');
  h.writeAll();
  const featured2 = new Set(h.state.order.map((o) => o.authorId));
  const leftOut = h.players.map((p) => p.id).filter((id) => !featured1.has(id));
  assert.equal(leftOut.length, 4);
  assert.ok(leftOut.every((id) => featured2.has(id)), 'the four left out go first');
});

test('a vote round: answers up anonymously, everyone votes for a favourite, then authors are named', () => {
  const h = game({ options: { mix: 'vote' } });
  h.writeAll();
  assert.equal(h.state.phase, 'vote');
  const tv = h.tv();
  assert.equal(tv.options.length, 4);
  assert.ok(!JSON.stringify(tv).includes('authorId'));
  const mine = h.view('p0').mineOption;
  assert.ok(mine);
  assert.ok(h.act('vote', mine, 'p0').error, 'not your own answer');
  assert.ok(h.act('vote', 'zzz', 'p0').error);
  const best = h.state.order.find((o) => o.authorId === 'p3').id;
  for (const id of ['p0', 'p1', 'p2']) h.ok('vote', best, id);
  assert.equal(h.state.phase, 'vote', 'p3 has not voted');
  assert.equal(h.view('p3').voted.length, 3);
  assert.equal(h.view('p3').myVote ?? null, null);
  assert.equal(h.tv().votes, undefined, 'the TV never shows who voted for what before the tally');
  const other = h.state.order.find((o) => o.authorId === 'p0').id;
  h.ok('vote', other, 'p3');
  assert.equal(h.state.phase, 'tally');
  const res = h.tv().result;
  assert.deepEqual(res.winners, ['p3']);
  assert.equal(res.options[0].authorId, 'p3');
  assert.deepEqual(res.options[0].voters.sort(), ['p0', 'p1', 'p2']);
  assert.equal(h.state.scores.p3, 3, 'one point per vote');
  assert.equal(h.state.scores.p0, 1);
});

test('mixed rounds put a vote round every third round', () => {
  const h = game({ n: 3, options: { rounds: 6 } });
  const kinds = [];
  for (let r = 0; r < 4; r++) {
    kinds.push(h.state.kind);
    h.writeAll();
    if (h.state.kind === 'guess') for (let i = 0; i < 3; i++) { h.guessAll((id, a) => a.authorId); h.ok('next', null, null, true); }
    else { for (const p of h.players) h.ok('vote', h.state.order.find((o) => o.authorId !== p.id).id, p.id); h.ok('next', null, null, true); }
  }
  assert.deepEqual(kinds, ['guess', 'guess', 'vote', 'guess']);
});

test('the Guess only and Vote only settings hold for every round', () => {
  for (const mix of ['guess', 'vote']) {
    const h = game({ n: 3, options: { mix } });
    assert.equal(h.state.kind, mix);
    h.writeAll();
    assert.equal(h.state.phase, mix === 'vote' ? 'vote' : 'guess');
  }
});

test('mild prompts only unless Spicy is on', () => {
  const content = { prompts: [{ text: 'Mild one', spicy: false }, { text: 'Hot one', spicy: true }] };
  const seen = (spicy) => {
    const out = new Set();
    for (let i = 1; i <= 12; i++) out.add(game({ options: { spicy }, content, seed: i / 13 }).view('p0').prompt);
    return out;
  };
  assert.deepEqual([...seen(false)], ['Mild one']);
  assert.ok(seen(true).has('Hot one'));
});

test('a game ends after the set rounds with a winner and the board', () => {
  const h = game({ n: 3, options: { rounds: 4, mix: 'vote' } });
  for (let r = 0; r < 4; r++) {
    h.writeAll();
    // Everyone votes for p0's answer; p0 votes for someone else's.
    for (const p of h.players) h.ok('vote', h.state.order.find((o) => (p.id === 'p0' ? o.authorId !== 'p0' : o.authorId === 'p0')).id, p.id);
    h.ok('next', null, null, true);
  }
  assert.equal(h.state.phase, 'final');
  assert.ok(h.tv().final.board.length === 3);
  assert.equal(h.host()[0].type, 'playAgain');
  h.ok('playAgain', null, null, true);
  assert.equal(h.state.phase, 'write');
  assert.equal(h.state.round, 1);
});

test('Standard keeps score without drinks; Drinking makes fooled guessers sip', () => {
  const std = game({ n: 4 });
  std.writeAll();
  const a = std.cur();
  std.guessAll((id, ans) => std.players.find((p) => p.id !== ans.authorId && p.id !== id).id);
  assert.equal(std.state.phase, 'reveal');
  assert.ok(!(std.tv().result.drinks || []).length);

  const dr = game({ n: 4, variant: 'drinking' });
  dr.writeAll();
  const b = dr.cur();
  dr.guessAll((id, ans) => dr.players.find((p) => p.id !== ans.authorId && p.id !== id).id);
  const drinks = dr.tv().result.drinks;
  assert.equal(drinks.length, 3, 'one sip per fooled guesser');
  assert.ok(drinks.every((d) => d.n === 1 && d.playerId !== b.authorId));
  assert.ok(a);
});

test('Drinking: an open book, found by every guesser, sips two', () => {
  const h = game({ n: 4, variant: 'drinking' });
  h.writeAll();
  const a = h.cur();
  h.guessAll((id, ans) => ans.authorId);
  const d = h.tv().result.drinks.find((x) => x.playerId === a.authorId);
  assert.ok(d && d.n === 2);
  assert.equal(h.tv().result.openBook, true);
});

test('Deadly: an open book takes a shot, telegraphed, and not twice inside the gap', () => {
  const h = game({ n: 4, variant: 'deadly' });
  h.fixed = 0.99;
  assert.equal(h.tv().rule, 'open');
  h.writeAll();
  const a = h.cur();
  h.guessAll((id, ans) => ans.authorId);
  const d = h.tv().result.drinks.find((x) => x.playerId === a.authorId);
  assert.equal(d.unit, 'shot');
  h.ok('next', null, null, true);
  assert.equal(h.tv().rule, null, 'a moment just fired');
  h.guessAll((id, ans) => ans.authorId);
  const d2 = h.tv().result.drinks.find((x) => x.playerId === h.state.order[1].authorId);
  assert.equal(d2.unit, 'sip');
});

test('Deadly vote round: a tie for best with two votes each spins the wheel between those authors', () => {
  const h = game({ n: 6, variant: 'deadly', options: { mix: 'vote' } });
  h.fixed = 0.99;
  h.writeAll();
  const opt = (id) => h.state.order.find((o) => o.authorId === id).id;
  // p0 and p1 get two votes each; the rest scatter.
  const picks = { p2: opt('p0'), p3: opt('p0'), p4: opt('p1'), p5: opt('p1'), p0: opt('p1'), p1: opt('p0') };
  for (const [v, o] of Object.entries(picks)) h.ok('vote', o, v);
  assert.equal(h.state.phase, 'tally');
  const res = h.tv().result;
  assert.deepEqual([...res.winners].sort(), ['p0', 'p1']);
  assert.ok(res.drinks.some((d) => d.unit === 'shot'));
});

test('Drinking vote round: the best answer hands out two, a ghost answer sips one', () => {
  const h = game({ n: 4, variant: 'drinking', options: { mix: 'vote' } });
  h.writeAll();
  const opt = (id) => h.state.order.find((o) => o.authorId === id).id;
  h.ok('vote', opt('p1'), 'p0');
  h.ok('vote', opt('p0'), 'p1');
  h.ok('vote', opt('p0'), 'p2');
  h.ok('vote', opt('p0'), 'p3');
  const drinks = h.tv().result.drinks;
  assert.ok(drinks.some((d) => d.unit === 'give' && d.playerId === 'p0' && d.n === 2));
  assert.ok(drinks.some((d) => d.unit === 'sip' && d.playerId === 'p2' && d.n === 1), 'nobody voted for p2');
});

test('one phone: each player guesses the whole round privately, then the shared screen reveals', () => {
  const h = game({ n: 3, mode: 'pass' });
  assert.equal(rt.passTurnOf(engine, h.state, h.ctx()), 'p0');
  assert.equal(h.state.timer, null, 'no clocks while a phone is handed round');
  h.writeAll();
  assert.equal(h.state.phase, 'guess');
  const seen = [];
  for (let guard = 0; guard < 20 && h.state.phase === 'guess'; guard++) {
    const who = rt.passTurnOf(engine, h.state, h.ctx());
    assert.ok(who, 'someone still has a private turn');
    const v = h.view(who);
    assert.ok(v.answer && !v.mine, 'a guesser sees an answer that is not theirs');
    seen.push(who);
    const truth = h.state.order.find((o) => o.id === v.answer.id).authorId;
    h.ok('guess', { a: v.answer.id, who: truth }, who);
  }
  assert.equal(h.state.phase, 'reveal');
  assert.equal(rt.passTurnOf(engine, h.state, h.ctx()), null);
  assert.equal(h.state.cur, 0);
  assert.equal(seen.length, 6, 'three players, two answers each that are not theirs');
  h.ok('next', null, null, true);
  assert.equal(h.state.phase, 'reveal');
  assert.equal(h.state.cur, 1);
});

test('a leaver mid-round never stalls it', () => {
  // Author leaves while their answer is being guessed.
  let h = game();
  h.writeAll();
  const gone = h.cur().authorId;
  h.state = rt.removePlayerFrom(engine, h.state, gone, h.ctx());
  assert.equal(h.state.phase, 'guess');
  assert.ok(h.cur() && h.cur().authorId !== gone, 'moves on to an answer whose author is still here');
  // Last guesser leaves: the answer resolves.
  h = game();
  h.writeAll();
  const a = h.cur();
  const [g1, g2, g3] = h.players.filter((p) => p.id !== a.authorId);
  h.ok('guess', { a: a.id, who: a.authorId }, g1.id);
  h.ok('guess', { a: a.id, who: a.authorId }, g2.id);
  h.state = rt.removePlayerFrom(engine, h.state, g3.id, h.ctx());
  assert.equal(h.state.phase, 'reveal');
  // A writer leaves and the rest are all in.
  h = game();
  for (const p of h.players.slice(0, 3)) h.ok('write', { text: `from ${p.id}` }, p.id);
  h.state = rt.removePlayerFrom(engine, h.state, 'p3', h.ctx());
  assert.equal(h.state.phase, 'guess');
  // A voter leaves.
  h = game({ options: { mix: 'vote' } });
  h.writeAll();
  // Votes for the leaver's own answer would be void, so these go elsewhere.
  for (const id of ['p0', 'p1', 'p2']) h.ok('vote', h.state.order.find((o) => o.authorId !== id && o.authorId !== 'p3').id, id);
  h.state = rt.removePlayerFrom(engine, h.state, 'p3', h.ctx());
  assert.equal(h.state.phase, 'tally');
});

test('a late joiner watches this round and writes from the next', () => {
  const h = game({ n: 3 });
  const late = { id: 'late', name: 'Late', color: '#fff' };
  h.state = rt.addPlayerTo(engine, h.state, late, h.ctx());
  assert.equal(h.view('late').me ?? null, null);
  h.writeAll();
  for (let i = 0; i < 3; i++) {
    h.guessAll((id, a) => a.authorId);
    if (i === 2) h.players.push(late); // the room roster the engine deals from at the next round
    h.ok('next', null, null, true);
  }
  assert.ok(h.state.players.some((p) => p.id === 'late'));
});

test('the bots can play a whole game', () => {
  for (const mode of ['room', 'pass']) {
    const h = game({ n: 4, mode, options: { rounds: 4 } });
    let steps = 0;
    while (h.state.phase !== 'final' && steps++ < 1500) {
      const who = mode === 'pass' ? rt.passTurnOf(engine, h.state, h.ctx()) : null;
      const movers = mode === 'pass' ? [who] : [...h.players.map((p) => p.id), null];
      let moved = false;
      for (const id of movers) {
        const act = engine.bot(h.state, id, h.ctx());
        if (!act) continue;
        const r = h.act(act.type, act.payload ?? null, id, id === null);
        assert.ok(!r.error, `${act.type}: ${r.error}`);
        moved = true;
      }
      if (!moved) {
        const d = rt.deadlineOf(engine, h.state);
        assert.ok(d, `stuck in ${h.state.phase}`);
        h.clock.now = Math.max(h.clock.now, d.at);
        h.ok(d.type, null, null, false, true);
      }
    }
    assert.equal(h.state.phase, 'final', mode);
  }
});
