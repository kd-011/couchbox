// A secret number is the whole game: it must reach its holder's phone and
// nothing else (no other phone, not the TV) until the lock turns every card
// over. Drives RoomManager the way test/rooms.test.mjs does, so it exercises
// the real wire protocol, not the engine functions alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const games = new Map([['pecking-order', await loadGame(GAMES_DIR, 'pecking-order')]]);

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
  };
}

let seq = 0;
function client(rooms) {
  const c = { inbox: [], closed: false };
  c.handle = rooms.connect({ send: (m) => c.inbox.push(structuredClone(m)), close: () => { c.closed = true; } });
  c.send = (m) => { const id = ++seq; c.handle.message({ ...m, id }); return c.inbox.findLast((x) => x.id === id); };
  c.last = (t) => c.inbox.findLast((m) => m.t === t);
  c.state = () => c.last('state');
  return c;
}

function start(variant = 'standard') {
  const clock = fakeTime();
  const rooms = new RoomManager({ games, now: clock.now, timers: clock.timers, rng: Math.random });
  const host = client(rooms);
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'pecking-order', variant }).t, 'ack');
  const code = host.last('joined').code;
  const others = ['Sam', 'Alex', 'Jo'].map((n) => {
    const c = client(rooms);
    assert.equal(c.send({ t: 'join', code, name: n }).t, 'ack');
    return c;
  });
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  host.send({ t: 'host', op: 'start' });
  return { rooms, host, others, tv, code, all: [host, ...others] };
}

const text = (m) => JSON.stringify(m);

test('pecking-order: a number reaches its holder only, through clue, order and the lock', () => {
  const { rooms, tv, code, all } = start();
  const room = rooms.rooms.get(code);
  const byId = (c) => c.state().room.you;
  const numbersOf = (c) => c.state().view.mine.map((x) => x.n);

  for (const c of all) {
    const mine = room.state.cards.filter((x) => x.owner === byId(c));
    assert.deepEqual(numbersOf(c), mine.map((x) => x.n), 'you see your own numbers');
    for (const other of room.state.cards.filter((x) => x.owner !== byId(c))) {
      assert.ok(!text(c.state().view).includes(`"n":${other.n},`) && !text(c.state().view).includes(`"n":${other.n}}`), `${byId(c)} was sent ${other.owner}'s number`);
    }
  }
  const tvText = text(tv.last('tv').view);
  assert.ok(!tvText.includes('"n":') && !tvText.includes('"mine"'), 'the TV never sees a number');

  // Ready up, then drag: still nothing public.
  for (const c of all) assert.equal(c.send({ t: 'act', type: 'ready', payload: {} }).t, 'ack');
  assert.equal(room.state.phase, 'order');
  const ids = room.state.placed.slice();
  assert.equal(all[1].send({ t: 'act', type: 'move', payload: { id: ids[0], to: 2 } }).t, 'ack');
  assert.ok(!text(tv.last('tv').view).includes('"n":'));
  for (const c of all) assert.ok(!('result' in c.state().view) || c.state().view.result === null);

  // The lock turns every card over for everyone.
  assert.equal(all[2].send({ t: 'act', type: 'lock' }).t, 'ack');
  assert.equal(room.state.phase, 'result');
  const truth = room.state.cards.map((c) => c.n).sort((a, b) => a - b);
  for (const view of [tv.last('tv').view, ...all.map((c) => c.state().view)]) {
    assert.deepEqual(view.result.cards.map((c) => c.n), truth);
  }
});

test('pecking-order: a typed clue is public, a number in it is refused over the wire', () => {
  const { tv, all, rooms, code } = start();
  const room = rooms.rooms.get(code);
  const card = room.state.cards.find((c) => c.owner === all[1].state().room.you);
  const bad = all[1].send({ t: 'act', type: 'ready', payload: { [card.id]: 'around 40' } });
  assert.equal(bad.t, 'error', text(bad));
  assert.equal(all[1].send({ t: 'act', type: 'ready', payload: { [card.id]: 'a soggy biscuit' } }).t, 'ack');
  assert.equal(tv.last('tv').view.cards.find((c) => c.id === card.id).clue, 'a soggy biscuit');
});
