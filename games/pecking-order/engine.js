// Pecking Order: a co-op ranking game. Everyone holds secret numbers from 1 to
// 100, the table shares a theme with a scale (worst to best, say), and the
// group has to line every card up lowest to highest using clues alone. Each
// card out of place costs the flock a shared life. Rounds deal more cards.
// Phases: clue -> order -> result -> (next) clue ...
import {
  shuffle, pick, fail, addScore, leaderboard,
  sip, shot, isDeadly, deadlyCard, gameOver,
} from '../_kit/kit.js';

const MAX_CARDS = 14;
const MIN_GAP = 3;
const CLUE_MAX = 40;
const CLUE_WORDS = ['soggy', 'smug', 'tragic', 'majestic', 'suspicious', 'cosy', 'feral', 'posh', 'chaotic', 'sensible'];
// "one" is left out on purpose: "no one" and "someone" are not numbers.
const NUMBER_WORDS = /\b(zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b/i;

export const meta = {
  id: 'pecking-order',
  name: 'Pecking Order',
  emoji: '🐔',
  tagline: 'Everyone holds a secret number. Put the flock in order using only clues.',
  blurb: 'A co-op ranking game: every player holds a secret number from 1 to 100, the table shares a themed scale, and the group has to line everyone up lowest to highest from clues alone before the lives run out.',
  minPlayers: 3,
  maxPlayers: 10,
  order: 180,
  accent: '#f783ac',
  pitch: 'Rank yourselves by secret number, clues only',
  minutes: [15, 25],
  vibes: ['brain', 'silly'],
  modes: ['pass', 'room'],
  howto: [
    'Everyone gets a secret number and the table gets a theme',
    'Give a clue that fits your number. No numbers allowed',
    'Drag the flock into order, lock it in, and see who was wrong',
  ],
  variants: {
    standard: 'Every card out of place costs the flock a life.',
    drinking: 'The pair that was out of order sips for each life lost.',
    deadly: 'The card that costs the last life sends its pair for a shot.',
  },
  options: [
    { key: 'lives', label: 'Lives', type: 'stepper', min: 2, max: 10, step: 1, default: 6 },
    { key: 'rounds', label: 'Rounds', type: 'stepper', min: 3, max: 7, step: 1, default: 5 },
  ],
};

// Curated packs (games/pecking-order/packs/) need no code here; this only
// names one item in the pack picker.
export const curated = { itemLabel: 'theme' };

const ids = (state) => state.players.map((p) => p.id);
const inGame = (state, id) => state.players.some((p) => p.id === id);
const rounds = (state) => state.options.rounds || 5;
const maxLives = (state) => state.options.lives || 6;

// Round 1 is one card each; every round after adds two, up to a full table.
export function cardCount(players, round) {
  return Math.min(MAX_CARDS, Math.max(players, 3) + 2 * (round - 1));
}

// Distinct numbers at least MIN_GAP apart, so "which is bigger" is always a
// fair question: sample from a squeezed range, then spread them back out.
function dealNumbers(count, rng) {
  const room = 100 - MIN_GAP * (count - 1);
  const base = shuffle(Array.from({ length: room }, (_, i) => i + 1), rng).slice(0, count).sort((a, b) => a - b);
  return shuffle(base.map((n, i) => n + i * MIN_GAP), rng);
}

function tagCards(state) {
  const seen = {};
  const totals = {};
  for (const c of state.cards) totals[c.owner] = (totals[c.owner] || 0) + 1;
  for (const c of state.cards) {
    seen[c.owner] = (seen[c.owner] || 0) + 1;
    c.tag = totals[c.owner] > 1 ? String.fromCharCode(64 + seen[c.owner]) : '';
  }
}

function deal(state, ctx) {
  // Late joiners are dealt in from the next round.
  for (const id of state.waiting) {
    if (!inGame(state, id)) {
      const p = ctx.players.find((x) => x.id === id);
      if (p) state.players.push({ id: p.id, name: p.name, color: p.color });
    }
  }
  state.waiting = [];
  state.prevScores = Object.fromEntries(ids(state).map((id) => [id, state.scores[id] || 0]));
  const themes = ctx.content.themes;
  const unused = themes.map((_, i) => i).filter((i) => !state.used.includes(i));
  const idx = pick(unused.length ? unused : themes.map((_, i) => i), ctx.rng);
  state.used = [...state.used.slice(-30), idx];
  state.theme = themes[idx];

  const owners = ids(state);
  const count = cardCount(owners.length, state.round);
  const nums = dealNumbers(count, ctx.rng);
  // The deal order never follows the numbers, so ids and positions tell nothing.
  state.cards = nums.map((n, j) => ({ id: `c${j + 1}`, owner: owners[(j + state.round) % owners.length], n, clue: null, tag: '' }));
  tagCards(state);
  state.placed = [];
  state.ready = {};
  state.result = null;
  state.phase = 'clue';
}

export function init(ctx) {
  const state = {
    phase: 'clue',
    round: 1,
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    waiting: [],
    used: [],
    scores: {},
    prevScores: {},
    lives: ctx.options.lives || 6,
    outcome: null,
    theme: null,
    cards: [],
    placed: [],
    ready: {},
    result: null,
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  deal(state, ctx);
  return state;
}

function startOrder(state, ctx) {
  state.placed = shuffle(state.cards.map((c) => c.id), ctx.rng);
  state.phase = 'order';
}

// A drink for a pair: both holders, once each if it is the same person.
function pairDrinks(state, a, b, last, why) {
  const out = [];
  for (const id of new Set([a, b])) out.push(last && isDeadly(state) ? shot(state, id, why) : sip(state, id, 1, why));
  return out;
}

function resolve(state) {
  const sorted = state.cards.slice().sort((x, y) => x.n - y.n);
  const rank = new Map(sorted.map((c, i) => [c.id, i]));
  const byId = new Map(state.cards.map((c) => [c.id, c]));
  const cards = sorted.map((c, i) => {
    const placed = state.placed.indexOf(c.id);
    const ok = placed === i;
    const blocker = ok ? null : byId.get(state.placed[i]).owner;
    return { id: c.id, owner: c.owner, tag: c.tag, n: c.n, clue: c.clue, placed, rank: i, ok, blocker };
  });
  const lost = cards.filter((c) => !c.ok).length;
  const before = state.lives;
  let left = before;
  const drinks = [];
  for (const c of cards) {
    if (c.ok) {
      addScore(state, c.owner, 1);
      continue;
    }
    const wasLeft = left;
    left = Math.max(0, left - 1);
    // Only the card that takes the last life is the Deadly moment.
    drinks.push(...pairDrinks(state, c.owner, c.blocker, wasLeft === 1, 'out of order'));
  }
  state.lives = left;
  state.outcome = left === 0 ? 'lost' : state.round >= rounds(state) ? 'won' : null;
  state.result = { cards, lost, before, lives: left, perfect: lost === 0, drinks: drinks.filter(Boolean), outcome: state.outcome };
  state.phase = 'result';
  if (state.outcome) gameOver(state);
}

// Words and digits that name a number are out; the clue has to be about the
// theme. Empty means the holder will say it out loud.
function cleanClue(text) {
  if (typeof text !== 'string') return { error: 'A clue is words.' };
  const t = text.trim();
  if (t.length > CLUE_MAX) return { error: 'Keep the clue short.' };
  if (/\d/.test(t) || NUMBER_WORDS.test(t)) return { error: 'No numbers, not even in words.' };
  return { text: t || null };
}

function dragger(state, a) {
  if (state.mode === 'pass') return a.host || a.from === null;
  return inGame(state, a.from);
}

export function act(state, a, ctx) {
  const { type, payload, from, host } = a;
  switch (type) {
    case 'ready': {
      if (state.phase !== 'clue') return fail('Clues are closed.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      const clues = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
      const mine = new Map(state.cards.filter((c) => c.owner === from).map((c) => [c.id, c]));
      const set = [];
      for (const [id, text] of Object.entries(clues)) {
        if (!mine.has(id)) return fail('That is not your card.');
        const r = cleanClue(text);
        if (r.error) return fail(r.error);
        set.push([mine.get(id), r.text]);
      }
      for (const [card, text] of set) card.clue = text;
      state.ready[from] = true;
      if (ids(state).every((id) => state.ready[id])) startOrder(state, ctx);
      return;
    }
    case 'startOrder':
      if (!host) return fail('Only the host can start the ordering.');
      if (state.phase !== 'clue') return fail('Already ordering.');
      startOrder(state, ctx);
      return;
    case 'move': {
      if (state.phase !== 'order') return fail('Nothing to order right now.');
      if (!dragger(state, a)) return fail(state.mode === 'pass' ? 'Drag on the shared screen.' : 'You are not in this round.');
      const id = payload && payload.id;
      const to = payload && payload.to;
      const at = state.placed.indexOf(id);
      if (at === -1) return fail('No such card.');
      if (!Number.isInteger(to) || to < 0 || to >= state.placed.length) return fail('Bad spot.');
      state.placed.splice(at, 1);
      state.placed.splice(to, 0, id);
      return;
    }
    case 'lock':
      if (state.phase !== 'order') return fail('Nothing to lock in.');
      if (state.mode === 'pass' ? !host : !(host || inGame(state, from))) return fail(state.mode === 'pass' ? 'Only the host can lock it in.' : 'You are not in this round.');
      resolve(state);
      return;
    case 'next':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'result') return fail('Lock in the order first.');
      if (state.$over) {
        // Playing on after the end is a fresh flock.
        state.round = 1;
        state.lives = maxLives(state);
        state.outcome = null;
      } else {
        state.round += 1;
        deadlyCard(state, ctx.rng);
      }
      deal(state, ctx);
      return;
    default:
      return fail('Unknown move.');
  }
}

export function addPlayer(state, player) {
  if (!inGame(state, player.id) && !state.waiting.includes(player.id)) state.waiting.push(player.id);
}

export function removePlayer(state, id) {
  state.players = state.players.filter((p) => p.id !== id);
  state.waiting = state.waiting.filter((x) => x !== id);
  delete state.ready[id];
  if (state.phase === 'result') return;
  const gone = new Set(state.cards.filter((c) => c.owner === id).map((c) => c.id));
  state.cards = state.cards.filter((c) => !gone.has(c.id));
  state.placed = state.placed.filter((x) => !gone.has(x));
  tagCards(state);
  // Their going must not hold the round up.
  if (state.phase === 'clue' && state.players.length && ids(state).every((p) => state.ready[p])) {
    state.placed = state.cards.map((c) => c.id);
    state.phase = 'order';
  }
}

function common(state) {
  const settled = state.phase === 'result';
  return {
    phase: state.phase,
    round: state.round,
    rounds: rounds(state),
    lives: state.lives,
    maxLives: maxLives(state),
    over: !!state.$over,
    outcome: state.outcome,
    mode: state.mode,
    players: ids(state),
    waiting: state.waiting,
    theme: state.theme,
    // Owners and typed clues are public; the numbers stay on their holders'
    // phones until the lock.
    cards: state.cards.map((c) => ({ id: c.id, owner: c.owner, tag: c.tag, clue: c.clue })),
    placed: state.phase === 'clue' ? [] : state.placed,
    ready: Object.keys(state.ready),
    scores: leaderboard(state, ids(state)),
    prevScores: state.prevScores,
    result: settled ? state.result : null,
  };
}

export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null };
  const view = { ...base, me: playerId };
  if (state.phase !== 'result') {
    view.mine = state.cards.filter((c) => c.owner === playerId).map((c) => ({ id: c.id, tag: c.tag, n: c.n, clue: c.clue }));
  }
  return view;
}

export function tvView(state) {
  return common(state);
}

export function hostActions(state) {
  switch (state.phase) {
    case 'clue':
      return [{ type: 'startOrder', label: 'Start ordering', tone: 'primary' }];
    case 'order':
      return [{ type: 'lock', label: 'Lock it in', tone: 'primary', confirm: 'Lock in this order? No changes after.' }];
    case 'result':
      return [{ type: 'next', label: state.$over ? 'Play again' : 'Next round', tone: 'primary' }];
    default:
      return [];
  }
}

// One phone: each player looks at their numbers alone and hands it on; the
// ordering is done together on the shared screen.
export function passTurn(state) {
  if (state.phase !== 'clue') return null;
  return ids(state).find((id) => !state.ready[id]) || null;
}

export function bot(state, playerId, ctx) {
  if (playerId === null) {
    if (state.phase === 'clue') return { type: 'startOrder', payload: null };
    if (state.phase === 'order') {
      if (ctx.rng() < 0.3) return { type: 'lock', payload: null };
      return randomMove(state, ctx);
    }
    if (state.phase === 'result') return { type: 'next', payload: null };
    return null;
  }
  if (!inGame(state, playerId)) return null;
  if (state.phase === 'clue' && !state.ready[playerId]) {
    const clues = {};
    for (const c of state.cards) if (c.owner === playerId && ctx.rng() < 0.7) clues[c.id] = pick(CLUE_WORDS, ctx.rng);
    return { type: 'ready', payload: clues };
  }
  if (state.phase === 'order' && ctx.rng() < 0.5) return randomMove(state, ctx);
  return null;
}

function randomMove(state, ctx) {
  if (state.placed.length < 2) return { type: 'lock', payload: null };
  return { type: 'move', payload: { id: pick(state.placed, ctx.rng), to: Math.floor(ctx.rng() * state.placed.length) } };
}
