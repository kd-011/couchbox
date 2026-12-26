// Reflex rules, driven through the runtime the way a room does. The phones
// measure their own reaction time and report it; the engine decides what a
// believable report looks like and who won.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import * as rt from '../_kit/runtime.js';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const g = await loadGame(GAMES_DIR, 'reflex');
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

const NAMES = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal'];

// types: [] means "every duel type"; tests pin one so the duel is predictable.
function game({ n = 4, variant = 'standard', mode = 'room', options = {}, seed = 5 } = {}) {
  const players = NAMES.slice(0, n).map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const clock = { now: 1_700_000_000_000 };
  const rng = seeded(seed);
  const ctx = () => ({ players, content: g.content, rng, now: clock.now });
  const opts = { types: ['tap'], ...options };
  const created = rt.createGame(engine, { players, variant, mode, options: opts, content: g.content, rng, now: clock.now });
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
  h.tick = () => {
    const d = rt.deadlineOf(engine, h.state);
    assert.ok(d, `a deadline is running in ${h.state.phase}`);
    h.clock.now = Math.max(h.clock.now, d.at);
    h.state = rt.runDeadlines(engine, h.state, ctx());
  };
  // Walk the clock to the signal: skip backing, then let the cues run.
  h.toGo = () => {
    for (let i = 0; i < 20 && h.state.phase !== 'go'; i++) {
      if (h.state.phase === 'back') h.ok('start', null, 'p0', true);
      else h.tick();
    }
    assert.equal(h.state.phase, 'go');
    return h.state.duel;
  };
  h.toPhase = (phase) => {
    for (let i = 0; i < 20 && h.state.phase !== phase; i++) {
      if (h.state.phase === 'back') h.ok('start', null, 'p0', true);
      else h.tick();
    }
    assert.equal(h.state.phase, phase);
    return h.state.duel;
  };
  // A phone reports `ms` after the signal: the clock is `ms` + a little latency later.
  h.report = (id, payload, latency = 30) => {
    h.clock.now = Math.max(h.clock.now, h.state.duel.goAt + (payload.ms || 0) + latency);
    return h.act('tap', payload, id);
  };
  return h;
}

// Play one duel to its result with `winner` the faster of the two (plain tap duels).
function duel(h, winner, { slow = 420, fast = 240 } = {}) {
  const d = h.toGo();
  const loser = winner === d.a ? d.b : d.a;
  h.clock.now = d.goAt + slow + 60;
  h.ok('tap', { ms: fast }, winner);
  h.ok('tap', { ms: slow }, loser);
  assert.equal(h.state.phase, 'result');
  return d;
}

test('a room with a spare player opens on backing; two players, or one phone, go straight to the count-in', () => {
  assert.equal(game({ n: 4 }).state.phase, 'back');
  assert.equal(game({ n: 2 }).state.phase, 'ready');
  assert.equal(game({ n: 4, mode: 'pass' }).state.phase, 'ready');
});

test('plain tap: the lower reported time wins, scores 2, and both times reach the result to the millisecond', () => {
  const h = game({ n: 2 });
  const d = h.toGo();
  h.clock.now = d.goAt + 330;
  h.ok('tap', { ms: 312 }, d.a);
  h.ok('tap', { ms: 287 }, d.b);
  assert.equal(h.state.phase, 'result');
  const r = h.tv().result;
  assert.equal(r.winner, d.b);
  assert.equal(r.rows.find((x) => x.id === d.a).ms, 312);
  assert.equal(r.rows.find((x) => x.id === d.b).ms, 287);
  assert.equal(h.state.scores[d.b], 2);
  assert.ok(!h.state.scores[d.a]);
});

test('network lag cannot decide a duel: the faster reaction wins even if it arrives last', () => {
  const h = game({ n: 2 });
  const d = h.toGo();
  h.clock.now = d.goAt + 500;
  h.ok('tap', { ms: 400 }, d.a);
  h.clock.now = d.goAt + 900; // b's report is 400ms late on the wire
  h.ok('tap', { ms: 210 }, d.b);
  assert.equal(h.tv().result.winner, d.b);
});

test('one report, then a silent opponent: the reporter wins when the window closes, the other did not tap', () => {
  const h = game({ n: 2 });
  const d = h.toGo();
  h.report(d.a, { ms: 300 });
  assert.equal(h.state.phase, 'go', 'a short window stays open for a slower report');
  h.tick();
  assert.equal(h.state.phase, 'result');
  const r = h.tv().result;
  assert.equal(r.winner, d.a);
  assert.equal(r.rows.find((x) => x.id === d.b).status, 'dnf');
});

test('a tap that arrives inside the window still counts', () => {
  const h = game({ n: 2 });
  const d = h.toGo();
  h.report(d.a, { ms: 300 });
  h.report(d.b, { ms: 260 }, 200);
  assert.equal(h.tv().result.winner, d.b);
});

test('nobody taps: the signal window closes and the duel is a redo, with no points', () => {
  const h = game({ n: 2 });
  h.toGo();
  h.tick();
  assert.equal(h.state.phase, 'result');
  assert.equal(h.tv().result.kind, 'redo');
  assert.deepEqual(h.state.scores, {});
});

test('an early tap is a foul: it ends the duel at once and the other player wins', () => {
  const h = game({ n: 2 });
  const d = h.toPhase('wait');
  h.ok('tap', { foul: true, why: 'early' }, d.a);
  assert.equal(h.state.phase, 'result');
  const r = h.tv().result;
  assert.equal(r.winner, d.b);
  const row = r.rows.find((x) => x.id === d.a);
  assert.equal(row.status, 'foul');
  assert.equal(row.why, 'early');
});

test('a foul that reaches the server after the signal still counts, and the other player can still win', () => {
  const h = game({ n: 2 });
  const d = h.toGo();
  h.ok('tap', { foul: true, why: 'early' }, d.a);
  assert.equal(h.state.phase, 'go');
  h.report(d.b, { ms: 280 });
  assert.equal(h.tv().result.winner, d.b);
});

test('a foul by both is a redo', () => {
  const h = game({ n: 2 });
  const d = h.toGo();
  h.ok('tap', { foul: true, why: 'early' }, d.a);
  h.ok('tap', { foul: true, why: 'early' }, d.b);
  assert.equal(h.tv().result.kind, 'redo');
});

test('a foul is worse than not reacting in time: the slow player beats the fouler', () => {
  const h = game({ n: 2 });
  const d = h.toGo();
  h.ok('tap', { foul: true, why: 'early' }, d.a);
  h.tick();
  assert.equal(h.tv().result.winner, d.b);
});

test('a reaction faster than a person can manage is a foul, not a win', () => {
  const h = game({ n: 2 });
  const d = h.toGo();
  h.clock.now = d.goAt + 600;
  h.ok('tap', { ms: 40 }, d.a);
  h.ok('tap', { ms: 380 }, d.b);
  const r = h.tv().result;
  assert.equal(r.winner, d.b);
  assert.equal(r.rows.find((x) => x.id === d.a).status, 'foul');
});

test('a time longer than the signal has been on is impossible and rejected', () => {
  const h = game({ n: 2 });
  const d = h.toGo();
  h.clock.now = d.goAt + 300;
  const r = h.act('tap', { ms: 5000 }, d.a);
  assert.ok(r.error, 'a phone cannot have reacted for longer than the signal has been up');
  assert.equal(h.state.phase, 'go');
});

test('reports that are not a sane time are rejected', () => {
  const h = game({ n: 2 });
  const d = h.toGo();
  h.clock.now = d.goAt + 900;
  for (const bad of [{ ms: -5 }, { ms: NaN }, { ms: '300' }, { ms: Infinity }, { ms: 1e9 }, {}, null, 'tap', { ms: 300.5, pick: {} }]) {
    const r = h.act('tap', bad, d.a);
    if (bad && typeof bad === 'object' && bad.ms === 300.5) continue; // fractions are rounded, not refused
    assert.ok(r.error, `${JSON.stringify(bad)} should be rejected`);
  }
  assert.equal(h.state.phase, 'go');
});

test('only the two in the duel can tap, each once', () => {
  const h = game({ n: 4 });
  const d = h.toGo();
  const bystander = h.players.map((p) => p.id).find((id) => id !== d.a && id !== d.b);
  h.clock.now = d.goAt + 900;
  assert.ok(h.act('tap', { ms: 300 }, bystander).error);
  h.ok('tap', { ms: 300 }, d.a);
  const again = h.act('tap', { ms: 150 }, d.a);
  assert.ok(!again.error || h.state.duel.rep[d.a].ms === 300, 'a second report cannot replace the first');
  assert.equal(h.state.duel.rep[d.a].ms, 300);
});

test('a stale tap after the result is ignored, not an error', () => {
  const h = game({ n: 2 });
  const d = duel(h, 'p0');
  const r = h.act('tap', { ms: 200 }, d.a);
  assert.ok(!r.error);
});

test('pass and play: the shared screen reports for either side with `as`; a room phone cannot speak for the other', () => {
  const h = game({ n: 3, mode: 'pass' });
  const d = h.toGo();
  h.clock.now = d.goAt + 900;
  assert.ok(!h.act('tap', { ms: 310, as: d.a }, null, true).error);
  assert.ok(h.act('tap', { ms: 310, as: 'p9' }, null, true).error, 'not in the duel');
  assert.ok(h.act('tap', { ms: 310, as: d.b }, null, false).error, 'only the shared screen may name a side');
  assert.ok(!h.act('tap', { ms: 280, as: d.b }, null, true).error);
  assert.equal(h.tv().result.winner, d.b);

  const r = game({ n: 3 });
  const rd = r.toGo();
  const other = r.players.map((p) => p.id).find((id) => id !== rd.a && id !== rd.b);
  r.clock.now = rd.goAt + 900;
  assert.ok(r.act('tap', { ms: 300, as: rd.b }, other).error, 'a bystander cannot tap for a duelist');
  r.ok('tap', { ms: 300, as: rd.b }, rd.a);
  assert.ok(r.state.duel.rep[rd.a], 'the report is credited to the sender, not to `as`');
  assert.ok(!r.state.duel.rep[rd.b]);
});

test('the plan never reaches a view: no delay, cue list, signal time or deadline', () => {
  const h = game({ n: 4, options: { types: ['decoy'] } });
  const seen = new Set();
  for (let i = 0; i < 24 && !h.state.$over; i++) {
    seen.add(h.state.phase);
    for (const id of [...h.players.map((p) => p.id), 'late']) {
      const json = JSON.stringify(h.view(id));
      for (const key of ['cues', 'goAt', '"due"', 'oddAt', 'deck']) assert.ok(!json.includes(key), `${key} leaked into ${id}'s ${h.state.phase} view`);
    }
    const tvJson = JSON.stringify(h.tv());
    for (const key of ['cues', 'goAt', '"due"', 'oddAt']) assert.ok(!tvJson.includes(key), `${key} leaked into the TV ${h.state.phase} view`);
    if (h.state.phase === 'back') h.ok('start', null, 'p0', true);
    else if (h.state.phase === 'result') h.tick();
    else h.tick();
  }
  for (const p of ['back', 'ready', 'wait', 'decoy', 'go', 'result']) assert.ok(seen.has(p), `never reached ${p}`);
});

test('tap the odd one out: the layout reaches only the two duelists, only at the signal', () => {
  const h = game({ n: 4, options: { types: ['odd'] } });
  const d = h.toPhase('wait');
  const bystanders = h.players.map((p) => p.id).filter((id) => id !== d.a && id !== d.b);
  assert.ok(!('cells' in h.view(d.a)) || !h.view(d.a).cells, 'no grid before the signal');
  h.tick();
  assert.equal(h.state.phase, 'go');
  assert.ok(Array.isArray(h.view(d.a).cells) && h.view(d.a).cells.length >= 9, 'duelists get the grid');
  assert.ok(Array.isArray(h.view(d.b).cells));
  for (const id of bystanders) assert.ok(!h.view(id).cells, 'bystanders never get the grid');
  assert.ok(!h.tv().cells, 'the room TV never gets the grid');
  assert.ok(!('pick' in JSON.parse(JSON.stringify(h.view(d.a)))), 'the answer is not in the view');
  const answer = h.state.duel.oddAt;
  const cells = h.view(d.a).cells;
  assert.equal(cells.filter((c) => c === cells[answer]).length, 1, 'exactly one cell is different');
});

test('odd one out: the wrong cell is a foul, the right one wins', () => {
  const h = game({ n: 2, options: { types: ['odd'] } });
  const d = h.toGo();
  const right = h.state.duel.oddAt;
  const wrong = (right + 1) % h.view(d.a).cells.length;
  h.clock.now = d.goAt + 2500;
  h.ok('tap', { ms: 700, pick: wrong }, d.a);
  h.ok('tap', { ms: 1400, pick: right }, d.b);
  const r = h.tv().result;
  assert.equal(r.winner, d.b);
  const row = r.rows.find((x) => x.id === d.a);
  assert.equal(row.status, 'foul');
  assert.equal(row.why, 'wrong');
});

test('odd one out: a pick outside the grid is rejected', () => {
  const h = game({ n: 2, options: { types: ['odd'] } });
  const d = h.toGo();
  h.clock.now = d.goAt + 2500;
  for (const pick of [-1, 99, 'x', 1.5, null]) assert.ok(h.act('tap', { ms: 900, pick }, d.a).error, `pick ${pick}`);
});

test('pass and play shows the shared screen the grid, since both players look at the same phone', () => {
  const h = game({ n: 3, mode: 'pass', options: { types: ['odd'] } });
  h.toGo();
  assert.ok(Array.isArray(h.tv().cells));
});

test('do not tap the decoy: a tap while the decoy is up is a foul', () => {
  const h = game({ n: 2, options: { types: ['decoy'] } });
  const d = h.toPhase('decoy');
  h.ok('tap', { foul: true, why: 'decoy' }, d.a);
  assert.equal(h.state.phase, 'result');
  const r = h.tv().result;
  assert.equal(r.winner, d.b);
  assert.equal(r.rows.find((x) => x.id === d.a).why, 'decoy');
});

test('decoys come and go before the signal, and the signal is still a plain tap', () => {
  const h = game({ n: 2, options: { types: ['decoy'] } });
  const phases = [];
  for (let i = 0; i < 20 && h.state.phase !== 'go'; i++) { phases.push(h.state.phase); h.tick(); }
  assert.ok(phases.includes('decoy'), `decoy never showed: ${phases}`);
  const d = h.state.duel;
  h.report(d.a, { ms: 250 });
  h.report(d.b, { ms: 350 });
  assert.equal(h.tv().result.winner, d.a);
});

test('tap when the count reaches the number: the closest tap wins, early or late', () => {
  const h = game({ n: 2, options: { types: ['count'] } });
  const d = h.toGo();
  const target = h.view(d.a).target;
  assert.ok(Number.isInteger(target.n) && target.n >= 3, 'the number to hit is public');
  const t = target.ms;
  h.clock.now = d.goAt + t + 2000;
  h.ok('tap', { ms: t + 40 }, d.a);
  h.ok('tap', { ms: t - 15 }, d.b);
  const r = h.tv().result;
  assert.equal(r.winner, d.b);
  assert.equal(r.rows.find((x) => x.id === d.b).score, 15);
  assert.equal(r.rows.find((x) => x.id === d.a).score, 40);
});

test('count and hold wait for both players: a quick first tap does not end the duel', () => {
  for (const type of ['count', 'hold']) {
    const h = game({ n: 2, options: { types: [type] } });
    const d = h.toGo();
    const t = h.view(d.a).target.ms;
    h.clock.now = d.goAt + t + 500;
    h.ok('tap', { ms: t }, d.a);
    assert.equal(h.state.phase, 'go', `${type} ended on the first tap`);
    h.tick();
    assert.equal(h.tv().result.winner, d.a);
  }
});

test('hold and release closest to the target time wins', () => {
  const h = game({ n: 2, options: { types: ['hold'] } });
  const d = h.toGo();
  const t = h.view(d.a).target.ms;
  assert.ok(t >= 2000 && t <= 8000);
  h.clock.now = d.goAt + t + 3000;
  h.ok('tap', { ms: t - 400 }, d.a);
  h.ok('tap', { ms: t + 120 }, d.b);
  assert.equal(h.tv().result.winner, d.b);
});

test('a hold cannot be longer than the signal has been up', () => {
  const h = game({ n: 2, options: { types: ['hold'] } });
  const d = h.toGo();
  h.clock.now = d.goAt + 1000;
  assert.ok(h.act('tap', { ms: 4000 }, d.a).error);
});

test('every duel type is on offer, and the Types option narrows it', () => {
  const opt = engine.meta.options.find((o) => o.key === 'types');
  assert.deepEqual(opt.choices.map((c) => c.value).sort(), ['count', 'decoy', 'hold', 'odd', 'tap']);
  const seen = new Set();
  const h = game({ n: 2, options: { types: ['tap', 'odd', 'decoy', 'count', 'hold'], format: 'hill', duels: 30 } });
  for (let i = 0; i < 30 && !h.state.$over; i++) {
    seen.add(h.state.duel.type);
    h.toGo();
    h.tick();
    h.tick();
    if (h.state.phase === 'result' && !h.state.$over) h.tick();
  }
  assert.equal(seen.size, 5, `only saw ${[...seen]}`);
});

test('a redo plays the match on with a new duel; a third dead heat is settled by a coin toss', () => {
  const h = game({ n: 2 });
  for (let i = 0; i < 2; i++) {
    h.toGo();
    h.tick();
    assert.equal(h.tv().result.kind, 'redo');
    h.tick();
  }
  h.toGo();
  h.tick();
  const r = h.tv().result;
  assert.equal(r.kind, 'coin');
  assert.ok(r.winner);
  assert.equal(h.state.scores[r.winner], 2);
});

test('the result moves on by itself, or when the host says next', () => {
  const h = game({ n: 2, options: { bestOf: 5 } });
  duel(h, 'p0');
  assert.deepEqual(h.host().map((a) => a.type), ['next']);
  const before = h.state.duel.no;
  h.ok('next', null, 'p0', true);
  assert.notEqual(h.state.phase, 'result');
  assert.ok(h.state.duel.no > before);
  duel(h, 'p0');
  assert.ok(h.act('next', null, 'p1', false).error, 'only the host');
  h.tick();
  assert.notEqual(h.state.phase, 'result');
});

test('bracket, four players: three matches, a final of at least best of three, a champion who tops the board', () => {
  const h = game({ n: 4, options: { format: 'bracket', bestOf: 1 }, seed: 11 });
  const finals = [];
  let matches = 0;
  for (let i = 0; i < 60 && !h.state.$over; i++) {
    h.toGo();
    const d = h.state.duel;
    const need = h.tv().match.need;
    if (h.tv().match.final) finals.push(need);
    h.clock.now = d.goAt + 500;
    h.ok('tap', { ms: 230 }, d.a);
    h.ok('tap', { ms: 400 }, d.b);
    const r = h.tv().result;
    if (r.matchDone) matches++;
    if (!h.state.$over) h.tick();
  }
  assert.ok(h.state.$over, 'the bracket ended');
  assert.equal(matches, 3);
  assert.ok(finals.length >= 2 && finals.every((n) => n === 2), 'the final is best of three');
  const board = h.state.$over.board;
  assert.equal(board[0].id, h.tv().result.champion, 'the champion tops the standings');
  assert.deepEqual(h.host().map((a) => a.type), ['again']);
});

test('bracket, three players: the odd one out gets a bye, then everyone plays on', () => {
  const h = game({ n: 3, options: { format: 'bracket', bestOf: 1 }, seed: 3 });
  const first = h.tv();
  assert.equal(first.bracket.rounds[0].byes.length, 1);
  let matches = 0;
  for (let i = 0; i < 60 && !h.state.$over; i++) {
    h.toGo();
    const d = h.state.duel;
    h.clock.now = d.goAt + 500;
    h.ok('tap', { ms: 230 }, d.a);
    h.ok('tap', { ms: 400 }, d.b);
    if (h.tv().result.matchDone) matches++;
    if (!h.state.$over) h.tick();
  }
  assert.equal(matches, 2);
  assert.ok(h.state.$over);
});

test('match length: best of three needs two duel wins, and the match score shows', () => {
  const h = game({ n: 4, options: { format: 'bracket', bestOf: 3 } });
  h.toGo();
  const m = h.tv().match;
  assert.equal(m.need, 2);
  const d = duel(h, h.state.duel.a);
  assert.equal(h.tv().result.matchDone, false);
  assert.deepEqual(h.tv().match.wins, [1, 0]);
  h.tick();
  assert.equal(h.state.duel.a, d.a, 'the same two meet again');
  duel(h, d.a);
  assert.equal(h.tv().result.matchDone, true);
});

test('king of the hill: a challenger who wins takes the crown, a king who wins stays, and it ends after the set number of duels', () => {
  const h = game({ n: 3, options: { format: 'hill', duels: 6 }, seed: 2 });
  const king0 = h.tv().king;
  assert.ok(king0);
  const d1 = h.toGo();
  assert.equal(d1.a === king0 || d1.b === king0, true, 'the king is in every duel');
  const challenger = d1.a === king0 ? d1.b : d1.a;
  duel(h, challenger);
  assert.equal(h.tv().result.crowned, challenger);
  assert.equal(h.tv().king, challenger);
  h.tick();
  const d2 = h.toGo();
  assert.ok(d2.a === challenger || d2.b === challenger);
  duel(h, challenger);
  assert.equal(h.tv().king, challenger, 'a king who wins stays');
  assert.equal(h.tv().streak, 2);
  for (let i = 0; i < 10 && !h.state.$over; i++) {
    h.tick();
    duel(h, h.state.duel.a === h.tv().king ? h.state.duel.a : h.state.duel.b);
  }
  assert.ok(h.state.$over, 'six duels and the set is over');
  assert.deepEqual(h.host().map((a) => a.type), ['again']);
});

test('king of the hill: dethroning a king earns a bonus point', () => {
  const h = game({ n: 3, options: { format: 'hill', duels: 8 } });
  const king = h.tv().king;
  const d = h.toGo();
  const challenger = d.a === king ? d.b : d.a;
  duel(h, challenger);
  assert.equal(h.state.scores[challenger], 3, 'a duel win is 2, the crown is 1 more');
});

test('backing: only the others can back, each can change their mind, and a full set of backers starts the duel', () => {
  const h = game({ n: 4 });
  const d = h.state.duel;
  const others = h.players.map((p) => p.id).filter((id) => id !== d.a && id !== d.b);
  assert.equal(others.length, 2);
  assert.ok(h.act('back', d.b, d.a).error, 'a duelist cannot back');
  assert.ok(h.act('back', others[1], others[0]).error, 'back one of the two duelists');
  assert.ok(h.act('back', 'zz', others[0]).error);
  h.ok('back', d.a, others[0]);
  h.ok('back', d.b, others[0]);
  assert.equal(h.state.phase, 'back');
  assert.deepEqual(h.tv().backed, [others[0]], 'the table sees who has backed, not whom');
  assert.ok(!JSON.stringify(h.tv()).includes('"backs"'), 'whom they backed stays hidden until the result');
  h.ok('back', d.a, others[1]);
  assert.equal(h.state.phase, 'ready');
  assert.ok(h.act('back', d.a, others[1]).error, 'too late to back');
});

test('backing closes by itself, and the host can start the duel early', () => {
  const h = game({ n: 4 });
  h.tick();
  assert.equal(h.state.phase, 'ready');
  const g2 = game({ n: 4 });
  assert.ok(g2.act('start', null, 'p1', false).error);
  g2.ok('start', null, 'p0', true);
  assert.equal(g2.state.phase, 'ready');
});

test('Standard: winner 2, each backer of the winner 1, no drinks', () => {
  const h = game({ n: 4 });
  const d = h.state.duel;
  const [x, y] = h.players.map((p) => p.id).filter((id) => id !== d.a && id !== d.b);
  h.ok('back', d.a, x);
  h.ok('back', d.b, y);
  duel(h, d.a);
  assert.equal(h.state.scores[d.a], 2);
  assert.equal(h.state.scores[x], 1);
  assert.ok(!h.state.scores[y]);
  assert.deepEqual(h.tv().result.drinks, []);
  assert.deepEqual(h.tv().result.backers, { [d.a]: [x], [d.b]: [y] });
});

test('Drinking: the loser sips 2, a fouler sips 3, backers of the loser sip 1', () => {
  const h = game({ n: 4, variant: 'drinking' });
  const d = h.state.duel;
  const [x, y] = h.players.map((p) => p.id).filter((id) => id !== d.a && id !== d.b);
  h.ok('back', d.a, x);
  h.ok('back', d.b, y);
  duel(h, d.a);
  const t = h.state.$drink.tally;
  assert.equal(t[d.b].sips, 2);
  assert.equal(t[y].sips, 1);
  assert.ok(!t[x] || !t[x].sips);

  const f = game({ n: 2, variant: 'drinking' });
  const fd = f.toPhase('wait');
  f.ok('tap', { foul: true, why: 'early' }, fd.a);
  assert.equal(f.state.$drink.tally[fd.a].sips, 3);
});

test('Deadly: losing the final of a bracket is a shot, and the earlier rounds and drawn-out duels are only sips', () => {
  const h = game({ n: 2, variant: 'deadly', options: { format: 'bracket', bestOf: 1 } });
  assert.equal(h.tv().match.final, true);
  const d1 = duel(h, h.state.duel.a);
  assert.equal(h.tv().result.matchDone, false);
  assert.ok(!(h.state.$drink.tally[d1.b] || {}).shots, 'no shot until the final duel is lost');
  h.tick();
  const d2 = h.toGo();
  const winner = d1.a;
  const loser = winner === d2.a ? d2.b : d2.a;
  h.clock.now = d2.goAt + 500;
  h.ok('tap', { ms: 230 }, winner);
  h.ok('tap', { ms: 400 }, loser);
  assert.equal(h.tv().result.matchDone, true);
  assert.ok(h.state.$drink.tally[loser].shots >= 1, 'the final loser takes a shot');
  assert.equal(h.tv().stakes, false, 'stakes only show while a duel can still be lost');
});

test('Deadly: the final is telegraphed before it is played', () => {
  const h = game({ n: 2, variant: 'deadly' });
  assert.equal(h.tv().stakes, true);
  const early = game({ n: 4, variant: 'deadly', options: { format: 'bracket', bestOf: 1 } });
  assert.equal(early.tv().stakes, false, 'a first-round match is not the final');
});

test('the audience can back too, and never changes who wins', () => {
  const players = NAMES.slice(0, 4).map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const rng = seeded(4);
  const now = 1_700_000_000_000;
  const aud = [{ id: 'a1', name: 'Watcher', color: '#fff' }];
  const created = rt.createGame(engine, { players, variant: 'standard', mode: 'room', options: { types: ['tap'] }, content: g.content, rng, now, audience: aud });
  let state = created.state;
  const ctx = { players: [...players, ...aud], content: g.content, rng, now };
  const d = state.duel;
  const r = rt.applyAction(engine, state, { type: 'back', payload: d.a, from: 'a1', host: false }, ctx);
  assert.ok(!r.error, r.error);
  assert.deepEqual(rt.tvViewOf(engine, r.state, ctx).backed, ['a1']);
});

test('a leaver mid-duel hands the match to the other player, and the game is never stuck', () => {
  const h = game({ n: 4, options: { format: 'bracket', bestOf: 1 } });
  const d = h.toGo();
  h.state = rt.removePlayerFrom(engine, h.state, d.a, h.ctx());
  assert.equal(h.state.phase, 'result');
  assert.equal(h.tv().result.winner, d.b);
  assert.equal(h.tv().result.kind, 'walkover');
  assert.equal(h.tv().result.matchDone, true);
  assert.deepEqual(h.state.scores, {}, 'a walkover is not points');
  for (let i = 0; i < 80 && !h.state.$over; i++) {
    if (h.state.phase === 'result') h.tick();
    else { const dd = h.toGo(); h.clock.now = dd.goAt + 500; h.ok('tap', { ms: 250 }, dd.a); h.ok('tap', { ms: 380 }, dd.b); }
  }
  assert.ok(h.state.$over, 'the rest of the bracket still finishes');
});

test('a backer who leaves cannot hold up backing', () => {
  const h = game({ n: 4 });
  const d = h.state.duel;
  const [x, y] = h.players.map((p) => p.id).filter((id) => id !== d.a && id !== d.b);
  h.ok('back', d.a, x);
  h.state = rt.removePlayerFrom(engine, h.state, y, h.ctx());
  assert.equal(h.state.phase, 'ready');
});

test('the table shrinking below two ends the game', () => {
  const h = game({ n: 2 });
  h.toGo();
  h.state = rt.removePlayerFrom(engine, h.state, 'p0', h.ctx());
  assert.ok(h.state.$over);
  assert.ok(h.host().length >= 1 || h.state.phase === 'result');
});

test('a late joiner can back from the crowd, and in king of the hill joins the queue', () => {
  const h = game({ n: 3, options: { format: 'hill', duels: 8 } });
  h.state = rt.addPlayerTo(engine, h.state, { id: 'late', name: 'Late', color: '#fff' }, { ...h.ctx(), players: [...h.players, { id: 'late', name: 'Late', color: '#fff' }] });
  assert.ok(h.state.players.some((p) => p.id === 'late'));
  assert.ok(h.state.queue.includes('late'));
  const v = h.view('late');
  assert.equal(v.phase, h.state.phase);
});

test('play again starts a fresh set with the same table', () => {
  const h = game({ n: 2, options: { format: 'bracket', bestOf: 1 } });
  for (let i = 0; i < 12 && !h.state.$over; i++) { duel(h, h.state.duel.a); if (!h.state.$over) h.tick(); }
  assert.ok(h.state.$over);
  h.ok('again', null, 'p0', true);
  assert.ok(!h.state.$over);
  assert.notEqual(h.state.phase, 'result');
  assert.deepEqual(h.state.scores, {});
});

function botGame(mode, options, seed) {
  const h = game({ n: 4, mode, options: { types: ['tap', 'odd', 'decoy', 'count', 'hold'], ...options }, seed });
  const rng = seeded(seed + 100);
  let steps = 0;
  while (!h.state.$over && steps++ < 900) {
    const moves = [];
    const seats = mode === 'pass' ? [null] : [null, ...h.players.map((p) => p.id)];
    for (const who of seats) {
      const a = engine.bot(h.state, who, { ...h.ctx(), rng });
      if (a) moves.push({ who, a });
    }
    const d = rt.deadlineOf(engine, h.state);
    if (!moves.length || (d && rng() < 0.2)) { h.tick(); continue; }
    const { who, a } = moves[Math.floor(rng() * moves.length)];
    const r = h.act(a.type, a.payload ?? null, who === null ? (mode === 'room' ? 'p0' : null) : who, who === null || who === 'p0');
    assert.ok(!r.error, `bot move ${JSON.stringify(a)} by ${who} in ${h.state.phase}: ${r.error}`);
    h.clock.now += 200;
  }
  return h;
}

test('bots play a whole bracket and a whole set of king of the hill, in a room and on one phone', () => {
  for (const mode of ['room', 'pass']) {
    for (const [i, options] of [{ format: 'bracket', bestOf: 1 }, { format: 'bracket', bestOf: 3 }, { format: 'hill', duels: 8 }].entries()) {
      const h = botGame(mode, options, 20 + i);
      assert.ok(h.state.$over, `${mode} ${JSON.stringify(options)} did not finish`);
    }
  }
});
