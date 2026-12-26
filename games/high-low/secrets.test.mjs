// What High Low must never leak: the next card before it flips, and any
// player's call before it flips. Drives RoomManager the way the other games'
// secrets tests do, so it covers the real wire protocol and the TV socket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const games = new Map([['high-low', await loadGame(GAMES_DIR, 'high-low')]]);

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
  const rooms = new RoomManager({ games, now: () => 1_000_000 });
  const host = client(rooms);
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'high-low', variant }).t, 'ack');
  const code = host.last('joined').code;
  const others = ['Sam', 'Alex'].map((n) => {
    const c = client(rooms);
    assert.equal(c.send({ t: 'join', code, name: n }).t, 'ack');
    return c;
  });
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack');
  return { rooms, host, others, everyone: [host, ...others], tv, room: rooms.rooms.get(code) };
}

const seen = (s, text) => s.includes(text);

test('the next card never reaches a phone or the TV before the flip', () => {
  const { everyone, tv, room } = start();
  const next = room.state.shoe[0];
  assert.match(next, /^\d{1,2}[SHDC]$/);
  const upcoming = `"${next}"`;
  for (const c of everyone) assert.ok(!seen(JSON.stringify(c.state().view), upcoming), 'a phone holds the next card');
  assert.ok(!seen(JSON.stringify(tv.last('tv').view), upcoming), 'the TV holds the next card');
  // A call changes nothing about that until the last one lands.
  everyone[0].send({ t: 'act', type: 'call', payload: 'higher' });
  everyone[1].send({ t: 'act', type: 'call', payload: 'lower' });
  assert.equal(room.state.phase, 'call');
  for (const c of everyone) assert.ok(!seen(JSON.stringify(c.state().view), upcoming));
  assert.ok(!seen(JSON.stringify(tv.last('tv').view), upcoming));
});

test('nobody sees another player\'s call before the flip, not even the TV', () => {
  const { everyone, tv, room } = start();
  const [a, b, c] = everyone;
  a.send({ t: 'act', type: 'call', payload: 'higher' });
  b.send({ t: 'act', type: 'call', payload: 'lower' });
  assert.equal(room.state.phase, 'call');
  assert.equal(a.state().view.myCall, 'higher');
  assert.equal(b.state().view.myCall, 'lower');
  assert.equal(c.state().view.myCall, null);
  assert.ok(!seen(JSON.stringify(a.state().view), 'lower'), 'a sees b\'s call');
  assert.ok(!seen(JSON.stringify(b.state().view), 'higher'), 'b sees a\'s call');
  assert.ok(!seen(JSON.stringify(c.state().view), 'higher') && !seen(JSON.stringify(c.state().view), 'lower'));
  const tvView = JSON.stringify(tv.last('tv').view);
  assert.ok(!seen(tvView, 'higher') && !seen(tvView, 'lower'), 'the TV sees a call');
  assert.deepEqual(tv.last('tv').view.called.length, 2, 'the TV may count who has called');
});

test('once the card flips, the TV and every phone get the calls and the card', () => {
  const { everyone, tv, room } = start();
  const next = room.state.shoe[0];
  everyone.forEach((c, i) => c.send({ t: 'act', type: 'call', payload: i ? 'lower' : 'higher' }));
  assert.equal(room.state.phase, 'reveal');
  for (const v of [tv.last('tv').view, ...everyone.map((c) => c.state().view)]) {
    assert.equal(v.reveal.card, next);
    assert.equal(Object.keys(v.reveal.outcomes).length, 3);
  }
  const after = JSON.stringify(tv.last('tv').view);
  assert.ok(seen(after, '"higher"') && seen(after, '"lower"'));
});

test('a spectator never gets a player\'s call', () => {
  const { everyone, room, rooms } = start();
  const code = [...rooms.rooms.keys()][0];
  const late = client(rooms);
  assert.equal(late.send({ t: 'join', code, name: 'Late' }).t, 'ack');
  everyone[0].send({ t: 'act', type: 'call', payload: 'higher' });
  assert.equal(room.state.phase, 'call');
  assert.ok(!seen(JSON.stringify(late.state().view), 'higher'));
  assert.equal(late.state().view.me, null);
});
