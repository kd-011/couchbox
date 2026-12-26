// Mashup rules, driven through the runtime the way a room does. Round one
// everyone writes slogans and things, round two each player assembles a
// billboard from other people's parts, then the billboards duel in a bracket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import * as rt from '../_kit/runtime.js';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const g = await loadGame(GAMES_DIR, 'mashup');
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

function game({ n = 4, variant = 'standard', mode = 'room', options = {}, seed = 5 } = {}) {
  const players = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay'].slice(0, n).map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const clock = { now: 1_700_000_000_000 };
  const rng = seeded(seed);
  const ctx = () => ({ players, content: g.content, rng, now: clock.now });
  const created = rt.createGame(engine, { players, variant, mode, options, content: g.content, rng, now: clock.now });
  assert.ok(!created.error, created.error);
  const h = { clock, players, ctx, state: created.state };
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
  // Everyone writes parts whose text names the author, so a hand can be traced.
  h.parts = () => h.state.options.parts;
  h.write = (id) => h.ok('write', {
    lines: Array.from({ length: h.parts() }, (_, i) => `L-${id}-${i}`),
    things: Array.from({ length: h.parts() }, (_, i) => `T-${id}-${i}`),
  }, id, id === 'p0');
  h.writeAll = () => { for (const p of players) if (h.state.phase === 'write') h.write(p.id); };
  // Build the first line and thing of each hand.
  h.build = (id, who = mode === 'pass' ? id : id) => {
    const v = h.view(id);
    return h.ok('build', { line: v.hand.lines[0].id, thing: v.hand.things[0].id }, who, id === 'p0');
  };
  h.buildAll = () => { for (const p of players) if (h.state.phase === 'build') h.build(p.id); };
  h.next = () => h.ok('next', null, mode === 'pass' ? null : 'p0', true);
  // Both eligible sides vote for the same billboard.
  h.voteAll = (side) => {
    for (const p of players) {
      const v = h.view(p.id);
      if (h.state.phase === 'duel' && v.eligible && !v.myVote) h.ok('vote', side, p.id, p.id === 'p0');
    }
  };
  return h;
}

const idsOf = (h) => h.players.map((p) => p.id);

test('round one: every player gets slogan prompts and thing prompts from the deck', () => {
  const h = game({ options: { parts: 3 } });
  assert.equal(h.state.phase, 'write');
  for (const id of idsOf(h)) {
    const v = h.view(id);
    assert.equal(v.prompts.lines.length, 3);
    assert.equal(v.prompts.things.length, 3);
    for (const t of v.prompts.lines) assert.ok(g.content.lines.includes(t), `slogan prompt from the deck: ${t}`);
    for (const t of v.prompts.things) assert.ok(g.content.things.includes(t), `thing prompt from the deck: ${t}`);
  }
});

test('writing: wrong shapes, blanks and outsiders are refused, all in opens round two', () => {
  const h = game();
  const good = { lines: ['a', 'b', 'c'], things: ['x', 'y', 'z'] };
  assert.ok(h.act('write', { lines: ['a'], things: ['x'] }, 'p0').error, 'too few parts');
  assert.ok(h.act('write', { lines: ['a', 'b', 'c'], things: ['x', 'y', ' '] }, 'p0').error, 'a blank part');
  assert.ok(h.act('write', { lines: 'a', things: 'x' }, 'p0').error, 'not lists');
  assert.ok(h.act('write', { lines: [1, 2, 3], things: [4, 5, 6] }, 'p0').error, 'not text');
  assert.ok(h.act('write', good, 'nobody').error, 'not in the game');
  h.ok('write', good, 'p0');
  assert.deepEqual(h.view('p1').written, ['p0'], 'who has written is public, never what');
  h.ok('write', { lines: ['aa', 'bb', 'cc'], things: ['xx', 'yy', 'zz'] }, 'p0'); // rewrite is fine until it closes
  for (const id of ['p1', 'p2']) h.write(id);
  assert.equal(h.state.phase, 'write');
  h.write('p3');
  assert.equal(h.state.phase, 'build');
  assert.ok(h.act('write', good, 'p0').error, 'writing is closed');
});

test('the write form posts flat fields and that is a write too', () => {
  const h = game();
  h.ok('write', { l0: 'a', l1: 'b', l2: 'c', t0: 'x', t1: 'y', t2: 'z' }, 'p0');
  assert.deepEqual(h.view('p1').written, ['p0']);
  assert.ok(h.act('write', { l0: 'a', l1: 'b', t0: 'x', t1: 'y' }, 'p1').error, 'a field missing');
});

test('round two: each hand is other people\'s parts and every part is dealt exactly once', () => {
  const h = game({ options: { parts: 3 } });
  h.writeAll();
  assert.equal(h.state.phase, 'build');
  const seenLines = [];
  const seenThings = [];
  for (const id of idsOf(h)) {
    const v = h.view(id);
    assert.equal(v.hand.lines.length, 3);
    assert.equal(v.hand.things.length, 3);
    for (const p of [...v.hand.lines, ...v.hand.things]) assert.ok(!p.text.includes(`-${id}-`), `${id} holds their own part ${p.text}`);
    seenLines.push(...v.hand.lines.map((p) => p.text));
    seenThings.push(...v.hand.things.map((p) => p.text));
  }
  assert.equal(new Set(seenLines).size, 12);
  assert.equal(new Set(seenThings).size, 12);
  assert.ok(seenLines.every((t) => t.startsWith('L-')) && seenThings.every((t) => t.startsWith('T-')));
});

test('building: only a pair from your own hand, one slogan and one thing, opens the duels', () => {
  const h = game();
  h.writeAll();
  const mine = h.view('p0');
  const other = h.view('p1');
  assert.ok(h.act('build', { line: other.hand.lines[0].id, thing: mine.hand.things[0].id }, 'p0').error, 'a slogan from someone else\'s hand');
  assert.ok(h.act('build', { line: mine.hand.things[0].id, thing: mine.hand.lines[0].id }, 'p0').error, 'a thing where the slogan goes');
  assert.ok(h.act('build', { line: mine.hand.lines[0].id }, 'p0').error, 'half a billboard');
  assert.ok(h.act('build', { line: mine.hand.lines[0].id, thing: mine.hand.things[0].id }, 'nobody').error);
  h.ok('build', { line: mine.hand.lines[0].id, thing: mine.hand.things[0].id }, 'p0');
  assert.deepEqual(h.view('p1').built, ['p0']);
  assert.equal(h.view('p0').myBuild.line, mine.hand.lines[0].text, 'you see your own billboard');
  h.buildAll();
  assert.equal(h.state.phase, 'duel');
  assert.equal(h.view('p0').duel.no, 1);
  assert.equal(h.view('p0').duel.total, 3, 'four billboards, three duels');
});

test('a full room game: one duel fewer than billboards, then a champion and a final', () => {
  const h = game();
  h.writeAll();
  h.buildAll();
  const seen = [];
  let guard = 0;
  while (h.state.phase === 'duel' && guard++ < 10) {
    seen.push(h.view('p0').duel.no);
    h.voteAll('a');
    assert.equal(h.state.phase, 'result');
    h.next();
  }
  assert.deepEqual(seen, [1, 2, 3]);
  assert.equal(h.state.phase, 'crown');
  const v = h.view('p1');
  assert.ok(v.champion.line && v.champion.thing, 'the champion is shown');
  assert.ok(v.champion.by, 'credit to the assembler');
  assert.ok('lineBy' in v.champion && 'thingBy' in v.champion, 'credit to both writers');
  h.ok('finish', null, 'p0', true);
  assert.equal(h.state.phase, 'final');
  assert.ok(h.state.$over, 'the game is over for Party Night');
  assert.equal(h.view('p2').final.board.length, 4);
});

test('voting: the two assemblers cannot vote their own duel, everyone else can', () => {
  const h = game();
  h.writeAll();
  h.buildAll();
  const mine = idsOf(h).filter((id) => h.view(id).mine);
  const voters = idsOf(h).filter((id) => h.view(id).eligible);
  assert.equal(mine.length, 2);
  assert.equal(voters.length, 2);
  assert.ok(mine.every((id) => !voters.includes(id)));
  assert.ok(h.act('vote', 'a', mine[0], mine[0] === 'p0').error, 'an assembler voting');
  assert.ok(h.act('vote', 'c', voters[0], voters[0] === 'p0').error, 'not a side');
  h.ok('vote', 'a', voters[0], voters[0] === 'p0');
  assert.deepEqual(h.tv().duel.voted, [voters[0]], 'who has voted is public, never for whom');
  assert.equal(h.state.phase, 'duel');
});

test('the majority wins, a tie is a coin flip and says so, and no votes at all is a coin flip too', () => {
  let h = game();
  h.writeAll();
  h.buildAll();
  const voters = idsOf(h).filter((id) => h.view(id).eligible);
  h.ok('vote', 'b', voters[0], voters[0] === 'p0');
  h.ok('vote', 'b', voters[1], voters[1] === 'p0');
  assert.equal(h.view('p0').result.winner, 'b');
  assert.equal(h.view('p0').result.coin, false);

  h = game();
  h.writeAll();
  h.buildAll();
  const split = idsOf(h).filter((id) => h.view(id).eligible);
  h.ok('vote', 'a', split[0], split[0] === 'p0');
  h.ok('vote', 'b', split[1], split[1] === 'p0');
  assert.equal(h.state.phase, 'result');
  assert.equal(h.view('p0').result.coin, true);
  assert.ok(['a', 'b'].includes(h.view('p0').result.winner));

  h = game();
  h.writeAll();
  h.buildAll();
  h.lapse();
  assert.equal(h.state.phase, 'result', 'the clock closes the vote');
  assert.equal(h.view('p0').result.coin, true);
});

test('votes stay hidden until the duel closes, then show who voted for what', () => {
  const h = game();
  h.writeAll();
  h.buildAll();
  const voters = idsOf(h).filter((id) => h.view(id).eligible);
  h.ok('vote', 'a', voters[0], voters[0] === 'p0');
  assert.equal(h.view(voters[0]).myVote, 'a');
  assert.equal(h.view(voters[1]).myVote, null);
  assert.ok(!('votes' in h.tv().duel));
  h.ok('vote', 'a', voters[1], voters[1] === 'p0');
  assert.deepEqual([...h.tv().result.votes.a].sort(), [...voters].sort());
});

test('scoring pays the assembler 2 and each writer 1 per duel won, and the crown pays more', () => {
  const h = game({ seed: 9 });
  h.writeAll();
  h.buildAll();
  h.voteAll('a');
  const r = h.view('p0').result;
  const w = r.a;
  const expect = {};
  const add = (id, n) => { if (id) expect[id] = (expect[id] || 0) + n; };
  add(w.by, 2);
  add(w.lineBy, 1);
  add(w.thingBy, 1);
  const board = Object.fromEntries(h.view('p0').scores.map((s) => [s.id, s.score]));
  for (const id of idsOf(h)) assert.equal(board[id], expect[id] || 0, `score for ${id}`);
  assert.deepEqual(r.points.map((p) => p.n).sort(), [1, 1, 2]);

  // Play to the crown and check the champion bonus on top of the duel wins.
  h.next();
  while (h.state.phase === 'duel') { h.voteAll('a'); h.next(); }
  assert.equal(h.state.phase, 'crown');
  const c = h.view('p0');
  assert.ok(c.crown.points.some((p) => p.id === c.champion.by && p.n === 3), 'assembler +3');
  const writers = c.crown.points.filter((p) => p.n === 2);
  assert.ok(writers.length >= 1 && writers.length <= 2, 'writers +2');
});

test('a part nobody wrote is filled by the house, so a slow table never stalls the game', () => {
  const h = game();
  h.write('p0');
  h.lapse();
  assert.equal(h.state.phase, 'build');
  for (const id of idsOf(h)) {
    assert.equal(h.view(id).hand.lines.length, 3);
    assert.equal(h.view(id).hand.things.length, 3);
  }
  const texts = idsOf(h).flatMap((id) => h.view(id).hand.lines.map((p) => p.text));
  assert.ok(texts.some((t) => g.content.houseLines.includes(t)), 'house slogans fill the gaps');
  h.lapse(); // nobody builds: the house assembles for them
  assert.equal(h.state.phase, 'duel');
  h.lapse();
  assert.equal(h.state.phase, 'result');
  const writers = [h.view('p0').result.a, h.view('p0').result.b];
  assert.ok(writers.every((b) => b.by), 'every billboard still has an assembler');
});

test('the host can move a slow table on', () => {
  const h = game();
  h.write('p0');
  assert.ok(h.act('forceBuild', null, 'p1').error, 'host only');
  h.ok('forceBuild', null, 'p0', true);
  assert.equal(h.state.phase, 'build');
  h.ok('forceDuels', null, 'p0', true);
  assert.equal(h.state.phase, 'duel');
});

test('an odd table gets a bye: three billboards, two duels, the bye plays the final', () => {
  const h = game({ n: 3 });
  h.writeAll();
  h.buildAll();
  assert.equal(h.view('p0').duel.total, 2);
  assert.equal(h.view('p0').duel.final, false);
  h.voteAll('a');
  h.next();
  assert.equal(h.state.phase, 'duel');
  assert.equal(h.view('p0').duel.no, 2);
  assert.equal(h.view('p0').duel.final, true);
  h.voteAll('b');
  assert.equal(h.state.phase, 'result');
  h.next();
  assert.equal(h.state.phase, 'crown');
});

test('Standard has no drinks; Drinking has the loser sip and the winner give', () => {
  let h = game({ variant: 'standard' });
  h.writeAll(); h.buildAll(); h.voteAll('a');
  assert.deepEqual(h.view('p0').result.drinks, []);

  h = game({ variant: 'drinking' });
  h.writeAll(); h.buildAll(); h.voteAll('a');
  const r = h.view('p0').result;
  assert.ok(r.drinks.some((d) => d.unit === 'sip' && d.playerId === r.b.by), 'the loser\'s assembler sips');
  assert.ok(r.drinks.some((d) => d.unit === 'give' && d.playerId === r.a.by), 'the winner\'s assembler gives');
  assert.ok(!r.drinks.some((d) => d.unit === 'shot'));
});

test('Deadly: losing the final is a shot, and earlier duels are only sips', () => {
  const h = game({ variant: 'deadly' });
  assert.ok(h.view('p0').deadlyFinal, 'the rule is telegraphed from the start');
  h.writeAll(); h.buildAll();
  h.voteAll('a');
  assert.ok(!h.view('p0').result.drinks.some((d) => d.unit === 'shot'), 'no shot before the final');
  h.next();
  h.voteAll('a');
  h.next();
  assert.equal(h.view('p0').duel.final, true);
  h.voteAll('a');
  const r = h.view('p0').result;
  assert.ok(r.drinks.some((d) => d.unit === 'shot' && d.playerId === r.b.by), 'the runner-up takes a shot');
});

test('award stats: the room that sided with the winner is crowd, the lone dissenter a rebel', () => {
  const h = game({ n: 5 });
  h.writeAll(); h.buildAll();
  const voters = idsOf(h).filter((id) => h.view(id).eligible);
  assert.equal(voters.length, 3);
  h.ok('vote', 'a', voters[0], voters[0] === 'p0');
  h.ok('vote', 'a', voters[1], voters[1] === 'p0');
  h.ok('vote', 'b', voters[2], voters[2] === 'p0');
  assert.equal(h.state.$stats[voters[0]].crowd, 1);
  assert.equal(h.state.$stats[voters[2]].rebel, 1);
});

test('one phone: private turns to write and build, then the table taps the winner', () => {
  const h = game({ mode: 'pass', variant: 'drinking' });
  assert.equal(h.state.timer ?? null, null, 'no clock on a handed-round phone');
  const order = [];
  while (h.state.phase === 'write') {
    const id = h.turn();
    assert.ok(id);
    order.push(id);
    h.write(id);
  }
  assert.deepEqual(order, idsOf(h));
  order.length = 0;
  while (h.state.phase === 'build') {
    const id = h.turn();
    assert.ok(id);
    order.push(id);
    h.build(id);
  }
  assert.deepEqual(order, idsOf(h));
  assert.equal(h.turn(), null, 'the shared screen runs the duel');
  assert.ok(h.act('vote', 'a', 'p0').error, 'no phone votes: the table decides');
  assert.ok(h.act('pick', 'a', 'p0', false).error, 'the pick comes from the shared screen');
  h.ok('pick', 'a', null, true);
  assert.equal(h.state.phase, 'result');
  assert.ok(h.view('p0').result.drinks.length > 0);
  h.ok('next', null, null, true);
  assert.equal(h.state.phase, 'duel');
});

test('phase and permission guards', () => {
  const h = game();
  assert.ok(h.act('build', {}, 'p0').error, 'build before round two');
  assert.ok(h.act('vote', 'a', 'p1').error, 'vote before the duels');
  assert.ok(h.act('next', null, 'p0', true).error, 'next before a result');
  assert.ok(h.act('pick', 'a', null, true).error, 'pick is for one phone');
  assert.ok(h.act('mystery', null, 'p0', true).error);
  h.writeAll(); h.buildAll();
  assert.ok(h.act('next', null, 'p0', true).error, 'next while a duel is open');
  h.voteAll('a');
  assert.ok(h.act('next', null, 'p1', false).error, 'host only');
  assert.ok(h.act('finish', null, 'p0', true).error, 'finish before the crown');
});

test('leavers never stall it: a writer, a builder, a voter and an assembler', () => {
  let h = game();
  for (const id of ['p0', 'p1', 'p2']) h.write(id);
  h.state = rt.removePlayerFrom(engine, h.state, 'p3', h.ctx());
  assert.equal(h.state.phase, 'build', 'the last writer left, so round two opens');

  h = game();
  h.writeAll();
  for (const id of ['p0', 'p1', 'p2']) h.build(id);
  h.state = rt.removePlayerFrom(engine, h.state, 'p3', h.ctx());
  assert.equal(h.state.phase, 'duel', 'the last builder left, so the duels open');

  h = game();
  h.writeAll(); h.buildAll();
  const voters = idsOf(h).filter((id) => h.view(id).eligible);
  h.ok('vote', 'a', voters[0], voters[0] === 'p0');
  h.state = rt.removePlayerFrom(engine, h.state, voters[1], h.ctx());
  assert.equal(h.state.phase, 'result', 'the last voter left');

  h = game();
  h.writeAll(); h.buildAll();
  const assembler = idsOf(h).find((id) => h.view(id).mine);
  h.state = rt.removePlayerFrom(engine, h.state, assembler, h.ctx());
  const rest = idsOf(h).filter((id) => id !== assembler);
  for (const id of rest) assert.ok(JSON.stringify(h.view(id)));
  h.lapse();
  assert.equal(h.state.phase, 'result', 'the duel still closes');
  assert.ok(h.view(rest[0]).names[assembler], 'the leaver is still named on their billboard');
});

test('play again deals a fresh game with the scores cleared', () => {
  const h = game();
  h.writeAll(); h.buildAll();
  while (h.state.phase === 'duel') { h.voteAll('a'); h.next(); }
  h.ok('finish', null, 'p0', true);
  assert.ok(h.act('playAgain', null, 'p1').error, 'host only');
  h.ok('playAgain', null, 'p0', true);
  assert.equal(h.state.phase, 'write');
  assert.ok(h.view('p0').scores.every((s) => s.score === 0));
  assert.ok(!h.state.$over);
});
