// Who Said It's whole premise is that nobody knows who wrote an answer until
// its reveal. Drives RoomManager (the real wire protocol) and checks that no
// screen gets an author, a vote, or an answer that is not public yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../../lib/rooms.mjs';
import { loadGame } from '../../lib/registry.mjs';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
// Only this game: a sibling folder mid-edit must not fail this test.
const games = new Map([['who-said-it', await loadGame(GAMES_DIR, 'who-said-it')]]);

const clock = { t: 1_000_000 };
const timers = { set: () => 1, clear() {} };

let seq = 0;
function client(rooms) {
  const c = { inbox: [] };
  c.handle = rooms.connect({ send: (m) => c.inbox.push(structuredClone(m)), close: () => {} });
  c.send = (m) => { const id = ++seq; c.handle.message({ ...m, id }); return c.inbox.findLast((x) => x.id === id); };
  c.last = (t) => c.inbox.findLast((m) => m.t === t);
  c.state = () => c.last('state');
  c.id = () => c.state().room.you;
  return c;
}

function room(mix) {
  const rooms = new RoomManager({ games, now: () => clock.t, timers, rng: Math.random });
  const host = client(rooms);
  const made = host.send({ t: 'create', name: 'Ana', gameId: 'who-said-it', variant: 'standard', options: { mix } });
  assert.equal(made.t, 'ack', JSON.stringify(made));
  const code = host.last('joined').code;
  const players = [host];
  for (const name of ['Ben', 'Cy', 'Dee']) {
    const c = client(rooms);
    assert.equal(c.send({ t: 'join', code, name }).t, 'ack');
    players.push(c);
  }
  const tv = client(rooms);
  assert.equal(tv.send({ t: 'tv', code }).t, 'ack');
  assert.equal(host.send({ t: 'host', op: 'start' }).t, 'ack');
  const act = (c, type, payload) => c.send({ t: 'act', type, payload });
  return { rooms, code, host, players, tv, act, state: rooms.rooms.get(code).state };
}

const screens = (r) => [...r.players.map((c) => c.state().view), r.tv.last('tv').view];
const texts = ['alpha answer', 'bravo answer', 'charlie answer', 'delta answer'];

test('guess round: no author id or other answer reaches a screen before its reveal', () => {
  const r = room('guess');
  r.players.forEach((c, i) => assert.equal(r.act(c, 'write', { text: texts[i] }).t, 'ack'));
  const live = r.rooms.rooms.get(r.code).state;
  assert.equal(live.phase, 'guess');
  const cur = live.order[live.cur];
  for (const view of screens(r)) {
    const json = JSON.stringify(view);
    assert.ok(!json.includes('authorId'), 'no author id on any screen');
    for (const t of texts.filter((x) => x !== cur.text)) assert.ok(!json.includes(t), `"${t}" leaked before its turn`);
    assert.equal(view.result, undefined);
  }
  // Only the author is told it is theirs.
  for (const c of r.players) assert.equal(c.state().view.mine, c.id() === cur.authorId);
  assert.equal(r.tv.last('tv').view.answer.text, cur.text);
});

test('a guess is invisible to everyone else, and the TV only counts them', () => {
  const r = room('guess');
  r.players.forEach((c, i) => r.act(c, 'write', { text: texts[i] }));
  const live = r.rooms.rooms.get(r.code).state;
  const cur = live.order[live.cur];
  const guesser = r.players.find((c) => c.id() !== cur.authorId);
  const pick = r.players.find((c) => c.id() !== cur.authorId && c !== guesser).id();
  assert.equal(r.act(guesser, 'guess', { a: cur.id, who: pick }).t, 'ack');
  const tvView = r.tv.last('tv').view;
  assert.equal(tvView.guessed, 1);
  assert.equal(tvView.guessers, 3);
  // Nothing says who has guessed, so the one who never does cannot be spotted as the author.
  for (const view of screens(r).filter((v) => v !== guesser.state().view)) {
    assert.ok(!('guessedIds' in view) && !('pending' in view) && !('guesses' in view));
    assert.equal(view.myGuess ?? null, null);
  }
  assert.equal(guesser.state().view.myGuess, pick);
});

test('vote round: options carry no author and the votes stay hidden until the tally', () => {
  const r = room('vote');
  r.players.forEach((c, i) => r.act(c, 'write', { text: texts[i] }));
  assert.equal(r.tv.last('tv').view.phase, 'vote');
  for (const view of screens(r)) assert.ok(!JSON.stringify(view).includes('authorId'));
  const voter = r.players[1];
  const own = voter.state().view.mineOption;
  const choice = r.tv.last('tv').view.options.find((o) => o.id !== own).id;
  assert.equal(r.act(voter, 'vote', choice).t, 'ack');
  assert.equal(r.tv.last('tv').view.votes, undefined);
  assert.equal(r.players[0].state().view.myVote ?? null, null);
  assert.deepEqual(r.tv.last('tv').view.voted, [voter.id()]);
});

test('while writing, only the writer sees their own answer', () => {
  const r = room('guess');
  r.act(r.players[0], 'write', { text: 'only mine' });
  assert.ok(JSON.stringify(r.players[0].state().view).includes('only mine'));
  for (const view of [...r.players.slice(1).map((c) => c.state().view), r.tv.last('tv').view]) {
    assert.ok(!JSON.stringify(view).includes('only mine'));
  }
});
