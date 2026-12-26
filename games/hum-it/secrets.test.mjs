// The song on the hummer's screen is the whole game: it must reach the
// hummer's own phone and nothing else (not the team that is guessing, not the
// other team, not the TV) until the turn is over. Songs the team got are
// public the moment they land; a skipped song stays hidden until the recap.
// Drives RoomManager the way test/rooms.test.mjs does, so it exercises the real
// wire protocol and the real timers, not just the engine functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
// Only this game: a sibling folder mid-edit must not fail hum-it's test.
const games = new Map([['hum-it', await loadGame(GAMES_DIR, 'hum-it')]]);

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

let seq = 0;
function client(rooms) {
  const c = { inbox: [], closed: false };
  c.handle = rooms.connect({ send: (m) => c.inbox.push(structuredClone(m)), close: () => { c.closed = true; } });
  c.send = (m) => { const id = ++seq; c.handle.message({ ...m, id }); return c.inbox.findLast((x) => x.id === id); };
  c.last = (t) => c.inbox.findLast((m) => m.t === t);
  c.view = () => c.last('state').view;
  c.id = () => c.last('state').room.you;
  return c;
}

function startRoom({ teams = false } = {}) {
  const clock = fakeTime();
  const rooms = new RoomManager({ games, now: clock.now, timers: clock.timers, rng: Math.random });
  const host = client(rooms);
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'hum-it', variant: 'standard' }).t, 'ack');
  const { code } = host.last('joined');
  const others = ['Sam', 'Alex', 'Jo'].map((n) => {
    const c = client(rooms);
    assert.equal(c.send({ t: 'join', code, name: n }).t, 'ack');
    return c;
  });
  const everyone = [host, ...others];
  if (teams) {
    const ids = everyone.map((c) => c.id());
    const r = host.send({ t: 'host', op: 'setTeams', teams: [{ name: 'Reds', memberIds: ids.slice(0, 2) }, { name: 'Blues', memberIds: ids.slice(2) }] });
    assert.equal(r.t, 'ack', JSON.stringify(r));
  }
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack');
  const room = rooms.rooms.get(code);
  const hummerId = room.state.queue[room.state.turnIndex];
  const hummer = everyone.find((c) => c.id() === hummerId);
  const rest = everyone.filter((c) => c !== hummer);
  return { clock, rooms, code, room, hummer, rest, everyone, tv };
}

const tvView = (tv) => tv.last('tv').view;
// Every view that is not the hummer's, as the one string a leak would show up in.
const watchers = ({ rest, tv }) => [...rest.map((c) => JSON.stringify(c.view())), JSON.stringify(tvView(tv))];
const noSong = (strings, why) => { for (const s of strings) assert.ok(!/"song":\{|"deck"|"queue"/.test(s) && !s.includes('"title":'), why); };
const play = (r) => {
  assert.equal(r.hummer.send({ t: 'act', type: 'start', payload: null }).t, 'ack');
  r.clock.advance(3_000);
  assert.equal(r.room.state.phase, 'play');
};

for (const teams of [false, true]) {
  const label = teams ? 'teams' : 'free for all';

  test(`${label}: before and during the count-in nobody has a song`, () => {
    const r = startRoom({ teams });
    assert.equal(r.room.state.phase, 'ready');
    for (const c of r.everyone) assert.equal(c.view().song, undefined);
    assert.equal(r.hummer.send({ t: 'act', type: 'start', payload: null }).t, 'ack');
    assert.equal(r.room.state.phase, 'count');
    for (const c of r.everyone) assert.equal(c.view().song, undefined);
    noSong(watchers(r), 'no song reaches a watcher');
  });

  test(`${label}: only the hummer sees the live song; teammates, rivals and the TV never do`, () => {
    const r = startRoom({ teams });
    play(r);
    const live = r.room.state.song;
    assert.deepEqual(r.hummer.view().song, live);
    assert.equal((JSON.stringify(r.hummer.view()).match(/"title":/g) || []).length, 1, 'the hummer sees this song and not the deck');
    noSong(watchers(r), 'a watcher received a title during play');
    assert.ok(!watchers(r).some((s) => s.includes(live.title)));
    assert.ok(r.room.state.deck.length > 1);
  });

  test(`${label}: a got song goes public, a skipped one stays hidden until the recap`, () => {
    const r = startRoom({ teams });
    play(r);
    const by = r.rest[0].id();
    const first = r.room.state.song;
    assert.equal(r.hummer.send({ t: 'act', type: 'got', payload: { id: first.id, by } }).t, 'ack');
    const second = r.room.state.song;
    assert.equal(r.hummer.send({ t: 'act', type: 'skip', payload: { id: second.id } }).t, 'ack');
    const third = r.room.state.song;
    for (const s of watchers(r)) {
      assert.ok(s.includes(first.title), 'the song that was got shows to everyone');
      assert.ok(!s.includes(second.title), 'the skipped song stays off every other screen');
      assert.ok(!s.includes(third.title), 'and so does the live one');
    }

    r.clock.advance(60_000);
    assert.equal(r.room.state.phase, 'steal');
    assert.equal(r.hummer.view().song.title, third.title, 'the hummer still judges the steal');
    for (const s of watchers(r)) assert.ok(!s.includes(second.title) && !s.includes(third.title), 'the steal does not leak the song either');

    assert.equal(r.hummer.send({ t: 'act', type: 'noSteal', payload: null }).t, 'ack');
    assert.equal(r.room.state.phase, 'turnEnd');
    for (const s of [...watchers(r), JSON.stringify(r.hummer.view())]) {
      for (const t of [first.title, second.title, third.title]) assert.ok(s.includes(t), 'the recap makes all of them public');
    }
    for (const c of r.everyone) assert.equal(c.view().song, undefined, 'the live song is gone from every phone');
  });
}

test('someone who joins mid-turn watches without the song', () => {
  const r = startRoom();
  play(r);
  const late = client(r.rooms);
  assert.equal(late.send({ t: 'join', code: r.code, name: 'Late' }).t, 'ack');
  assert.equal(late.view().song, undefined);
  noSong([JSON.stringify(late.view())], 'the late joiner received a title');
});
