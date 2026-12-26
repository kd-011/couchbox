// What Missions must never leak: who the saboteurs are (to the crew and the
// TV), who the scout and hunter are, how anyone voted before the last vote is
// in, and which player played which card. Drives RoomManager the way the
// other games' secrets tests do, so it covers the real wire protocol and the
// TV socket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const games = new Map([['missions', await loadGame(GAMES_DIR, 'missions')]]);

let seq = 0;
function client(rooms) {
  const c = { inbox: [], closed: false };
  c.handle = rooms.connect({ send: (m) => c.inbox.push(structuredClone(m)), close: () => { c.closed = true; } });
  c.send = (m) => { const id = ++seq; c.handle.message({ ...m, id }); return c.inbox.findLast((x) => x.id === id); };
  c.last = (t) => c.inbox.findLast((m) => m.t === t);
  c.state = () => c.last('state');
  c.view = () => c.state().view;
  c.id = () => c.state().room.you;
  c.act = (type, payload = null) => c.send({ t: 'act', type, payload });
  return c;
}

function start(n = 7, extras = 'both') {
  const rooms = new RoomManager({ games, now: () => 1_000_000 });
  const host = client(rooms);
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'missions', variant: 'standard' }).t, 'ack');
  const code = host.last('joined').code;
  const others = ['Sam', 'Alex', 'Jo', 'Kim', 'Lou', 'Max', 'Noa', 'Oz', 'Pat'].slice(0, n - 1).map((name) => {
    const c = client(rooms);
    assert.equal(c.send({ t: 'join', code, name }).t, 'ack');
    return c;
  });
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  host.send({ t: 'host', op: 'setOptions', options: { extras } });
  assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack');
  const everyone = [host, ...others];
  const room = rooms.rooms.get(code);
  const byId = Object.fromEntries(everyone.map((c) => [c.id(), c]));
  const roleOf = (id) => room.state.roles[id];
  const bad = Object.keys(room.state.roles).filter((id) => ['saboteur', 'hunter'].includes(roleOf(id)));
  const good = Object.keys(room.state.roles).filter((id) => !bad.includes(id));
  return { rooms, host, everyone, tv, room, byId, roleOf, bad, good };
}

const text = (v) => JSON.stringify(v);
const tvText = (g) => text(g.tv.last('tv').view);

function seeAll(g) {
  for (const c of g.everyone) c.act('seen');
  assert.equal(g.room.state.phase, 'team');
}
function propose(g, team) {
  const lead = g.byId[g.room.state.leader];
  for (const id of team) assert.equal(lead.act('pick', id).t, 'ack');
  assert.equal(lead.act('propose').t, 'ack');
}

test('roles: only a saboteur sees saboteurs, only the scout sees them as the scout, the TV sees none', () => {
  const g = start();
  for (const id of g.good) {
    const s = text(g.byId[id].view());
    assert.ok(!s.includes('"saboteur"') && !s.includes('"hunter"'), `crew ${id} view names a saboteur role`);
    if (g.roleOf(id) === 'crew') assert.ok(!s.includes('"scout"'), 'a plain crew view names the scout role');
    if (g.roleOf(id) === 'crew') assert.ok(!('mates' in g.byId[id].view()) && !('sees' in g.byId[id].view()));
  }
  for (const id of g.bad) {
    const v = g.byId[id].view();
    assert.deepEqual([...v.mates].sort(), g.bad.filter((x) => x !== id).sort());
    assert.ok(!text(v).includes('"scout"'), 'a saboteur learns who the scout is');
    assert.ok(!text(v).includes('"crew"'), 'a saboteur view carries another role');
  }
  const scout = g.good.find((id) => g.roleOf(id) === 'scout');
  assert.deepEqual([...g.byId[scout].view().sees].sort(), [...g.bad].sort());
  const t = tvText(g);
  for (const word of ['"saboteur"', '"hunter"', '"scout"', '"crew"', 'mates', 'sees', 'myRole']) assert.ok(!t.includes(word), `the TV carries ${word}`);
});

test('roles: a watcher who joined late sees no role at all', () => {
  const g = start(5, 'both');
  const late = client(g.rooms);
  late.send({ t: 'join', code: g.host.last('joined').code, name: 'Latecomer' });
  const v = late.view();
  assert.equal(v.me, null);
  const s = text(v);
  for (const word of ['"saboteur"', '"hunter"', '"scout"', '"crew"', 'mates']) assert.ok(!s.includes(word));
});

test('the draft team is public, a vote is not, until the last one is in', () => {
  const g = start(5, 'none');
  seeAll(g);
  const team = g.room.state.order.slice(0, 2);
  propose(g, team);
  assert.equal(g.room.state.phase, 'vote');
  const [a, b, c, d, e] = g.everyone;
  a.act('vote', 'approve');
  b.act('vote', 'reject');
  assert.equal(a.view().myVote, 'approve');
  assert.equal(b.view().myVote, 'reject');
  assert.equal(c.view().myVote, null);
  assert.ok(!text(a.view()).includes('"reject"'), 'a sees b\'s vote');
  assert.ok(!text(b.view()).includes('"approve"'), 'b sees a\'s vote');
  assert.ok(!text(c.view()).includes('"approve"') && !text(c.view()).includes('"reject"'));
  const t = tvText(g);
  assert.ok(!t.includes('"approve"') && !t.includes('"reject"'), 'the TV sees a vote early');
  assert.equal(g.tv.last('tv').view.voted.length, 2, 'the TV may count who has voted');
  c.act('vote', 'approve'); d.act('vote', 'approve'); e.act('vote', 'reject');
  assert.equal(g.room.state.phase, 'voteResult');
  assert.equal(g.tv.last('tv').view.voteResult.votes[b.id()], 'reject');
  assert.equal(g.tv.last('tv').view.voteResult.votes[a.id()], 'approve');
});

test('nobody sees which player played which card, and no card shows before the team is done', () => {
  const g = start(5, 'none');
  seeAll(g);
  const team = [g.bad[0], ...g.good.filter((x) => x !== g.bad[0])].slice(0, 2);
  propose(g, team);
  for (const c of g.everyone) c.act('vote', 'approve');
  g.host.act('continue');
  assert.equal(g.room.state.phase, 'mission');
  assert.equal(g.byId[team[0]].act('play', 'fail').t, 'ack');
  assert.equal(g.byId[team[0]].view().myCard, 'fail');
  const others = [...g.everyone.filter((c) => c.id() !== team[0]).map((c) => c.view()), g.tv.last('tv').view];
  for (const v of others) {
    const s = text(v);
    assert.ok(!s.includes('"fail"') && !s.includes('"success"'), 'a card showed before the mission closed');
  }
  assert.deepEqual(g.tv.last('tv').view.played, [team[0]], 'who has played is public, what they played is not');
  assert.equal(g.byId[team[1]].act('play', 'success').t, 'ack');
  const v = g.tv.last('tv').view;
  assert.equal(v.phase, 'missionResult');
  assert.deepEqual([...v.missionResult.cards].sort(), ['fail', 'success']);
  assert.ok(!/"cards":\{/.test(text(v)), 'cards are a shuffled list, not a map of players');
});

test('the scout and the hunter stay hidden through the whole game, and everything is revealed at the end', () => {
  const g = start(6, 'both');
  seeAll(g);
  for (let m = 0; m < 3; m++) {
    propose(g, g.good.slice(0, g.room.state.plan.teams[m]).concat(g.bad).slice(0, g.room.state.plan.teams[m]));
    for (const c of g.everyone) c.act('vote', 'approve');
    g.host.act('continue');
    for (const id of g.room.state.log.at(-1).team) g.byId[id].act('play', 'success');
    const s = tvText(g);
    assert.ok(!s.includes('"scout"') && !s.includes('"hunter"') && !s.includes('"saboteur"'), 'the TV leaked a role mid-game');
    if (m < 2) g.host.act('continue');
  }
  g.host.act('continue');
  assert.equal(g.room.state.phase, 'hunt');
  const hunter = g.bad.find((id) => g.roleOf(id) === 'hunter');
  for (const c of g.everyone) {
    const v = c.view();
    if (c.id() === hunter) assert.ok(Array.isArray(v.targets) && v.targets.length >= 1);
    else assert.ok(!('targets' in v), 'only the hunter gets a target list');
  }
  assert.ok(!tvText(g).includes('"targets"'));
  const scout = g.good.find((id) => g.roleOf(id) === 'scout');
  g.byId[hunter].act('hunt', scout);
  assert.equal(g.room.state.phase, 'final');
  for (const v of [g.tv.last('tv').view, ...g.everyone.map((c) => c.view())]) {
    assert.deepEqual(v.final.roles, g.room.state.roles, 'the ending reveals every role to everyone');
    assert.equal(v.final.winner, 'saboteurs');
  }
});
