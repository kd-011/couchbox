// Charades: the guesser holds the phone to their forehead, the room acts it
// out, describes it or makes noises, and a tilt marks each word.
// Phases: ready -> getReady -> play -> turnEnd -> ready ... -> final -> (playAgain) ready
import {
  shuffle, fail, addScore, leaderboard,
  sip, shot, giveOut, isDrinking, isDeadly, deadlyMoment, lastPlaceShot, deadlyCard, stat, gameOver,
  startTimer, pauseTimer, resumeTimer, stopTimer, timerDeadline,
} from '../_kit/kit.js';

const STYLES = ['act', 'describe', 'sounds'];
const GET_READY_MS = 3000;

export const meta = {
  id: 'charades',
  name: 'Charades',
  emoji: '🎬',
  tagline: 'Phone on your forehead. The room acts it out. Tilt to score.',
  blurb: 'A forehead-phone word game: the room acts, describes or makes noises for the word on your phone, and a tilt scores it or passes it.',
  minPlayers: 3,
  maxPlayers: 12,
  order: 180,
  accent: '#74c0fc',
  pitch: 'Tilt the phone on your forehead to score',
  minutes: [10, 25],
  vibes: ['silly'],
  modes: ['pass', 'room'],
  remote: false,  // acting for the room
  howto: [
    'Phone on your forehead, screen out. Everyone else sees your word',
    'The room acts it out, describes it or makes noises, as the pack says',
    'Nod down for right, look up to pass. Most points wins',
  ],
  variants: {
    standard: 'One point for each word the guesser gets. Most points after everyone has had a go wins.',
    drinking: 'A turn with one right or fewer is 3 sips. Five or more and you give out 3.',
    deadly: 'Nothing right on your turn and it is a shot. Last place at the end takes a shot.',
  },
  options: [
    { key: 'seconds', label: 'Turn length', type: 'stepper', min: 30, max: 120, step: 15, default: 60, suffix: 's' },
    { key: 'turns', label: 'Turns each', type: 'stepper', min: 1, max: 3, step: 1, default: 1 },
  ],
};

// Curated packs (games/charades/packs/) need no code here beyond the way to
// play: each pack says act, describe or sounds, and nothing else may.
export const curated = {
  itemLabel: 'word',
  minItems: 40,
  required: ['style', 'words'],
  check: (_merged, pack) => (STYLES.includes(pack.style) ? [] : [`style must be one of ${STYLES.join(', ')}`]),
};

const ids = (state) => state.players.map((p) => p.id);
const inGame = (state, id) => state.players.some((p) => p.id === id);
const guesser = (state) => state.order[state.turnIndex] || null;

function nextWord(state, ctx) {
  if (state.deckPos >= state.deck.length) {
    state.deck = shuffle(ctx.content.words, ctx.rng);
    state.deckPos = 0;
  }
  state.word = state.deck[state.deckPos++];
  state.wordId += 1;
}

function beginRotation(state, ctx) {
  state.order = shuffle(ids(state), ctx.rng);
  state.turnIndex = 0;
  state.rotation = 1;
  state.phase = 'ready';
  state.turn = null;
  state.final = null;
  stopTimer(state);
}

export function init(ctx) {
  const state = {
    phase: 'ready',
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    scores: {},
    style: STYLES.includes(ctx.content.style) ? ctx.content.style : 'act',
    deck: shuffle(ctx.content.words, ctx.rng),
    deckPos: 0,
    word: null,
    wordId: 0,
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  beginRotation(state, ctx);
  return state;
}

function endTurn(state) {
  stopTimer(state);
  const g = guesser(state);
  const t = state.turn;
  const n = t.got.length;
  // The drinking tier is read now, not at the start: the host may have dropped it.
  const entries = [];
  if (n <= 1) {
    const zeroShot = isDeadly(state) && n === 0;
    entries.push(zeroShot ? shot(state, g, 'nothing right') : sip(state, g, 3, n ? 'only one right' : 'nothing right'));
    if (zeroShot && entries[0]) deadlyMoment(state, { kind: 'shot', title: 'Nothing Right', sub: 'A whole turn on the forehead and not one word' });
  } else if (n >= 5) {
    entries.push(giveOut(state, g, 3, `${n} right`));
  }
  t.drinks = entries.filter(Boolean);
  if (n) stat(state, g, 'guesser', n);
  state.lastWord = state.word;
  state.word = null;
  state.phase = 'turnEnd';
}

// A Deadly card may turn up between turns, but not when someone leaves.
function advance(state, ctx, card = true) {
  state.turnIndex += 1;
  if (state.turnIndex >= state.order.length) {
    if (state.rotation < state.options.turns) {
      state.rotation += 1;
      state.turnIndex = 0;
    } else {
      return finish(state, ctx);
    }
  }
  state.turn = null;
  state.phase = 'ready';
  if (card) deadlyCard(state, ctx.rng);
}

function finish(state, ctx) {
  const board = leaderboard(state, ids(state));
  const drinks = [];
  if (isDrinking(state) && board.length > 1) {
    const low = board[board.length - 1].score;
    const high = board[0].score;
    if (high !== low) {
      if (isDeadly(state)) drinks.push(...lastPlaceShot(state, board, 'last place', ctx.rng));
      else for (const r of board) if (r.score === low) drinks.push(sip(state, r.id, 5, 'lowest score'));
      for (const r of board) if (r.score === high) drinks.push(giveOut(state, r.id, 5, 'top score'));
    } else {
      for (const r of board) drinks.push(sip(state, r.id, 2, 'all tied, everyone drinks'));
    }
  }
  state.final = { board, drinks: drinks.filter(Boolean) };
  state.phase = 'final';
  state.turn = null;
  gameOver(state, board);
}

// The phone on the forehead is the guesser's own in a room, and the shared
// phone on one phone.
function isGuesserSeat(state, a) {
  return state.mode === 'pass' ? a.host || a.from === null : a.from === guesser(state);
}

export function act(state, a, ctx) {
  switch (a.type) {
    case 'start': {
      if (state.phase !== 'ready') return fail('A turn is already running.');
      // In a room only the guesser starts it: that tap is what asks the phone for motion.
      if (!isGuesserSeat(state, a)) return fail(state.mode === 'room' ? 'Only the guesser starts the turn.' : 'Only the host can start the turn.');
      state.turn = { got: [], skipped: [], drinks: [] };
      state.word = null;
      startTimer(state, GET_READY_MS, ctx.now, 'go');
      state.phase = 'getReady';
      return;
    }
    case 'go':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase !== 'getReady') return;
      nextWord(state, ctx);
      startTimer(state, state.options.seconds * 1000, ctx.now, 'timeUp');
      state.phase = 'play';
      return;
    case 'got':
    case 'skip': {
      if (state.phase !== 'play') return fail('No turn running.');
      if (!isGuesserSeat(state, a)) return fail('Only the guesser marks the words.');
      // A double nod, or a retry after a slow reply, must only count once.
      if (a.payload !== state.wordId) return;
      if (a.type === 'got') {
        state.turn.got.push(state.word);
        addScore(state, guesser(state), 1);
      } else {
        state.turn.skipped.push(state.word);
      }
      nextWord(state, ctx);
      return;
    }
    case 'pause':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'play') return fail('No turn running.');
      pauseTimer(state, ctx.now);
      return;
    case 'resume':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'play') return fail('No turn running.');
      resumeTimer(state, ctx.now);
      return;
    case 'timeUp':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'play') endTurn(state);
      return;
    case 'endTurn':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'play') return fail('No turn running.');
      endTurn(state);
      return;
    case 'nextTurn':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'turnEnd') return fail('Finish this turn first.');
      advance(state, ctx);
      return;
    case 'skipTurn':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'ready') return fail('Only before a turn starts.');
      advance(state, ctx);
      return;
    case 'playAgain':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'final') return fail('The game is still going.');
      state.scores = {};
      beginRotation(state, ctx);
      return;
    default:
      return fail('Unknown move.');
  }
}

export function deadline(state) {
  return timerDeadline(state);
}

export function addPlayer(state, player) {
  if (inGame(state, player.id)) return;
  state.players.push({ id: player.id, name: player.name, color: player.color });
  // Joins the end of the rotation so they still get a turn this game.
  if (state.phase !== 'final') state.order.push(player.id);
}

export function removePlayer(state, id, ctx) {
  const wasGuesser = guesser(state) === id;
  const idx = state.order.indexOf(id);
  state.players = state.players.filter((p) => p.id !== id);
  if (idx === -1) return;
  state.order.splice(idx, 1);
  if (idx < state.turnIndex) state.turnIndex -= 1;
  if (wasGuesser && ['ready', 'getReady', 'play', 'turnEnd'].includes(state.phase)) {
    stopTimer(state);
    state.turn = null;
    state.word = null;
    state.turnIndex -= 1;
    advance(state, ctx, false);
  }
  if (state.players.length < 2 && state.phase !== 'final') finish(state, ctx);
}

function common(state) {
  const t = state.turn;
  return {
    phase: state.phase,
    style: state.style,
    players: ids(state),
    guesser: guesser(state),
    upNext: state.order[state.turnIndex + 1] || (state.rotation < state.options.turns ? state.order[0] : null),
    turnNo: state.turnIndex + 1,
    turnsTotal: state.order.length,
    rotation: state.rotation,
    rotations: state.options.turns,
    timer: state.timer || null,
    gotCount: t ? t.got.length : 0,
    skipCount: t ? t.skipped.length : 0,
    // Words from this turn are shown once the turn ends, never during it.
    recap: state.phase === 'turnEnd' && t ? { got: t.got, skipped: t.skipped, drinks: t.drinks, lastWord: state.lastWord } : null,
    scores: leaderboard(state, ids(state)),
    final: state.final,
    toast: state.toast || null,
  };
}

// The word goes to the one screen that is on a forehead: the guesser's own
// phone in a room, the shared phone on one phone. Never a helper, never a TV.
export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null, watching: true };
  const isGuesser = playerId === base.guesser;
  const view = { ...base, me: playerId, role: isGuesser ? 'guesser' : 'helper' };
  if (state.phase === 'play' && isGuesser) {
    view.word = state.word;
    view.wordId = state.wordId;
  }
  return view;
}

export function tvView(state) {
  const base = common(state);
  if (state.mode === 'pass' && state.phase === 'play') return { ...base, word: state.word, wordId: state.wordId };
  return base;
}

export function hostActions(state) {
  switch (state.phase) {
    case 'ready':
      return [{ type: 'skipTurn', label: 'Skip this player', tone: 'secondary' }];
    case 'play':
      return [
        state.timer && state.timer.paused
          ? { type: 'resume', label: 'Resume', tone: 'secondary' }
          : { type: 'pause', label: 'Pause', tone: 'secondary' },
        { type: 'endTurn', label: 'End turn', tone: 'secondary', confirm: 'End this turn now?' },
      ];
    case 'turnEnd':
      return [{ type: 'nextTurn', label: state.turnIndex + 1 >= state.order.length && state.rotation >= state.options.turns ? 'See the results' : 'Next player', tone: 'primary' }];
    case 'final':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

// The phone is the forehead card: there is never a private turn.
export function passTurn() {
  return null;
}

export function bot(state, playerId, ctx) {
  if (playerId === null) {
    if (state.mode === 'pass' && state.phase === 'ready') return { type: 'start', payload: null };
    if (state.mode === 'pass' && state.phase === 'play') return { type: ctx.rng() < 0.7 ? 'got' : 'skip', payload: state.wordId };
    const acts = hostActions(state).filter((x) => x.type !== 'skipTurn' || ctx.rng() < 0.1);
    return acts.length ? { type: acts[Math.floor(ctx.rng() * acts.length)].type, payload: null } : null;
  }
  if (!inGame(state, playerId) || playerId !== guesser(state)) return null;
  if (state.phase === 'ready') return { type: 'start', payload: null };
  if (state.phase === 'play') return { type: ctx.rng() < 0.7 ? 'got' : 'skip', payload: state.wordId };
  return null;
}
