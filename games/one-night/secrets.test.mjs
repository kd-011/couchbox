// One Night keeps four things off the wrong screens: everyone's dealt role,
// the three middle cards, what a role saw in the night, and the votes, all
// until the reveal. Drives RoomManager the way test/rooms.test.mjs does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const games = new Map([['one-night', await loadGame(GAMES_DIR, 'one-night')]]);

function fakeTime() {
  let t = 1_000_000;
  let seq = 0;
  const jobs = new Map();
  return {
    now: () => t,
    timers: {
      set(fn, ms) { const id = ++seq; jobs.set(id, { at: t + ms, fn }); return id; },
      clear(id) { jobs.delete(id); },
    },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...jobs.entries()].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        jobs.delete(due[0]);
        t = due[1].at;
        due[1].fn();
      }
      t = end;
    },
  };
}

let seq = 0;
function client(rooms) {
  const c = { inbox: [] };
  c.handle = rooms.connect({ send: (m) => c.inbox.push(structuredClone(m)), close() {} });
  c.send = (m) => { const id = ++seq; c.handle.message({ ...m, id }); return c.inbox.findLast((x) => x.id === id); };
  c.last = (t) => c.inbox.findLast((m) => m.t === t);
  c.view = () => c.last('state').view;
  c.me = () => c.last('state').room.you;
  return c;
}

function start() {
  const clock = fakeTime();
  const rooms = new RoomManager({ games, now: clock.now, timers: clock.timers, rng: Math.random });
  const host = client(rooms);
  host.send({ t: 'create', name: 'Host', gameId: 'one-night', variant: 'standard' });
  const code = host.last('joined').code;
  const rest = ['Sam', 'Alex', 'Jo'].map((name) => { const c = client(rooms); c.send({ t: 'join', code, name }); return c; });
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  host.send({ t: 'host', op: 'start' });
  const room = rooms.rooms.get(code);
  const all = [host, ...rest];
  const byId = (id) => all.find((c) => c.me() === id);
  const tvView = () => tv.last('tv').view;
  return { rooms, clock, room, all, tv, tvView, byId };
}

// Rig the deal: ids are the real room ids, in seat order.
function rig(room, roles, middle) {
  const s = room.state;
  const ids = s.players.map((p) => p.id);
  s.dealt = Object.fromEntries(ids.map((id, i) => [id, roles[i]]));
  s.hands = { ...s.dealt };
  s.dealtMiddle = [...middle];
  s.middle = [...middle];
  s.deck = [...roles, ...middle];
  return ids;
}

// A role mapped to a player id, written the way a leaking view would write it.
const leaks = (json, id, role) => json.includes(`"${id}":"${role}"`) || json.includes(`"${id}":{"role":"${role}"`);

test('nobody gets another player\'s role, or the middle cards, before the reveal', () => {
  const { room, all, tvView } = start();
  const ids = rig(room, ['wolf', 'oracle', 'pickpocket', 'villager'], ['jester', 'avenger', 'sleepwalker']);
  for (const phase of ['look', 'night', 'day', 'vote']) {
    room.state.phase = phase;
    for (const viewer of all) {
      const id = viewer.me();
      const json = JSON.stringify(viewer.view());
      for (const other of ids.filter((x) => x !== id)) {
        for (const role of ['wolf', 'oracle', 'pickpocket', 'villager']) assert.ok(!leaks(json, other, role), `${phase}: ${id} sees ${other} as ${role}`);
      }
      assert.ok(!json.includes('"middle"') && !json.includes('"hands"') && !json.includes('"dealt"'), `${phase}: raw table in a phone view`);
    }
    const tvJson = JSON.stringify(tvView());
    for (const id of ids) assert.ok(!tvJson.includes(`"${id}":"`), `${phase}: the TV carries a per-player role`);
  }
});

test('a phone gets only its own dealt role and its own night', () => {
  const { room, all, byId, clock, tvView } = start();
  const ids = rig(room, ['wolf', 'oracle', 'pickpocket', 'villager'], ['jester', 'avenger', 'sleepwalker']);
  room.state.looked = {};
  for (const c of all) c.send({ t: 'act', type: 'look' });
  assert.equal(room.state.phase, 'night');
  clock.advance(10_000); // wolves
  const oracle = byId(ids[1]);
  assert.equal(oracle.view().myRole, 'oracle');
  assert.equal(byId(ids[0]).view().myRole, 'wolf');
  const r = oracle.send({ t: 'act', type: 'night', payload: { player: ids[0] } });
  assert.equal(r.t, 'ack', JSON.stringify(r));
  assert.deepEqual(oracle.view().seen.at(-1), { kind: 'peek', target: ids[0], role: 'wolf' });
  for (const c of all.filter((x) => x !== oracle)) assert.ok(!JSON.stringify(c.view().seen || []).includes('peek'), 'the peek reached another phone');
  assert.ok(!JSON.stringify(tvView()).includes('peek'));
  // nobody learns who is acting: the TV and a villager see the same step, nothing about actors
  const villager = byId(ids[3]).view();
  assert.equal(villager.step.role, 'oracle');
  assert.deepEqual(Object.keys(villager.step).sort(), Object.keys(tvView().step).sort());
});

test('votes stay secret until the reveal, then everything is public', () => {
  const { room, all, byId, tvView } = start();
  const ids = rig(room, ['wolf', 'oracle', 'pickpocket', 'villager'], ['jester', 'avenger', 'sleepwalker']);
  room.state.phase = 'vote';
  room.state.votes = {};
  room.state.timer = null;
  byId(ids[1]).send({ t: 'act', type: 'vote', payload: ids[0] });
  const json = JSON.stringify([...all.map((c) => c.view()), tvView()]);
  assert.ok(!json.includes(`"${ids[1]}":"${ids[0]}"`), 'a vote reached a screen');
  assert.deepEqual(byId(ids[2]).view().myVote, null);
  assert.equal(byId(ids[1]).view().myVote, ids[0]);
  for (const i of [0, 2, 3]) byId(ids[i]).send({ t: 'act', type: 'vote', payload: ids[i === 0 ? 1 : 0] });
  assert.equal(room.state.phase, 'reveal');
  // the first reveal beat shows the dealt table and nothing from later beats
  const first = tvView().reveal.beats;
  assert.equal(first.length, 1);
  assert.equal(first[0].kind, 'dealt');
  assert.ok(!JSON.stringify(first).includes('"votes"'));
  for (let i = 0; i < 20 && room.state.phase === 'reveal'; i++) all[0].send({ t: 'act', type: 'nextBeat' });
  assert.equal(room.state.phase, 'result');
  const beats = tvView().reveal.beats;
  assert.ok(beats.some((b) => b.kind === 'votes'));
  assert.equal(beats.at(-1).kind, 'verdict');
});

test('a late joiner sees no roles at all', () => {
  const { room, rooms, all } = start();
  rig(room, ['wolf', 'oracle', 'pickpocket', 'villager'], ['jester', 'avenger', 'sleepwalker']);
  const late = client(rooms);
  late.send({ t: 'join', code: [...rooms.rooms.keys()][0], name: 'Late' });
  const v = JSON.stringify(late.view());
  assert.ok(!v.includes('"myRole":"') || v.includes('"myRole":null'));
  assert.ok(all.length === 4);
});
