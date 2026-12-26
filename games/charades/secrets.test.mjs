// The word on the guesser's forehead is the whole game: it must reach the
// guesser's own phone and nothing else (no other phone, not the TV) while
// it is live. Drives RoomManager the way test/rooms.test.mjs does, so it
// exercises the real wire protocol, not the engine functions alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
// Only this game: a sibling folder mid-edit must not fail charades' test.
const games = new Map([['charades', await loadGame(GAMES_DIR, 'charades')]]);

function fakeTime() {
  let t = 1_000_000;
  let seq = 0;
  const jobs = new Map();
  return {
    now: () => t,
    advance(ms) {
      t += ms;
      for (const [id, j] of [...jobs]) if (j.at <= t) { jobs.delete(id); j.fn(); }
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
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'charades', variant: 'standard' }).t, 'ack');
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
  const guesserOf = () => everyone.find((c) => c.id() === room.state.order[room.state.turnIndex]);
  return { clock, room, everyone, tv, guesserOf };
}

// Start the guesser's turn and run the three-second get-ready to Go.
function toPlay(ctx) {
  const g = ctx.guesserOf();
  assert.equal(g.send({ t: 'act', type: 'start' }).t, 'ack');
  assert.equal(ctx.room.state.phase, 'getReady');
  ctx.clock.advance(3000);
  assert.equal(ctx.room.state.phase, 'play');
  return g;
}

const has = (view, word) => JSON.stringify(view).includes(JSON.stringify(word));

test('only the guesser receives the live word; every other phone and the TV never do', () => {
  const ctx = startRoom();
  const g = toPlay(ctx);
  const word = ctx.room.state.word;
  assert.ok(word);
  assert.equal(g.state().view.word, word);
  for (const c of ctx.everyone) {
    if (c === g) continue;
    assert.equal(c.state().view.word, undefined, 'a helper must never receive the word');
    assert.ok(!has(c.state().view, word), 'the word is nowhere in a helper view');
  }
  assert.equal(ctx.tv.last('tv').view.word, undefined, 'the TV must never receive the word');
  assert.ok(!has(ctx.tv.last('tv').view, word), 'the word is nowhere in the TV view');
});

test('the deck order never leaves the server', () => {
  const ctx = startRoom();
  toPlay(ctx);
  for (const c of [...ctx.everyone, ctx.tv]) {
    const m = c.last('state') && c.last('state').view ? c.last('state') : c.last('tv');
    assert.ok(!JSON.stringify(m).includes('"deck"'));
  }
});

test('nothing but the guesser can mark a word: not a helper, not the host, not the TV', () => {
  const ctx = startRoom();
  const g = toPlay(ctx);
  const wordId = ctx.room.state.wordId;
  for (const c of ctx.everyone) {
    if (c === g) continue;
    assert.equal(c.send({ t: 'act', type: 'got', payload: wordId }).t, 'error', 'a helper marked the guesser\'s word');
  }
  assert.equal(ctx.room.state.wordId, wordId);
  assert.equal(g.send({ t: 'act', type: 'got', payload: wordId }).t, 'ack');
  assert.equal(ctx.room.state.wordId, wordId + 1);
});

test('the TV never gets the word, even as the turn ends, until the recap lists the round\'s words', () => {
  const ctx = startRoom();
  const g = toPlay(ctx);
  const live = ctx.room.state.word;
  g.send({ t: 'act', type: 'got', payload: ctx.room.state.wordId });
  const next = ctx.room.state.word;
  assert.ok(!has(ctx.tv.last('tv').view, next));
  ctx.clock.advance(60_000);
  assert.equal(ctx.room.state.phase, 'turnEnd');
  const recap = ctx.tv.last('tv').view.recap;
  assert.deepEqual(recap.got, [live]);
  assert.equal(recap.lastWord, next, 'the word on screen when time ran out is shown once the turn is over');
  assert.equal(ctx.tv.last('tv').view.word, undefined);
});

test('a player who is not in the game sees no word', () => {
  const ctx = startRoom();
  toPlay(ctx);
  const word = ctx.room.state.word;
  const v = games.get('charades').engine.playerView(ctx.room.state, 'someone-else', { players: [], content: {}, now: 0 });
  assert.equal(v.word, undefined);
  assert.ok(!has(v, word));
});
