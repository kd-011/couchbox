// What Mashup must never leak: other people's parts and hands before round
// two, the billboards before their duel, who made what before the duel
// closes, and how anyone voted. Drives RoomManager like the other games'
// secrets tests, so it covers the real wire protocol and the TV socket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const games = new Map([['mashup', await loadGame(GAMES_DIR, 'mashup')]]);

// Round timers run on a fake clock so no real timeout outlives the test.
const fakeTimers = {
  set() { return 1; },
  clear() {},
};

let seq = 0;
function client(rooms) {
  const c = { inbox: [], closed: false };
  c.handle = rooms.connect({ send: (m) => c.inbox.push(structuredClone(m)), close: () => { c.closed = true; } });
  c.send = (m) => { const id = ++seq; c.handle.message({ ...m, id }); return c.inbox.findLast((x) => x.id === id); };
  c.last = (t) => c.inbox.findLast((m) => m.t === t);
  c.view = () => c.last('state').view;
  return c;
}

function start(variant = 'standard') {
  const rooms = new RoomManager({ games, now: () => 1_000_000, timers: fakeTimers });
  const host = client(rooms);
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'mashup', variant }).t, 'ack');
  const code = host.last('joined').code;
  const others = ['Sam', 'Alex'].map((n) => {
    const c = client(rooms);
    assert.equal(c.send({ t: 'join', code, name: n }).t, 'ack');
    return c;
  });
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack');
  const everyone = [host, ...others];
  return { rooms, host, others, everyone, tv, room: rooms.rooms.get(code) };
}

const json = (v) => JSON.stringify(v);
const tvJson = (tv) => json(tv.last('tv').view);

function writeAll(everyone, parts = 3) {
  everyone.forEach((c, i) => {
    const r = c.send({
      t: 'act', type: 'write',
      payload: { lines: Array.from({ length: parts }, (_, k) => `SECRET-L${i}-${k}`), things: Array.from({ length: parts }, (_, k) => `SECRET-T${i}-${k}`) },
    });
    assert.equal(r.t, 'ack', json(r));
  });
}

test('nobody sees another player\'s parts while writing, not even the TV', () => {
  const { everyone, tv, room } = start();
  assert.equal(room.state.phase, 'write');
  const parts = room.state.options.parts;
  const send = (c, i) => c.send({
    t: 'act', type: 'write',
    payload: { lines: Array.from({ length: parts }, (_, k) => `SECRET-L${i}-${k}`), things: Array.from({ length: parts }, (_, k) => `SECRET-T${i}-${k}`) },
  });
  send(everyone[0], 0);
  assert.equal(room.state.phase, 'write');
  for (const c of everyone.slice(1)) assert.ok(!json(c.view()).includes('SECRET-'), 'a phone sees another player\'s part');
  assert.ok(!tvJson(tv).includes('SECRET-'), 'the TV shows a part while writing');
  assert.ok(json(everyone[0].view()).includes('SECRET-L0-0'), 'the writer sees their own');
});

test('round two: a phone holds its own hand and nothing else, the TV holds no text', () => {
  const { everyone, tv, room } = start();
  writeAll(everyone);
  assert.equal(room.state.phase, 'build');
  const all = [];
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) all.push(`SECRET-L${i}-${k}`, `SECRET-T${i}-${k}`);
  everyone.forEach((c, i) => {
    const v = c.view();
    const hand = [...v.hand.lines, ...v.hand.things].map((p) => p.text);
    assert.equal(hand.length, 6);
    assert.ok(hand.every((t) => !t.startsWith(`SECRET-L${i}-`) && !t.startsWith(`SECRET-T${i}-`)), 'own parts in own hand');
    const s = json(v);
    for (const t of all) if (!hand.includes(t)) assert.ok(!s.includes(`"${t}"`), `${t} leaked to phone ${i}`);
  });
  assert.ok(!tvJson(tv).includes('SECRET-'), 'the TV shows hand text');
  // A billboard someone has built stays private until its duel.
  const v = everyone[1].view();
  everyone[1].send({ t: 'act', type: 'build', payload: { line: v.hand.lines[0].id, thing: v.hand.things[0].id } });
  assert.ok(!tvJson(tv).includes('SECRET-'), 'the TV shows a built billboard early');
  assert.deepEqual(everyone[0].view().built, [everyone[1].view().me], 'who has built is public, never what');
});

test('duel: only the two billboards reach the TV, with no names, and nobody sees a vote early', () => {
  const { everyone, tv, room } = start();
  writeAll(everyone);
  everyone.forEach((c) => {
    const v = c.view();
    c.send({ t: 'act', type: 'build', payload: { line: v.hand.lines[0].id, thing: v.hand.things[0].id } });
  });
  assert.equal(room.state.phase, 'duel');
  const d = tv.last('tv').view.duel;
  const shown = tvJson(tv);
  assert.ok(d.a.line.startsWith('SECRET-') && d.b.thing.startsWith('SECRET-'));
  assert.equal(new Set(shown.match(/SECRET-[LT]\d-\d/g)).size, 4, 'exactly the four texts of the two billboards');
  assert.ok(!('by' in d.a) && !('lineBy' in d.a) && !('thingBy' in d.a), 'no credit before the duel closes');
  assert.ok(!('votes' in d));
  const voter = everyone.find((c) => c.view().eligible);
  assert.equal(voter.send({ t: 'act', type: 'vote', payload: 'a' }).t, 'ack');
  assert.equal(room.state.phase, 'result', 'three players: the one voter closes it');
});

test('a voter\'s pick is only theirs until the duel closes, then it is public', () => {
  const { everyone, tv, room } = start();
  writeAll(everyone);
  everyone.forEach((c) => {
    const v = c.view();
    c.send({ t: 'act', type: 'build', payload: { line: v.hand.lines[0].id, thing: v.hand.things[0].id } });
  });
  const voter = everyone.find((c) => c.view().eligible);
  voter.send({ t: 'act', type: 'vote', payload: 'b' });
  const r = tv.last('tv').view.result;
  assert.equal(room.state.phase, 'result');
  assert.equal(r.winner, 'b');
  assert.ok(r.b.by && 'lineBy' in r.b && 'thingBy' in r.b, 'credit is public once the duel closes');
  assert.equal(r.votes.b.length, 1);
});

test('a spectator never gets a hand, a prompt or a vote', () => {
  const { everyone, room, rooms } = start();
  const code = [...rooms.rooms.keys()][0];
  const late = client(rooms);
  assert.equal(late.send({ t: 'join', code, name: 'Late' }).t, 'ack');
  assert.equal(late.view().me, null);
  assert.ok(!late.view().prompts);
  writeAll(everyone);
  assert.equal(room.state.phase, 'build');
  assert.ok(!late.view().hand);
  assert.ok(!json(late.view()).includes('SECRET-'));
});
