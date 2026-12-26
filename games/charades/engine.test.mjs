// Charades' rules, driven through the same createGame/applyAction pair the
// room server and the pass-and-play runner use. A turn is: ready, a
// three-second get-ready, the round on the clock, a recap of its words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from './engine.js';
import { createGame, applyAction, runDeadlines, deadlineOf } from '../_kit/runtime.js';

const PLAYERS = ['Ana', 'Ben', 'Cy', 'Di'].map((name, i) => ({ id: `p${i + 1}`, name, color: '#fa5252' }));
const WORDS = Array.from({ length: 40 }, (_, i) => `Word ${i + 1}`);
const content = (style = 'act') => ({ style, words: WORDS });

let clock = 1_000_000;
const ctxOf = (state, c = content()) => ({ players: state.players, content: c, rng: Math.random, now: clock });

function fresh({ variant = 'standard', mode = 'room', options = {}, players = PLAYERS, style = 'act' } = {}) {
  clock = 1_000_000;
  const made = createGame(engine, { players, variant, mode, options, content: content(style), now: clock });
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
const guesserOf = (s) => engine.tvView(s).guesser;
const host = (s, type, payload = null) => ok(s, type, payload, null, { host: true });
// Let the clock run to the next deadline and fire it.
function tick(state) {
  const d = deadlineOf(engine, state);
  assert.ok(d, `no deadline in ${state.phase}`);
  clock = Math.max(clock, d.at);
  return runDeadlines(engine, state, ctxOf(state));
}
// Whoever holds the forehead phone: the guesser in a room, the shared screen on one phone.
const seat = (s) => (s.mode === 'pass' ? { from: null, extra: { host: true } } : { from: guesserOf(s), extra: {} });
function mark(state, type) {
  const { from, extra } = seat(state);
  return ok(state, type, state.wordId, from, extra);
}
function toPlay(state) {
  const { from, extra } = seat(state);
  state = ok(state, 'start', null, from, extra);
  assert.equal(state.phase, 'getReady');
  state = tick(state);
  assert.equal(state.phase, 'play');
  return state;
}
const wid = (s) => s.wordId;
const g = (s) => guesserOf(s);
// Mark `n` words right in a row.
function score(state, n) {
  for (let i = 0; i < n; i++) state = mark(state, 'got');
  return state;
}
// Play a whole turn: `n` right answers, then the clock runs out.
function turn(state, n) {
  state = toPlay(state);
  state = score(state, n);
  state = tick(state);
  assert.equal(state.phase, 'turnEnd');
  return state;
}
const recapOf = (s) => engine.tvView(s).recap;

test('meta: three tiers, three or more players, a clean name and the long round by default', () => {
  const m = engine.meta;
  assert.equal(m.id, 'charades');
  assert.ok(m.minPlayers >= 3);
  for (const k of ['standard', 'drinking', 'deadly']) assert.ok(m.variants[k]);
  assert.equal(m.howto.length, 3);
  assert.deepEqual(m.modes, ['pass', 'room']);
  assert.equal(m.options.find((o) => o.key === 'seconds').default, 60, 'rounds are 60 seconds by default');
  assert.doesNotMatch(JSON.stringify(m), /\u2014/, 'no em dashes in copy');
});

test('a turn is ready, then a three-second get-ready, then the round on the clock', () => {
  let s = fresh();
  assert.equal(s.phase, 'ready');
  s = ok(s, 'start', null, g(s));
  assert.equal(s.phase, 'getReady');
  assert.equal(s.timer.total, 3000, 'the get-ready is three seconds');
  assert.equal(engine.tvView(s).word, undefined, 'no word while getting ready');
  s = tick(s);
  assert.equal(s.phase, 'play');
  assert.equal(s.timer.total, 60_000, 'the round is a minute');
  assert.ok(s.word);
});

test('the round length follows the option', () => {
  let s = fresh({ options: { seconds: 90 } });
  s = toPlay(s);
  assert.equal(s.timer.total, 90_000);
});

test('the get-ready only ends on the clock, never on a player\'s say-so', () => {
  const t = fresh();
  const s = ok(t, 'start', null, g(t));
  assert.ok(send(s, 'go', null, 'p1').error);
  assert.ok(send(s, 'go', null, null, { host: true }).error, 'even the host cannot skip the get-ready');
});

test('in a room only the guesser starts the turn (so their tap can ask for motion); the host skips instead', () => {
  const s = fresh();
  const who = g(s);
  const other = PLAYERS.find((p) => p.id !== who).id;
  assert.ok(send(s, 'start', null, other).error, 'a helper started the guesser\'s turn');
  assert.ok(send(s, 'start', null, other, { host: true }).error, 'the host started it for the guesser');
  assert.ok(send(s, 'start', null, who).state);
  assert.deepEqual(engine.hostActions(s).map((a) => a.type), ['skipTurn']);
});

test('on one phone the shared screen starts the turn', () => {
  const s = fresh({ mode: 'pass' });
  assert.ok(send(s, 'start', null, null, { host: true }).state);
  assert.equal(engine.passTurn(s), null, 'the phone is the forehead card: never a private turn');
});

test('got scores one and deals a fresh word; skip scores nothing and deals a fresh word', () => {
  let s = toPlay(fresh());
  const first = s.word;
  s = ok(s, 'got', wid(s), g(s));
  assert.equal(s.scores[g(s)], 1);
  assert.notEqual(s.word, first);
  const second = s.word;
  s = ok(s, 'skip', wid(s), g(s));
  assert.equal(s.scores[g(s)], 1);
  assert.notEqual(s.word, second);
  const view = engine.playerView(s, g(s));
  assert.equal(view.gotCount, 1);
  assert.equal(view.skipCount, 1);
});

test('a stale tap (a double nod, a retry) is ignored quietly and never counts twice', () => {
  let s = toPlay(fresh());
  const id = wid(s);
  s = ok(s, 'got', id, g(s));
  const again = send(s, 'got', id, g(s));
  assert.ok(again.state, 'a stale tap is not an error');
  assert.equal(again.state.scores[g(s)], 1);
  assert.equal(again.state.wordId, wid(s));
  const wrong = send(s, 'skip', 'nope', g(s));
  assert.ok(wrong.state || wrong.error);
  assert.equal((wrong.state || s).scores[g(s)], 1);
});

test('a helper cannot mark the word in a room, and nobody can before Go', () => {
  let s = fresh();
  const other = PLAYERS.find((p) => p.id !== g(s)).id;
  s = ok(s, 'start', null, g(s));
  assert.ok(send(s, 'got', 0, g(s)).error, 'marked during the get-ready');
  s = tick(s);
  assert.ok(send(s, 'got', wid(s), other).error);
  assert.ok(send(s, 'skip', wid(s), other, { host: true }).error);
});

test('no word repeats in a turn until the deck has been through once', () => {
  let s = toPlay(fresh({ options: { seconds: 120 } }));
  const seen = [s.word];
  for (let i = 0; i < 39; i++) {
    s = ok(s, i % 2 ? 'skip' : 'got', wid(s), g(s));
    seen.push(s.word);
  }
  assert.equal(new Set(seen).size, 40);
  s = ok(s, 'got', wid(s), g(s));
  assert.ok(s.word, 'the deck reshuffles instead of running dry');
});

test('time up ends the turn and the recap lists the words, scoring the right ones only', () => {
  let s = toPlay(fresh());
  const a = s.word;
  s = ok(s, 'got', wid(s), g(s));
  const b = s.word;
  s = ok(s, 'skip', wid(s), g(s));
  const c = s.word;
  s = tick(s);
  assert.equal(s.phase, 'turnEnd');
  assert.equal(s.word, null);
  const r = recapOf(s);
  assert.deepEqual(r.got, [a]);
  assert.deepEqual(r.skipped, [b]);
  assert.equal(r.lastWord, c);
  assert.equal(engine.tvView(s).word, undefined);
  assert.equal(engine.playerView(s, g(s)).word, undefined, 'the live word is gone once the turn is over');
});

test('the recap is not visible before the turn is over', () => {
  const s = toPlay(fresh());
  assert.equal(engine.tvView(s).recap, null);
  assert.equal(engine.playerView(s, 'p2').recap, null);
});

test('the word is on the guesser\'s phone in a room, and on the shared screen on one phone, never on a room TV', () => {
  const room = toPlay(fresh());
  assert.equal(engine.playerView(room, g(room)).word, room.word);
  assert.equal(engine.playerView(room, g(room)).wordId, room.wordId);
  assert.equal(engine.tvView(room).word, undefined);
  for (const p of PLAYERS) if (p.id !== g(room)) assert.equal(engine.playerView(room, p.id).word, undefined);
  const pass = toPlay(fresh({ mode: 'pass' }));
  assert.equal(engine.tvView(pass).word, pass.word);
  assert.equal(engine.tvView(pass).wordId, pass.wordId);
});

test('every view says the way to play, so the room knows whether to act, describe or make noises', () => {
  for (const style of ['act', 'describe', 'sounds']) {
    const s = fresh({ style });
    assert.equal(engine.tvView(s).style, style);
    assert.equal(engine.playerView(s, 'p1').style, style);
  }
  assert.equal(fresh({ style: 'nonsense' }).style, 'act', 'an unknown style falls back to acting');
});

test('everyone takes a turn as the guesser, then the game ends with a board and the platform told it is over', () => {
  let s = fresh({ options: { turns: 1 } });
  const seen = [];
  for (let i = 0; i < PLAYERS.length; i++) {
    seen.push(g(s));
    s = turn(s, i + 1);
    s = host(s, 'nextTurn');
  }
  assert.equal(new Set(seen).size, PLAYERS.length, 'each player guessed once');
  assert.equal(s.phase, 'final');
  assert.equal(engine.tvView(s).final.board[0].score, 4);
  assert.ok(s.$over, 'gameOver was called');
});

test('turns each: with two laps everyone goes twice', () => {
  let s = fresh({ options: { turns: 2 } });
  const seen = [];
  for (let i = 0; i < PLAYERS.length * 2; i++) {
    seen.push(g(s));
    s = host(turn(s, 1), 'nextTurn');
  }
  assert.equal(s.phase, 'final');
  for (const p of PLAYERS) assert.equal(seen.filter((x) => x === p.id).length, 2);
});

test('play again resets the scores and starts a fresh rotation', () => {
  let s = fresh({ options: { turns: 1 } });
  for (let i = 0; i < PLAYERS.length; i++) s = host(turn(s, 2), 'nextTurn');
  s = host(s, 'playAgain');
  assert.equal(s.phase, 'ready');
  assert.deepEqual(engine.tvView(s).scores.map((r) => r.score), [0, 0, 0, 0]);
});

test('host controls: pause holds the clock, resume restarts it, end turn ends it', () => {
  let s = toPlay(fresh());
  s = host(s, 'pause');
  assert.equal(s.timer.paused, true);
  s = host(s, 'resume');
  assert.equal(s.timer.paused, false);
  s = host(s, 'endTurn');
  assert.equal(s.phase, 'turnEnd');
  assert.ok(send(s, 'pause', null, null).error, 'only the host pauses');
});

test('a player who leaves mid-turn never leaves the game stuck', () => {
  let s = toPlay(fresh());
  const gone = g(s);
  engine.removePlayer(s, gone, ctxOf(s));
  assert.notEqual(s.phase, 'play');
  assert.ok(!s.players.some((p) => p.id === gone));
  assert.ok(s.phase === 'ready' || s.phase === 'final');
  assert.ok(engine.tvView(s).phase);
});

test('a guesser who leaves during the get-ready does not strand the clock', () => {
  const t = fresh();
  const started = ok(t, 'start', null, g(t));
  engine.removePlayer(started, g(started), ctxOf(started));
  assert.equal(started.phase, 'ready');
  assert.equal(started.timer, null);
});

test('the game ends rather than hangs when too few players are left', () => {
  const s = fresh({ players: PLAYERS.slice(0, 3) });
  engine.removePlayer(s, 'p1', ctxOf(s));
  engine.removePlayer(s, 'p2', ctxOf(s));
  assert.equal(s.phase, 'final');
});

test('a late joiner is dealt in at the end of the rotation', () => {
  const s = fresh();
  engine.addPlayer(s, { id: 'p9', name: 'Late', color: '#fff' }, ctxOf(s));
  assert.equal(s.order.at(-1), 'p9');
  const v = engine.playerView(s, 'p9');
  assert.equal(v.me, 'p9');
});

test('Standard keeps score and pours nothing', () => {
  let s = turn(fresh(), 0);
  assert.deepEqual(recapOf(s).drinks, []);
  s = host(s, 'nextTurn');
  assert.ok(Object.values(s.$drink.tally).every((t) => t.sips + t.shots === 0));
});

test('Drinking: a turn with one right or fewer costs the guesser 3 sips', () => {
  const s = turn(fresh({ variant: 'drinking' }), 1);
  const d = recapOf(s).drinks;
  assert.equal(d.length, 1);
  assert.equal(d[0].unit, 'sip');
  assert.equal(d[0].n, 3);
});

test('Drinking: five or more right earns the guesser three sips to give out', () => {
  const s = turn(fresh({ variant: 'drinking' }), 5);
  const d = recapOf(s).drinks;
  assert.equal(d.length, 1);
  assert.equal(d[0].unit, 'give');
  assert.equal(d[0].n, 3);
});

test('Drinking: a middling turn costs nothing', () => {
  assert.deepEqual(recapOf(turn(fresh({ variant: 'drinking' }), 3)).drinks, []);
});

test('Deadly: a turn with nothing right is a shot, and one right is only sips', () => {
  const none = turn(fresh({ variant: 'deadly' }), 0);
  const d = recapOf(none).drinks;
  assert.equal(d.length, 1);
  assert.equal(d[0].unit, 'shot');
  assert.ok(JSON.stringify(none.$drink).includes('Nothing Right'), 'the shot is a Deadly takeover');
  const one = turn(fresh({ variant: 'deadly' }), 1);
  assert.notEqual(recapOf(one).drinks[0].unit, 'shot');
});

test('Deadly: last place at the end takes a shot, everyone tied drinks', () => {
  let s = fresh({ variant: 'deadly', options: { turns: 1 } });
  for (let i = 0; i < PLAYERS.length; i++) s = host(turn(s, [4, 3, 2, 1][i]), 'nextTurn');
  const fin = engine.tvView(s).final;
  assert.ok(fin.drinks.some((d) => d.unit === 'shot'), 'last place shot');
});

test('the drinking tier read at resolve time: dropping to Standard mid-turn pours nothing', () => {
  let s = toPlay(fresh({ variant: 'drinking' }));
  s.variant = 'standard';
  s = tick(s);
  assert.deepEqual(recapOf(s).drinks, []);
});

test('the guesser is credited in the awards for each right answer', () => {
  const s = turn(fresh(), 3);
  assert.equal(s.$stats[guesserOf(s)].guesser, 3);
});

test('bot: a full random game finishes without a rejected move', () => {
  for (const mode of ['pass', 'room']) {
    let s = fresh({ mode, options: { turns: 1, seconds: 30 } });
    let i = 0;
    while (s.phase !== 'final' && i++ < 600) {
      const who = mode === 'pass' ? null : (s.phase === 'ready' || s.phase === 'play' ? guesserOf(s) : null);
      if (!engine.bot(s, who, ctxOf(s))) { s = tick(s); continue; }
      const a = engine.bot(s, who, ctxOf(s));
      if (!a || (Math.random() < 0.1 && deadlineOf(engine, s))) { s = tick(s); continue; }
      const r = applyAction(engine, s, { type: a.type, payload: a.payload ?? null, from: who, host: who === null }, ctxOf(s));
      assert.ok(r.state, `${mode}: bot move ${JSON.stringify(a)} rejected in ${s.phase}: ${r.error}`);
      s = r.state;
    }
    assert.equal(s.phase, 'final', `${mode} did not finish`);
  }
});
