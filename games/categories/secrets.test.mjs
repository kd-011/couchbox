// What Categories must never leak: anyone's answers while the round is being
// written, the categories still to be judged, and how anyone voted before a
// category closes. Drives RoomManager like the other games' secrets tests, so
// it covers the real wire protocol and the TV socket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const games = new Map([['categories', await loadGame(GAMES_DIR, 'categories')]]);

// Round timers run on a fake clock so no real timeout outlives the test.
const fakeTimers = { set() { return 1; }, clear() {} };

let seq = 0;
function client(rooms) {
  const c = { inbox: [], closed: false };
  c.handle = rooms.connect({ send: (m) => c.inbox.push(structuredClone(m)), close: () => { c.closed = true; } });
  c.send = (m) => { const id = ++seq; c.handle.message({ ...m, id }); return c.inbox.findLast((x) => x.id === id); };
  c.last = (t) => c.inbox.findLast((m) => m.t === t);
  c.view = () => c.last('state').view;
  return c;
}

function start() {
  const rooms = new RoomManager({ games, now: () => 1_000_000, timers: fakeTimers });
  const host = client(rooms);
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'categories', variant: 'standard' }).t, 'ack');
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
  const room = rooms.rooms.get(code);
  return { rooms, host, others, everyone, tv, room };
}

const json = (v) => JSON.stringify(v);
const tvJson = (tv) => json(tv.last('tv').view);

// Answers that name their player and category, so a leak can be traced.
function answers(room, i) {
  const L = room.state.letter;
  return room.state.cats.map((_, c) => `${L} SECRET${i}x${c}`);
}

function toWrite(room, host) {
  assert.equal(room.state.phase, 'roll');
  assert.equal(host.send({ t: 'act', type: 'start' }).t, 'ack');
  assert.equal(room.state.phase, 'write');
}

test('while writing, nobody sees another player\'s answers, not even the TV', () => {
  const { everyone, tv, room, host } = start();
  toWrite(room, host);
  assert.equal(everyone[1].send({ t: 'act', type: 'answers', payload: { answers: answers(room, 1) } }).t, 'ack');
  assert.equal(room.state.phase, 'write');
  for (const c of [everyone[0], everyone[2]]) assert.ok(!json(c.view()).includes('SECRET'), 'a phone sees another player\'s answer');
  assert.ok(!tvJson(tv).includes('SECRET'), 'the TV shows an answer while writing');
  assert.ok(json(everyone[1].view()).includes('SECRET1x0'), 'the writer sees their own');
  assert.deepEqual(everyone[0].view().written, [everyone[1].view().me], 'who has sent is public, never what');
});

test('judging shows one category at a time, and the others stay on the server', () => {
  const { everyone, tv, room, host } = start();
  toWrite(room, host);
  everyone.forEach((c, i) => c.send({ t: 'act', type: 'answers', payload: { answers: answers(room, i) } }));
  assert.equal(room.state.phase, 'judge');
  for (const text of [tvJson(tv), ...everyone.map((c) => json(c.view()))]) {
    for (let i = 0; i < 3; i++) assert.ok(text.includes(`SECRET${i}x0`), `answer ${i} of category 0 is on show`);
    for (let c = 1; c < 6; c++) assert.ok(!text.includes(`x${c}"`), `category ${c} answers are public too early`);
  }
});

test('votes are private until the category closes, then the tally is public', () => {
  const { everyone, tv, room, host } = start();
  toWrite(room, host);
  everyone.forEach((c, i) => c.send({ t: 'act', type: 'answers', payload: { answers: answers(room, i) } }));
  const [a, b, c] = everyone;
  const target = c.view().me;
  assert.equal(a.send({ t: 'act', type: 'reject', payload: { id: target, on: true } }).t, 'ack');
  assert.deepEqual(a.view().myRejects, [target]);
  assert.deepEqual(b.view().myRejects, [], 'another phone does not see it');
  assert.ok(!json(tv.last('tv').view).includes('myRejects'));
  assert.ok(!tvJson(tv).includes('"rejects"'), 'no tally on the TV before the close');
  assert.ok(!json(c.view()).includes('"rejects"'), 'the accused does not see the tally either');
  assert.equal(host.send({ t: 'act', type: 'closeVote' }).t, 'ack');
  assert.equal(room.state.phase, 'scored');
  const row = tv.last('tv').view.result.answers.find((x) => x.id === target);
  assert.equal(row.rejects, 1);
  assert.equal(row.of, 2);
});

test('a spectator gets no prompt form and no vote', () => {
  const { everyone, rooms, room, host } = start();
  const code = [...rooms.rooms.keys()][0];
  const late = client(rooms);
  assert.equal(late.send({ t: 'join', code, name: 'Late' }).t, 'ack');
  assert.equal(late.view().me, null);
  toWrite(room, host);
  assert.ok(!late.view().mine);
  everyone.forEach((c, i) => c.send({ t: 'act', type: 'answers', payload: { answers: answers(room, i) } }));
  assert.equal(late.send({ t: 'act', type: 'reject', payload: { id: everyone[1].view().me, on: true } }).t, 'error');
  assert.equal(late.send({ t: 'act', type: 'ready' }).t, 'error');
  assert.ok(!late.view().myRejects || late.view().myRejects.length === 0);
});
