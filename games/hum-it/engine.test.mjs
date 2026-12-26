// Hum It's rules, driven through the same createGame/applyAction pair the room
// server and the pass-and-play runner use, with a fake clock so timers can be
// run out on demand. state.song is the one internal these tests read back; the
// views are what the secrets test pins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from './engine.js';
import { createGame, applyAction, runDeadlines, removePlayerFrom, addPlayerTo } from '../_kit/runtime.js';

const SONGS = Array.from({ length: 40 }, (_, i) => ({ title: `Title ${i}`, artist: `Artist ${i}` }));
const NAMES = ['Ana', 'Ben', 'Cy', 'Di', 'Eli', 'Fay'];
const players = (n) => NAMES.slice(0, n).map((name, i) => ({ id: `p${i + 1}`, name, color: '#fa5252' }));
const TEAMS = [
  { id: 't1', name: 'Team Blue', color: '#5b8cff', memberIds: ['p1', 'p2', 'p3'] },
  { id: 't2', name: 'Team Red', color: '#ff5d73', memberIds: ['p4', 'p5', 'p6'] },
];

let now = 1_000;
const ctxOf = (state) => ({ players: state.players, content: { songs: SONGS }, rng: Math.random, now });

function fresh({ variant = 'standard', mode = 'room', options = { turns: 1 }, n = 6, teams = TEAMS } = {}) {
  now = 1_000;
  const made = createGame(engine, { players: players(n), variant, mode, options, content: { songs: SONGS }, now, teams: mode === 'room' ? teams : null });
  assert.ok(made.state, made.error);
  return made.state;
}
function send(state, type, payload, from, extra = {}) {
  return applyAction(engine, state, { type, payload, from, host: false, ...extra }, ctxOf(state));
}
function ok(state, type, payload, from, extra) {
  const r = send(state, type, payload, from, extra);
  assert.ok(r.state, `${type} rejected: ${r.error}`);
  return r.state;
}
const host = (state, type, payload = null) => ok(state, type, payload, null, { host: true });
const elapse = (state, ms) => { now += ms; return runDeadlines(engine, state, ctxOf(state)); };
const view = (s) => engine.tvView(s);
const hummerOf = (s) => view(s).hummer;
const songOf = (s) => engine.playerView(s, hummerOf(s)).song;
const unitOf = (s, id) => (view(s).units || []).find((u) => u.memberIds.includes(id));
const score = (s, id) => (view(s).table.find((r) => r.id === id) || { score: 0 }).score;
const tally = (s, id) => s.$drink.tally[id] || { sips: 0, shots: 0 };

// ready -> count -> play
function begin(state) {
  let s = ok(state, 'start', null, hummerOf(state));
  assert.equal(s.phase, 'count');
  s = elapse(s, 3_000);
  assert.equal(s.phase, 'play');
  return s;
}
// Hum for the whole timer and let the steal go to `by` (a unit id) or nobody.
function endTurn(state, by = null) {
  let s = elapse(state, 60_000);
  assert.equal(s.phase, 'steal');
  s = by ? ok(s, 'steal', { by }, hummerOf(s)) : ok(s, 'noSteal', null, hummerOf(s));
  assert.equal(s.phase, 'turnEnd');
  return s;
}
const got = (s, by) => ok(s, 'got', { id: songOf(s).id, by }, hummerOf(s));
const skip = (s) => ok(s, 'skip', { id: songOf(s).id }, hummerOf(s));

test('meta: teams on, three tiers, three or more players, both modes, a clean name', () => {
  const m = engine.meta;
  assert.equal(m.id, 'hum-it');
  assert.equal(m.teams, true);
  assert.ok(m.minPlayers >= 3);
  assert.deepEqual(m.modes, ['pass', 'room']);
  for (const k of ['standard', 'drinking', 'deadly']) assert.ok(m.variants[k]);
  assert.equal(m.howto.length, 3);
  assert.ok(m.pitch.length <= 60);
  assert.doesNotMatch(JSON.stringify(m), /—/, 'no em dashes');
});

test('the hummer sees the song title and artist; the count-in shows nothing yet', () => {
  let s = fresh();
  const h = hummerOf(s);
  assert.equal(s.phase, 'ready');
  assert.equal(engine.playerView(s, h).song, undefined);
  s = ok(s, 'start', null, h);
  assert.equal(engine.playerView(s, h).song, undefined, 'no peeking during the count-in');
  s = elapse(s, 3_000);
  const song = engine.playerView(s, h).song;
  assert.match(song.title, /^Title \d+$/);
  assert.match(song.artist, /^Artist \d+$/);
  assert.ok(Number.isInteger(song.id));
  assert.equal(engine.playerView(s, h).isHummer, true);
});

test('only the hummer or the host starts a turn', () => {
  const s = fresh();
  const h = hummerOf(s);
  const other = players(6).find((p) => p.id !== h).id;
  assert.ok(send(s, 'start', null, other).error);
  assert.ok(send(s, 'start', null, h).state);
  assert.ok(send(s, 'start', null, null, { host: true }).state);
});

test('got scores the hummer\'s team one point and deals a fresh song', () => {
  let s = begin(fresh());
  const h = hummerOf(s);
  const first = songOf(s);
  s = got(s);
  assert.equal(score(s, view(s).hummerUnit), 1);
  assert.equal(view(s).got, 1);
  const second = songOf(s);
  assert.notEqual(second.id, first.id);
  assert.notEqual(second.title, first.title);
  assert.equal(hummerOf(s), h);
});

test('a stale or repeated tap on the same song counts once', () => {
  let s = begin(fresh());
  const id = songOf(s).id;
  s = ok(s, 'got', { id }, hummerOf(s));
  const again = send(s, 'got', { id }, hummerOf(s));
  assert.ok(again.state, 'a stale tap is ignored, not an error');
  assert.equal(score(again.state, view(again.state).hummerUnit), 1);
  assert.equal(again.state.songId, s.songId, 'and deals nothing');
});

test('skip scores nothing and moves to the next song', () => {
  let s = begin(fresh());
  const first = songOf(s);
  s = skip(s);
  assert.equal(score(s, view(s).hummerUnit), 0);
  assert.equal(view(s).skips, 1);
  assert.notEqual(songOf(s).id, first.id);
});

test('only the hummer marks songs, and only while the turn runs', () => {
  const s = begin(fresh());
  const h = hummerOf(s);
  const mate = players(6).find((p) => p.id !== h).id;
  const id = songOf(s).id;
  assert.ok(send(s, 'got', { id }, mate).error);
  assert.ok(send(s, 'skip', { id }, mate).error);
  assert.ok(send(s, 'got', { id }, null, { host: true }).error, 'the host cannot see the title, so cannot mark it');
  assert.ok(send(s, 'got', 'not-a-payload', h).error);
  const early = fresh();
  assert.ok(send(early, 'got', { id: 1 }, hummerOf(early)).error, 'not before the count-in ends');
});

test('the timer ends into a steal: the hummer still sees the last song, the TV does not', () => {
  let s = begin(fresh());
  const last = songOf(s);
  s = elapse(s, 60_000);
  assert.equal(s.phase, 'steal');
  assert.equal(engine.playerView(s, hummerOf(s)).song.title, last.title);
  assert.ok(!JSON.stringify(view(s)).includes(last.title));
  assert.deepEqual(view(s).stealers, view(s).units.map((u) => u.id).filter((id) => id !== view(s).hummerUnit));
  assert.ok(view(s).timer && view(s).timer.onEnd === 'stealEnd', 'the steal is on a clock too');
});

test('a steal: the other team scores one point for the last song', () => {
  let s = begin(fresh());
  s = got(s);
  const mine = view(s).hummerUnit;
  const theirs = view(s).units.find((u) => u.id !== mine).id;
  s = endTurn(s, theirs);
  assert.equal(score(s, mine), 1);
  assert.equal(score(s, theirs), 1);
  const played = view(s).recap.played;
  assert.deepEqual(played.map((p) => p.how), ['got', 'steal']);
});

test('your own team cannot steal, and nobody else but the hummer or host can call it', () => {
  let s = elapse(begin(fresh()), 60_000);
  const mine = view(s).hummerUnit;
  const theirs = view(s).units.find((u) => u.id !== mine).id;
  const h = hummerOf(s);
  const mate = players(6).find((p) => p.id !== h).id;
  assert.ok(send(s, 'steal', { by: mine }, h).error);
  assert.ok(send(s, 'steal', { by: 'nobody-here' }, h).error);
  assert.ok(send(s, 'steal', { by: theirs }, mate).error);
  assert.ok(send(s, 'steal', { by: theirs }, null, { host: true }).error, 'a host who cannot see the title cannot judge a steal');
  assert.ok(send(s, 'noSteal', null, mate).error);
  assert.ok(send(s, 'noSteal', null, null, { host: true }).state);
  assert.ok(send(s, 'steal', { by: theirs }, h).state);
});

test('nobody calls the steal: it times out as a miss and the song shows in the recap', () => {
  let s = elapse(begin(fresh()), 60_000);
  s = elapse(s, 15_000);
  assert.equal(s.phase, 'turnEnd');
  const played = view(s).recap.played;
  assert.deepEqual(played.map((p) => p.how), ['miss']);
  assert.match(played[0].title, /^Title \d+$/);
});

test('the recap lists every song played, with skipped titles revealed only now', () => {
  let s = begin(fresh());
  const a = songOf(s);
  s = got(s);
  const b = songOf(s);
  s = skip(s);
  assert.ok(!JSON.stringify(view(s)).includes(b.title), 'a skipped title stays off the TV during the turn');
  assert.ok(JSON.stringify(view(s)).includes(a.title), 'a song that was got shows on the TV as it lands');
  s = endTurn(s);
  const played = view(s).recap.played;
  assert.deepEqual(played.map((p) => p.title).slice(0, 2), [a.title, b.title]);
  assert.deepEqual(played.map((p) => p.how).slice(0, 2), ['got', 'skip']);
});

test('free for all: got needs the player who called it, and both they and the hummer score', () => {
  let s = begin(fresh({ n: 3, teams: null }));
  assert.equal(view(s).teamsOn, false);
  const h = hummerOf(s);
  const guesser = players(3).find((p) => p.id !== h).id;
  assert.ok(send(s, 'got', { id: songOf(s).id }, h).error, 'no guesser named');
  assert.ok(send(s, 'got', { id: songOf(s).id, by: h }, h).error, 'you cannot guess your own hum');
  assert.ok(send(s, 'got', { id: songOf(s).id, by: 'ghost' }, h).error);
  s = got(s, guesser);
  assert.equal(score(s, h), 1);
  assert.equal(score(s, guesser), 1);
});

test('free for all: any other player can steal', () => {
  let s = begin(fresh({ n: 3, teams: null }));
  const h = hummerOf(s);
  s = elapse(s, 60_000);
  assert.deepEqual(view(s).stealers.sort(), players(3).map((p) => p.id).filter((id) => id !== h).sort());
  const thief = view(s).stealers[0];
  s = ok(s, 'steal', { by: thief }, h);
  assert.equal(score(s, thief), 1);
});

test('room teams: hummers alternate between the teams and every player hums once a lap', () => {
  let s = fresh({ options: { turns: 1 } });
  const seen = [];
  const sides = [];
  while (s.phase !== 'final') {
    seen.push(hummerOf(s));
    sides.push(view(s).hummerUnit);
    s = endTurn(begin(s));
    s = host(s, 'nextTurn');
  }
  assert.deepEqual([...seen].sort(), players(6).map((p) => p.id));
  for (let i = 1; i < sides.length; i++) assert.notEqual(sides[i], sides[i - 1], 'teams take turns');
});

test('turns each: two laps, everyone hums twice', () => {
  let s = fresh({ options: { turns: 2 }, n: 4, teams: TEAMS.map((t, i) => ({ ...t, memberIds: i ? ['p3', 'p4'] : ['p1', 'p2'] })) });
  const seen = [];
  while (s.phase !== 'final') {
    seen.push(hummerOf(s));
    s = host(endTurn(begin(s)), 'nextTurn');
  }
  assert.equal(seen.length, 8);
  for (const p of players(4)) assert.equal(seen.filter((x) => x === p.id).length, 2);
});

test('a team of one cannot guess its own hum, so the game plays free for all', () => {
  const lopsided = [
    { id: 't1', name: 'Team Blue', color: '#5b8cff', memberIds: ['p1', 'p2', 'p3'] },
    { id: 't2', name: 'Team Red', color: '#ff5d73', memberIds: ['p4'] },
  ];
  const s = fresh({ n: 4, teams: lopsided });
  assert.equal(view(s).teamsOn, false);
  assert.equal(view(s).units, null);
});

test('standard keeps score and pours nothing; drinking charges skips, steals and a blank turn', () => {
  let std = begin(fresh());
  std = endTurn(skip(std));
  assert.equal(tally(std, hummerOf(std)).sips, 0);

  let s = begin(fresh({ variant: 'drinking' }));
  const h = hummerOf(s);
  const mine = unitOf(s, h);
  const theirs = view(s).units.find((u) => u.id !== mine.id);
  s = skip(s);
  assert.equal(tally(s, h).sips, 1, 'a skip is a sip, poured live');
  s = endTurn(s, theirs.id);
  assert.equal(tally(s, h).sips, 1 + 1 + 3, 'skip, the stolen song, and a turn with no song got across');
  for (const id of mine.memberIds.filter((id) => id !== h)) assert.equal(tally(s, id).sips, 1, 'the team that was stolen from sips together');
  for (const id of theirs.memberIds) assert.equal(tally(s, id).sips, 0);
  assert.ok(view(s).recap.drinks.length >= 2);
});

test('a turn with a song got drinks nothing for the blank-turn rule', () => {
  let s = begin(fresh({ variant: 'drinking' }));
  const h = hummerOf(s);
  s = endTurn(got(s));
  assert.equal(tally(s, h).sips, 0);
});

test('deadly: a turn with no song across is a shot, and it takes the whole turn to earn it', () => {
  let s = begin(fresh({ variant: 'deadly' }));
  const h = hummerOf(s);
  s = endTurn(s);
  assert.equal(tally(s, h).shots, 1);
  assert.ok(view(s).recap.drinks.some((d) => d.unit === 'shot'));
  s = host(s, 'nextTurn');
  const h2 = hummerOf(s);
  s = endTurn(got(begin(s)));
  assert.equal(tally(s, h2).shots, 0);
});

test('the end: last place sips in drinking, and the game over board names every player', () => {
  let s = fresh({ variant: 'drinking', options: { turns: 1 } });
  // Blue gets a song on every one of its turns; Red never does.
  while (s.phase !== 'final') {
    const blue = unitOf(s, hummerOf(s)).id === 't1';
    s = begin(s);
    if (blue) s = got(s);
    s = host(endTurn(s), 'nextTurn');
  }
  assert.equal(view(s).final.drinks.length, 3, 'every member of the losing team sips');
  for (const id of ['p4', 'p5', 'p6']) assert.ok(tally(s, id).sips >= 3);
  assert.deepEqual(s.$over.board.map((r) => r.id).sort(), players(6).map((p) => p.id));
  assert.deepEqual(s.$over.board.slice(0, 3).map((r) => r.score), [3, 3, 3]);
  assert.ok(s.$over.board.slice(3).every((r) => r.score === 0));
  assert.equal(view(s).phase, 'final');
});

test('deadly last place takes the team shot, once', () => {
  let s = fresh({ variant: 'deadly', options: { turns: 1 } });
  while (s.phase !== 'final') {
    const blue = unitOf(s, hummerOf(s)).id === 't1';
    s = begin(s);
    if (blue) s = got(s);
    s = host(endTurn(s), 'nextTurn');
  }
  assert.ok(view(s).final.drinks.some((d) => d.unit === 'shot'));
});

test('a full tie pours nothing at the end', () => {
  let s = fresh({ variant: 'drinking', options: { turns: 1 } });
  while (s.phase !== 'final') s = host(endTurn(got(begin(s))), 'nextTurn');
  assert.equal(view(s).final.drinks.length, 0);
});

test('play again resets scores and rebuilds the order', () => {
  let s = fresh({ options: { turns: 1 } });
  while (s.phase !== 'final') s = host(endTurn(got(begin(s))), 'nextTurn');
  assert.ok(send(s, 'playAgain', null, 'p2').error, 'host only');
  s = host(s, 'playAgain');
  assert.equal(s.phase, 'ready');
  assert.ok(view(s).table.every((r) => r.score === 0));
  assert.equal(view(s).turnNo, 1);
});

test('pass and play: four or more are split into two teams you can reshuffle; three play free for all', () => {
  let s = fresh({ mode: 'pass', n: 4 });
  assert.equal(s.phase, 'teams');
  assert.equal(engine.passTurn(s), null);
  assert.equal(view(s).units.length, 2);
  assert.deepEqual(view(s).units.map((u) => u.memberIds.length), [2, 2]);
  assert.ok(send(s, 'confirmTeams', null, null).error, 'host only');
  s = host(s, 'shuffleTeams');
  assert.equal(s.phase, 'teams');
  s = host(s, 'confirmTeams');
  assert.equal(s.phase, 'ready');

  const free = fresh({ mode: 'pass', n: 3 });
  assert.equal(free.phase, 'ready');
  assert.equal(view(free).teamsOn, false);
});

test('pass and play: the phone goes to the hummer for the whole turn, and back to the table for the recap', () => {
  let s = host(fresh({ mode: 'pass', n: 4 }), 'confirmTeams');
  const h = hummerOf(s);
  assert.equal(engine.passTurn(s), h);
  s = ok(s, 'start', null, h);
  assert.equal(s.phase, 'play', 'the gate before Start is the ready beat, so no count-in on one phone');
  assert.equal(engine.passTurn(s), h);
  s = elapse(s, 60_000);
  assert.equal(s.phase, 'steal');
  assert.equal(s.timer, null, 'the steal waits for the hummer, not a clock, behind the hand-over gate');
  assert.equal(engine.passTurn(s), h);
  s = ok(s, 'noSteal', null, h);
  assert.equal(engine.passTurn(s), null);
  s = host(s, 'nextTurn');
  assert.equal(engine.passTurn(s), hummerOf(s));
});

test('the host can step in: start for an absent hummer, skip them, end a turn early', () => {
  let s = fresh();
  const first = hummerOf(s);
  s = host(s, 'skipTurn');
  assert.notEqual(hummerOf(s), first);
  s = host(s, 'start');
  s = elapse(s, 3_000);
  assert.ok(send(s, 'endTurn', null, 'p2').error, 'host only');
  s = host(s, 'endTurn');
  assert.equal(s.phase, 'steal');
});

test('pause freezes the clock', () => {
  let s = begin(fresh());
  s = host(s, 'pause');
  const before = s.timer.remaining;
  s = elapse(s, 120_000);
  assert.equal(s.phase, 'play');
  s = host(s, 'resume');
  assert.ok(s.timer.remaining <= before);
});

test('the hummer leaving mid-turn hands the turn on without a stall', () => {
  let s = begin(fresh());
  const gone = hummerOf(s);
  s = removePlayerFrom(engine, s, gone, ctxOf(s));
  assert.equal(s.phase, 'ready');
  assert.notEqual(hummerOf(s), gone);
  assert.equal(s.timer, null);
  assert.equal(s.song, null);
  assert.ok(s.queue.every((id) => id !== gone));
});

test('the hummer leaving during the recap does not skip the next hummer', () => {
  let s = endTurn(begin(fresh()));
  const gone = hummerOf(s);
  const upNext = view(s).upNext;
  s = removePlayerFrom(engine, s, gone, ctxOf(s));
  s = host(s, 'nextTurn');
  assert.equal(hummerOf(s), upNext);
});

test('a team that empties, or a table of one, ends the game instead of wedging it', () => {
  let s = fresh({ n: 4, teams: [{ ...TEAMS[0], memberIds: ['p1', 'p2'] }, { ...TEAMS[1], memberIds: ['p3', 'p4'] }] });
  for (const id of ['p3', 'p4']) s = removePlayerFrom(engine, s, id, ctxOf(s));
  assert.equal(s.phase, 'final');
  assert.ok(s.$over);
});

test('a late joiner takes the smaller team and hums before the game ends', () => {
  let s = fresh({ n: 5, teams: [{ ...TEAMS[0], memberIds: ['p1', 'p2', 'p3'] }, { ...TEAMS[1], memberIds: ['p4', 'p5'] }] });
  s = addPlayerTo(engine, s, { id: 'p9', name: 'Late', color: '#fff' }, ctxOf(s));
  assert.ok(view(s).units.find((u) => u.id === 't2').memberIds.includes('p9'));
  assert.ok(s.queue.includes('p9'));
  const v = engine.playerView(s, 'p9');
  assert.equal(v.me, 'p9');
});

test('a non-player gets the public view and no song', () => {
  const s = begin(fresh());
  const v = engine.playerView(s, 'stranger');
  assert.equal(v.me, null);
  assert.equal(v.song, undefined);
});

test('the deck never repeats a song until it has been all played', () => {
  let s = begin(fresh());
  const seen = new Set();
  for (let i = 0; i < SONGS.length; i++) {
    seen.add(songOf(s).title);
    s = skip(s);
  }
  assert.equal(seen.size, SONGS.length);
});
