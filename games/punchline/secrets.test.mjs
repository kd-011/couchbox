// Punchline's secrets: who wrote what, and every prompt that is not yours yet.
// Drives RoomManager the way test/rooms.test.mjs does, so it checks what each
// phone and the TV really receive over the wire, not just the engine's views.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
// Only this game: a sibling folder mid-edit must not fail this test.
const games = new Map([['punchline', await loadGame(GAMES_DIR, 'punchline')]]);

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
  const c = { inbox: [] };
  c.handle = rooms.connect({ send: (m) => c.inbox.push(structuredClone(m)), close() {} });
  c.send = (m) => { const id = ++seq; c.handle.message({ ...m, id }); return c.inbox.findLast((x) => x.id === id); };
  c.last = (t) => c.inbox.findLast((m) => m.t === t);
  c.view = () => c.last('state').view;
  c.me = () => c.last('state').room.you;
  return c;
}

function setup(n = 4) {
  const clock = fakeTime();
  const rooms = new RoomManager({ games, now: clock.now, timers: clock.timers, rng: Math.random });
  const host = client(rooms);
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'punchline', variant: 'standard' }).t, 'ack');
  const code = host.last('joined').code;
  const phones = [host];
  for (const name of ['Sam', 'Alex', 'Jo', 'Kit', 'Lou'].slice(0, n - 1)) {
    const c = client(rooms);
    assert.equal(c.send({ t: 'join', code, name }).t, 'ack');
    phones.push(c);
  }
  const tv = client(rooms);
  tv.send({ t: 'tv', code });
  assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack');
  return { rooms, code, host, phones, tv, room: rooms.rooms.get(code) };
}

const wire = (v) => JSON.stringify(v);

test('while writing, a phone holds only its own prompts and answers; the TV holds no prompt and no answer', () => {
  const { phones, tv, room } = setup(4);
  const texts = room.state.matches.map((m) => m.prompt.text);
  for (const p of phones) {
    const mine = p.view().mine.map((s) => s.id);
    assert.equal(mine.length, 2);
    for (const m of room.state.matches) {
      if (!mine.includes(m.id)) assert.ok(!wire(p.view()).includes(m.prompt.text), 'a prompt that is not yours reached your phone');
    }
  }
  assert.equal(phones[0].send({ t: 'act', type: 'write', payload: { match: phones[0].view().mine[0].id, text: 'Zebra pyjamas' } }).t, 'ack');
  for (const p of phones.slice(1)) assert.ok(!wire(p.view()).includes('Zebra pyjamas'), 'an answer reached another phone');
  assert.ok(!wire(tv.last('tv').view).includes('Zebra pyjamas'), 'an answer reached the TV');
  for (const t of texts) assert.ok(!wire(tv.last('tv').view).includes(t), 'a prompt reached the TV during writing');
});

test('while voting, answers are public but no view says who wrote them or who voted for what', () => {
  const { phones, tv, room } = setup(5);
  for (const p of phones) for (const s of p.view().mine) p.send({ t: 'act', type: 'write', payload: { match: s.id, text: `Answer ${p.me()} ${s.id}` } });
  assert.equal(room.state.phase, 'vote');
  const duel = room.state.matches[room.state.cur];
  const everyone = [tv.last('tv').view, ...phones.map((p) => p.view())];
  const text = wire(everyone);
  assert.ok(!/authorId/.test(text), 'authorship in a vote-phase view');
  for (const a of duel.authors) {
    // An author's id may appear (the roster lists everyone), but never tied to their answer text.
    const answer = duel.answers[a].text;
    const tvOpt = tv.last('tv').view.options.find((o) => o.text === answer);
    assert.deepEqual(Object.keys(tvOpt).sort(), ['id', 'text']);
  }
  const voter = phones.find((p) => !duel.authors.includes(p.me()));
  const optionId = tv.last('tv').view.options[0].id;
  voter.send({ t: 'act', type: 'vote', payload: optionId });
  const others = phones.filter((p) => p !== voter);
  for (const p of others) assert.ok(!('myVote' in p.view()) || !p.view().myVote, 'someone else\'s vote reached another phone');
  assert.ok(!/"votes":\{/.test(wire(tv.last('tv').view)), 'per-voter votes reached the TV before the reveal');
});

test('the reveal names the authors and the voters, to the TV and every phone', () => {
  const { phones, tv, room } = setup(4);
  for (const p of phones) for (const s of p.view().mine) p.send({ t: 'act', type: 'write', payload: { match: s.id, text: `Answer ${p.me()} ${s.id}` } });
  const duel = room.state.matches[room.state.cur];
  for (const p of phones) if (!duel.authors.includes(p.me())) p.send({ t: 'act', type: 'vote', payload: tv.last('tv').view.options[0].id });
  assert.equal(room.state.phase, 'reveal');
  for (const v of [tv.last('tv').view, ...phones.map((p) => p.view())]) {
    assert.deepEqual(v.result.options.map((o) => o.authorId).sort(), [...duel.authors].sort());
  }
});

test('a non-author cannot write someone else\'s prompt over the wire', () => {
  const { phones } = setup(4);
  const target = phones[0].view().mine[0].id;
  const stranger = phones.find((p) => !p.view().mine.some((s) => s.id === target));
  const r = stranger.send({ t: 'act', type: 'write', payload: { match: target, text: 'forged' } });
  assert.notEqual(r.t, 'ack');
});
