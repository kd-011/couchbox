// Remote play: a player who cannot see the TV says so, and the server then sends
// that player the shared (TV) view next to their own. Deadlines stay with the
// server but wait a latency allowance while a remote player is in the room, and
// a game that only works with everyone in one room (meta.remote === false)
// refuses to start while a remote player is seated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../lib/rooms.mjs';
import { loadGames, publicIndex } from '../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../games', import.meta.url));
const games = await loadGames(GAMES_DIR, { strict: true });

// The call made for each game (docs/DECISIONS.md, 2026-12-06): these cannot be played by someone outside the room.
const TOGETHER = ['charades', 'paranoia', 'reflex', 'salad-bowl', 'tod'];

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
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...jobs.entries()].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        jobs.delete(due[0]);
        t = due[1].at;
        due[1].fn();
      }
      t = end;
    },
  };
}

function setup(gameMap = games) {
  const clock = fakeTime();
  const rooms = new RoomManager({ games: gameMap, now: clock.now, timers: clock.timers, rng: () => 0.5 });
  return { rooms, clock };
}

let seq = 0;
function client(rooms) {
  const c = { inbox: [] };
  c.handle = rooms.connect({ send: (m) => c.inbox.push(structuredClone(m)), close: () => {} });
  c.send = (m) => { const id = ++seq; c.handle.message({ ...m, id }); return c.inbox.findLast((x) => x.id === id); };
  c.last = (t) => c.inbox.findLast((m) => m.t === t);
  c.state = () => c.last('state');
  return c;
}

function hostRoom(rooms, gameId = 'nhie', name = 'Host') {
  const host = client(rooms);
  const r = host.send({ t: 'create', name, gameId, variant: 'standard' });
  assert.equal(r.t, 'ack', JSON.stringify(r));
  return { host, code: host.last('joined').code };
}

function join(rooms, code, name, extra = {}) {
  const c = client(rooms);
  const r = c.send({ t: 'join', code, name, ...extra });
  assert.equal(r.t, 'ack', JSON.stringify(r));
  c.playerId = c.last('joined').playerId;
  return c;
}

function tvOf(rooms, code) {
  const tv = client(rooms);
  assert.equal(tv.send({ t: 'tv', code }).t, 'ack');
  return tv;
}

test('a player can say they cannot see the TV, everyone sees the flag, and they can take it back', () => {
  const { rooms } = setup();
  const { host, code } = hostRoom(rooms);
  const ben = join(rooms, code, 'Ben');
  assert.equal(host.state().room.players.find((p) => p.id === ben.playerId).remote, false);
  assert.equal(ben.send({ t: 'remote', on: true }).t, 'ack');
  assert.equal(host.state().room.players.find((p) => p.id === ben.playerId).remote, true);
  assert.equal(host.state().room.players.find((p) => p.name === 'Host').remote, false);
  assert.equal(ben.send({ t: 'remote', on: false }).t, 'ack');
  assert.equal(host.state().room.players.find((p) => p.id === ben.playerId).remote, false);
});

test('joining can say remote at the door', () => {
  const { rooms } = setup();
  const { host, code } = hostRoom(rooms);
  const cy = join(rooms, code, 'Cy', { remote: true });
  assert.equal(host.state().room.players.find((p) => p.id === cy.playerId).remote, true);
  const away = client(rooms);
  assert.equal(away.send({ t: 'create', name: 'Dee', gameId: 'nhie', variant: 'standard', remote: true }).t, 'ack');
  assert.equal(away.state().room.players[0].remote, true);
});

test('only a remote player is sent the shared view, and it is exactly what the TV gets', () => {
  const { rooms } = setup();
  const { host, code } = hostRoom(rooms, 'imposter');
  const ben = join(rooms, code, 'Ben', { remote: true });
  join(rooms, code, 'Cy');
  const tv = tvOf(rooms, code);
  assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack');
  assert.equal(host.state().tv, undefined, 'a player in the room has the TV on the wall');
  const s = ben.state();
  assert.ok(s.tv, 'the remote player gets the shared view');
  assert.deepEqual(s.tv, tv.last('tv').view);
  assert.ok(s.view, 'and still their own');
  assert.equal(JSON.stringify(s.tv).includes('"word"'), false, 'the shared view never carries a secret');
});

test('flipping the flag mid-game starts and stops the shared view straight away', () => {
  const { rooms } = setup();
  const { host, code } = hostRoom(rooms, 'imposter');
  const ben = join(rooms, code, 'Ben');
  join(rooms, code, 'Cy');
  host.send({ t: 'host', op: 'start' });
  assert.equal(ben.state().tv, undefined);
  ben.send({ t: 'remote', on: true });
  assert.ok(ben.state().tv);
  ben.send({ t: 'remote', on: false });
  assert.equal(ben.state().tv, undefined);
});

test('the shared view reaches a remote player in every game that allows one', () => {
  for (const [id, g] of games) {
    const meta = g.engine.meta;
    if (!(meta.modes || ['pass', 'room']).includes('room') || meta.remote === false) continue;
    const { rooms } = setup();
    const { host, code } = hostRoom(rooms, id);
    const away = join(rooms, code, 'Away', { remote: true });
    for (let i = 0; i < Math.max(meta.minPlayers, 3) - 2; i++) join(rooms, code, `P${i}`);
    const tv = tvOf(rooms, code);
    const r = host.send({ t: 'host', op: 'start' });
    assert.equal(r.t, 'ack', `${id}: ${JSON.stringify(r)}`);
    const s = away.state();
    assert.ok(s.tv, `${id}: a remote player gets the shared view`);
    assert.deepEqual(s.tv, tv.last('tv').view, `${id}: the same one the TV gets`);
    assert.ok(s.view, `${id}: and their own`);
  }
});

test('a game that needs the room refuses to start with a remote player in it, and says who', () => {
  const { rooms } = setup();
  const { host, code } = hostRoom(rooms, 'paranoia');
  join(rooms, code, 'Ben');
  const cy = join(rooms, code, 'Cy', { remote: true });
  const r = host.send({ t: 'host', op: 'start' });
  assert.equal(r.t, 'error');
  assert.equal(r.code, 'remote');
  assert.match(r.message, /Paranoia/);
  assert.match(r.message, /Cy/);
  assert.equal(host.state().room.phase, 'lobby');
  // Once they are in the room, it starts.
  cy.send({ t: 'remote', on: false });
  assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack');
});

test('the same refusal holds for the next game of a Party Night', () => {
  const { rooms } = setup();
  const { host, code } = hostRoom(rooms, 'nhie');
  join(rooms, code, 'Ben');
  join(rooms, code, 'Cy', { remote: true });
  host.send({ t: 'host', op: 'start' });
  assert.equal(host.send({ t: 'host', op: 'standings' }).t, 'ack');
  const r = host.send({ t: 'host', op: 'next', gameId: 'charades' });
  assert.equal(r.t, 'error');
  assert.equal(r.code, 'remote');
  assert.equal(host.send({ t: 'host', op: 'next', gameId: 'wyr' }).t, 'ack');
});

test('with nobody remote the together-only games start as before', () => {
  for (const id of TOGETHER) {
    const { rooms } = setup();
    const { host, code } = hostRoom(rooms, id);
    for (let i = 0; i < Math.max(games.get(id).engine.meta.minPlayers, 3) - 1; i++) join(rooms, code, `P${i}`);
    assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack', id);
  }
});

test('the decision per game is pinned: five need the room, the rest allow a remote player', () => {
  const index = publicIndex(games);
  const together = index.filter((g) => g.remote === false).map((g) => g.id).sort();
  assert.deepEqual(together, [...TOGETHER].sort());
  for (const g of index) assert.equal(typeof g.remote, 'boolean', `${g.id} exposes remote`);
});

/* deadlines */

// A game with one deadline and one move, so the timing can be read off exactly.
function stubGames() {
  const stub = {
    id: 'stub',
    engine: {
      meta: { id: 'stub', name: 'Stub', minPlayers: 2, maxPlayers: 4, modes: ['room'], variants: { standard: '', drinking: '', deadly: '' }, options: [] },
      init: (ctx) => ({ phase: 'play', players: ctx.players, at: ctx.now + 10_000, poked: 0, fired: false }),
      act(state, action) {
        if (action.type === 'poke') state.poked++;
        if (action.type === 'tick') { state.fired = true; state.at = Infinity; }
        return null;
      },
      deadline: (state) => (state.fired ? null : { at: state.at, type: 'tick' }),
      playerView: (state) => ({ phase: state.phase, poked: state.poked, fired: state.fired }),
      tvView: (state) => ({ phase: state.phase, poked: state.poked, fired: state.fired }),
      hostActions: () => [],
    },
    content: {},
    rules: '',
    files: [],
    curated: new Map(),
  };
  return new Map([['stub', stub]]);
}

function stubRoom({ remote, rtt }) {
  const { rooms, clock } = setup(stubGames());
  const { host, code } = hostRoom(rooms, 'stub');
  const away = join(rooms, code, 'Away', { remote });
  if (rtt !== undefined) away.send({ t: 'ping', c: clock.now(), rtt });
  assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack');
  const view = () => host.state().view;
  return { rooms, clock, host, away, view };
}

test('pong echoes the client stamp so the client can measure its round trip', () => {
  const { rooms } = setup();
  const c = client(rooms);
  c.handle.message({ t: 'ping', c: 12345 });
  const pong = c.last('pong');
  assert.equal(pong.c, 12345);
  assert.ok(Number.isFinite(pong.now));
});

test('a deadline with nobody remote fires exactly on time', () => {
  const { clock, view } = stubRoom({ remote: false, rtt: 800 });
  clock.advance(10_000);
  assert.equal(view().fired, true);
});

test('with a remote player the deadline waits out their latency, so a late tap still counts', () => {
  const { clock, host, view } = stubRoom({ remote: true, rtt: 800 });
  clock.advance(10_000);
  assert.equal(view().fired, false, 'the server holds the deadline for the slow link');
  assert.equal(host.send({ t: 'act', type: 'poke' }).t, 'ack');
  assert.equal(view().poked, 1, 'a tap that left on time and arrived late is applied');
  clock.advance(1_200);
  assert.equal(view().fired, true, 'but the wait is bounded');
});

test('the allowance is capped, so a client cannot stall a room by claiming a huge round trip', () => {
  const { clock, view } = stubRoom({ remote: true, rtt: 600_000 });
  clock.advance(10_000 + 3_001);
  assert.equal(view().fired, true);
});

test('a remote player who has not reported a round trip still gets a small allowance', () => {
  const { clock, view } = stubRoom({ remote: true });
  clock.advance(10_000);
  assert.equal(view().fired, false);
  clock.advance(500);
  assert.equal(view().fired, true);
});

test('the allowance is gone once the remote player is back in the room', () => {
  const { clock, away, view } = stubRoom({ remote: true, rtt: 800 });
  away.send({ t: 'remote', on: false });
  clock.advance(10_000);
  assert.equal(view().fired, true);
});
