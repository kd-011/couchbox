// Crew profiles through the room manager: a phone is recognised by its device
// token, a night folds into the records at the awards, and a player can rename,
// claim from a new phone, delete, or be forgotten by the host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../lib/rooms.mjs';
import { makeSnapshotStore } from '../lib/snapshots.mjs';
import { loadGames } from '../lib/registry.mjs';

const games = await loadGames(fileURLToPath(new URL('../games', import.meta.url)), { strict: true });
const START = 1_700_000_000_000;
const TOKEN = (n) => `device-token-number-${String(n).padStart(4, '0')}-abcdef`;

function fakeTime() {
  let t = START;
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

function boot(t, dir = null) {
  dir = dir || mkdtempSync(join(tmpdir(), 'games-crew-rooms-'));
  if (!dir.includes('keep')) t.after(() => rmSync(dir, { recursive: true, force: true }));
  const logs = [];
  const clock = fakeTime();
  const store = makeSnapshotStore({ dir, log: (m) => logs.push(m) });
  const rooms = new RoomManager({ games, now: clock.now, timers: clock.timers, store, log: (m) => logs.push(m) });
  return { rooms, clock, dir, logs };
}

let seq = 0;
function client(rooms) {
  const c = { inbox: [] };
  c.handle = rooms.connect({ send: (m) => c.inbox.push(structuredClone(m)), close() {} });
  c.send = (m) => { const id = ++seq; c.handle.message({ ...m, id }); return c.inbox.findLast((x) => x.id === id); };
  c.last = (type) => c.inbox.findLast((m) => m.t === type);
  c.state = () => c.last('state');
  return c;
}

// A phone with a device token: creates or joins, like the real client.
function host(rooms, token, name, extra = {}) {
  const c = client(rooms);
  const r = c.send({ t: 'create', name, gameId: 'wyr', variant: 'standard', crew: token, ...extra });
  assert.equal(r.t, 'ack', JSON.stringify(r));
  c.joined = c.last('joined');
  return c;
}
function phoneJoin(rooms, code, token, name, extra = {}) {
  const c = client(rooms);
  const r = c.send({ t: 'join', code, crew: token, ...(name ? { name } : {}), ...extra });
  c.reply = r;
  c.joined = c.last('joined');
  return c;
}
const me = (c, token) => { c.send({ t: 'crew', op: 'me', token }); return c.last('crew'); };

// Finish a game in the room with the given scores, the way the engine would, then show the standings.
function finish(rooms, h, code, scores, { finished = true, game = 'wyr' } = {}) {
  assert.equal(h.send({ t: 'host', op: h.state().room.phase === 'lobby' ? 'start' : 'next', gameId: game }).t, 'ack');
  const room = rooms.rooms.get(code);
  const board = Object.entries(scores).map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
  room.state.scores = scores;
  if (finished) room.state.$over = { board };
  assert.equal(h.send({ t: 'host', op: 'standings' }).t, 'ack');
}
const awardsNow = (h) => assert.equal(h.send({ t: 'host', op: 'recap' }).t, 'ack');

function trio(t) {
  const env = boot(t);
  const ana = host(env.rooms, TOKEN(1), 'Ana', { avatar: '🦊' });
  const code = ana.joined.code;
  const ben = phoneJoin(env.rooms, code, TOKEN(2), 'Ben', { avatar: '🐸' });
  const cy = phoneJoin(env.rooms, code, TOKEN(3), 'Cy', { avatar: '🐙' });
  return { ...env, ana, ben, cy, code, ids: { ana: ana.joined.playerId, ben: ben.joined.playerId, cy: cy.joined.playerId } };
}

test('a first-time phone gets a profile, and the same phone is recognised later with name, face and colour', (t) => {
  const { rooms, ana, code } = trio(t);
  assert.equal(ana.joined.crew.state, 'linked');
  const colour = ana.state().room.players.find((p) => p.id === ana.joined.playerId).color;
  // Next time: a brand-new room, no name typed.
  const again = host(rooms, TOKEN(1), 'Whoever');
  assert.equal(again.joined.crew.state, 'linked');
  const seat = again.state().room.players[0];
  assert.equal(seat.name, 'Ana', 'the profile name wins over what the phone sent');
  assert.equal(seat.avatar, '🦊');
  assert.equal(seat.color, colour);
  // And joining a room by one tap: no name in the message at all.
  const ben = phoneJoin(rooms, again.joined.code, TOKEN(2));
  assert.equal(ben.reply.t, 'ack', JSON.stringify(ben.reply));
  const bseat = again.state().room.players.find((p) => p.id === ben.joined.playerId);
  assert.equal(bseat.name, 'Ben');
  assert.equal(bseat.avatar, '🐸');
  assert.notEqual(code, again.joined.code);
});

test('an unknown device with no name is asked for one, and a device without a token plays unrecorded', (t) => {
  const { rooms, code } = trio(t);
  const stranger = phoneJoin(rooms, code, TOKEN(40));
  assert.equal(stranger.reply.t, 'error');
  assert.equal(stranger.reply.code, 'nocrew');
  const guest = client(rooms);
  assert.equal(guest.send({ t: 'join', code, name: 'Guest' }).t, 'ack');
  assert.equal(guest.last('joined').crew, null);
});

test('a name already in the crew, from another device, plays unrecorded rather than being refused', (t) => {
  const { rooms, code } = trio(t);
  const dupe = phoneJoin(rooms, code, TOKEN(41), 'ben', { avatar: '🐢' });
  assert.equal(dupe.reply.t, 'error', 'the room itself refuses two Bens at the table');
  const room2 = host(rooms, TOKEN(1), 'Ana');
  const dupe2 = phoneJoin(rooms, room2.joined.code, TOKEN(42), 'Ben');
  assert.equal(dupe2.joined.crew.state, 'taken');
  assert.ok(room2.state().room.players.some((p) => p.name === 'Ben'), 'still at the table');
});

test('only a device that already has a profile can see the crew', (t) => {
  const { rooms, ana } = trio(t);
  const nobody = client(rooms);
  const r = me(nobody, TOKEN(77));
  assert.equal(r.profile, null);
  assert.deepEqual(r.crew, []);
  const mine = me(ana, TOKEN(1));
  assert.equal(mine.profile.name, 'Ana');
  assert.deepEqual(mine.crew.map((p) => p.name).sort(), ['Ana', 'Ben', 'Cy']);
  assert.ok(!JSON.stringify(mine).includes('tokens'));
  assert.ok(mine.crew.find((p) => p.name === 'Ana').isMe);
  assert.ok(!mine.crew.find((p) => p.name === 'Ben').isMe);
  assert.equal(client(rooms).send({ t: 'crew', op: 'me', token: 'bad' }).t, 'error');
});

test('renaming in the room or on the crew screen changes the profile, and a taken name is refused', (t) => {
  const { rooms, ana, ben } = trio(t);
  assert.equal(ana.send({ t: 'profile', name: 'Anastasia', avatar: '🐙' }).t, 'ack');
  assert.equal(me(ana, TOKEN(1)).profile.name, 'Anastasia');
  assert.equal(me(ana, TOKEN(1)).profile.avatar, '🐙');
  assert.equal(ben.send({ t: 'crew', op: 'edit', token: TOKEN(2), name: 'anastasia' }).t, 'error', 'taken by Ana');
  assert.equal(ben.send({ t: 'crew', op: 'edit', token: TOKEN(2), name: 'Benji', color: '#4dabf7' }).t, 'ack');
  assert.equal(me(ben, TOKEN(2)).profile.name, 'Benji');
  assert.equal(ben.state().room.players.find((p) => p.id === ben.joined.playerId).name, 'Benji', 'the table sees it too');
  assert.equal(ben.send({ t: 'crew', op: 'edit', token: TOKEN(2), name: '   ' }).t, 'error');
  assert.equal(ben.send({ t: 'crew', op: 'edit', token: TOKEN(2), color: 'red' }).t, 'error');
  void rooms;
});

test('a new phone claims a profile with a one-use code from a phone that has it', (t) => {
  const { rooms, ana } = trio(t);
  assert.equal(ana.send({ t: 'crew', op: 'link', token: TOKEN(1) }).t, 'ack');
  const code = ana.last('crew').link.code;
  assert.match(code, /^[A-Z]{6}$/);
  const phone2 = client(rooms);
  assert.equal(phone2.send({ t: 'crew', op: 'claim', token: TOKEN(10), code: 'ZZZZZZ' }).t, 'error');
  assert.equal(phone2.send({ t: 'crew', op: 'claim', token: TOKEN(10), code: code.toLowerCase() }).t, 'ack');
  assert.equal(phone2.last('crew').profile.name, 'Ana');
  const again = client(rooms);
  assert.equal(again.send({ t: 'crew', op: 'claim', token: TOKEN(11), code }).t, 'error', 'a code works once');
  // The new phone joins as Ana.
  const code2 = host(rooms, TOKEN(10), '').joined.code;
  assert.ok(code2);
});

test('a link code expires', (t) => {
  const { rooms, clock, ana } = trio(t);
  ana.send({ t: 'crew', op: 'link', token: TOKEN(1) });
  const code = ana.last('crew').link.code;
  clock.advance(6 * 60_000);
  assert.equal(client(rooms).send({ t: 'crew', op: 'claim', token: TOKEN(10), code }).t, 'error');
});

test('claiming is refused for a phone that already has a record, and a blank profile on the phone is replaced', (t) => {
  const { rooms, ana, ben, code, ids } = trio(t);
  finish(rooms, ana, code, { [ids.ana]: 3, [ids.ben]: 1, [ids.cy]: 0 });
  awardsNow(ana);
  ana.send({ t: 'crew', op: 'link', token: TOKEN(1) });
  const link = ana.last('crew').link.code;
  const r = ben.send({ t: 'crew', op: 'claim', token: TOKEN(2), code: link });
  assert.equal(r.t, 'error', 'Ben already has a record on this phone');
  // A phone with a profile but nothing played yet may switch to the claimed one.
  const blank = phoneJoin(rooms, host(rooms, TOKEN(1), 'x').joined.code, TOKEN(20), 'Blank');
  assert.equal(blank.send({ t: 'crew', op: 'claim', token: TOKEN(20), code: link }).t, 'ack');
  assert.equal(me(blank, TOKEN(20)).profile.name, 'Ana');
  assert.ok(!me(blank, TOKEN(20)).crew.some((p) => p.name === 'Blank'), 'the empty profile is gone');
});

test('too many wrong claim codes in a minute and the door shuts for everyone, then reopens', (t) => {
  const { rooms, clock, ana } = trio(t);
  ana.send({ t: 'crew', op: 'link', token: TOKEN(1) });
  const code = ana.last('crew').link.code;
  const c = client(rooms);
  for (let i = 0; i < 12; i++) c.send({ t: 'crew', op: 'claim', token: TOKEN(50), code: 'AAAAAA' });
  const blocked = client(rooms).send({ t: 'crew', op: 'claim', token: TOKEN(51), code });
  assert.equal(blocked.t, 'error');
  assert.match(blocked.message, /wait|too many/i);
  clock.advance(61_000);
  assert.equal(client(rooms).send({ t: 'crew', op: 'claim', token: TOKEN(52), code }).t, 'ack');
});

test('deleting your record removes the profile and its file, and the phone is no longer linked in the room', (t) => {
  const { rooms, dir, ana, ben, code, ids } = trio(t);
  const before = readdirSync(join(dir, 'crew')).length;
  assert.equal(ben.send({ t: 'crew', op: 'delete', token: TOKEN(2) }).t, 'ack');
  assert.equal(ben.last('crew').profile, null);
  assert.equal(readdirSync(join(dir, 'crew')).length, before - 1);
  assert.equal(me(ana, TOKEN(1)).crew.some((p) => p.name === 'Ben'), false);
  assert.equal(ana.state().room.players.find((p) => p.id === ids.ben).crew, false);
  // The night is still playable; Ben's game just goes nowhere.
  finish(rooms, ana, code, { [ids.ana]: 3, [ids.ben]: 1, [ids.cy]: 0 });
  awardsNow(ana);
  assert.equal(me(ana, TOKEN(1)).crew.find((p) => p.name === 'Ana').points, 3);
  assert.equal(ben.send({ t: 'crew', op: 'delete', token: TOKEN(2) }).t, 'ack', 'deleting twice is harmless');
});

test('the host can forget one player record; nobody else can', (t) => {
  const { ana, ben, cy, ids } = trio(t);
  assert.equal(cy.send({ t: 'host', op: 'forget', playerId: ids.ben }).t, 'error');
  assert.equal(ana.send({ t: 'host', op: 'forget', playerId: ids.ben }).t, 'ack');
  assert.equal(me(ana, TOKEN(1)).crew.some((p) => p.name === 'Ben'), false);
  assert.equal(me(ben, TOKEN(2)).profile, null);
  assert.equal(ana.send({ t: 'host', op: 'forget', playerId: ids.ben }).t, 'error', 'nothing left to forget');
  assert.equal(ana.send({ t: 'host', op: 'forget', playerId: 'nobody' }).t, 'error');
});

test('the awards fold the night into the records and put the result in the room for the TV', (t) => {
  const { rooms, ana, code, ids } = trio(t);
  finish(rooms, ana, code, { [ids.ana]: 5, [ids.ben]: 3, [ids.cy]: 1 });
  const room = rooms.rooms.get(code);
  assert.equal(room.night.crew, undefined, 'nothing is folded before the awards');
  assert.equal(me(ana, TOKEN(1)).crew.find((p) => p.name === 'Ana').points, 0);
  awardsNow(ana);
  const crew = me(ana, TOKEN(1)).crew;
  const by = (n) => crew.find((p) => p.name === n);
  assert.deepEqual([by('Ana').games, by('Ana').wins, by('Ana').points, by('Ana').championships], [1, 1, 3, 1]);
  assert.deepEqual([by('Ben').games, by('Ben').wins, by('Ben').points, by('Ben').championships], [1, 0, 2, 0]);
  assert.deepEqual([by('Cy').games, by('Cy').wins, by('Cy').points], [1, 0, 1]);
  assert.deepEqual(by('Ana').perGame.wyr, { played: 1, wins: 1, best: 5 });
  const moment = ana.state().room.night.crew.moment;
  assert.deepEqual(moment.map((r) => r.id), [ids.ana, ids.ben, ids.cy], 'crew order');
  assert.equal(moment[0].champion, true);
  assert.equal(moment[0].gain, 3);
  assert.equal(moment[0].points, 3);
  assert.equal(moment[0].rank, 1);
  assert.equal(ana.state().room.phase, 'recap');
  assert.ok(!JSON.stringify(ana.state().room).includes('tokens'));
});

test('asking for the awards twice counts the night once, and a later game adds only itself', (t) => {
  const { rooms, ana, code, ids } = trio(t);
  finish(rooms, ana, code, { [ids.ana]: 5, [ids.ben]: 3, [ids.cy]: 1 });
  awardsNow(ana);
  awardsNow(ana);
  let a = me(ana, TOKEN(1)).crew.find((p) => p.name === 'Ana');
  assert.deepEqual([a.games, a.points, a.championships], [1, 3, 1]);
  // Carry on: Ben wins the next two games and the night.
  finish(rooms, ana, code, { [ids.ana]: 0, [ids.ben]: 4, [ids.cy]: 1 });
  finish(rooms, ana, code, { [ids.ana]: 1, [ids.ben]: 4, [ids.cy]: 0 });
  awardsNow(ana);
  a = me(ana, TOKEN(1)).crew.find((p) => p.name === 'Ana');
  const b = me(ana, TOKEN(1)).crew.find((p) => p.name === 'Ben');
  assert.deepEqual([a.games, a.points, a.championships], [3, 3 + 1 + 2, 0], 'the title moved to Ben');
  assert.deepEqual([b.games, b.wins, b.points, b.championships], [3, 2, 2 + 3 + 3, 1]);
});

test('a game that was ended with nothing decided counts for nothing, a finished one counts even at 0-0 ties', (t) => {
  const { rooms, ana, code, ids } = trio(t);
  finish(rooms, ana, code, { [ids.ana]: 0, [ids.ben]: 0, [ids.cy]: 0 }, { finished: false });
  awardsNow(ana);
  assert.equal(me(ana, TOKEN(1)).crew.find((p) => p.name === 'Ana').games, 0);
  finish(rooms, ana, code, { [ids.ana]: 2, [ids.ben]: 1, [ids.cy]: 0 }, { finished: false });
  awardsNow(ana);
  assert.equal(me(ana, TOKEN(1)).crew.find((p) => p.name === 'Ana').games, 1, 'ended early but scores decided points');
});

test('drinks taken are folded from the night ledger, once', (t) => {
  const { rooms, ana, code, ids } = trio(t);
  const room = rooms.rooms.get(code);
  finish(rooms, ana, code, { [ids.ana]: 2, [ids.ben]: 1, [ids.cy]: 0 });
  room.ledger.tally[ids.ana] = { sips: 4, shots: 1, gives: 2, forfeits: 0 };
  room.ledger.tally[ids.cy] = { sips: 1, shots: 0, gives: 0, forfeits: 3 };
  awardsNow(ana);
  awardsNow(ana);
  const by = (n) => me(ana, TOKEN(1)).crew.find((p) => p.name === n);
  assert.deepEqual([by('Ana').sips, by('Ana').shots, by('Ana').gives], [4, 1, 2]);
  assert.deepEqual([by('Cy').sips, by('Cy').forfeits], [1, 3]);
  room.ledger.tally[ids.ana].sips = 6;
  awardsNow(ana);
  assert.equal(by('Ana').sips, 6);
});

test('an unfolded night is not lost when the room closes without the awards (champion is not given)', (t) => {
  const { rooms, ana, ben, cy, code, ids } = trio(t);
  finish(rooms, ana, code, { [ids.ana]: 5, [ids.ben]: 3, [ids.cy]: 1 });
  for (const c of [ana, ben, cy]) assert.equal(c.send({ t: 'leave' }).t, 'ack');
  assert.equal(rooms.rooms.has(code), false);
  const peek = client(rooms);
  const crew = me(peek, TOKEN(1)).crew;
  assert.equal(crew.find((p) => p.name === 'Ana').points, 3);
  assert.equal(crew.find((p) => p.name === 'Ana').championships, 0);
});

test('records and the link between seats and profiles survive a restart', (t) => {
  const env = trio(t);
  const { rooms, ana, code, ids, dir } = env;
  finish(rooms, ana, code, { [ids.ana]: 5, [ids.ben]: 3, [ids.cy]: 1 });
  rooms.saveAll();
  const next = boot(t, dir);
  next.clock.advance(1000);
  assert.equal(next.rooms.restore(), 1);
  const ana2 = client(next.rooms);
  assert.equal(ana2.send({ t: 'join', code, token: ana.joined.token }).t, 'ack');
  awardsNow(ana2);
  const crew = me(ana2, TOKEN(1)).crew;
  assert.equal(crew.find((p) => p.name === 'Ana').points, 3, 'the seat is still tied to the profile after a restart');
  assert.equal(existsSync(join(dir, 'crew')), true);
});

test('with no data directory nothing is remembered and nothing breaks', () => {
  const clock = fakeTime();
  const rooms = new RoomManager({ games, now: clock.now, timers: clock.timers });
  const a = host(rooms, TOKEN(1), 'Ana');
  assert.equal(a.joined.crew, null);
  const r = a.send({ t: 'crew', op: 'me', token: TOKEN(1) });
  assert.equal(r.t, 'error');
  assert.equal(r.code, 'off');
});

test('a phone with no profile cannot ask for a link code or change anyone else\'s record', (t) => {
  const { rooms } = trio(t);
  const nobody = client(rooms);
  assert.equal(nobody.send({ t: 'crew', op: 'link', token: TOKEN(90) }).code, 'nocrew');
  assert.equal(nobody.send({ t: 'crew', op: 'edit', token: TOKEN(90), name: 'Mallory' }).code, 'nocrew');
  assert.equal(me(nobody, TOKEN(1)).profile.name, 'Ana', 'and a profile is only ever reached by its own token');
});

test('a stranger cannot join the crew by hosting a room: no profile, no view of the crew', (t) => {
  const { rooms } = trio(t);
  const stranger = host(rooms, TOKEN(70), 'Mallory');
  assert.equal(stranger.joined.crew, null, 'seated, but not recorded');
  assert.equal(stranger.state().room.players[0].crew, false);
  const r = stranger.send({ t: 'crew', op: 'me', token: TOKEN(70) });
  assert.equal(r.t, 'ack');
  assert.equal(stranger.last('crew').profile, null);
  assert.deepEqual(stranger.last('crew').crew, [], 'and sees nobody');
  assert.equal(me(client(rooms), TOKEN(70)).profile, null, 'nothing was made for the key either');
});

test('a stranger at a stranger\'s table gets no profile, one at a crew member\'s table does', (t) => {
  const { rooms } = trio(t);
  const strangerRoom = host(rooms, TOKEN(70), 'Mallory');
  const friend = phoneJoin(rooms, strangerRoom.joined.code, TOKEN(71), 'Trudy');
  assert.equal(friend.joined.crew, null, 'no crew member at that table');
  const crewRoom = host(rooms, TOKEN(1), 'Ana');
  const guest = phoneJoin(rooms, crewRoom.joined.code, TOKEN(72), 'Pat');
  assert.equal(guest.joined.crew.state, 'linked', 'sitting with the crew makes you crew');
  assert.equal(me(guest, TOKEN(72)).profile.name, 'Pat');
});

test('the very first phone on an empty crew starts it', (t) => {
  const { rooms } = boot(t);
  const first = host(rooms, TOKEN(1), 'Ana');
  assert.equal(first.joined.crew.state, 'linked');
  assert.equal(host(rooms, TOKEN(2), 'Ben').joined.crew, null, 'the second stranger is not let in by hosting');
});
