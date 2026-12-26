// Punchline rules, driven through the same runtime the room server and the
// pass-and-play phone use. Views are the contract: tests read what a phone or
// the TV would be given, and only peek at state to check what must never ship.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as engine from './engine.js';
import * as rt from '../_kit/runtime.js';

const content = JSON.parse(readFileSync(new URL('./content.json', import.meta.url), 'utf8'));
const NAMES = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal'];
const mk = (n) => NAMES.slice(0, n).map((name, i) => ({ id: `p${i + 1}`, name, color: '#ff6b6b' }));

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

// A game in progress: g.state, g.do(...) which throws on a rejected move.
function start({ n = 4, mode = 'room', variant = 'standard', options = {}, seed = 7, c = content } = {}) {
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
    // Everyone answers every prompt they were given.
    writeAll(label = 'ans') {
      for (const p of players) for (const slot of g.view(p.id).mine || []) {
        if (slot.answer === null) g.do('write', { match: slot.id, text: `${label} ${p.id} ${slot.id}` }, p.id);
      }
    },
    // The first phone that can vote on the current duel picks `pick(options)`.
    voteAll(pick = (opts) => opts[0]) {
      for (const p of players) {
        const v = g.view(p.id);
        if (g.state.phase === 'vote' && v.canVote && !v.myVote) g.do('vote', pick(v.options).id, p.id);
      }
    },
  };
  return g;
}

const ids = (g) => g.players.map((p) => p.id);

test('meta: 3 to 8 players, both modes, the three tier lines and the profanity filter option', () => {
  const m = engine.meta;
  assert.equal(m.id, 'punchline');
  assert.equal(m.minPlayers, 3);
  assert.ok(m.maxPlayers >= 8);
  assert.deepEqual(m.modes, ['pass', 'room']);
  for (const k of ['standard', 'drinking', 'deadly']) assert.ok(m.variants[k]);
  assert.equal(m.howto.length, 3);
  const filter = m.options.find((o) => o.key === 'filter');
  assert.equal(filter.type, 'toggle');
});

test('every player gets two prompts and every prompt is shared by exactly two players', () => {
  for (const n of [3, 4, 5, 8]) {
    const g = start({ n, seed: n });
    assert.equal(g.state.phase, 'write');
    const byPrompt = new Map();
    for (const id of ids(g)) {
      const mine = g.view(id).mine;
      assert.equal(mine.length, 2, `${id} of ${n} players`);
      assert.notEqual(mine[0].id, mine[1].id);
      for (const s of mine) byPrompt.set(s.id, [...(byPrompt.get(s.id) || []), id]);
    }
    assert.equal(byPrompt.size, n, 'one duel per player');
    for (const [, who] of byPrompt) assert.equal(new Set(who).size, 2);
    // Nobody is paired with the same rival twice in 4+ players.
    if (n >= 4) {
      const pairs = [...byPrompt.values()].map((w) => [...w].sort().join());
      assert.equal(new Set(pairs).size, n);
    }
  }
});

test('a phone only ever sees its own prompts while writing; the TV sees none', () => {
  const g = start({ n: 4 });
  const mine = new Set(g.view('p1').mine.map((s) => s.id));
  const texts = g.state.matches.map((m) => m.prompt.text);
  const view = JSON.stringify(g.view('p1'));
  const others = g.state.matches.filter((m) => !mine.has(m.id));
  assert.ok(others.length > 0);
  for (const m of others) assert.ok(!view.includes(m.prompt.text), 'another duel prompt leaked to a phone');
  const tv = JSON.stringify(g.tv());
  for (const t of texts) assert.ok(!tv.includes(t), 'a prompt leaked to the TV while writing');
});

test('writing: locked answers are idempotent, empty and foreign answers are refused', () => {
  const g = start({ n: 3 });
  const slot = g.view('p1').mine[0];
  assert.ok(g.try('write', { match: slot.id, text: '   ' }).error);
  assert.ok(g.try('write', { match: slot.id }).error);
  assert.ok(g.try('write', { match: 'nope', text: 'x' }).error);
  g.do('write', { match: slot.id, text: 'Ham' }, 'p1');
  assert.ok(!g.try('write', { match: slot.id, text: 'Ham' }, 'p1').error, 'same text again is a no-op');
  assert.ok(g.try('write', { match: slot.id, text: 'Cheese' }, 'p1').error, 'a locked answer cannot be changed');
  // A player who was not given this prompt cannot answer it.
  const stranger = ids(g).find((id) => !g.view(id).mine.some((s) => s.id === slot.id));
  assert.ok(stranger);
  assert.ok(g.try('write', { match: slot.id, text: 'sneaky' }, stranger).error);
  assert.equal(g.view('p1').mine[0].answer, 'Ham');
});

test('a rival cannot write the same answer to the same prompt', () => {
  const g = start({ n: 3 });
  const slot = g.view('p1').mine[0];
  const rival = ids(g).find((id) => id !== 'p1' && g.view(id).mine.some((s) => s.id === slot.id));
  g.do('write', { match: slot.id, text: 'Pickled onions' }, 'p1');
  assert.ok(g.try('write', { match: slot.id, text: '  pickled   ONIONS! ' }, rival).error);
});

test('the last answer opens the first duel: two anonymous answers, authors cannot vote', () => {
  const g = start({ n: 4 });
  g.writeAll();
  assert.equal(g.state.phase, 'vote');
  const tv = g.tv();
  assert.equal(tv.options.length, 2);
  const duel = g.state.matches[g.state.cur];
  const [a, b] = duel.authors;
  for (const id of [a, b]) {
    const v = g.view(id);
    assert.equal(v.canVote, false);
    assert.ok(g.try('vote', tv.options[0].id, id).error, 'an author voting must be refused');
  }
  const voters = ids(g).filter((id) => !duel.authors.includes(id));
  assert.equal(voters.length, 2);
  for (const id of voters) assert.equal(g.view(id).canVote, true);
  // Authors are hidden on every view until the reveal.
  const wire = JSON.stringify([g.tv(), ...ids(g).map((id) => g.view(id))]);
  assert.ok(!/authorId/.test(wire), 'authorship leaked before the reveal');
});

test('a split vote reveals the authors and scores a point value per vote', () => {
  const g = start({ n: 5 });
  g.writeAll();
  const duel = g.state.matches[g.state.cur];
  const voters = ids(g).filter((id) => !duel.authors.includes(id));
  assert.equal(voters.length, 3);
  const opts = g.tv().options;
  g.do('vote', opts[0].id, voters[0]);
  g.do('vote', opts[0].id, voters[1]);
  assert.equal(g.state.phase, 'vote');
  g.do('vote', opts[1].id, voters[2]);
  assert.equal(g.state.phase, 'reveal');
  const r = g.tv().result;
  assert.equal(r.options.length, 2);
  const byId = Object.fromEntries(r.options.map((o) => [o.id, o]));
  assert.deepEqual(byId[opts[0].id].voterIds.sort(), [voters[0], voters[1]].sort());
  assert.equal(byId[opts[0].id].votes, 2);
  assert.equal(byId[opts[1].id].votes, 1);
  assert.equal(r.sweepBy, null);
  const w = byId[opts[0].id].authorId;
  const l = byId[opts[1].id].authorId;
  assert.deepEqual(r.winners, [w]);
  assert.equal(g.state.scores[w], 200);
  assert.equal(g.state.scores[l], 100);
});

test('a clean sweep earns a bonus on top of the votes', () => {
  const g = start({ n: 5 });
  g.writeAll();
  const duel = g.state.matches[g.state.cur];
  const opts = g.tv().options;
  g.voteAll((o) => o.find((x) => x.id === opts[0].id));
  const r = g.tv().result;
  const winner = r.options.find((o) => o.id === opts[0].id).authorId;
  assert.equal(r.sweepBy, winner);
  assert.ok(g.state.scores[winner] > 3 * 100, 'a sweep must beat three plain votes');
  assert.ok(duel.authors.includes(winner));
  const loser = duel.authors.find((a) => a !== winner);
  assert.equal(g.state.scores[loser] || 0, 0);
});

test('two voters is the smallest table that can sweep; one voter never does', () => {
  const g = start({ n: 3 });
  g.writeAll();
  g.voteAll();
  assert.equal(g.tv().result.sweepBy, null);
});

test('scores grow by round: the second round pays double', () => {
  const g = start({ n: 5, options: { rounds: 2 } });
  const firstWinnerScore = () => {
    g.writeAll();
    const opts = g.tv().options;
    g.voteAll((o) => o.find((x) => x.id === opts[0].id));
    return g.tv().result.points;
  };
  const r1 = firstWinnerScore();
  const top1 = Math.max(...Object.values(r1));
  // Play out the rest of round 1 with the same shape of vote.
  while (g.state.phase === 'reveal') {
    g.do('advance', null, 'p1', true);
    if (g.state.phase === 'vote') g.voteAll();
  }
  assert.equal(g.state.phase, 'standings');
  g.do('advance', null, 'p1', true);
  assert.equal(g.state.round, 2);
  g.writeAll();
  const opts = g.tv().options;
  g.voteAll((o) => o.find((x) => x.id === opts[0].id));
  const top2 = Math.max(...Object.values(g.tv().result.points));
  assert.equal(top2, top1 * 2);
});

test('a missing answer gets a safe stand-in when the clock runs out, and the voting still opens', () => {
  const g = start({ n: 4 });
  const first = g.view('p1').mine[0];
  g.do('write', { match: first.id, text: 'Real one' }, 'p1');
  g.advance(200_000);
  assert.equal(g.state.phase, 'vote');
  const seen = [];
  for (let guard = 0; guard < 20 && g.state.phase !== 'standings'; guard++) {
    if (g.state.phase === 'vote') {
      for (const o of g.tv().options) seen.push(o.text);
      g.advance(100_000);
    } else g.do('advance', null, 'p1', true);
  }
  const standIns = new Set(content.standIns);
  assert.ok(seen.some((t) => standIns.has(t)), 'a stand-in answer was shown');
  assert.ok(seen.includes('Real one'));
});

test('a stand-in earns its author nothing', () => {
  const g = start({ n: 3, variant: 'standard' });
  const mine = g.view('p1').mine;
  // p1 answers one prompt and skips the other.
  g.do('write', { match: mine[0].id, text: 'Good one' }, 'p1');
  for (const id of ['p2', 'p3']) for (const s of g.view(id).mine) g.do('write', { match: s.id, text: `from ${id}` }, id);
  g.do('forceVote', null, 'p1', true);
  assert.equal(g.state.phase, 'vote');
  const duelOf = (matchId) => g.state.matches.find((m) => m.id === matchId);
  const skipped = duelOf(mine[1].id);
  assert.ok(skipped.answers.p1.standIn);
  // Whoever the vote lands on, p1 only scores for the real answer.
  for (let guard = 0; guard < 12 && g.state.phase !== 'standings'; guard++) {
    if (g.state.phase === 'vote') {
      const cur = g.state.matches[g.state.cur];
      const standInOpt = g.tv().options.find((o) => g.state.voteOptions.find((x) => x.id === o.id).standIn);
      const pick = standInOpt || g.tv().options[0];
      g.voteAll((opts) => opts.find((x) => x.id === pick.id));
      if (cur.id === skipped.id) assert.equal(g.tv().result.points.p1 || 0, 0);
    } else g.do('advance', null, 'p1', true);
  }
});

test('the profanity filter setting is honoured: off lets swearing through, on refuses it, slurs never pass', () => {
  const swear = 'that is complete bullshit';
  const off = start({ n: 3, options: { filter: false } });
  const slotOff = off.view('p1').mine[0];
  assert.ok(!off.try('write', { match: slotOff.id, text: swear }, 'p1').error);
  const on = start({ n: 3, options: { filter: true } });
  const slotOn = on.view('p1').mine[0];
  const r = on.try('write', { match: slotOn.id, text: swear }, 'p1');
  assert.ok(r.error && /clean|filter/i.test(r.error), r.error);
  assert.ok(!on.try('write', { match: slotOn.id, text: 'a perfectly polite answer' }, 'p1').error);
  const hard = engine.HARD_BLOCKED[0];
  assert.ok(off.try('write', { match: off.view('p2').mine[0].id, text: `you ${hard}` }, 'p2').error, 'hard-blocked words never pass');
});

test('with the filter on, spicy prompts are never dealt', () => {
  const spicyIds = new Set(content.prompts.filter((p) => p.spicy).map((p) => p.id));
  assert.ok(spicyIds.size > 0, 'the built-in deck has some spicy prompts');
  for (let seed = 1; seed <= 6; seed++) {
    const g = start({ n: 8, options: { filter: true, rounds: 3 }, seed });
    for (const m of g.state.matches) assert.ok(!spicyIds.has(m.prompt.id), m.prompt.id);
  }
});

test('the final round: one prompt for everyone, votes spread over all answers, never your own', () => {
  const g = start({ n: 4, options: { rounds: 1 } });
  // Round 1 quickly.
  g.writeAll();
  for (let guard = 0; guard < 30 && g.state.phase !== 'standings'; guard++) {
    if (g.state.phase === 'vote') g.voteAll();
    else g.do('advance', null, 'p1', true);
  }
  g.do('advance', null, 'p1', true);
  assert.equal(g.state.phase, 'write');
  for (const id of ids(g)) assert.equal(g.view(id).mine.length, 1, 'one shared prompt');
  assert.equal(new Set(ids(g).map((id) => g.view(id).mine[0].id)).size, 1);
  assert.equal(new Set(ids(g).map((id) => g.state.matches[0].prompt.text)).size, 1);
  g.writeAll('final');
  assert.equal(g.state.phase, 'vote');
  const tv = g.tv();
  assert.equal(tv.options.length, 4);
  const v1 = g.view('p1');
  assert.equal(v1.canVote, true);
  assert.equal(v1.maxPicks, 3);
  const own = v1.options.find((o) => o.mine);
  assert.ok(own);
  assert.ok(g.try('pick', own.id, 'p1').error, 'cannot pick your own answer');
  const others = v1.options.filter((o) => !o.mine);
  for (const o of others) g.do('pick', o.id, 'p1');
  assert.equal(g.view('p1').myPicks.length, 3);
  // Tapping a picked one drops it, and again picks it back.
  g.do('pick', others[0].id, 'p1');
  assert.equal(g.view('p1').myPicks.length, 2);
  g.do('pick', others[0].id, 'p1');
  assert.ok(g.try('lock', null, 'p2').error, 'locking with no picks is refused');
  g.do('lock', null, 'p1');
  assert.equal(g.view('p1').locked, true);
  assert.ok(g.try('pick', others[0].id, 'p1').error, 'locked votes cannot change');
  for (const id of ['p2', 'p3', 'p4']) {
    const v = g.view(id);
    for (const o of v.options.filter((x) => !x.mine).slice(0, 2)) g.do('pick', o.id, id);
    g.do('lock', null, id);
  }
  assert.equal(g.state.phase, 'reveal');
  const r = g.tv().result;
  assert.equal(r.kind, 'all');
  const total = r.options.reduce((n, o) => n + o.votes, 0);
  assert.equal(total, 3 + 2 * 3);
  const top = Math.max(...r.options.map((o) => o.votes));
  assert.deepEqual(r.winners.sort(), r.options.filter((o) => o.votes === top).map((o) => o.authorId).sort());
  // The final is worth more per vote than any duel round.
  const sample = r.options.find((o) => o.votes > 0);
  assert.equal(r.points[sample.authorId], sample.votes * 100 * 2 * 2);
});

test('the game ends after the final reveal with a board, and play again deals round one', () => {
  const g = start({ n: 3, options: { rounds: 1 } });
  for (let guard = 0; guard < 80 && g.state.phase !== 'over'; guard++) {
    if (g.state.phase === 'write') g.writeAll();
    else if (g.state.phase === 'vote') {
      for (const id of ids(g)) {
        const v = g.view(id);
        if (!v.canVote || v.locked || v.myVote) continue;
        if (v.maxPicks > 1) { g.do('pick', v.options.find((o) => !o.mine).id, id); g.do('lock', null, id); } else g.do('vote', v.options[0].id, id);
      }
    } else g.do('advance', null, 'p1', true);
  }
  assert.equal(g.state.phase, 'over');
  assert.ok(g.state.$over && Array.isArray(g.state.$over.board));
  assert.equal(g.tv().ending.board.length, 3);
  assert.ok(g.try('playAgain', null, 'p2', false).error, 'only the host plays again');
  g.do('playAgain', null, 'p1', true);
  assert.equal(g.state.phase, 'write');
  assert.equal(g.state.round, 1);
  assert.deepEqual(g.state.scores, {});
});

test('a room auto-advances: reveal and standings carry their own clock', () => {
  const g = start({ n: 4, options: { rounds: 1 } });
  g.writeAll();
  g.voteAll();
  assert.equal(g.state.phase, 'reveal');
  g.advance(60_000);
  assert.notEqual(g.state.phase, 'reveal');
});

test('nobody votes: the vote clock reveals a duel with no votes and no points', () => {
  const g = start({ n: 4 });
  g.writeAll();
  g.advance(120_000);
  assert.equal(g.state.phase, 'reveal');
  assert.deepEqual(g.tv().result.winners, []);
  assert.deepEqual(g.tv().result.points, {});
});

test('drinking: the loser sips; a sweep costs them 2 and the winner gives 2', () => {
  const g = start({ n: 5, variant: 'drinking' });
  g.writeAll();
  const opts = g.tv().options;
  g.voteAll((o) => o.find((x) => x.id === opts[0].id));
  const r = g.tv().result;
  const loser = r.options.find((o) => o.id === opts[1].id).authorId;
  const winner = r.options.find((o) => o.id === opts[0].id).authorId;
  const drinks = r.drinks.filter(Boolean);
  assert.ok(drinks.some((d) => d.playerId === loser && d.unit === 'sip' && d.n === 2), JSON.stringify(drinks));
  assert.ok(drinks.some((d) => d.playerId === winner && d.unit === 'give' && d.n === 2), JSON.stringify(drinks));
});

test('standard keeps score but never drinks', () => {
  const g = start({ n: 5, variant: 'standard' });
  g.writeAll();
  g.voteAll();
  assert.deepEqual(g.tv().result.drinks, []);
});

test('deadly: a sweep sends the loser a shot', () => {
  const g = start({ n: 5, variant: 'deadly' });
  g.writeAll();
  const opts = g.tv().options;
  g.voteAll((o) => o.find((x) => x.id === opts[0].id));
  const r = g.tv().result;
  const loser = r.options.find((o) => o.id === opts[1].id).authorId;
  assert.ok(r.drinks.filter(Boolean).some((d) => d.playerId === loser && d.unit === 'shot'), JSON.stringify(r.drinks));
});

/* pass and play: write privately, then the group votes together on the shared screen */

test('pass and play: private writing turns, then the group tallies by hand', () => {
  const g = start({ n: 5, mode: 'pass' });
  assert.equal(g.state.timer, null, 'no clock on a phone being handed round');
  const turns = [];
  for (let guard = 0; guard < 20 && g.state.phase === 'write'; guard++) {
    const turn = rt.passTurnOf(engine, g.state, g.ctx());
    assert.ok(turn, 'a private turn while anyone still has to write');
    turns.push(turn);
    for (const s of g.view(turn).mine) g.do('write', { match: s.id, text: `pass ${turn} ${s.id}` }, turn, false);
  }
  assert.deepEqual([...new Set(turns)], ['p1', 'p2', 'p3', 'p4', 'p5'], 'each player is handed the phone once');
  assert.equal(g.state.phase, 'vote');
  assert.equal(rt.passTurnOf(engine, g.state, g.ctx()), null, 'voting is on the shared screen');
  const opts = g.tv().options;
  assert.ok(g.try('vote', opts[0].id, 'p3').error, 'phones do not vote on one-phone play');
  g.do('tally', opts[0].id, null, true);
  g.do('tally', opts[0].id, null, true);
  g.do('tally', opts[1].id, null, true);
  g.do('untally', opts[1].id, null, true);
  assert.ok(g.try('tally', opts[1].id, null, true).error === undefined);
  assert.ok(g.try('tally', opts[1].id, null, true).error, 'cannot tally more votes than there are voters');
  g.do('reveal', null, null, true);
  assert.equal(g.state.phase, 'reveal');
  const r = g.tv().result;
  assert.equal(r.options.find((o) => o.id === opts[0].id).votes, 2);
});

/* leavers and late joiners */

test('a leaver mid-write or mid-vote never stalls the game', () => {
  const g = start({ n: 4 });
  g.do('write', { match: g.view('p1').mine[0].id, text: 'first' }, 'p1');
  g.state = rt.removePlayerFrom(engine, g.state, 'p3', g.ctx());
  g.writeAll();
  assert.equal(g.state.phase, 'vote');
  const duel = g.state.matches[g.state.cur];
  const voter = ids(g).filter((id) => id !== 'p3').find((id) => !duel.authors.includes(id));
  if (voter) g.state = rt.removePlayerFrom(engine, g.state, voter, g.ctx());
  for (let guard = 0; guard < 40 && g.state.phase !== 'standings'; guard++) {
    if (g.state.phase === 'vote') g.voteAll();
    g.advance(200_000);
  }
  assert.ok(['standings', 'write', 'over'].includes(g.state.phase), g.state.phase);
});

test('a late joiner watches this round and is dealt in at the next', () => {
  const g = start({ n: 3, options: { rounds: 2 } });
  const late = { id: 'late', name: 'Late', color: '#fff' };
  g.state = rt.addPlayerTo(engine, g.state, late, { ...g.ctx(), players: [...g.players, late] });
  const v = g.view('late');
  assert.equal(v.me, null);
  assert.ok(!g.state.players.some((p) => p.id === 'late'));
});
