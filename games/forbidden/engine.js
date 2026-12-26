// Forbidden: teams against the clock. One player gets a target word and five
// forbidden ones and has to get their team to say the target without saying
// any of them. The other team watches the same card and buzzes the forbidden
// word they hear. The TV shows the clock and the score, never the live card.
// Phases: ready -> turn -> turnEnd -> ... -> final
import {
  shuffle, pick, fail, addScore, leaderboard, stat, gameOver, toast,
  sip, shot, teamSip, teamOf, isDeadly, deadlyMoment, deadlyCard,
  startTimer, pauseTimer, resumeTimer, stopTimer, timerDeadline,
} from '../_kit/kit.js';
import { TEAM_COLORS } from '../_kit/palette.js';

export const meta = {
  id: 'forbidden',
  name: 'Forbidden',
  emoji: '🚫',
  tagline: 'Get your team to say the word. Say one of the five forbidden ones and the other team buzzes you.',
  blurb: 'Two teams, one card at a time. Describe the target word to your team without saying it or any of the five forbidden words, while the other team watches the same card and buzzes every slip, all against the clock.',
  minPlayers: 3,
  maxPlayers: 12,
  order: 175,
  accent: '#fa5252',
  pitch: 'Describe it without the five obvious words',
  minutes: [10, 20],
  vibes: ['silly'],
  modes: ['pass', 'room'],
  teams: true,
  howto: [
    'Describe the target to your team without saying the forbidden words',
    "The other team's phones buzz every forbidden word they hear",
    'A point for every guess, a point off for every buzz',
  ],
  variants: {
    standard: 'A point for every card guessed, a point off for every buzz. Best team wins.',
    drinking: 'Every buzz costs the clue giver a sip. A turn with nothing guessed costs the whole team one.',
    deadly: 'Buzzed three times in one turn? The clue giver takes a shot.',
  },
  options: [
    { key: 'seconds', label: 'Turn length', type: 'stepper', min: 30, max: 90, step: 15, default: 60, suffix: 's' },
    { key: 'rounds', label: 'Turns each', type: 'stepper', min: 1, max: 8, step: 1, default: 4 },
    {
      key: 'skips', label: 'Skips', type: 'choice', default: 'three',
      choices: [{ value: 'three', label: '3 a turn' }, { value: 'penalty', label: 'Cost a point' }, { value: 'none', label: 'None' }],
    },
  ],
};

// A card is a target and exactly five forbidden words. A pack may not give
// the target away through one of its own forbidden words.
export const curated = {
  itemLabel: 'card',
  minItems: 36,
  check(merged) {
    const out = [];
    const stem = (s) => String(s).toLowerCase().replace(/[^a-z]/g, '');
    for (const c of merged.cards || []) {
      const target = stem(c.word);
      const words = c.taboo.map(stem);
      if (new Set(words).size !== words.length) out.push(`"${c.word}" repeats a forbidden word`);
      for (const w of words) {
        if (w === target || w.includes(target) || (w.length >= 4 && target.includes(w))) out.push(`"${c.word}": forbidden word "${w}" gives the target away`);
      }
    }
    return out;
  },
};

const SKIPS_PER_TURN = 3;
const BUZZ_SHOT_AT = 3;
const BUZZ_WHY = 'said a forbidden word';

const ids = (state) => state.players.map((p) => p.id);
const inGame = (state, id) => state.players.some((p) => p.id === id);
const activeTeam = (state) => state.contestants.find((c) => c.id === state.active) || null;
const turnsTotal = (state) => state.options.rounds * state.contestants.length;

function nameOf(state, id) {
  const p = state.players.find((x) => x.id === id);
  return p ? p.name : 'Someone';
}

/* teams: two or more from the lobby, else an even split of the roster.
   Teams are the scoring unit (scores are keyed by team id), like Codewords. */

function buildContestants(state, ctx) {
  const usable = ctx.mode === 'room' && Array.isArray(ctx.teams) && ctx.teams.length >= 2
    && ctx.teams.every((t) => Array.isArray(t.memberIds) && t.memberIds.length);
  if (usable) {
    state.contestants = ctx.teams.map((t) => ({ id: t.id, name: t.name, color: t.color, memberIds: t.memberIds.slice() }));
    return;
  }
  const teams = [0, 1].map((i) => ({ id: `team-${i + 1}`, name: `Team ${i + 1}`, color: TEAM_COLORS[i], memberIds: [] }));
  shuffle(ids(state), ctx.rng).forEach((id, i) => teams[i % 2].memberIds.push(id));
  state.contestants = teams;
}

// The team up on turn `turnNo`, its clue giver, and (one phone only) a
// watcher from the next team who sits beside the giver and holds the buzzer.
function turnFor(state, turnNo, skipActive = false) {
  const teams = state.contestants;
  const team = teams[turnNo % teams.length];
  const idx = (state.giverIdx[team.id] || 0) + (skipActive && team.id === state.active ? 1 : 0);
  const giver = team.memberIds[idx % team.memberIds.length] || null;
  const other = teams[(turnNo + 1) % teams.length];
  const watcher = other.memberIds.length ? other.memberIds[(state.giverIdx[other.id] || 0) % other.memberIds.length] : null;
  return { team: team.id, giver, watcher };
}

function setupTurn(state) {
  const t = turnFor(state, state.turnNo);
  state.active = t.team;
  state.giver = t.giver;
  state.watcher = state.mode === 'pass' ? t.watcher : null;
  // A team of one has nobody to guess for it, so on their own phones a player
  // from the next team is lent as the guesser and the rest keep buzzing.
  const solo = state.contestants.find((c) => c.id === t.team).memberIds.length === 1;
  state.lent = state.mode === 'room' && solo ? t.watcher : null;
  state.turn = null;
  state.phase = 'ready';
}

/* cards: one shuffled pass through the deck, then a fresh shuffle */

function reshuffle(state, ctx) {
  state.deck = shuffle(ctx.content.cards.map((_, i) => i), ctx.rng);
  state.deckPos = 0;
}

function draw(state, ctx) {
  if (state.deckPos >= state.deck.length) reshuffle(state, ctx);
  const c = ctx.content.cards[state.deck[state.deckPos++]];
  state.cardSeq += 1;
  state.turn.n = state.cardSeq;
  state.turn.card = { word: c.word, taboo: c.taboo.slice() };
}

export function init(ctx) {
  const state = {
    phase: 'ready',
    mode: ctx.mode, variant: ctx.variant, options: ctx.options,
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    contestants: [],
    scores: {},
    giverIdx: {},
    turnNo: 0,
    active: null,
    giver: null,
    watcher: null,
    lent: null,
    deck: [],
    deckPos: 0,
    cardSeq: 0,
    turn: null,
    lastTurn: null,
    final: null,
  };
  buildContestants(state, ctx);
  reshuffle(state, ctx);
  setupTurn(state);
  return state;
}

/* turns */

function skipsLeft(state) {
  if (state.options.skips === 'none') return 0;
  if (state.options.skips === 'penalty') return null;
  return Math.max(0, SKIPS_PER_TURN - (state.turn ? state.turn.skips : 0));
}

function endTurn(state, reason) {
  stopTimer(state);
  const t = state.turn;
  const team = activeTeam(state);
  if (t.card) t.log.push({ word: t.card.word, taboo: t.card.taboo, outcome: 'timeup' });
  const drinks = t.drinks.slice();
  // Time ran out with nothing guessed: the whole team feels it.
  if (reason === 'time' && t.got === 0) drinks.push(...teamSip(state, team, 1, 'nothing guessed'));
  for (let i = 0; i < t.skips; i++) stat(state, state.giver, 'chicken');
  state.lastTurn = {
    team: state.active,
    giver: state.giver,
    reason,
    cards: t.log,
    got: t.got,
    buzzes: t.buzzes,
    skips: t.skips,
    net: t.got - t.buzzes - (state.options.skips === 'penalty' ? t.skips : 0),
    drinks: drinks.filter(Boolean),
  };
  state.turn = null;
  state.phase = 'turnEnd';
}

// Every player with their team's score, best first: Party Night ranks these,
// and the game-over takeover reads them to name the winning side's players.
function playerRows(state) {
  const rows = [];
  for (const c of state.contestants) {
    for (const id of c.memberIds) if (inGame(state, id)) rows.push({ id, score: state.scores[c.id] || 0 });
  }
  return rows.sort((a, b) => b.score - a.score);
}

function finish(state) {
  stopTimer(state);
  const board = leaderboard(state, state.contestants.map((c) => c.id));
  const top = board.length ? board[0].score : 0;
  const winners = board.filter((r) => r.score === top).map((r) => r.id);
  for (const id of winners) {
    const team = state.contestants.find((c) => c.id === id);
    if (team) for (const m of team.memberIds) stat(state, m, 'guesser');
  }
  state.final = { board, winners };
  state.turn = null;
  state.phase = 'final';
  gameOver(state, playerRows(state));
}

function advance(state, ctx) {
  state.giverIdx[state.active] = (state.giverIdx[state.active] || 0) + 1;
  state.turnNo += 1;
  if (state.turnNo >= turnsTotal(state)) {
    finish(state);
    return;
  }
  // A full lap of teams is this game's "between rounds".
  if (state.turnNo % state.contestants.length === 0) deadlyCard(state, ctx.rng);
  setupTurn(state);
}

function isGiver(state, a) {
  return state.mode === 'pass' ? !!(a.host || a.from === null) : a.from === state.giver;
}

function canBuzz(state, a) {
  if (state.mode === 'pass') return !!(a.host || a.from === null);
  const team = teamOf(state.contestants, a.from);
  return !!team && team.id !== state.active && a.from !== state.lent;
}

// Stale taps (the card already moved on) are dropped quietly: two phones can
// hit the same word, and a giver can double-tap.
const stale = (state, payload) => !!(payload && typeof payload === 'object' && Number.isInteger(payload.n) && payload.n !== state.turn.n);

function buzz(state, ctx, match) {
  const t = state.turn;
  addScore(state, state.active, -1);
  t.buzzes += 1;
  t.log.push({ word: t.card.word, taboo: t.card.taboo, outcome: 'buzz', said: match });
  const giver = state.giver;
  const drinks = [sip(state, giver, 1, BUZZ_WHY)];
  if (isDeadly(state) && t.buzzes === BUZZ_SHOT_AT) {
    const d = shot(state, giver, `buzzed ${BUZZ_SHOT_AT} times in one turn`);
    drinks.push(d);
    deadlyMoment(state, {
      kind: 'shot',
      title: 'Buzzed Three Times',
      sub: `${nameOf(state, giver)} could not keep it clean`,
      targets: [giver],
      lines: [{ playerId: giver, text: 'takes a shot' }],
    });
  }
  t.drinks.push(...drinks.filter(Boolean));
  const sipped = drinks.some(Boolean);
  toast(state, sipped ? `Buzz on ${match.toUpperCase()}. ${nameOf(state, giver)} sips` : `Buzz on ${match.toUpperCase()}`, sipped ? 'drink' : 'info');
  draw(state, ctx);
}

export function act(state, a, ctx) {
  switch (a.type) {
    case 'start':
      if (state.phase !== 'ready') return fail('A turn is already running.');
      if (!(a.host || a.from === state.giver)) return fail('Only the clue giver or the host can start.');
      state.turn = { n: 0, card: null, log: [], got: 0, buzzes: 0, skips: 0, drinks: [] };
      draw(state, ctx);
      startTimer(state, state.options.seconds * 1000, ctx.now, 'timeUp');
      state.phase = 'turn';
      return;

    case 'gotIt':
      if (state.phase !== 'turn') return fail('No turn running.');
      if (!isGiver(state, a)) return fail('Only the clue giver can do that.');
      if (stale(state, a.payload)) return;
      state.turn.got += 1;
      state.turn.log.push({ word: state.turn.card.word, taboo: state.turn.card.taboo, outcome: 'got' });
      addScore(state, state.active, 1);
      draw(state, ctx);
      return;

    case 'skip':
      if (state.phase !== 'turn') return fail('No turn running.');
      if (!isGiver(state, a)) return fail('Only the clue giver can do that.');
      if (stale(state, a.payload)) return;
      if (state.options.skips === 'none') return fail('No skips in this game.');
      if (skipsLeft(state) === 0) return fail('No skips left this turn.');
      state.turn.skips += 1;
      state.turn.log.push({ word: state.turn.card.word, taboo: state.turn.card.taboo, outcome: 'skip' });
      if (state.options.skips === 'penalty') addScore(state, state.active, -1);
      draw(state, ctx);
      return;

    case 'buzz': {
      if (state.phase !== 'turn') return fail('No turn running.');
      if (!canBuzz(state, a)) return fail('Only the other team can buzz.');
      const p = a.payload;
      if (!p || typeof p !== 'object' || !Number.isInteger(p.n) || typeof p.word !== 'string') return fail('Tap a word on the card.');
      if (p.n !== state.turn.n) return;
      const card = state.turn.card;
      const match = [card.word, ...card.taboo].find((w) => w.toLowerCase() === p.word.toLowerCase());
      if (!match) return fail('That word is not on the card.');
      if (a.from) stat(state, a.from, 'sleuth');
      buzz(state, ctx, match);
      return;
    }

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
      endTurn(state, 'ended');
      return;

    case 'timeUp':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'turn') endTurn(state, 'time');
      return;

    case 'nextTurn':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'turnEnd') return fail('Finish this turn first.');
      advance(state, ctx);
      return;

    case 'playAgain':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'final') return fail('The game is still going.');
      state.scores = {};
      state.giverIdx = {};
      state.turnNo = 0;
      state.lastTurn = null;
      state.final = null;
      setupTurn(state);
      return;

    default:
      return fail('Unknown move.');
  }
}

export const deadline = timerDeadline;

/* late joiners and leavers */

export function addPlayer(state, player) {
  if (inGame(state, player.id)) return;
  state.players.push({ id: player.id, name: player.name, color: player.color });
  if (!state.contestants.length) return;
  const smallest = state.contestants.reduce((x, y) => (x.memberIds.length <= y.memberIds.length ? x : y));
  smallest.memberIds.push(player.id);
}

export function removePlayer(state, id, ctx) {
  if (state.phase === 'turn' && state.giver === id) endTurn(state, 'left');
  state.players = state.players.filter((p) => p.id !== id);
  for (const c of state.contestants) c.memberIds = c.memberIds.filter((m) => m !== id);
  if (state.phase === 'final') return;
  if (state.players.length < 3) {
    finish(state);
    return;
  }
  // A team with nobody left: more than two teams just lose it; with two, pull
  // someone across from the bigger side (never the giver mid-turn), or end.
  for (const empty of state.contestants.filter((c) => !c.memberIds.length)) {
    if (state.contestants.length > 2) {
      state.contestants = state.contestants.filter((c) => c !== empty);
      continue;
    }
    const big = state.contestants.find((c) => c !== empty);
    const spare = big.memberIds.length > 1 ? [...big.memberIds].reverse().find((m) => m !== state.giver) : null;
    if (!spare) {
      finish(state);
      return;
    }
    big.memberIds = big.memberIds.filter((m) => m !== spare);
    empty.memberIds.push(spare);
  }
  if (state.lent === id) state.lent = null;
  if (state.phase === 'ready' || !state.contestants.some((c) => c.id === state.active)) setupTurn(state);
  if (state.turnNo >= turnsTotal(state) && state.phase === 'ready') finish(state);
}

/* views */

function nextUp(state) {
  if (state.phase !== 'turnEnd' || state.turnNo + 1 >= turnsTotal(state)) return null;
  const t = turnFor(state, state.turnNo + 1, true);
  return { team: t.team, giver: t.giver };
}

function common(state) {
  const t = state.turn;
  return {
    phase: state.phase,
    mode: state.mode,
    contestants: state.contestants.map((c) => ({ id: c.id, name: c.name, color: c.color, memberIds: c.memberIds })),
    active: state.active,
    giver: state.giver,
    watcher: state.mode === 'pass' ? state.watcher : null,
    lent: state.lent,
    turnNo: state.turnNo,
    turnsTotal: turnsTotal(state),
    round: Math.floor(state.turnNo / state.contestants.length) + 1,
    roundsTotal: state.options.rounds,
    timer: state.timer || null,
    got: t ? t.got : 0,
    buzzes: t ? t.buzzes : 0,
    skipsLeft: t ? skipsLeft(state) : null,
    skipRule: state.options.skips,
    drinks: t ? t.drinks : [],
    scores: playerRows(state),
    teamScores: leaderboard(state, state.contestants.map((c) => c.id)),
    lastTurn: state.phase === 'turnEnd' ? state.lastTurn : null,
    next: nextUp(state),
    final: state.final,
    toast: state.toast || null,
  };
}

const cardOf = (t) => ({ n: t.n, word: t.card.word, taboo: t.card.taboo });

export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null, watching: true };
  const team = teamOf(state.contestants, playerId);
  const role = playerId === state.giver ? 'giver' : !team || team.id === state.active || playerId === state.lent ? 'guesser' : 'buzzer';
  const view = { ...base, me: playerId, myTeam: team ? team.id : null, role };
  // The live card goes to the giver and the team buzzing, never to the
  // giver's own team and never to the TV.
  if (state.phase === 'turn' && state.turn && state.turn.card && role !== 'guesser') view.card = cardOf(state.turn);
  return view;
}

// The public screen: the room TV (never the card) or the shared phone on one
// phone, where the giver holds it and the watcher beside them buzzes.
export function tvView(state) {
  const base = common(state);
  if (state.mode === 'pass' && state.phase === 'turn' && state.turn && state.turn.card) return { ...base, card: cardOf(state.turn) };
  return base;
}

export function hostActions(state) {
  switch (state.phase) {
    case 'ready':
      return [{ type: 'start', label: `Start ${nameOf(state, state.giver)}'s turn`, tone: 'primary' }];
    case 'turn':
      return [
        state.timer && state.timer.paused
          ? { type: 'resume', label: 'Resume', tone: 'secondary' }
          : { type: 'pause', label: 'Pause', tone: 'secondary' },
        { type: 'endTurn', label: 'End turn', tone: 'secondary', confirm: 'End this turn now?' },
      ];
    case 'turnEnd':
      return [{ type: 'nextTurn', label: state.turnNo + 1 >= turnsTotal(state) ? 'See the results' : 'Next turn', tone: 'primary' }];
    case 'final':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

/* bot: drives test/contract.test.mjs and teams-audience.test.mjs */

function giverMove(state, ctx) {
  const n = state.turn.n;
  if (ctx.rng() < 0.25 && skipsLeft(state) !== 0) return { type: 'skip', payload: { n } };
  return { type: 'gotIt', payload: { n } };
}

function buzzMove(state, ctx) {
  const c = state.turn.card;
  return { type: 'buzz', payload: { n: state.turn.n, word: pick([c.word, ...c.taboo], ctx.rng) } };
}

export function bot(state, playerId, ctx) {
  if (playerId === null) {
    if (state.phase === 'turn') {
      if (state.mode === 'pass') return ctx.rng() < 0.3 ? buzzMove(state, ctx) : giverMove(state, ctx);
      return ctx.rng() < 0.05 ? { type: 'endTurn', payload: null } : null;
    }
    const acts = hostActions(state);
    return acts.length ? { type: pick(acts, ctx.rng).type, payload: null } : null;
  }
  if (!inGame(state, playerId)) return null;
  if (state.phase === 'ready') return playerId === state.giver ? { type: 'start', payload: null } : null;
  if (state.phase !== 'turn' || !state.turn || !state.turn.card || state.mode === 'pass') return null;
  if (playerId === state.giver) return giverMove(state, ctx);
  const team = teamOf(state.contestants, playerId);
  if (team && team.id !== state.active && playerId !== state.lent && ctx.rng() < 0.4) return buzzMove(state, ctx);
  return null;
}
