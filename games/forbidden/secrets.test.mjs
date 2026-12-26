// What Forbidden must never leak: the live card (target and forbidden words)
// reaches the clue giver and the other team's phones only, never the clue
// giver's own team and never the room TV. Drives RoomManager so it covers the
// real wire protocol and the TV socket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const games = new Map([['forbidden', await loadGame(GAMES_DIR, 'forbidden')]]);

// Fake timers: a started turn arms a real 60s deadline otherwise, and the
// test process would sit there waiting for it.
function fakeTime() {
  const t = 1_000_000;
  return {
    now: () => t,
    timers: { set() { return 0; }, clear() {} },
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

function start(variant = 'standard') {
  const clock = fakeTime();
  const rooms = new RoomManager({ games, now: clock.now, timers: clock.timers });
  const host = client(rooms);
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'forbidden', variant }).t, 'ack');
  const code = host.last('joined').code;
  const others = ['Sam', 'Alex', 'Jo'].map((n) => {
    const c = client(rooms);
    assert.equal(c.send({ t: 'join', code, name: n }).t, 'ack');
    return c;
  });
  const everyone = [host, ...others];
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  const ids = everyone.map((c) => c.id());
  const r = host.send({
    t: 'host', op: 'setTeams',
    teams: [{ name: 'Red', memberIds: [ids[0], ids[1]] }, { name: 'Blue', memberIds: [ids[2], ids[3]] }],
  });
  assert.equal(r.t, 'ack', JSON.stringify(r));
  assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack');
  return { rooms, everyone, ids, tv, room: rooms.rooms.get(code) };
}

const blob = (v) => JSON.stringify(v);

// A card word counts as held only when it is a string value somewhere in the
// message. Matching the JSON text would also trip on field names (queue, pack,
// seconds, team, round), which is not a leak.
function holdsWord(v, word) {
  if (typeof v === 'string') return v === word;
  if (Array.isArray(v)) return v.some((x) => holdsWord(x, word));
  if (v && typeof v === 'object') return Object.values(v).some((x) => holdsWord(x, word));
  return false;
}

test('before the turn starts no phone and not the TV holds a card', () => {
  const { everyone, tv, room } = start();
  assert.equal(room.state.phase, 'ready');
  for (const c of everyone) assert.equal(c.state().view.card, undefined);
  assert.equal(tv.last('tv').view.card, undefined);
  assert.equal(blob(tv.last('tv').view).includes('"deck"'), false, 'the deck order is never sent');
});

test('during a turn only the giver and the other team hold the card; the TV and the giver\'s team never do', () => {
  const { everyone, ids, tv, room } = start();
  const giverId = room.state.giver;
  const giver = everyone[ids.indexOf(giverId)];
  assert.equal(giver.send({ t: 'act', type: 'start' }).t, 'ack');
  assert.equal(room.state.phase, 'turn');
  const { word, taboo } = room.state.turn.card;
  const activeTeam = room.state.contestants.find((c) => c.id === room.state.active);
  for (const c of everyone) {
    const id = c.id();
    const held = [word, ...taboo].some((w) => holdsWord(c.state(), w));
    if (id === giverId || !activeTeam.memberIds.includes(id)) {
      assert.ok(c.state().view.card, `${id} should see the card`);
      assert.equal(c.state().view.card.word, word);
    } else {
      assert.ok(!held, `${id} is the giver's teammate and must not see the card`);
      assert.equal(c.state().view.card, undefined);
    }
  }
  const tvMsg = tv.last('tv');
  assert.ok(!holdsWord(tvMsg, word), 'the TV holds the target');
  for (const t of taboo) assert.ok(!holdsWord(tvMsg, t), `the TV holds forbidden word ${t}`);
});

test('after the buzzer the recap, and only the recap, reaches the TV and the giver\'s team', () => {
  const clock = fakeTime();
  const rooms = new RoomManager({ games, now: clock.now, timers: clock.timers });
  const host = client(rooms);
  host.send({ t: 'create', name: 'Host', gameId: 'forbidden', variant: 'standard' });
  const code = host.last('joined').code;
  const others = ['Sam', 'Alex', 'Jo'].map((n) => { const c = client(rooms); c.send({ t: 'join', code, name: n }); return c; });
  const everyone = [host, ...others];
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  const ids = everyone.map((c) => c.id());
  host.send({ t: 'host', op: 'setTeams', teams: [{ name: 'Red', memberIds: [ids[0], ids[1]] }, { name: 'Blue', memberIds: [ids[2], ids[3]] }] });
  host.send({ t: 'host', op: 'start' });
  const room = rooms.rooms.get(code);
  const giver = everyone[ids.indexOf(room.state.giver)];
  giver.send({ t: 'act', type: 'start' });
  const played = room.state.turn.card.word;
  giver.send({ t: 'act', type: 'gotIt' });
  assert.equal(host.send({ t: 'act', type: 'endTurn' }).t, 'ack');
  assert.equal(room.state.phase, 'turnEnd');
  const recap = tv.last('tv').view.lastTurn;
  assert.equal(recap.cards[0].word, played, 'the recap shows what was played');
  assert.equal(tv.last('tv').view.card, undefined);
  for (const c of everyone) assert.equal(c.state().view.card, undefined, 'no live card between turns');
});

test('the leak check fails on a card word planted in a view value but not on a field name', () => {
  assert.ok(holdsWord({ t: 'state', view: { card: { word: 'queue', taboo: [] } } }, 'queue'));
  assert.ok(!holdsWord({ t: 'state', view: { queue: 3, round: 1, team: 'Red' } }, 'queue'));
});
