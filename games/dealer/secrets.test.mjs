// The card in the dealer's hand is the whole game: it must reach the dealer's
// own phone and nothing else (no other phone, not the TV) until the result
// turns it over. Drives RoomManager the way test/rooms.test.mjs does, so it
// exercises the real wire protocol, not the engine functions alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
// Only this game: a sibling folder mid-edit must not fail dealer's test.
const games = new Map([['dealer', await loadGame(GAMES_DIR, 'dealer')]]);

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
  c.id = () => c.state().room.you;
  return c;
}

function startRoom() {
  const clock = fakeTime();
  const rooms = new RoomManager({ games, now: clock.now, timers: clock.timers });
  const host = client(rooms);
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'dealer', variant: 'standard' }).t, 'ack');
  const { code } = host.last('joined');
  const others = ['Sam', 'Alex', 'Jo'].map((n) => {
    const c = client(rooms);
    assert.equal(c.send({ t: 'join', code, name: n }).t, 'ack');
    return c;
  });
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  host.send({ t: 'host', op: 'start' });
  return { rooms, room: rooms.rooms.get(code), everyone: [host, ...others], tv };
}

const clean = (view) => !('card' in view) && !('deck' in view);

test('secret isolation: only the dealer sees the card, and the TV and the table never do', () => {
  const { room, everyone, tv } = startRoom();
  assert.equal(room.state.phase, 'call1');
  const card = room.state.card;
  const dealerId = room.state.order[room.state.di];
  const dealer = everyone.find((c) => c.id() === dealerId);
  assert.deepEqual(dealer.state().view.card, card);
  for (const c of everyone) {
    if (c === dealer) continue;
    assert.ok(clean(c.state().view), 'a non-dealer must never receive the card');
    assert.ok(!JSON.stringify(c.state().view).includes(`"suit":"${card.suit}","rank":${card.rank}`));
  }
  assert.ok(clean(tv.last('tv').view), 'the TV must never receive the card');
  assert.equal(tv.last('tv').view.board.played.length, 0, 'the card in hand is not on the board yet');
  assert.ok(room.state.deck.length > 0);
  for (const c of [...everyone, tv]) assert.ok(!JSON.stringify(c.last('state') || c.last('tv')).includes('"deck"'), 'the deck order never leaves the server');
});

test('secret isolation: the hint on a wrong call does not leak the card beyond higher or lower', () => {
  const { room, everyone, tv } = startRoom();
  room.state.card = { rank: 11, suit: 'h' };
  const guesser = everyone.find((c) => c.id() === room.state.order[room.state.gi]);
  assert.equal(guesser.send({ t: 'act', type: 'call', payload: 3 }).t, 'ack');
  assert.equal(room.state.phase, 'call2');
  for (const c of everyone) {
    const v = c.state().view;
    assert.equal(v.hint, 'higher');
    if (c.id() !== room.state.order[room.state.di]) assert.ok(clean(v), 'still no card after the first call');
  }
  assert.ok(clean(tv.last('tv').view));
});

test('the result makes the card public to everyone, and puts it on the board', () => {
  const { room, everyone, tv } = startRoom();
  room.state.card = { rank: 11, suit: 'h' };
  const guesser = everyone.find((c) => c.id() === room.state.order[room.state.gi]);
  guesser.send({ t: 'act', type: 'call', payload: 11 });
  assert.equal(room.state.phase, 'result');
  for (const c of everyone) assert.deepEqual(c.state().view.result.card, { rank: 11, suit: 'h' });
  assert.deepEqual(tv.last('tv').view.result.card, { rank: 11, suit: 'h' });
  assert.deepEqual(tv.last('tv').view.board.played, [{ rank: 11, suit: 'h' }]);
  for (const c of [...everyone, tv]) assert.ok(clean(c.last('state') ? c.last('state').view : c.last('tv').view), 'the held-card field is gone again');
});

test('a non-guesser cannot call, and the dealer cannot call their own card', () => {
  const { room, everyone } = startRoom();
  const dealerId = room.state.order[room.state.di];
  const guesserId = room.state.order[room.state.gi];
  for (const c of everyone) {
    if (c.id() === guesserId) continue;
    const r = c.send({ t: 'act', type: 'call', payload: 5 });
    assert.equal(r.t, 'error', `${c.id() === dealerId ? 'dealer' : 'bystander'} call was accepted`);
  }
  assert.equal(room.state.phase, 'call1');
});
