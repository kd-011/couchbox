// What must stay off a screen until it is time: the odd-one-out grid (only the
// two duelists, only at the signal), the plan behind the signal (delay, cues,
// deadline), and who a backer backed (hidden until the result). Drives
// RoomManager the way test/rooms.test.mjs does, so it checks the real wire
// protocol, not just the engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const games = new Map([['reflex', await loadGame(GAMES_DIR, 'reflex')]]);

function fakeTime() {
  let t = 1_000_000;
  let seq = 0;
  const jobs = new Map();
  return {
    now: () => t,
    // Run every timer that falls due in the next `ms`, in order, moving the clock as it goes.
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
  c.view = () => (c.last('state') || {}).view;
  c.id = () => c.last('state').room.you;
  return c;
}

function startRoom(types = ['odd']) {
  const clock = fakeTime();
  const rooms = new RoomManager({ games, now: clock.now, timers: clock.timers });
  const host = client(rooms);
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'reflex', variant: 'standard', options: { types } }).t, 'ack');
  const { code } = host.last('joined');
  const others = ['Sam', 'Alex', 'Jo'].map((n) => {
    const c = client(rooms);
    assert.equal(c.send({ t: 'join', code, name: n }).t, 'ack');
    return c;
  });
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  host.send({ t: 'host', op: 'start' });
  const everyone = [host, ...others];
  const room = rooms.rooms.get(code);
  const byId = (id) => everyone.find((c) => c.id() === id);
  return { clock, rooms, room, everyone, tv, host, byId };
}

const tvView = (tv) => tv.last('tv').view;

// Skip backing, then run the clock until the signal.
function toSignal(r) {
  assert.equal(r.room.state.phase, 'back');
  assert.equal(r.host.send({ t: 'act', type: 'start', payload: null }).t, 'ack');
  for (let i = 0; i < 40 && r.room.state.phase !== 'go'; i++) r.clock.advance(250);
  assert.equal(r.room.state.phase, 'go');
}

test('the odd-one-out grid reaches the two duelists at the signal, and nobody else', () => {
  const r = startRoom(['odd']);
  const { a, b } = r.room.state.duel;
  const duelists = [a, b];
  for (let i = 0; i < 60 && r.room.state.phase !== 'go'; i++) {
    if (r.room.state.phase === 'back') assert.equal(r.host.send({ t: 'act', type: 'start', payload: null }).t, 'ack');
    else {
      for (const c of [...r.everyone]) assert.ok(!('cells' in c.view()), `the grid reached ${c.id()} before the signal`);
      assert.ok(!('cells' in tvView(r.tv)), 'the grid reached the TV before the signal');
      r.clock.advance(400);
    }
  }
  assert.equal(r.room.state.phase, 'go');
  for (const c of r.everyone) {
    const has = Array.isArray(c.view().cells);
    assert.equal(has, duelists.includes(c.id()), `${c.id()}: grid ${has ? 'sent' : 'missing'}`);
  }
  assert.ok(!('cells' in tvView(r.tv)), 'the room TV never shows the answer');
  for (const c of [...r.everyone, r.tv]) {
    const json = JSON.stringify(c.last('state') || c.last('tv'));
    assert.ok(!json.includes('oddAt'), 'the odd cell index is server-side only');
  }
});

test('the plan behind the signal never leaves the server', () => {
  const r = startRoom(['decoy']);
  for (let i = 0; i < 30 && r.room.state.phase !== 'result'; i++) {
    for (const c of [...r.everyone, r.tv]) {
      const json = JSON.stringify(c.last('state') || c.last('tv'));
      for (const key of ['cues', 'goAt', '"due"']) assert.ok(!json.includes(key), `${key} leaked in ${r.room.state.phase}`);
      const v = (c.last('state') || c.last('tv')).view;
      if (['wait', 'decoy', 'go'].includes(r.room.state.phase)) assert.ok(!v.timer, `a timer in the ${r.room.state.phase} view would give the delay away`);
    }
    if (r.room.state.phase === 'back') r.host.send({ t: 'act', type: 'start', payload: null });
    else r.clock.advance(300);
  }
});

test('who a backer backed stays hidden until the result', () => {
  const r = startRoom(['tap']);
  const { a, b } = r.room.state.duel;
  const bystanders = r.everyone.filter((c) => c.id() !== a && c.id() !== b);
  assert.equal(bystanders.length, 2);
  assert.equal(bystanders[0].send({ t: 'act', type: 'back', payload: a }).t, 'ack');
  assert.equal(r.room.state.phase, 'back');
  for (const c of [...r.everyone, r.tv]) {
    const v = (c.last('state') || c.last('tv')).view;
    assert.deepEqual(v.backed, [bystanders[0].id()]);
    assert.ok(!JSON.stringify(v).includes('"backers"') && !JSON.stringify(v).includes('"backs"'), 'whom they backed is not in any view yet');
  }
  assert.equal(bystanders[1].send({ t: 'act', type: 'back', payload: b }).t, 'ack');
  assert.equal(r.room.state.phase, 'ready');
  for (let i = 0; i < 60 && r.room.state.phase !== 'go'; i++) r.clock.advance(250);
  assert.equal(r.room.state.phase, 'go');
  r.clock.advance(500);
  assert.equal(r.byId(a).send({ t: 'act', type: 'tap', payload: { ms: 240 } }).t, 'ack');
  assert.equal(r.byId(b).send({ t: 'act', type: 'tap', payload: { ms: 400 } }).t, 'ack');
  assert.equal(r.room.state.phase, 'result');
  assert.deepEqual(tvView(r.tv).result.backers, { [a]: [bystanders[0].id()], [b]: [bystanders[1].id()] });
});

test('nobody else can tap for a duelist, in a room or by naming them', () => {
  const r = startRoom(['tap']);
  const { a, b } = r.room.state.duel;
  toSignal(r);
  r.clock.advance(600);
  const bystander = r.everyone.find((c) => c.id() !== a && c.id() !== b);
  assert.equal(bystander.send({ t: 'act', type: 'tap', payload: { ms: 300, as: a } }).t, 'error');
  assert.equal(bystander.send({ t: 'act', type: 'tap', payload: { ms: 300 } }).t, 'error');
  assert.equal(r.byId(a).send({ t: 'act', type: 'tap', payload: { ms: 300, as: b } }).t, 'ack');
  assert.ok(r.room.state.duel.rep[a], 'credited to the phone that sent it');
  assert.ok(!r.room.state.duel.rep[b], 'never to the player it named');
});

test('a phone cannot report a time longer than the signal has been up', () => {
  const r = startRoom(['tap']);
  const { a } = r.room.state.duel;
  toSignal(r);
  r.clock.advance(200);
  assert.equal(r.byId(a).send({ t: 'act', type: 'tap', payload: { ms: 9000 } }).t, 'error');
  assert.ok(!r.room.state.duel.rep[a]);
});
