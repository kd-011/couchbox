// Kings Cup keeps three things off the wrong screens: the cards still to
// come, a pointing vote before the reveal, and a confession before the
// reveal. Drives RoomManager the way test/rooms.test.mjs does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const games = new Map([['kings-cup', await loadGame(GAMES_DIR, 'kings-cup')]]);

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

function start(variant = 'drinking') {
  const rooms = new RoomManager({ games });
  const host = client(rooms);
  host.send({ t: 'create', name: 'Host', gameId: 'kings-cup', variant });
  const code = host.last('joined').code;
  const rest = ['Sam', 'Alex', 'Jo'].map((name) => { const c = client(rooms); c.send({ t: 'join', code, name }); return c; });
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  host.send({ t: 'host', op: 'start' });
  return { rooms, code, room: rooms.rooms.get(code), all: [host, ...rest], tv };
}

const draw = (room, all, rank) => {
  room.state.deck = [{ rank, suit: 'S' }, ...room.state.deck];
  const drawer = all.find((c) => c.me() === room.state.drawer);
  assert.equal(drawer.send({ t: 'act', type: 'draw' }).t, 'ack');
  return drawer;
};

test('nobody, the TV included, ever receives the deck', () => {
  const { room, all, tv } = start();
  const upcoming = JSON.stringify(room.state.deck);
  for (const c of all) {
    assert.ok(!JSON.stringify(c.view()).includes(upcoming));
    assert.ok(!('deck' in c.view()));
  }
  assert.ok(!('deck' in tv.last('tv').view));
});

test('a pointing vote is private until the reveal', () => {
  const { room, all, tv } = start();
  draw(room, all, '5');
  const [a, b] = all;
  const target = all[2].me();
  a.send({ t: 'act', type: 'vote', payload: target });
  for (const c of [b, tv]) {
    const v = c === tv ? tv.last('tv').view : c.view();
    assert.ok(!('votes' in v.play), 'no vote tally in the view');
    assert.ok(!JSON.stringify(v).includes(`"${a.me()}":"${target}"`));
  }
  assert.equal(a.view().play.mine, target);
  assert.equal(b.view().play.mine, null);
  assert.deepEqual(tv.last('tv').view.play.voted, [a.me()]);
});

test('a confession is private until the reveal, and then everyone sees who owned up', () => {
  const { room, all, tv } = start();
  draw(room, all, '6');
  all[0].send({ t: 'act', type: 'answer', payload: true });
  all[1].send({ t: 'act', type: 'answer', payload: false });
  assert.equal(all[0].view().play.mine, true);
  assert.equal(all[2].view().play.mine, null);
  assert.ok(!('answers' in tv.last('tv').view.play));
  all[2].send({ t: 'act', type: 'answer', payload: false });
  all[3].send({ t: 'act', type: 'answer', payload: false });
  assert.equal(room.state.phase, 'result');
  assert.deepEqual(tv.last('tv').view.result.penalised, [all[0].me()]);
});
