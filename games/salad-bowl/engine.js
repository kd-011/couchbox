// Salad Bowl: everyone writes phrases into a shared pot, then plays three
// rounds through the same pot with a different clue rule each round
// (Describe, One Word, Act). One player at a time pulls phrases from the pot
// and races the rest of the table against the clock.
// The bowl starts stocked from a themed starter set, so round one is play, not
// writing: players may add their own, or skip it.
// Phases: submit -> ready -> countIn -> turn -> turnEnd -> ... -> final
import { STARTERS, THEMES } from './starters.js';
import {
  pick, shuffle, fail, addScore, leaderboard, teamLeaderboard,
  sip, shot, isDeadly, deadlyMoment, deadlyCard, stat, gameOver, toast,
  startTimer, pauseTimer, resumeTimer, stopTimer, timerDeadline,
} from '../_kit/kit.js';

export const meta = {
  id: 'salad-bowl',
  name: 'Salad Bowl',
  emoji: '🥗',
  tagline: 'A stocked bowl, three rounds: describe it, one word, then act it out before the buzzer.',
  blurb: 'A bowl of phrases, stocked to start and topped up by the players if they like. You play three rounds through the same bowl: describe it, say one word about it, then act it out, racing the clock each turn.',
  minPlayers: 3,
  maxPlayers: 12,
  order: 140,
  accent: '#82c91e',
  pitch: 'Describe it, one word it, then act it out',
  minutes: [30, 45],
  vibes: ['silly'],
  modes: ['pass', 'room'],
  remote: false,  // the last round is acted out
  teams: true,
  howto: [
    'The bowl is stocked. Add your own phrases, or just start',
    'Take turns pulling them out and getting the table to guess in time',
    'Three rounds, same bowl: describe it, one word, then act it out',
  ],
  variants: {
    standard: 'Clear the bowl before the buzzer. Most points when the Act round ends wins.',
    drinking: 'Still holding a card when the buzzer sounds? Drink 2.',
    deadly: 'Still holding a card when the buzzer sounds? Shot.',
  },
  options: [
    { key: 'bowl', label: 'Starter bowl', type: 'choice', default: 'mixed', choices: THEMES },
    { key: 'starters', label: 'Cards in the starter bowl', type: 'stepper', min: 0, max: 40, step: 5, default: 15 },
    { key: 'wordsPerPlayer', label: 'Phrases each (0 skips writing)', type: 'stepper', min: 0, max: 6, step: 1, default: 2 },
    { key: 'turnSeconds', label: 'Turn length', type: 'stepper', min: 30, max: 90, step: 10, default: 60, suffix: 's' },
  ],
};

const ROUND_LABELS = ['Describe', 'One Word', 'Act'];
const ROUND_RULES = [
  'Say anything you like about it, just never the word itself.',
  'One single word as your clue. That is it.',
  'Charades: act it out, no talking, no mouthing it.',
];
const ROUNDS_TOTAL = ROUND_LABELS.length;
const CAUGHT_WHY = 'caught holding a card';
// 3, 2, 1, Go before the card comes out: the turn clock starts at Go.
const COUNT_IN_MS = 3_400;
// A bowl with nothing in it (no starters and no writing) still gets this many.
const FALLBACK_STARTERS = 15;

const ids = (state) => state.players.map((p) => p.id);
const inGame = (state, id) => state.players.some((p) => p.id === id);
const activePlayer = (state) => (state.order && state.order.length ? state.order[state.turnIndex] : null);

function nameOf(state, id) {
  const p = state.players.find((x) => x.id === id);
  return p ? p.name : 'Someone';
}

// Starters first, then what the players wrote, without repeats.
function collectPhrases(state) {
  const seen = new Set();
  const out = [];
  for (const text of [...state.starters, ...ids(state).flatMap((id) => state.submissions[id] || [])]) {
    const k = text.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(text); }
  }
  return out;
}

const writingDone = (state, id) => (state.submissions[id] || []).length >= state.submitTarget || !!state.done[id];
const everyoneDone = (state) => ids(state).length > 0 && ids(state).every((id) => writingDone(state, id));
const snapshotScores = (state) => Object.fromEntries(ids(state).map((id) => [id, state.scores[id] || 0]));

// Draw the starter cards and, when nobody is meant to write, go straight to play.
function stockBowl(state, ctx) {
  const o = state.options;
  const n = o.starters || (o.wordsPerPlayer ? 0 : FALLBACK_STARTERS);
  state.starters = shuffle(STARTERS[o.bowl] || STARTERS.mixed, ctx.rng).slice(0, n);
  state.done = {};
  state.phase = 'submit';
  if (!state.submitTarget) finishSubmit(state, ctx);
}

// Who may pull cards and tap got-it/skip right now: on one phone the shared
// screen IS the performer (host: true, from: null); on own phones only the
// player currently up.
function canAct(state, a) {
  if (state.mode === 'pass') return a.host || a.from === null;
  return a.from === activePlayer(state);
}

function finishSubmit(state, ctx) {
  // Whatever got us here (everyone done, a leaver, forceStart), the bowl is never empty.
  if (!collectPhrases(state).length) state.starters = shuffle(STARTERS.mixed, ctx.rng).slice(0, FALLBACK_STARTERS);
  const phrases = collectPhrases(state);
  state.allPhrases = phrases;
  state.order = shuffle(ids(state), ctx.rng);
  state.turnIndex = 0;
  state.round = 1;
  state.pot = shuffle(phrases, ctx.rng);
  state.turn = null;
  state.lastTurn = null;
  state.phase = 'ready';
}

export function init(ctx) {
  const state = {
    phase: 'submit',
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    scores: {},
    submissions: {},
    starters: [],
    done: {},
    submitTarget: ctx.options.wordsPerPlayer,
    allPhrases: [],
    pot: [],
    order: [],
    turnIndex: 0,
    round: 1,
    turn: null,
    lastTurn: null,
    final: null,
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  for (const p of state.players) state.submissions[p.id] = [];
  stockBowl(state, ctx);
  return state;
}

// Ends the current turn. `cause.cleared` when the pot ran dry mid-card (a
// real, celebrated outcome); `cause.timedOut` when the buzzer caught someone
// holding a card (the Deadly moment); neither when the host force-ends it.
function endTurn(state, cause = {}) {
  stopTimer(state);
  const t = state.turn;
  const player = activePlayer(state);
  const drinks = [];
  // Anything still in hand goes back into the pot, unless it was the phrase
  // that was just correctly guessed (cleared: nothing left to return).
  if (!cause.cleared && t && t.card) state.pot.push(t.card);
  if (cause.timedOut) {
    const d = isDeadly(state) ? shot(state, player, CAUGHT_WHY) : sip(state, player, 2, CAUGHT_WHY);
    if (d) {
      drinks.push(d);
      if (isDeadly(state)) {
        deadlyMoment(state, {
          kind: 'shot',
          title: 'Caught Holding a Card',
          sub: `${nameOf(state, player)} didn't let go in time`,
          targets: [player],
          lines: [{ playerId: player, text: 'takes a shot' }],
        });
      }
    }
  }
  const roundDone = state.pot.length === 0;
  state.lastTurn = {
    player,
    round: state.round,
    gotten: t ? t.gotten : [],
    skippedCount: t ? t.skipped : 0,
    cleared: !!cause.cleared,
    timedOut: !!cause.timedOut,
    heldPhrase: cause.timedOut && t ? t.card : null,
    roundDone,
    prevScores: t ? t.prevScores : snapshotScores(state),
    drinks: drinks.filter(Boolean),
  };
  if (cause.cleared) toast(state, 'Cleared the bowl!', 'info');
  state.turn = null;
  state.phase = 'turnEnd';
}

function markGot(state) {
  const t = state.turn;
  t.gotten.push(t.card);
  addScore(state, activePlayer(state), 1);
  if (!state.pot.length) {
    endTurn(state, { cleared: true });
    return;
  }
  t.card = state.pot.shift();
}

function finish(state) {
  const board = leaderboard(state, ids(state));
  state.final = { board, teamBoard: state.teams ? teamLeaderboard(state, state.teams) : null };
  state.phase = 'final';
  state.turn = null;
  gameOver(state, board);
}

// Moves rotation on one player and, if the round that just ended is truly
// empty (nothing left for the next player either), rebuilds the pot from the
// full master list for the next round, or ends the game after Act.
function advance(state, ctx) {
  const roundDone = !!(state.lastTurn && state.lastTurn.roundDone);
  state.turnIndex = state.order.length ? (state.turnIndex + 1) % state.order.length : 0;
  if (!roundDone) {
    state.phase = 'ready';
    return;
  }
  if (state.round < ROUNDS_TOTAL) {
    state.round += 1;
    state.pot = shuffle(state.allPhrases, ctx.rng);
    deadlyCard(state, ctx.rng);
    state.phase = 'ready';
  } else {
    finish(state);
  }
}

function resetForReplay(state, ctx) {
  state.scores = {};
  state.submissions = {};
  for (const p of state.players) state.submissions[p.id] = [];
  state.allPhrases = [];
  state.pot = [];
  state.order = [];
  state.turnIndex = 0;
  state.round = 1;
  state.turn = null;
  state.lastTurn = null;
  state.final = null;
  stockBowl(state, ctx);
}

export function act(state, a, ctx) {
  switch (a.type) {
    case 'submitWords': {
      if (state.phase !== 'submit') return fail('Submissions are closed.');
      if (!inGame(state, a.from)) return fail('You are not in this round.');
      const mine = state.submissions[a.from] || (state.submissions[a.from] = []);
      if (mine.length >= state.submitTarget) return; // already done: ignore quietly
      const raw = a.payload && typeof a.payload.text === 'string' ? a.payload.text : '';
      const text = raw.trim();
      if (!text) return fail('Write something first.');
      if (text.length > 40) return fail('Keep it to 40 characters or less.');
      const norm = text.toLowerCase();
      if (mine.some((m) => m.toLowerCase() === norm)) return fail('You already wrote that one.');
      mine.push(text);
      if (everyoneDone(state)) finishSubmit(state, ctx);
      return;
    }
    case 'doneWriting':
      if (state.phase !== 'submit') return fail('Writing is closed.');
      if (!inGame(state, a.from)) return fail('You are not in this round.');
      state.done[a.from] = true;
      if (everyoneDone(state)) finishSubmit(state, ctx);
      return;
    case 'forceStart':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'submit') return fail('Submissions are already done.');
      if (!collectPhrases(state).length) return fail('Nobody has written anything yet.');
      finishSubmit(state, ctx);
      return;
    case 'start':
      if (state.phase !== 'ready') return fail('A turn is already running.');
      if (!(a.host || a.from === activePlayer(state))) return fail('Only the clue-giver or the host can start.');
      state.turnCount = (state.turnCount || 0) + 1;
      state.turn = { card: null, gotten: [], skipped: 0, prevScores: snapshotScores(state) };
      startTimer(state, COUNT_IN_MS, ctx.now, 'go');
      state.phase = 'countIn';
      return;
    case 'go':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase !== 'countIn') return;
      state.turn.card = state.pot.shift();
      startTimer(state, state.options.turnSeconds * 1000, ctx.now, 'timeUp');
      state.phase = 'turn';
      return;
    case 'gotIt':
      if (state.phase !== 'turn') return fail('No turn running.');
      if (!canAct(state, a)) return fail('Only the clue-giver can do that.');
      markGot(state);
      return;
    case 'skip':
      if (state.phase !== 'turn') return fail('No turn running.');
      if (!canAct(state, a)) return fail('Only the clue-giver can do that.');
      state.turn.skipped += 1;
      stat(state, activePlayer(state), 'chicken');
      state.pot.push(state.turn.card);
      state.turn.card = state.pot.shift();
      return;
    case 'pause':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'turn') return fail('No turn running.');
      pauseTimer(state, ctx.now);
      return;
    case 'resume':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'turn') return fail('No turn running.');
      resumeTimer(state, ctx.now);
      return;
    case 'endTurn':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'turn') return fail('No turn running.');
      endTurn(state, {});
      return;
    case 'timeUp':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'turn') endTurn(state, { timedOut: true });
      return;
    case 'nextTurn':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'turnEnd') return fail('Finish this turn first.');
      advance(state, ctx);
      return;
    case 'playAgain':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'final') return fail('The game is still going.');
      resetForReplay(state, ctx);
      return;
    default:
      return fail('Unknown move.');
  }
}

export const deadline = timerDeadline;

export function addPlayer(state, player) {
  if (inGame(state, player.id)) return;
  state.players.push({ id: player.id, name: player.name, color: player.color });
  if (!state.submissions[player.id]) state.submissions[player.id] = [];
  if (state.phase !== 'submit' && state.phase !== 'final') state.order.push(player.id);
}

export function removePlayer(state, id, ctx) {
  delete state.submissions[id];
  if (state.phase === 'submit') {
    state.players = state.players.filter((p) => p.id !== id);
    delete state.done[id];
    if (everyoneDone(state)) finishSubmit(state, ctx);
    return;
  }
  const wasActive = activePlayer(state) === id;
  const idx = state.order.indexOf(id);
  state.players = state.players.filter((p) => p.id !== id);
  if (idx !== -1) {
    state.order.splice(idx, 1);
    if (idx < state.turnIndex) state.turnIndex -= 1;
    if (state.order.length && state.turnIndex >= state.order.length) state.turnIndex = 0;
  }
  if (state.players.length < 2 && state.phase !== 'final') {
    finish(state);
    return;
  }
  if (wasActive && (state.phase === 'turn' || state.phase === 'countIn')) {
    if (state.turn && state.turn.card) state.pot.push(state.turn.card);
    stopTimer(state);
    state.turn = null;
    state.phase = 'ready';
  }
}

function common(state) {
  const submitting = state.phase === 'submit';
  const active = submitting ? null : activePlayer(state);
  return {
    phase: state.phase,
    mode: state.mode,
    players: ids(state),
    round: state.round,
    roundsTotal: ROUNDS_TOTAL,
    turnNo: state.turnCount || 0,
    roundLabel: ROUND_LABELS[state.round - 1],
    roundRule: ROUND_RULES[state.round - 1],
    active,
    upNext: !submitting && state.order.length > 1 ? state.order[(state.turnIndex + 1) % state.order.length] : null,
    timer: state.timer || null,
    potLeft: submitting ? null : state.pot.length,
    gottenCount: state.turn ? state.turn.gotten.length : 0,
    submitTarget: state.submitTarget,
    submitReadyCount: submitting ? ids(state).filter((id) => writingDone(state, id)).length : null,
    starterCount: state.starters.length,
    // Who is still writing (names only, never what anyone wrote).
    submitPending: submitting ? ids(state).filter((id) => !writingDone(state, id)) : null,
    totalPlayers: ids(state).length,
    lastTurn: state.phase === 'turnEnd' ? state.lastTurn : null,
    final: state.final,
    scores: leaderboard(state, ids(state)),
    teams: state.teams,
    toast: state.toast || null,
  };
}

export function playerView(state, playerId) {
  const base = common(state);
  if (state.phase === 'submit') {
    if (!inGame(state, playerId)) return { ...base, me: null };
    const mine = state.submissions[playerId] || [];
    return {
      ...base,
      me: playerId,
      mySubmissions: mine,
      myCount: mine.length,
      myDone: writingDone(state, playerId),
    };
  }
  if (!inGame(state, playerId)) return { ...base, me: null, watching: true };
  const isActive = playerId === base.active;
  const view = { ...base, me: playerId, isActive };
  // The secret: only the active player's own phone, and only in a room (in
  // pass and play the shared phone IS the performer; see tvView).
  if (isActive && state.phase === 'turn' && state.mode === 'room') {
    view.card = state.turn.card;
  }
  return view;
}

// Public screen: the TV in a room (never the secret), the shared phone in
// pass and play (the performer IS holding it, so it needs the card to read
// from while describing or acting).
export function tvView(state) {
  const base = common(state);
  if (state.mode === 'pass' && state.phase === 'turn' && state.turn) {
    return { ...base, card: state.turn.card };
  }
  return base;
}

export function hostActions(state) {
  switch (state.phase) {
    case 'submit': {
      if (!collectPhrases(state).length) return [];
      // Skipping the writing entirely needs no confirm; cutting people off mid-way does.
      const midWay = ids(state).some((id) => !writingDone(state, id) && (state.submissions[id] || []).length > 0);
      return [{
        type: 'forceStart',
        label: 'Start now',
        tone: 'primary',
        ...(midWay ? { confirm: "Start now? Anyone who hasn't finished writing loses the phrases they have left to add." } : {}),
      }];
    }
    case 'ready':
      return [{ type: 'start', label: `Start ${nameOf(state, activePlayer(state))}'s turn`, tone: 'primary' }];
    case 'turn':
      return [
        state.timer && state.timer.paused
          ? { type: 'resume', label: 'Resume', tone: 'secondary' }
          : { type: 'pause', label: 'Pause', tone: 'secondary' },
        { type: 'endTurn', label: 'End turn', tone: 'secondary', confirm: 'End this turn now?' },
      ];
    case 'turnEnd':
      return [{
        type: 'nextTurn',
        label: state.round >= ROUNDS_TOTAL && state.lastTurn && state.lastTurn.roundDone ? 'See the results' : 'Next turn',
        tone: 'primary',
      }];
    case 'final':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

// One phone: each player gets a private moment to write their phrases
// without the table seeing them in advance. Nobody needs a private handoff
// mid-turn: the performer IS the shared phone (see tvView).
export function passTurn(state) {
  if (state.phase !== 'submit') return null;
  return ids(state).find((id) => !writingDone(state, id)) || null;
}

const BOT_WORDS = [
  'Rubber duck', 'Night owl', 'Pineapple pizza', 'Secret handshake', 'Couch potato',
  'Road trip', 'Dad joke', 'Time travel', 'Backyard cricket', 'Karaoke night',
];

function randomPhrase(ctx, n) {
  return `${pick(BOT_WORDS, ctx.rng)} #${n + 1}`;
}

export function bot(state, playerId, ctx) {
  if (playerId === null) {
    if (state.phase === 'turn' && state.mode === 'pass') {
      return { type: ctx.rng() < 0.75 ? 'gotIt' : 'skip', payload: null };
    }
    const acts = hostActions(state).filter((x) => x.type !== 'forceStart' || ctx.rng() < 0.3);
    return acts.length ? { type: pick(acts, ctx.rng).type, payload: null } : null;
  }
  if (!inGame(state, playerId)) return null;
  if (state.phase === 'submit') {
    const mine = state.submissions[playerId] || [];
    if (writingDone(state, playerId)) return null;
    if (ctx.rng() < 0.15) return { type: 'doneWriting', payload: null };
    return { type: 'submitWords', payload: { text: randomPhrase(ctx, mine.length) } };
  }
  if (state.phase === 'ready' && playerId === activePlayer(state)) return { type: 'start', payload: null };
  if (state.phase === 'turn' && state.mode === 'room' && playerId === activePlayer(state)) {
    return { type: ctx.rng() < 0.75 ? 'gotIt' : 'skip', payload: null };
  }
  return null;
}
