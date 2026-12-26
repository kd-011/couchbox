// Dealer: one player holds the top card, everyone else tries to call it. The
// dealer sees the card privately; the guesser calls a rank, gets a higher or
// lower hint if wrong, and calls once more. The deal only moves on after the
// dealer has beaten three guessers in a row.
// Phases: peek (one phone only) -> call1 -> call2 -> result -> (next) ...
//
// Secrecy: state.card and state.deck are server-side only. The card reaches
// exactly one screen, the dealer's own playerView, until the result makes it
// public (and puts it on the board).
import {
  shuffle, pick, clamp, fail, addScore, leaderboard,
  sip, shot, isDeadly, deadlyCard, stat, gameOver,
} from '../_kit/kit.js';

export const meta = {
  id: 'dealer',
  name: 'Dealer',
  emoji: '🃏',
  tagline: 'One player holds the top card. Everyone else tries to call it. Miss twice and you drink the difference.',
  blurb: 'A card game for the sofa: the dealer secretly holds the top card, the guesser calls a rank, gets a higher or lower hint, and calls once more. The TV keeps the board so the table can count what is left.',
  minPlayers: 3,
  maxPlayers: 12,
  order: 170,
  accent: '#e8590c',
  pitch: 'Call the dealer\'s card, miss twice and pay',
  minutes: [15, 30],
  vibes: ['brain'],
  modes: ['pass', 'room'],
  howto: [
    'The dealer sees the top card. The guesser calls a rank.',
    'Wrong? You get higher or lower, and one more call.',
    'Miss twice and the gap is yours to drink or give away',
  ],
  variants: {
    standard: 'First call 3 points, second call 1. The dealer scores the size of a miss.',
    drinking: 'First-call hit: the dealer drinks 3. Second miss: the guesser drinks the gap.',
    deadly: 'Call it first time and the dealer takes a shot.',
  },
  options: [
    { key: 'suits', label: 'Suits in the deck', type: 'stepper', min: 1, max: 4, step: 1, default: 4 },
  ],
};

// Pack content (and content.json) is the dealer's voice: lines for each way a card can end.
export const curated = { itemLabel: 'line', required: ['first', 'second', 'close', 'wide', 'pass'] };

const SUITS = ['s', 'h', 'c', 'd'];
const RANKS = 13;
const STREAK_TO_PASS = 3;
const FIRST_POINTS = 3;
const SECOND_POINTS = 1;
const DEALER_SIPS = 3;
const MAX_SIPS = 9; // single-digit sips, however wide the miss
const TENSE_FROM = 6;

const ids = (state) => state.order.slice();
const inGame = (state, id) => state.order.includes(id);
const dealerId = (state) => state.order[state.di] ?? null;
const guesserId = (state) => state.order[state.gi] ?? null;
const rankOk = (n) => Number.isInteger(n) && n >= 1 && n <= RANKS;

function buildDeck(suits, rng) {
  const cards = [];
  for (const suit of SUITS.slice(0, suits)) for (let rank = 1; rank <= RANKS; rank++) cards.push({ rank, suit });
  return shuffle(cards, rng);
}

// The next guesser is whoever follows the last one round the table, never the
// dealer. Then the top card comes off the deck into the dealer's hand.
function deal(state) {
  const n = state.order.length;
  state.gi = (state.gi + 1) % n;
  if (state.gi === state.di) state.gi = (state.gi + 1) % n;
  state.card = state.deck.pop();
  state.guess1 = null;
  state.guess2 = null;
  state.hint = null;
  state.result = null;
  // One phone: the dealer looks first and hides the card before the phone moves on.
  state.phase = state.mode === 'pass' ? 'peek' : 'call1';
}

export function init(ctx) {
  const players = ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color }));
  const order = players.map((p) => p.id);
  const di = Math.floor(ctx.rng() * order.length);
  const state = {
    phase: 'call1',
    round: 1,
    players,
    order,
    di,
    gi: di,
    streak: 0,
    deck: buildDeck(clamp(Number(ctx.options.suits) || 4, 1, 4), ctx.rng),
    played: [],
    card: null,
    guess1: null,
    guess2: null,
    hint: null,
    result: null,
    scores: {},
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  deal(state);
  return state;
}

// One line of the dealer's voice for how this card ended, or null with no deck of lines.
function quipFor(state, kind, miss, ctx) {
  const key = state.streak >= STREAK_TO_PASS ? 'pass' : kind === 'miss' ? (miss >= 4 ? 'wide' : 'close') : kind;
  const pool = ctx && ctx.content && ctx.content[key];
  return Array.isArray(pool) && pool.length ? pick(pool, ctx.rng) : null;
}

function settle(state, kind, ctx) {
  const dealer = dealerId(state);
  const guesser = guesserId(state);
  const card = state.card;
  const called = state.guess2 ?? state.guess1;
  const miss = Math.abs(card.rank - called);
  const drinks = [];
  if (kind === 'first') {
    addScore(state, guesser, FIRST_POINTS);
    drinks.push(isDeadly(state) ? shot(state, dealer, 'called first time') : sip(state, dealer, DEALER_SIPS, 'called first time'));
    state.streak = 0;
  } else if (kind === 'second') {
    addScore(state, guesser, SECOND_POINTS);
    state.streak = 0;
  } else {
    addScore(state, dealer, miss);
    drinks.push(sip(state, guesser, Math.min(miss, MAX_SIPS), `missed by ${miss}`));
    state.streak += 1;
  }
  if (kind !== 'miss') stat(state, guesser, 'guesser');
  state.played.push({ rank: card.rank, suit: card.suit });
  state.result = {
    kind,
    card: { rank: card.rank, suit: card.suit },
    guess1: state.guess1,
    guess2: state.guess2,
    miss: kind === 'miss' ? miss : 0,
    passDeal: state.streak >= STREAK_TO_PASS,
    quip: quipFor(state, kind, miss, ctx),
    drinks: drinks.filter(Boolean),
  };
  state.card = null;
  state.phase = 'result';
  if (!state.deck.length) gameOver(state);
}

export function act(state, a, ctx) {
  const { type, payload, from, host } = a;
  switch (type) {
    case 'seen':
      if (state.phase !== 'peek') return fail('The dealer has already looked.');
      if (from !== dealerId(state)) return fail('Only the dealer looks at the card.');
      state.phase = 'call1';
      return;
    case 'call': {
      if (state.phase !== 'call1' && state.phase !== 'call2') return fail('Not calling a card right now.');
      if (from !== guesserId(state)) return fail('It is not your call.');
      if (!rankOk(payload)) return fail('Call a rank from Ace to King.');
      if (state.phase === 'call1') {
        state.guess1 = payload;
        if (payload === state.card.rank) return settle(state, 'first', ctx);
        state.hint = state.card.rank > payload ? 'higher' : 'lower';
        state.phase = 'call2';
        return;
      }
      if (state.hint === 'higher' ? payload <= state.guess1 : payload >= state.guess1) return fail(`You were told ${state.hint}.`);
      state.guess2 = payload;
      return settle(state, payload === state.card.rank ? 'second' : 'miss', ctx);
    }
    case 'next':
      if (!host && !(from && from === dealerId(state))) return fail('Only the host or the dealer can deal.');
      if (state.phase !== 'result') return fail('Finish this card first.');
      if (state.order.length < 2) return fail('Dealer needs at least two players.');
      if (state.$over) {
        // Played to the last card: a fresh shuffle carries the night on.
        state.deck = buildDeck(clamp(Number(state.options.suits) || 4, 1, 4), ctx.rng);
        state.played = [];
      }
      if (state.result.passDeal) {
        state.di = (state.di + 1) % state.order.length;
        state.streak = 0;
      }
      state.round += 1;
      deadlyCard(state, ctx.rng);
      deal(state);
      return;
    default:
      return fail('Unknown move.');
  }
}

export function addPlayer(state, player) {
  if (inGame(state, player.id)) return;
  state.players.push({ id: player.id, name: player.name, color: player.color });
  state.order.push(player.id);
}

// The dealer or guesser leaving voids the card in play: it goes back under
// the deck and the table moves on, so a leaver can never wedge a round.
export function removePlayer(state, id, ctx) {
  const idx = state.order.indexOf(id);
  if (idx === -1) return;
  const dealer = dealerId(state);
  const guesser = guesserId(state);
  const midRound = state.phase !== 'result';
  state.players = state.players.filter((p) => p.id !== id);
  state.order.splice(idx, 1);
  if (state.order.length < 2) {
    state.card = null;
    state.phase = 'result';
    state.result = state.result || { kind: 'void', card: null, guess1: null, guess2: null, miss: 0, passDeal: false, drinks: [] };
    gameOver(state);
    return;
  }
  const n = state.order.length;
  if (idx < state.di) state.di -= 1;
  if (idx < state.gi) state.gi -= 1;
  state.di %= n;
  state.gi %= n;
  if (id === dealer) state.streak = 0; // the new dealer starts clean
  if (midRound && (id === dealer || id === guesser)) {
    if (state.card) state.deck.unshift(state.card);
    // deal() steps the guesser on first: step back one so nobody loses a turn.
    state.gi = (state.gi + n - 1) % n;
    deal(state);
  } else if (state.gi === state.di) {
    state.gi = (state.gi + 1) % n;
  }
}

// Everything already turned over, so the table can count what is left. `suits`
// is how many copies of each rank started in the deck.
function board(state) {
  return {
    played: state.played,
    left: state.deck.length,
    suits: clamp(Number(state.options.suits) || 4, 1, 4),
  };
}

function common(state) {
  const left = state.deck.length;
  return {
    phase: state.phase,
    round: state.round,
    over: !!state.$over,
    players: ids(state),
    dealerId: dealerId(state),
    guesserId: guesserId(state),
    streak: state.streak,
    streakMax: STREAK_TO_PASS,
    guess1: state.guess1,
    guess2: state.guess2,
    hint: state.hint,
    board: board(state),
    tense: left > 0 && left <= TENSE_FROM,
    lastCard: left === 0 && state.phase !== 'result',
    result: state.phase === 'result' ? state.result : null,
    scores: leaderboard(state, ids(state)),
  };
}

// The hidden card is only ever in the dealer's own view, and only while it is in play.
export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null, watching: true };
  const view = { ...base, me: playerId, isDealer: playerId === dealerId(state), isGuesser: playerId === guesserId(state) };
  if (view.isDealer && state.card && state.phase !== 'result') view.card = { rank: state.card.rank, suit: state.card.suit };
  return view;
}

// The TV, and the shared phone in pass and play: never the card in play.
export function tvView(state) {
  return common(state);
}

export function hostActions(state) {
  if (state.phase !== 'result') return [];
  return [{ type: 'next', label: state.$over ? 'Shuffle and play on' : 'Next card', tone: state.$over ? 'secondary' : 'primary' }];
}

// One phone: the dealer looks at the card, then the guesser makes the calls
// (the same player for both of them), then the shared screen shows the result.
export function passTurn(state) {
  if (state.phase === 'peek') return dealerId(state);
  if (state.phase === 'call1' || state.phase === 'call2') return guesserId(state);
  return null;
}

export function bot(state, playerId, ctx) {
  const rng = (ctx && ctx.rng) || Math.random;
  if (playerId === null) {
    const acts = hostActions(state);
    return acts.length ? { type: acts[0].type, payload: null } : null;
  }
  if (!inGame(state, playerId)) return null;
  if (state.phase === 'peek' && playerId === dealerId(state)) return { type: 'seen', payload: null };
  if ((state.phase === 'call1' || state.phase === 'call2') && playerId === guesserId(state)) {
    let lo = 1;
    let hi = RANKS;
    if (state.phase === 'call2') {
      if (state.hint === 'higher') lo = state.guess1 + 1;
      else hi = state.guess1 - 1;
    }
    return { type: 'call', payload: lo + Math.floor(rng() * (hi - lo + 1)) };
  }
  return null;
}
