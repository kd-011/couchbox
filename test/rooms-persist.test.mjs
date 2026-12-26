// Rooms survive a restart or deploy: the room manager snapshots to plain files
// under data/ (lib/snapshots.mjs) and restores them at start-up. A restart is
// simulated by booting a second RoomManager on the same directory with a clock
// that moved on, which is all a real restart is from the manager's side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../lib/rooms.mjs';
import { makeSnapshotStore, SNAPSHOT_VERSION } from '../lib/snapshots.mjs';
import { loadGames } from '../lib/registry.mjs';
import * as rt from '../games/_kit/runtime.js';

const GAMES_DIR = fileURLToPath(new URL('../games', import.meta.url));
const games = await loadGames(GAMES_DIR, { strict: true });
const START = 1_700_000_000_000;
const MIN = 60_000;

function fakeTime(start = START) {
  let t = start;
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

function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'games-persist-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// One server "process": a manager on `dir`, a clock that starts at `start`.
function boot(dir, { start = START, opts = {} } = {}) {
  const logs = [];
  const clock = fakeTime(start);
  const store = makeSnapshotStore({ dir, log: (m) => logs.push(m) });
  const rooms = new RoomManager({ games, now: clock.now, timers: clock.timers, store, log: (m) => logs.push(m), ...opts });
  return { rooms, clock, store, logs };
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

function setupRoom(rooms, gameId, n, variant = 'standard') {
  const host = client(rooms);
  const r = host.send({ t: 'create', name: 'P0', gameId, variant });
  assert.equal(r.t, 'ack', JSON.stringify(r));
  host.creds = host.last('joined');
  const code = host.creds.code;
  const seats = [host];
  for (let i = 1; i < n; i++) {
    const c = client(rooms);
    assert.equal(c.send({ t: 'join', code, name: `P${i}` }).t, 'ack');
    c.creds = c.last('joined');
    seats.push(c);
  }
  return { code, seats, host };
}

// Everyone's phone and a TV come back after a restart, by token, like the real client does.
function reattach(rooms, code, seats) {
  const back = seats.map((s) => {
    const c = client(rooms);
    const r = c.send({ t: 'join', code, token: s.creds.token });
    assert.equal(r.t, 'ack', `rejoin: ${JSON.stringify(r)}`);
    assert.equal(c.last('joined').playerId, s.creds.playerId, 'same seat');
    c.creds = s.creds;
    return c;
  });
  const tv = client(rooms);
  assert.equal(tv.send({ t: 'tv', code }).t, 'ack');
  return { back, tv };
}

// Drive a room with the engine's bots. Returns false when nothing could move.
function lcg(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }
function step(rooms, clock, code, byId, rand) {
  const room = rooms.rooms.get(code);
  const g = games.get(room.gameId);
  const ctx = rooms.ctx(room);
  const moves = [];
  for (const who of [null, ...rooms.inGameIds(room)]) {
    const a = g.engine.bot(room.state, who, ctx);
    if (a) moves.push({ who: who ?? room.hostId, a });
  }
  const d = rt.deadlineOf(g.engine, room.state);
  if (!moves.length || (d && rand() < 0.1)) {
    if (!d) return false;
    clock.advance(Math.max(1, d.at - rooms.now()));
    return true;
  }
  const { who, a } = moves[Math.floor(rand() * moves.length)];
  const r = byId.get(who).send({ t: 'act', type: a.type, payload: a.payload ?? null });
  assert.equal(r.t, 'ack', `${room.gameId}: bot move ${JSON.stringify(a)} by ${who} in ${room.state.phase}: ${JSON.stringify(r)}`);
  clock.advance(400);
  return true;
}

/* the store */

test('the store writes atomically, owner-only, and reads back what it wrote', (t) => {
  const dir = join(tmp(t), 'data');
  const logs = [];
  const store = makeSnapshotStore({ dir, log: (m) => logs.push(m) });
  store.saveRoom('ABCD', { hello: 'world' });
  store.saveClock({ wallAt: 5, skew: 3 });
  assert.equal(statSync(dir).mode & 0o777, 0o700, 'the data directory is private');
  assert.equal(statSync(join(dir, 'rooms', 'ABCD.json')).mode & 0o777, 0o600, 'a snapshot is readable by the service user only');
  assert.equal(statSync(join(dir, 'clock.json')).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(join(dir, 'rooms')), ['ABCD.json'], 'no temp file is left behind');
  const loaded = store.load();
  assert.deepEqual(loaded.clock, { wallAt: 5, skew: 3 });
  assert.deepEqual(loaded.rooms, [{ code: 'ABCD', data: { hello: 'world' } }]);
  store.removeRoom('ABCD');
  assert.deepEqual(readdirSync(join(dir, 'rooms')), []);
  assert.deepEqual(logs, []);
});

test('a corrupt or version-mismatched snapshot is skipped with a log line, never a crash', (t) => {
  const dir = tmp(t);
  const logs = [];
  const store = makeSnapshotStore({ dir, log: (m) => logs.push(m) });
  store.saveRoom('GOOD', { n: 1 });
  writeFileSync(join(dir, 'rooms', 'BADJ.json'), '{"v":1,"room":{"trunc');
  writeFileSync(join(dir, 'rooms', 'OLDV.json'), JSON.stringify({ v: SNAPSHOT_VERSION + 1, room: {} }));
  writeFileSync(join(dir, 'rooms', 'noise.txt'), 'not a snapshot');
  writeFileSync(join(dir, 'clock.json'), 'garbage');
  const loaded = store.load();
  assert.deepEqual(loaded.rooms.map((r) => r.code), ['GOOD']);
  assert.equal(loaded.clock, null, 'a corrupt clock is no clock');
  assert.ok(logs.some((l) => /BADJ/.test(l) && /corrupt/i.test(l)), logs.join('\n'));
  assert.ok(logs.some((l) => /OLDV/.test(l) && /version/i.test(l)), logs.join('\n'));
  assert.ok(!existsSync(join(dir, 'rooms', 'BADJ.json')), 'a skipped file does not come back on every start');
});

/* restart, mid-game */

test('a restart mid-game: same seats, same game, same night, same settings', (t) => {
  const dir = tmp(t);
  const a = boot(dir);
  const { code, seats, host } = setupRoom(a.rooms, 'mlt', 4, 'drinking');
  host.send({ t: 'host', op: 'setOptions', options: { rounds: 7 } });
  host.send({ t: 'host', op: 'setTeams', teams: [{ name: 'Red', memberIds: [seats[0].creds.playerId, seats[1].creds.playerId] }, { name: 'Blue', memberIds: [seats[2].creds.playerId, seats[3].creds.playerId] }] });
  host.send({ t: 'host', op: 'queueAdd', gameId: 'imposter' });
  host.send({ t: 'host', op: 'queueAdd', gameId: 'wyr' });
  seats[1].send({ t: 'profile', name: 'Renamed', color: '#4dabf7' });
  assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack');
  const byId = new Map(seats.map((s) => [s.creds.playerId, s]));
  const rand = lcg(7);
  for (let i = 0; i < 12; i++) step(a.rooms, a.clock, code, byId, rand);
  const before = a.rooms.rooms.get(code);
  const snap = {
    state: structuredClone(before.state), night: structuredClone(before.night), options: before.options, variant: before.variant,
    teams: before.teams, hostId: before.hostId, stage: before.stage, ledger: structuredClone(before.ledger), gameId: before.gameId,
    players: [...before.players.values()].map(({ id, token, name, color, avatar }) => ({ id, token, name, color, avatar })),
  };
  a.rooms.saveAll();

  // The process is gone. Five minutes later the next one starts.
  const b = boot(dir, { start: START + 12 * 400 + 5 * MIN });
  assert.equal(b.rooms.restore(), 1);
  const room = b.rooms.rooms.get(code);
  assert.ok(room, 'the room is back under the same code');
  assert.deepEqual(room.state, snap.state, 'game state is exactly where it was');
  assert.deepEqual(room.night, snap.night);
  assert.deepEqual(room.options, snap.options);
  assert.deepEqual(room.teams, snap.teams);
  assert.deepEqual(room.ledger, snap.ledger);
  assert.equal(room.variant, snap.variant);
  assert.equal(room.hostId, snap.hostId);
  assert.equal(room.stage, snap.stage);
  assert.equal(room.gameId, snap.gameId);
  assert.deepEqual([...room.players.values()].map(({ id, token, name, color, avatar }) => ({ id, token, name, color, avatar })), snap.players);
  assert.ok([...room.players.values()].every((p) => !p.connected && p.sockets.size === 0), 'nobody is connected until they come back');

  const { back, tv } = reattach(b.rooms, code, seats);
  assert.equal(back[0].state().room.hostId, snap.hostId, 'the host is still the host');
  assert.equal(back[0].state().room.phase, 'game');
  assert.equal(tv.last('tv').room.code, code);
  assert.ok(tv.last('tv').view, 'the TV shows the game');
  // The client drops a state whose seq is not newer than the last one it saw.
  assert.ok(back[0].state().seq > a.rooms.rooms.get(code).seq, 'seq only ever goes up across a restart');

  const byId2 = new Map(back.map((s) => [s.creds.playerId, s]));
  for (let i = 0; i < 30; i++) if (!step(b.rooms, b.clock, code, byId2, rand)) break;
  assert.notDeepEqual(b.rooms.rooms.get(code).state, snap.state, 'play carried on');
});

test('a tap resent after a restart with the same rid is not applied twice', (t) => {
  const dir = tmp(t);
  const a = boot(dir);
  const { code, seats, host } = setupRoom(a.rooms, 'mlt', 3);
  host.send({ t: 'host', op: 'start' });
  const target = seats[1].creds.playerId;
  assert.equal(host.send({ t: 'act', type: 'vote', payload: target, rid: 'abc123' }).t, 'ack');
  a.rooms.saveAll();
  const b = boot(dir, { start: START + 2000 });
  b.rooms.restore();
  const { back } = reattach(b.rooms, code, seats);
  const seqBefore = b.rooms.rooms.get(code).seq;
  const again = back[0].send({ t: 'act', type: 'vote', payload: target, rid: 'abc123' });
  assert.equal(again.t, 'ack', 'answered, not rejected as a second vote');
  assert.equal(b.rooms.rooms.get(code).seq, seqBefore, 'and not applied or broadcast again');
});

test('time the server spent down does not eat a running timer', (t) => {
  const dir = tmp(t);
  const a = boot(dir);
  const { code, seats, host } = setupRoom(a.rooms, 'imposter', 4);
  host.send({ t: 'host', op: 'start' });
  // Everyone sees their card: the discussion timer starts.
  for (const s of seats) s.send({ t: 'act', type: 'seen', payload: null });
  const room = a.rooms.rooms.get(code);
  const d0 = rt.deadlineOf(games.get('imposter').engine, room.state);
  assert.ok(d0, `imposter should be on a timer, phase ${room.state.phase}`);
  const remaining = d0.at - a.rooms.now();
  assert.ok(remaining > 60_000);
  a.clock.advance(20_000);
  a.rooms.saveAll();
  const left = d0.at - a.rooms.now();

  const b = boot(dir, { start: START + 20_000 + 8 * MIN }); // down for eight minutes
  b.rooms.restore();
  reattach(b.rooms, code, seats);
  const room2 = b.rooms.rooms.get(code);
  const d1 = rt.deadlineOf(games.get('imposter').engine, room2.state);
  assert.equal(d1.at - b.rooms.now(), left, 'the same time is left on the clock as when the server went down');
  const phase = room2.state.phase;
  b.clock.advance(left - 1000);
  assert.equal(room2.state.phase, phase, 'it has not fired early');
  b.clock.advance(2000);
  assert.notEqual(room2.state.phase, phase, 'and it fires when the time left runs out');
});

test('rooms still expire: nobody back within the empty window closes the room', (t) => {
  const dir = tmp(t);
  const a = boot(dir);
  const { code } = setupRoom(a.rooms, 'imposter', 3);
  a.rooms.saveAll();
  const b = boot(dir, { start: START + 2 * MIN });
  b.rooms.restore();
  assert.ok(b.rooms.rooms.has(code));
  b.clock.advance(14 * MIN);
  b.rooms.sweep();
  assert.ok(b.rooms.rooms.has(code), 'still inside the empty window');
  b.clock.advance(2 * MIN);
  b.rooms.sweep();
  assert.ok(!b.rooms.rooms.has(code), 'closed once the window passes');
  b.rooms.flush();
  assert.deepEqual(readdirSync(join(dir, 'rooms')), [], 'and its file is gone');
});

test('a server that was down longer than rooms live drops them, with a log line', (t) => {
  const dir = tmp(t);
  const a = boot(dir);
  const { code } = setupRoom(a.rooms, 'imposter', 3);
  a.rooms.saveAll();
  const b = boot(dir, { start: START + 3 * 60 * MIN });
  assert.equal(b.rooms.restore(), 0);
  assert.ok(!b.rooms.rooms.has(code));
  assert.ok(b.logs.some((l) => /expired while down|too long/i.test(l)), b.logs.join('\n'));
  assert.deepEqual(readdirSync(join(dir, 'rooms')), []);
});

test('a snapshot that no longer fits the code is skipped, the rest come back', (t) => {
  const dir = tmp(t);
  const a = boot(dir);
  const one = setupRoom(a.rooms, 'imposter', 3);
  const two = setupRoom(a.rooms, 'mlt', 3);
  a.rooms.saveAll();
  const path = join(dir, 'rooms', `${two.code}.json`);
  const rec = JSON.parse(readFileSync(path, 'utf8'));
  rec.data.gameId = 'a-game-that-was-removed';
  writeFileSync(path, JSON.stringify(rec));
  const b = boot(dir, { start: START + 1000 });
  assert.equal(b.rooms.restore(), 1);
  assert.ok(b.rooms.rooms.has(one.code));
  assert.ok(!b.rooms.rooms.has(two.code));
  assert.ok(b.logs.some((l) => l.includes(two.code) && /skip/i.test(l)), b.logs.join('\n'));
});

test('a game whose engine can no longer read its saved state is skipped, not served broken', (t) => {
  const dir = tmp(t);
  const a = boot(dir);
  const { code, host } = setupRoom(a.rooms, 'imposter', 3);
  host.send({ t: 'host', op: 'start' });
  a.rooms.saveAll();
  const path = join(dir, 'rooms', `${code}.json`);
  const rec = JSON.parse(readFileSync(path, 'utf8'));
  rec.data.state = { phase: 'from-an-older-engine' };
  writeFileSync(path, JSON.stringify(rec));
  const b = boot(dir, { start: START + 1000 });
  assert.equal(b.rooms.restore(), 0);
  assert.ok(b.logs.some((l) => l.includes(code) && /skip/i.test(l)), b.logs.join('\n'));
});

test('after a crash the last snapshot can be behind: seq still ends up ahead of what phones have seen', (t) => {
  const dir = tmp(t);
  const a = boot(dir);
  const { code, seats, host } = setupRoom(a.rooms, 'imposter', 3);
  a.rooms.saveAll();
  // Five more broadcasts that never reach the disk, then the process dies without a SIGTERM save.
  for (let i = 0; i < 5; i++) host.send({ t: 'profile', name: `Host${i}` });
  const seen = a.rooms.rooms.get(code).seq;
  const b = boot(dir, { start: START + 1000 });
  b.rooms.restore();
  const { back } = reattach(b.rooms, code, seats);
  assert.ok(back[0].state().seq > seen, `${back[0].state().seq} must beat ${seen}, or phones throw the state away as stale`);
});

/* when it writes */

test('writes are debounced after changes, immediate on saveAll, and a closed room is deleted', (t) => {
  const dir = tmp(t);
  const a = boot(dir, { opts: { saveDebounceMs: 1000 } });
  const roomsDir = join(dir, 'rooms');
  const { code, seats, host } = setupRoom(a.rooms, 'imposter', 3);
  assert.ok(!existsSync(join(roomsDir, `${code}.json`)), 'nothing is written in the middle of a burst');
  a.clock.advance(1100);
  assert.ok(existsSync(join(roomsDir, `${code}.json`)), 'written once the debounce passes');
  const file = join(roomsDir, `${code}.json`);
  const before = readFileSync(file, 'utf8');
  host.send({ t: 'host', op: 'start' });
  assert.equal(readFileSync(file, 'utf8'), before, 'the change is not on disk yet');
  a.rooms.saveAll();
  assert.notEqual(readFileSync(file, 'utf8'), before, 'saveAll (SIGTERM) writes straight away');
  for (const s of seats) s.send({ t: 'leave' });
  assert.ok(!a.rooms.rooms.has(code), 'everyone left, the room closed');
  a.clock.advance(1100);
  assert.ok(!existsSync(file), 'a closed room leaves no file behind');
});

/* every game */

for (const [id, g] of games) {
  if (!(g.engine.meta.modes || ['pass', 'room']).includes('room')) continue;
  for (const variant of ['standard', 'deadly']) {
    test(`${id}/${variant}: mid-round state round-trips through a snapshot and play continues`, (t) => {
      const dir = tmp(t);
      const m = g.engine.meta;
      const n = Math.max(m.minPlayers, Math.min(4, m.maxPlayers));
      const a = boot(dir);
      const { code, seats, host } = setupRoom(a.rooms, id, n, variant);
      assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack');
      const byId = new Map(seats.map((s) => [s.creds.playerId, s]));
      const rand = lcg(id.length * 31 + variant.length);
      for (let i = 0; i < 40; i++) {
        if (a.rooms.rooms.get(code).state.$over) break;
        if (!step(a.rooms, a.clock, code, byId, rand)) break;
      }
      const room = a.rooms.rooms.get(code);
      const stateBefore = structuredClone(room.state);
      const viewsBefore = new Map(seats.map((s) => [s.creds.playerId, structuredClone(rt.playerViewOf(g.engine, room.state, s.creds.playerId, a.rooms.ctx(room)))]));
      const tvBefore = structuredClone(rt.tvViewOf(g.engine, room.state, a.rooms.ctx(room)));
      const deadline = rt.deadlineOf(g.engine, room.state);
      const delay = deadline ? deadline.at - a.rooms.now() : null;
      a.rooms.saveAll();

      const b = boot(dir, { start: a.clock.now() + 9 * MIN });
      assert.equal(b.rooms.restore(), 1, b.logs.join('\n'));
      const room2 = b.rooms.rooms.get(code);
      assert.deepEqual(room2.state, stateBefore, 'state survives the snapshot unchanged');
      const { back, tv } = reattach(b.rooms, code, seats);
      for (const s of back) {
        assert.equal(s.state().viewError, null);
        assert.deepEqual(s.state().view, viewsBefore.get(s.creds.playerId), 'each phone sees what it saw');
      }
      assert.deepEqual(tv.last('tv').view, tvBefore, 'the TV sees what it saw');

      if (deadline && delay > 1) {
        b.clock.advance(delay - 1);
        assert.deepEqual(b.rooms.rooms.get(code).state, stateBefore, 'a timer the server was down for has not fired early');
      }
      const byId2 = new Map(back.map((s) => [s.creds.playerId, s]));
      let moved = 0;
      for (let i = 0; i < 40; i++) {
        if (b.rooms.rooms.get(code).state.$over) break;
        if (!step(b.rooms, b.clock, code, byId2, rand)) break;
        moved++;
      }
      assert.ok(moved > 0 || stateBefore.$over, `${id}: nothing could move after the restore (phase ${stateBefore.phase})`);
    });
  }
}
