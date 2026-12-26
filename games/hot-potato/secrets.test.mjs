// The fuse is the whole game: how long it is must reach nobody. The holder's
// phone gets a heat level (so it can tick faster), never a time; every other
// phone and the TV get nothing about it. Drives RoomManager the way
// test/rooms.test.mjs does, so it exercises the real wire protocol.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
// Only this game: a sibling folder mid-edit must not fail hot potato's test.
const games = new Map([['hot-potato', await loadGame(GAMES_DIR, 'hot-potato')]]);

function fakeTime() {
  let t = 1_000_000;
  let seq = 0;
  const jobs = new Map();
  return {
    now: () => t,
    // Run every timer that falls due inside the window, in order.
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...jobs.entries()].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        jobs.delete(due[0]);
        t = Math.max(t, due[1].at);
        due[1].fn();
      }
      t = end;
    },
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
  c.id = () => c.state().room.you;
  return c;
}

function startRoom() {
  const clock = fakeTime();
  const rooms = new RoomManager({ games, now: clock.now, timers: clock.timers });
  const host = client(rooms);
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'hot-potato', variant: 'standard' }).t, 'ack');
  const { code } = host.last('joined');
  const others = ['Sam', 'Alex', 'Jo'].map((n) => {
    const c = client(rooms);
    assert.equal(c.send({ t: 'join', code, name: n }).t, 'ack');
    return c;
  });
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  host.send({ t: 'host', op: 'start' });
  const room = rooms.rooms.get(code);
  clock.advance(5_000); // the count-in
  return { rooms, room, clock, everyone: [host, ...others], tv };
}

const holderOf = (room, everyone) => everyone.find((c) => c.id() === room.state.trail.at(-1));
const bare = (view) => !('fuse' in view) && !('heat' in view);

test('secret isolation: only the holder gets a heat level; the table and the TV get nothing', () => {
  const { room, clock, everyone, tv } = startRoom();
  assert.equal(room.state.phase, 'hold');
  const holder = holderOf(room, everyone);
  assert.equal(typeof holder.state().view.heat, 'number');
  for (const c of everyone) {
    if (c === holder) continue;
    assert.ok(bare(c.state().view), 'a phone that is not holding must not get the heat');
  }
  assert.ok(bare(tv.last('tv').view), 'the TV must never get the fuse or the heat');
  clock.advance(Math.floor(room.state.fuse.total * 0.7));
  assert.ok(holder.state().view.heat >= 2, 'the holder feels it climb');
  for (const c of everyone) {
    const raw = JSON.stringify(c.state());
    assert.ok(!raw.includes(String(room.state.fuse.at)) && !raw.includes(`"total":${room.state.fuse.total}`), 'no fuse time on any phone');
  }
  assert.ok(!JSON.stringify(tv.last('tv')).includes(String(room.state.fuse.at)));
});

test('the heat follows the potato: the new holder feels it, the old one stops', () => {
  const { room, clock, everyone, tv } = startRoom();
  clock.advance(Math.floor(room.state.fuse.total * 0.7));
  const from = holderOf(room, everyone);
  const to = everyone.find((c) => c !== from);
  assert.equal(from.send({ t: 'act', type: 'pass', payload: to.id() }).t, 'ack');
  assert.ok(to.state().view.heat >= 2, 'the next hands start hot');
  assert.ok(bare(from.state().view));
  assert.ok(bare(tv.last('tv').view));
});

test('nobody but the holder can pass or set anything off', () => {
  const { room, everyone } = startRoom();
  const holder = holderOf(room, everyone);
  for (const c of everyone) {
    if (c === holder) continue;
    assert.equal(c.send({ t: 'act', type: 'pass', payload: holder.id() }).t, 'error');
    assert.equal(c.send({ t: 'act', type: 'boom', payload: null }).t, 'error');
    assert.equal(c.send({ t: 'act', type: 'heat', payload: null }).t, 'error');
  }
  assert.equal(room.state.phase, 'hold');
});

test('the blast is public: the result reaches the TV and every phone, and the fuse never does', () => {
  const { room, clock, everyone, tv } = startRoom();
  const holder = holderOf(room, everyone);
  clock.advance(room.state.fuse.total + 50);
  assert.equal(room.state.phase, 'boom');
  for (const c of everyone) {
    const v = c.state().view;
    assert.equal(v.result.holder, holder.id());
    assert.ok(bare(v));
  }
  assert.equal(tv.last('tv').view.result.holder, holder.id());
  assert.ok(bare(tv.last('tv').view));
});
