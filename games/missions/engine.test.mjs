// Missions rules, from the brief's done criteria: roles in secret, a rotating
// leader, an all-at-once vote, a string of rejections that costs, a secret
// pass or fail from the team, three missions to win, optional extra roles and
// team sizes that scale with the table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from './engine.js';
import { createGame, applyAction, playerViewOf, tvViewOf, passTurnOf, hostActionsOf } from '../_kit/runtime.js';

const NAMES = ['Ana', 'Ben', 'Cy', 'Dee', 'Eve', 'Fin', 'Gus', 'Hal', 'Ivy', 'Jo'];
const players = (n) => NAMES.slice(0, n).map((name, i) => ({ id: `p${i + 1}`, name, color: '#ff6b6b' }));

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

function game(n = 5, { variant = 'standard', mode = 'room', options = {}, seed = 7 } = {}) {
  const ps = players(n);
  const rng = seeded(seed);
  const r = createGame(engine, { players: ps, variant, mode, options, content: {}, rng, now: 1_000 });
  assert.ok(r.state, r.error);
  return { state: r.state, ps, ctx: { players: ps, content: {}, rng, now: 1_000 } };
}

function move(g, type, payload, from, host = false) {
  const r = applyAction(engine, g.state, { type, payload, from, host }, g.ctx);
  assert.ok(r.state, `${type} by ${from}: ${r.error}`);
  g.state = r.state;
  return r.state;
}
function reject(g, type, payload, from, host = false) {
  const r = applyAction(engine, g.state, { type, payload, from, host }, g.ctx);
  assert.ok(r.error, `${type} by ${from} should have been refused`);
  return r.error;
}

const saboteurs = (s) => s.players.map((p) => p.id).filter((id) => s.roles[id] === 'saboteur' || s.roles[id] === 'hunter');
const crew = (s) => s.players.map((p) => p.id).filter((id) => !saboteurs(s).includes(id));

// Everyone has seen their role; the leader picks `team` and sends it.
function toTeam(g) {
  if (g.state.phase === 'roles') for (const p of g.ps) move(g, 'seen', null, p.id);
  assert.equal(g.state.phase, 'team');
}
function propose(g, team) {
  const leader = g.state.leader;
  for (const id of team) move(g, 'pick', id, leader);
  move(g, 'propose', null, leader);
  assert.equal(g.state.phase, 'vote');
}
function voteAll(g, how) {
  for (const p of g.ps) if (g.state.phase === 'vote') move(g, 'vote', typeof how === 'function' ? how(p.id) : how, p.id);
}
const size = (g) => g.state.plan.teams[g.state.mission];
// A team of the right size, built from `prefer` first so tests can steer who is on it.
function teamOf(g, prefer = []) {
  const all = g.ps.map((p) => p.id);
  return [...prefer, ...all.filter((id) => !prefer.includes(id))].slice(0, size(g));
}
// Approve a team and have each member play as told ('success' unless they are in `fails`).
function runMission(g, team, fails = []) {
  propose(g, team);
  voteAll(g, 'approve');
  assert.equal(g.state.phase, 'voteResult');
  move(g, 'continue', null, null, true);
  assert.equal(g.state.phase, 'mission');
  for (const id of team) move(g, 'play', fails.includes(id) ? 'fail' : 'success', id);
  assert.equal(g.state.phase, 'missionResult');
}

test('plan: saboteurs, team sizes and fail thresholds scale with the table', () => {
  const expect = {
    5: { saboteurs: 2, teams: [2, 3, 2, 3, 3], fails: [1, 1, 1, 1, 1] },
    6: { saboteurs: 2, teams: [2, 3, 4, 3, 4], fails: [1, 1, 1, 1, 1] },
    7: { saboteurs: 3, teams: [2, 3, 3, 4, 4], fails: [1, 1, 1, 2, 1] },
    8: { saboteurs: 3, teams: [3, 4, 4, 5, 5], fails: [1, 1, 1, 2, 1] },
    9: { saboteurs: 3, teams: [3, 4, 4, 5, 5], fails: [1, 1, 1, 2, 1] },
    10: { saboteurs: 4, teams: [3, 4, 4, 5, 5], fails: [1, 1, 1, 2, 1] },
  };
  for (const [n, want] of Object.entries(expect)) assert.deepEqual(engine.plan(Number(n)), want, `${n} players`);
  assert.equal(engine.meta.minPlayers, 5);
  assert.equal(engine.meta.maxPlayers, 10);
});

test('plan: the saboteurs stay a minority and every team fits the table', () => {
  for (let n = 5; n <= 10; n++) {
    const p = engine.plan(n);
    assert.ok(p.saboteurs * 2 < n, `${n}: saboteurs must be a minority`);
    for (const t of p.teams) assert.ok(t >= 2 && t < n);
    p.fails.forEach((f, i) => assert.ok(f >= 1 && f <= p.teams[i], `${n}: mission ${i + 1} threshold`));
  }
});

test('the dealt game follows the plan for every table size', () => {
  for (let n = 5; n <= 10; n++) {
    const g = game(n, { seed: n });
    assert.deepEqual(g.state.plan, engine.plan(n));
    assert.equal(saboteurs(g.state).length, engine.plan(n).saboteurs);
    assert.equal(g.state.phase, 'roles');
  }
});

test('roles: saboteurs learn each other, the loyal crew learns nothing', () => {
  const g = game(7, { seed: 3 });
  const bad = saboteurs(g.state);
  for (const p of g.ps) {
    const v = playerViewOf(engine, g.state, p.id, g.ctx);
    if (bad.includes(p.id)) {
      assert.equal(v.myRole, 'saboteur');
      assert.deepEqual([...v.mates].sort(), bad.filter((x) => x !== p.id).sort());
    } else {
      assert.equal(v.myRole, 'crew');
      assert.ok(!('mates' in v) && !('sees' in v));
    }
  }
});

test('the room waits for everyone to see their role, or the host starts anyway', () => {
  const g = game(5);
  for (const p of g.ps.slice(0, 4)) move(g, 'seen', null, p.id);
  assert.equal(g.state.phase, 'roles');
  move(g, 'seen', null, 'p5');
  assert.equal(g.state.phase, 'team');
  const h = game(5);
  reject(h, 'begin', null, 'p2', false);
  move(h, 'begin', null, 'p1', true);
  assert.equal(h.state.phase, 'team');
});

test('the leader rotates round the table, one step per proposal', () => {
  const g = game(5);
  toTeam(g);
  const order = g.state.order;
  assert.equal(order.length, 5);
  assert.equal(g.state.leader, order[0]);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    seen.push(g.state.leader);
    propose(g, teamOf(g));
    voteAll(g, 'reject');
    move(g, 'continue', null, null, true);
  }
  assert.deepEqual(seen, order.slice(0, 4));
  assert.equal(g.state.leader, order[4]);
});

test('team: only the leader picks, the size is exact, and it can be changed', () => {
  const g = game(5);
  toTeam(g);
  const lead = g.state.leader;
  const other = g.ps.map((p) => p.id).find((id) => id !== lead);
  reject(g, 'pick', 'p1', other);
  move(g, 'pick', 'p1', lead);
  reject(g, 'propose', null, lead); // one short
  move(g, 'pick', 'p2', lead);
  reject(g, 'pick', 'p3', lead); // team of 2 is full
  reject(g, 'propose', null, other);
  move(g, 'pick', 'p2', lead); // off again
  move(g, 'pick', 'p3', lead);
  assert.deepEqual([...g.state.draft].sort(), ['p1', 'p3']);
  reject(g, 'pick', 'nobody', lead);
  move(g, 'propose', null, lead);
  assert.equal(g.state.phase, 'vote');
  reject(g, 'pick', 'p4', lead);
});

test('vote: all at once, hidden until the last one, a tie rejects', () => {
  const g = game(6);
  toTeam(g);
  propose(g, teamOf(g));
  for (const p of g.ps.slice(0, 5)) {
    move(g, 'vote', 'approve', p.id);
    assert.equal(g.state.phase, 'vote');
    const tv = tvViewOf(engine, g.state, g.ctx);
    assert.ok(!('votes' in tv) && !JSON.stringify(tv).includes('"approve"'), 'the TV shows a vote early');
  }
  reject(g, 'vote', 'maybe', 'p6');
  move(g, 'vote', 'reject', 'p6');
  // 5 approve to 1 reject: carried.
  assert.equal(g.state.phase, 'voteResult');
  assert.equal(g.state.voteResult.approved, true);
  const tv = tvViewOf(engine, g.state, g.ctx);
  assert.equal(Object.keys(tv.voteResult.votes).length, 6, 'the TV shows every vote once the last is in');
  assert.equal(tv.voteResult.votes.p6, 'reject');

  const t = game(6);
  toTeam(t);
  propose(t, teamOf(t));
  voteAll(t, (id) => (['p1', 'p2', 'p3'].includes(id) ? 'approve' : 'reject'));
  assert.equal(t.state.voteResult.approved, false, '3 to 3 is a tie, and a tie is a rejection');
});

test('vote: changing your mind is not allowed, and a non-player cannot vote', () => {
  const g = game(5);
  toTeam(g);
  propose(g, teamOf(g));
  move(g, 'vote', 'approve', 'p1');
  reject(g, 'vote', 'reject', 'p1');
  reject(g, 'vote', 'approve', 'stranger');
});

test('a string of rejected teams: five in a row hands the saboteurs the win, an approval resets it', () => {
  const g = game(5);
  toTeam(g);
  for (let i = 0; i < 4; i++) {
    propose(g, teamOf(g));
    voteAll(g, 'reject');
    assert.equal(g.state.rejects, i + 1);
    move(g, 'continue', null, null, true);
    assert.equal(g.state.phase, 'team');
  }
  // an approved team clears the count
  propose(g, teamOf(g));
  voteAll(g, 'approve');
  assert.equal(g.state.rejects, 0);
  move(g, 'continue', null, null, true);
  for (const id of g.state.log.at(-1).team) move(g, 'play', 'success', id);
  move(g, 'continue', null, null, true);
  for (let i = 0; i < 5; i++) {
    assert.equal(g.state.phase, 'team');
    propose(g, teamOf(g));
    voteAll(g, 'reject');
    if (i < 4) move(g, 'continue', null, null, true);
  }
  assert.equal(g.state.winner, 'saboteurs');
  assert.equal(g.state.rejects, 5);
  move(g, 'continue', null, null, true);
  assert.equal(g.state.phase, 'final');
  assert.equal(g.state.final.winner, 'saboteurs');
  assert.equal(g.state.final.reason, 'rejects');
});

test('mission: only the team plays, the crew cannot fail, the saboteur can', () => {
  const g = game(5, { seed: 11 });
  toTeam(g);
  const [bad] = saboteurs(g.state);
  const team = teamOf(g, [bad]);
  propose(g, team);
  voteAll(g, 'approve');
  move(g, 'continue', null, null, true);
  const off = g.ps.map((p) => p.id).find((id) => !team.includes(id));
  reject(g, 'play', 'success', off);
  const good = team.find((id) => crew(g.state).includes(id));
  reject(g, 'play', 'fail', good);
  reject(g, 'play', 'maybe', bad);
  move(g, 'play', 'fail', bad);
  reject(g, 'play', 'success', bad); // once only
  move(g, 'play', 'success', good);
  assert.equal(g.state.phase, 'missionResult');
  assert.equal(g.state.missionResult.success, false);
  assert.equal(g.state.missionResult.fails, 1);
});

test('mission result: shuffled cards carry no names, and the history keeps everything', () => {
  const g = game(5, { seed: 5 });
  toTeam(g);
  const bad = saboteurs(g.state);
  const team = teamOf(g, bad);
  runMission(g, team, [bad[0]]);
  const res = g.state.missionResult;
  assert.equal(res.cards.length, team.length);
  assert.deepEqual([...res.cards].sort(), ['fail', ...Array(team.length - 1).fill('success')].sort());
  const tv = tvViewOf(engine, g.state, g.ctx);
  assert.equal(tv.missionResult.cards.length, team.length);
  assert.ok(!/"p\d+"/.test(JSON.stringify(tv.missionResult)), 'cards must not name players');
  const entry = tv.log[0];
  assert.equal(entry.mission, 0);
  assert.equal(entry.leader, g.state.log[0].leader);
  assert.deepEqual(entry.team, team);
  assert.equal(Object.keys(entry.votes).length, 5);
  assert.equal(entry.approved, true);
  assert.equal(entry.result.fails, 1);
  assert.equal(entry.result.success, false);
  assert.deepEqual(tv.results, ['fail']);
});

test('the history keeps rejected teams too, in order', () => {
  const g = game(5);
  toTeam(g);
  propose(g, teamOf(g));
  voteAll(g, 'reject');
  move(g, 'continue', null, null, true);
  runMission(g, teamOf(g));
  const log = tvViewOf(engine, g.state, g.ctx).log;
  assert.equal(log.length, 2);
  assert.equal(log[0].approved, false);
  assert.equal(log[0].result, null);
  assert.equal(log[1].approved, true);
  assert.equal(log[1].result.success, true);
});

test('fail threshold: one fail does not sink mission four from seven players up', () => {
  const g = game(7, { seed: 2 });
  toTeam(g);
  runMission(g, teamOf(g, saboteurs(g.state)), [saboteurs(g.state)[0]]);
  assert.equal(g.state.missionResult.success, false, 'one fail sinks mission one');
  move(g, 'continue', null, null, true);
  runMission(g, teamOf(g, crew(g.state)));
  move(g, 'continue', null, null, true);
  runMission(g, teamOf(g, crew(g.state)));
  move(g, 'continue', null, null, true);
  assert.equal(g.state.mission, 3);
  assert.equal(g.state.plan.fails[3], 2);
  const bad = saboteurs(g.state);
  const team = teamOf(g, bad); // four on the team, all three saboteurs among them
  runMission(g, team, [bad[0]]);
  assert.equal(g.state.missionResult.fails, 1);
  assert.equal(g.state.missionResult.needed, 2);
  assert.equal(g.state.missionResult.success, true);
});

test('fail threshold: two fails sink mission four', () => {
  const g = game(8, { seed: 4 });
  toTeam(g);
  runMission(g, teamOf(g, saboteurs(g.state)), [saboteurs(g.state)[0]]);
  move(g, 'continue', null, null, true);
  runMission(g, teamOf(g, crew(g.state)));
  move(g, 'continue', null, null, true);
  runMission(g, teamOf(g, crew(g.state)));
  move(g, 'continue', null, null, true);
  const bad = saboteurs(g.state);
  runMission(g, teamOf(g, bad), [bad[0], bad[1]]);
  assert.equal(g.state.missionResult.fails, 2);
  assert.equal(g.state.missionResult.success, false);
  assert.deepEqual(g.state.wins, { crew: 2, saboteurs: 2 });
  assert.equal(g.state.winner, null);
});

test('three successes win it for the crew, three failures for the saboteurs', () => {
  const g = game(5, { seed: 9 });
  toTeam(g);
  for (let m = 0; m < 3; m++) {
    runMission(g, teamOf(g, crew(g.state)));
    if (m < 2) move(g, 'continue', null, null, true);
  }
  assert.equal(g.state.winner, 'crew');
  move(g, 'continue', null, null, true);
  assert.equal(g.state.phase, 'final');
  assert.equal(g.state.final.winner, 'crew');
  assert.deepEqual(g.state.final.roles, g.state.roles);

  const s = game(5, { seed: 9 });
  toTeam(s);
  for (let m = 0; m < 3; m++) {
    const bad = saboteurs(s.state);
    runMission(s, teamOf(s, bad), [bad[0]]);
    if (m < 2) move(s, 'continue', null, null, true);
  }
  assert.equal(s.state.winner, 'saboteurs');
  move(s, 'continue', null, null, true);
  assert.equal(s.state.phase, 'final');
  assert.equal(s.state.final.winner, 'saboteurs');
});

test('the game is not over at two wins each, and a fifth mission decides it', () => {
  const g = game(5, { seed: 13 });
  toTeam(g);
  const seq = ['success', 'fail', 'success', 'fail'];
  for (const r of seq) {
    const bad = saboteurs(g.state);
    runMission(g, r === 'fail' ? teamOf(g, bad) : teamOf(g, crew(g.state)), r === 'fail' ? [bad[0]] : []);
    assert.equal(g.state.winner, null);
    move(g, 'continue', null, null, true);
  }
  assert.equal(g.state.mission, 4);
  assert.equal(g.state.phase, 'team');
  assert.deepEqual(g.state.wins, { crew: 2, saboteurs: 2 });
});

test('extra roles: off by default, scout alone, scout and hunter', () => {
  const none = game(6);
  assert.deepEqual(Object.values(none.state.roles).sort(), ['crew', 'crew', 'crew', 'crew', 'saboteur', 'saboteur']);
  const scout = game(6, { options: { extras: 'scout' } });
  assert.equal(Object.values(scout.state.roles).filter((r) => r === 'scout').length, 1);
  assert.equal(Object.values(scout.state.roles).filter((r) => r === 'hunter').length, 0);
  const both = game(6, { options: { extras: 'both' } });
  assert.equal(Object.values(both.state.roles).filter((r) => r === 'scout').length, 1);
  assert.equal(Object.values(both.state.roles).filter((r) => r === 'hunter').length, 1);
  assert.equal(saboteurs(both.state).length, 2, 'the hunter is one of the saboteurs, not an extra one');
  const scoutId = Object.keys(both.state.roles).find((id) => both.state.roles[id] === 'scout');
  const v = playerViewOf(engine, both.state, scoutId, both.ctx);
  assert.deepEqual([...v.sees].sort(), saboteurs(both.state).sort());
  assert.equal(v.myRole, 'scout');
  const hunterId = Object.keys(both.state.roles).find((id) => both.state.roles[id] === 'hunter');
  const hv = playerViewOf(engine, both.state, hunterId, both.ctx);
  assert.equal(hv.myRole, 'hunter');
  assert.equal(hv.mates.length, 1);
});

test('the hunter steals the win by naming the scout after the crew reaches three', () => {
  for (const [guessScout, winner] of [[true, 'saboteurs'], [false, 'crew']]) {
    const g = game(6, { options: { extras: 'both' }, seed: 21 });
    toTeam(g);
    for (let m = 0; m < 3; m++) {
      runMission(g, teamOf(g, g.ps.map((p) => p.id).filter((id) => !saboteurs(g.state).includes(id))));
      if (m < 2) move(g, 'continue', null, null, true);
    }
    assert.equal(g.state.winner, null, 'not decided until the hunter has had a go');
    move(g, 'continue', null, null, true);
    assert.equal(g.state.phase, 'hunt');
    const hunter = Object.keys(g.state.roles).find((id) => g.state.roles[id] === 'hunter');
    const scout = Object.keys(g.state.roles).find((id) => g.state.roles[id] === 'scout');
    const other = crew(g.state).find((id) => g.state.roles[id] === 'crew');
    reject(g, 'hunt', scout, crew(g.state)[0]);
    reject(g, 'hunt', saboteurs(g.state).find((id) => id !== hunter), hunter);
    reject(g, 'hunt', hunter, hunter);
    const hv = playerViewOf(engine, g.state, hunter, g.ctx);
    assert.ok(hv.targets.length >= 1 && !hv.targets.some((id) => saboteurs(g.state).includes(id)));
    move(g, 'hunt', guessScout ? scout : other, hunter);
    assert.equal(g.state.phase, 'final');
    assert.equal(g.state.final.winner, winner);
    assert.equal(g.state.final.hunt.hit, guessScout);
  }
});

test('with no hunter in play the crew win ends the game straight away', () => {
  const g = game(6, { options: { extras: 'scout' }, seed: 21 });
  toTeam(g);
  for (let m = 0; m < 3; m++) {
    runMission(g, teamOf(g, crew(g.state)));
    if (m < 2) move(g, 'continue', null, null, true);
  }
  move(g, 'continue', null, null, true);
  assert.equal(g.state.phase, 'final');
  assert.equal(g.state.final.hunt, null);
});

test('scores in every tier: the winning side scores 2 each', () => {
  for (const variant of ['standard', 'drinking', 'deadly']) {
    const g = game(5, { variant, seed: 9 });
    toTeam(g);
    for (let m = 0; m < 3; m++) {
      runMission(g, teamOf(g, crew(g.state)));
      if (m < 2) move(g, 'continue', null, null, true);
    }
    move(g, 'continue', null, null, true);
    for (const id of crew(g.state)) assert.equal(g.state.scores[id], 2, `${variant}: crew score`);
    for (const id of saboteurs(g.state)) assert.ok(!g.state.scores[id], `${variant}: saboteurs score nothing`);
    assert.ok(g.state.$over);
  }
});

test('drinks: standard never, drinking on a failed mission, a rejection and the loss', () => {
  const std = game(5, { variant: 'standard', seed: 9 });
  toTeam(std);
  runMission(std, teamOf(std, saboteurs(std.state)), [saboteurs(std.state)[0]]);
  assert.equal(Object.values(std.state.$drink.tally).reduce((n, t) => n + t.sips + t.shots, 0), 0);

  const g = game(5, { variant: 'drinking', seed: 9 });
  toTeam(g);
  const bad = saboteurs(g.state);
  const team = teamOf(g, bad);
  runMission(g, team, [bad[0]]);
  for (const id of team) assert.equal(g.state.$drink.tally[id].sips, 1, 'the team of a failed mission drinks 1');
  assert.equal(g.state.missionResult.drinks.length, team.length);
  move(g, 'continue', null, null, true);
  const lead = g.state.leader;
  propose(g, teamOf(g));
  voteAll(g, 'reject');
  assert.equal(g.state.$drink.tally[lead].sips, (team.includes(lead) ? 1 : 0) + 1, 'the leader of a rejected team drinks 1');
  assert.equal(g.state.voteResult.drinks.length, 1);
});

test('drinking: the losing side drinks 2 each at the end, and the roles are public by then', () => {
  const g = game(5, { variant: 'drinking', seed: 9 });
  toTeam(g);
  for (let m = 0; m < 3; m++) {
    runMission(g, teamOf(g, crew(g.state)));
    if (m < 2) move(g, 'continue', null, null, true);
  }
  move(g, 'continue', null, null, true);
  for (const id of saboteurs(g.state)) assert.equal(g.state.$drink.tally[id].sips, 2);
  for (const id of crew(g.state)) assert.ok(!g.state.$drink.tally[id] || g.state.$drink.tally[id].sips === 0);
});

test('deadly: the decisive failed mission spins the wheel on its team, a fifth rejection costs the leader a shot', () => {
  const g = game(5, { variant: 'deadly', seed: 9 });
  toTeam(g);
  // two failed missions: no wheel yet
  for (let m = 0; m < 2; m++) {
    const bad = saboteurs(g.state);
    runMission(g, teamOf(g, bad), [bad[0]]);
    assert.ok(!g.state.$drink.moment || g.state.$drink.moment.kind !== 'roulette', 'no wheel before the decisive mission');
    move(g, 'continue', null, null, true);
  }
  assert.equal(tvViewOf(engine, g.state, g.ctx).deadly.decisive, true, 'the decisive mission is telegraphed');
  const bad = saboteurs(g.state);
  const team = teamOf(g, bad);
  runMission(g, team, [bad[0]]);
  assert.equal(g.state.$drink.moment.kind, 'roulette');
  assert.deepEqual([...g.state.$drink.moment.candidates].sort(), [...team].sort());
  assert.equal(g.state.winner, 'saboteurs');

  const r = game(5, { variant: 'deadly', seed: 9 });
  toTeam(r);
  for (let i = 0; i < 5; i++) {
    if (i === 4) assert.equal(tvViewOf(engine, r.state, r.ctx).deadly.lastReject, true, 'the fifth rejection is telegraphed');
    propose(r, teamOf(r));
    voteAll(r, 'reject');
    if (i < 4) move(r, 'continue', null, null, true);
  }
  const leader = r.state.log.at(-1).leader;
  assert.ok(r.state.$drink.tally[leader].shots >= 1 || r.state.$drink.tally[leader].sips >= 3);
});

test('host close-out moves: missing votes reject, missing cards count as success', () => {
  const g = game(5);
  toTeam(g);
  propose(g, teamOf(g));
  move(g, 'vote', 'approve', 'p1');
  move(g, 'vote', 'approve', 'p2');
  move(g, 'vote', 'approve', 'p3');
  reject(g, 'closeVote', null, 'p2', false);
  move(g, 'closeVote', null, 'p1', true);
  assert.equal(g.state.phase, 'voteResult');
  assert.equal(g.state.voteResult.votes.p4, 'reject');
  assert.equal(g.state.voteResult.approved, true, '3 approve to 2 reject');
  move(g, 'continue', null, null, true);
  reject(g, 'closeMission', null, 'p2', false);
  move(g, 'closeMission', null, 'p1', true);
  assert.equal(g.state.phase, 'missionResult');
  assert.equal(g.state.missionResult.success, true);
});

test('the leader can be skipped by the host without counting a rejection', () => {
  const g = game(5);
  toTeam(g);
  const lead = g.state.leader;
  reject(g, 'skipLeader', null, 'p2', false);
  move(g, 'skipLeader', null, 'p1', true);
  assert.notEqual(g.state.leader, lead);
  assert.equal(g.state.rejects, 0);
});

test('a player who leaves can never leave the game stuck', () => {
  const stage = (setup) => { const g = game(6, { seed: 17 }); toTeam(g); setup(g); return g; };
  const remove = (g, id) => {
    g.ps = g.ps.filter((p) => p.id !== id);
    g.ctx = { ...g.ctx, players: g.ps };
    const draft = structuredClone(g.state);
    engine.removePlayer(draft, id, g.ctx);
    g.state = draft;
  };
  // the leader leaves mid-pick
  let g = stage(() => {});
  const lead = g.state.leader;
  move(g, 'pick', g.ps.find((p) => p.id !== lead).id, lead);
  remove(g, lead);
  assert.notEqual(g.state.leader, lead);
  assert.equal(g.state.draft.length, 0);
  assert.equal(g.state.phase, 'team');
  // the last voter leaves
  g = stage((x) => { propose(x, teamOf(x)); });
  const voters = g.ps.map((p) => p.id);
  for (const id of voters.slice(0, 5)) move(g, 'vote', 'approve', id);
  remove(g, voters[5]);
  assert.equal(g.state.phase, 'voteResult');
  // the last card holder leaves
  g = stage((x) => { propose(x, teamOf(x)); voteAll(x, 'approve'); move(x, 'continue', null, null, true); });
  const team = g.state.log.at(-1).team;
  for (const id of team.slice(0, -1)) move(g, 'play', 'success', id);
  remove(g, team.at(-1));
  assert.equal(g.state.phase, 'missionResult');
  // the hunter leaves while hunting: the crew keep the win
  g = game(6, { options: { extras: 'both' }, seed: 21 });
  toTeam(g);
  for (let m = 0; m < 3; m++) {
    runMission(g, teamOf(g, crew(g.state)));
    if (m < 2) move(g, 'continue', null, null, true);
  }
  move(g, 'continue', null, null, true);
  const hunter = Object.keys(g.state.roles).find((id) => g.state.roles[id] === 'hunter');
  remove(g, hunter);
  assert.equal(g.state.phase, 'final');
  assert.equal(g.state.final.winner, 'crew');
  // every saboteur gone: the crew win outright
  g = game(5, { seed: 17 });
  toTeam(g);
  for (const id of saboteurs(g.state)) remove(g, id);
  assert.equal(g.state.phase, 'final');
  assert.equal(g.state.final.winner, 'crew');
});

test('a late joiner waits for the next game, and play again deals fresh roles and keeps no scores', () => {
  const g = game(5, { seed: 9 });
  toTeam(g);
  const late = { id: 'late', name: 'Late', color: '#fff' };
  const draft = structuredClone(g.state);
  engine.addPlayer(draft, late, g.ctx);
  g.state = draft;
  assert.ok(!g.state.players.some((p) => p.id === 'late'));
  const v = playerViewOf(engine, g.state, 'late', g.ctx);
  assert.equal(v.me, null);
  assert.equal(v.myRole, undefined);
  for (let m = 0; m < 3; m++) {
    runMission(g, teamOf(g, crew(g.state)));
    if (m < 2) move(g, 'continue', null, null, true);
  }
  move(g, 'continue', null, null, true);
  g.ctx = { ...g.ctx, players: [...g.ps, late] };
  move(g, 'playAgain', null, null, true);
  assert.equal(g.state.phase, 'roles');
  assert.equal(g.state.players.length, 6);
  assert.equal(g.state.plan.saboteurs, 2);
  assert.deepEqual(g.state.wins, { crew: 0, saboteurs: 0 });
  assert.deepEqual(g.state.log, []);
});

test('pass and play: private hand-overs for role, vote and card; the shared screen does the rest', () => {
  const g = game(5, { mode: 'pass', seed: 9 });
  const turn = () => passTurnOf(engine, g.state, g.ctx);
  // roles: each player in turn, in order
  const seenOrder = [];
  while (g.state.phase === 'roles') {
    const t = turn();
    assert.ok(t, 'a hand-over while roles are out');
    seenOrder.push(t);
    move(g, 'seen', null, t);
  }
  assert.equal(new Set(seenOrder).size, 5);
  assert.equal(turn(), null, 'the shared screen picks the team');
  assert.equal(g.state.phase, 'team');
  const lead = g.state.leader;
  reject(g, 'pick', 'p1', lead); // in pass and play the shared screen picks, not a phone
  for (const id of teamOf(g)) move(g, 'pick', id, null, true);
  move(g, 'propose', null, null, true);
  const voters = [];
  while (g.state.phase === 'vote') {
    const t = turn();
    assert.ok(t);
    voters.push(t);
    move(g, 'vote', 'approve', t);
  }
  assert.equal(new Set(voters).size, 5);
  assert.equal(turn(), null);
  move(g, 'continue', null, null, true);
  const team = g.state.log.at(-1).team;
  const plays = [];
  while (g.state.phase === 'mission') {
    const t = turn();
    assert.ok(t && team.includes(t));
    plays.push(t);
    move(g, 'play', 'success', t);
  }
  assert.deepEqual([...plays].sort(), [...team].sort());
  assert.equal(turn(), null);
});

test('hostActions: one primary per phase and a label on each', () => {
  const g = game(5, { seed: 9 });
  const phases = new Set();
  const look = () => {
    phases.add(g.state.phase);
    const acts = hostActionsOf(engine, g.state, g.ctx);
    assert.ok(acts.filter((a) => a.tone === 'primary').length <= 1, g.state.phase);
    for (const a of acts) assert.ok(a.label);
  };
  look();
  toTeam(g); look();
  propose(g, teamOf(g)); look();
  voteAll(g, 'approve'); look();
  move(g, 'continue', null, null, true); look();
  for (const id of g.state.log.at(-1).team) move(g, 'play', 'success', id);
  look();
  assert.ok(phases.has('missionResult') && phases.has('voteResult'));
});

test('bots play whole games to the end, in both modes and with every extra role', () => {
  for (const mode of ['room', 'pass']) {
    for (const extras of ['none', 'both']) {
      for (const n of [5, 10]) {
        const g = game(n, { mode, options: { extras }, seed: n * 3 + extras.length });
        let steps = 0;
        while (g.state.phase !== 'final' && steps++ < 600) {
          const t = mode === 'pass' ? passTurnOf(engine, g.state, g.ctx) : null;
          const seats = mode === 'pass' ? [t] : [...g.ps.map((p) => p.id), null];
          let done = false;
          for (const who of seats) {
            const a = engine.bot(g.state, who, g.ctx);
            if (!a) continue;
            move(g, a.type, a.payload ?? null, who, who === null || who === 'p1');
            done = true;
            break;
          }
          assert.ok(done, `${mode}/${extras}/${n} stuck in ${g.state.phase}`);
        }
        assert.equal(g.state.phase, 'final', `${mode}/${extras}/${n} finished`);
      }
    }
  }
});
