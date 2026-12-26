// High Low: higher or lower as a whole-room betting game. A card sits on the
// table; everyone calls it in secret at the same time, then the next card
// flips. A right call builds a streak and a pot (1, 3, 6...), cash out to
// bank it or ride on, a wrong call loses the lot and costs a forfeit, sips or
// a shot by the size of the streak. The cards already played are public, so
// counting them is the skill.
// Phases: call -> reveal -> (next) call ... -> (finish) final -> (playAgain) call
// Cards are strings, rank then suit: "9H", "14S" is the ace of spades.
import {
  shuffle, pick, fail, addScore, leaderboard, SHOT_SIPS,
  sip, shot, giveOut, isDeadly, deadlyMoment, deadlyCard, stat, gameOver,
} from '../_kit/kit.js';

export const meta = {
  id: 'high-low',
  name: 'High Low',
  emoji: '🎴',
  tagline: 'Call the next card in secret. Ride the streak or cash out before the bust.',
  blurb: 'A party betting game on one deck: everyone calls higher or lower at once, the card flips, and streaks build a pot you can bank or lose.',
  minPlayers: 2,
  maxPlayers: 12,
  order: 34,
  accent: '#d4b24a',
  pitch: 'Call it, ride the streak or cash out before the bust',
  minutes: [10, 20],
  vibes: ['brain'],
  modes: ['pass', 'room'],
  variants: {
    standard: 'Banked points win. Bust on a streak of 2 or more and do a forfeit.',
    drinking: 'A bust is sips equal to your streak. Cash out a big streak to give sips out.',
    deadly: 'Bust on a streak of 5 or more and take a shot.',
  },
  options: [
    {
      key: 'rule', label: 'The call', type: 'choice', default: 'classic',
      choices: [
        { value: 'classic', label: 'Higher or lower' },
        { value: 'colour', label: 'Red or black' },
        { value: 'inside', label: 'Inside or outside' },
        { value: 'mixed', label: 'Mixed' },
      ],
    },
    { key: 'flips', label: 'Cards', type: 'stepper', min: 5, max: 52, step: 5, default: 20 },
    { key: 'jackpot', label: 'Exact rank jackpot', type: 'toggle', default: false },
  ],
  howto: [
    'Everyone calls the next card in secret, all at once',
    'Right calls build a streak and a pot. Cash out or ride',
    'Bust and you lose the pot and pay by the streak',
  ],
};

export const curated = {
  itemLabel: 'forfeit',
  minItems: 30,
  required: ['small', 'medium', 'big'],
};

export const SHOT_STREAK = 5;
export const JACKPOT = 10;
const MAX_SIPS = 6;
const SUITS = ['S', 'H', 'D', 'C'];
const CALLS = {
  hl: ['higher', 'lower'],
  color: ['red', 'black'],
  io: ['inside', 'outside'],
};

export const rankOf = (c) => parseInt(c, 10);
export const isRed = (c) => c.endsWith('H') || c.endsWith('D');

const ids = (s) => s.players.map((p) => p.id);
const inGame = (s, id) => s.players.some((p) => p.id === id);

function freshShoe(exclude, rng) {
  const all = [];
  for (let r = 2; r <= 14; r++) for (const s of SUITS) all.push(`${r}${s}`);
  return shuffle(all.filter((c) => !exclude.includes(c)), rng);
}

// The next card off the shoe. A dry shoe is reshuffled without what is on the
// table, and the count starts again.
function draw(state, ctx) {
  let reshuffled = false;
  if (!state.shoe.length) {
    state.shoe = freshShoe(state.table, ctx.rng);
    state.seen = state.table.slice();
    reshuffled = true;
  }
  const card = state.shoe.shift();
  state.seen.push(card);
  return { card, reshuffled };
}

function pickKind(state, ctx) {
  const rule = state.options.rule;
  if (rule === 'colour') return 'color';
  if (rule === 'inside') return 'io';
  if (rule === 'mixed') return pick(['hl', 'color', 'io'], ctx.rng);
  return 'hl';
}

function startCall(state, ctx) {
  // Late joiners queued during the last card are dealt in from this one.
  for (const id of state.waiting) {
    if (inGame(state, id)) continue;
    const p = ctx.players.find((x) => x.id === id);
    if (p) state.players.push({ id: p.id, name: p.name, color: p.color });
  }
  state.waiting = [];
  for (const id of ids(state)) {
    state.streak[id] = state.streak[id] || 0;
    state.pot[id] = state.pot[id] || 0;
  }
  state.calls = {};
  state.result = null;
  state.kind = pickKind(state, ctx);
  state.phase = 'call';
}

function deal(state, ctx) {
  state.shoe = freshShoe([], ctx.rng);
  state.seen = [];
  state.table = [];
  state.table.push(state.shoe.shift(), state.shoe.shift());
  state.seen = state.table.slice();
  state.streak = {};
  state.pot = {};
  state.scores = {};
  state.round = 1;
  state.used = { small: [], medium: [], big: [] };
  state.final = null;
  state.gameKey = String(ctx.now);
  startCall(state, ctx);
}

export function init(ctx) {
  const state = {
    phase: 'call',
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    waiting: [],
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  deal(state, ctx);
  return state;
}

// Is this call one this flip accepts from this player?
function validCall(state, id, call) {
  if (typeof call !== 'string') return false;
  if (call === 'cash') return state.pot[id] > 0;
  if (CALLS[state.kind].includes(call)) return true;
  const m = /^r(\d{1,2})$/.exec(call);
  return !!m && !!state.options.jackpot && +m[1] >= 2 && +m[1] <= 14;
}

// win | lose | push for one call against the card that landed.
function judge(state, gate, card, call) {
  const r = rankOf(card);
  if (/^r\d/.test(call)) return r === +call.slice(1) ? 'win' : 'lose';
  const t = rankOf(gate[1]);
  switch (call) {
    case 'higher': return r > t ? 'win' : r < t ? 'lose' : 'push';
    case 'lower': return r < t ? 'win' : r > t ? 'lose' : 'push';
    case 'red': return isRed(card) ? 'win' : 'lose';
    case 'black': return isRed(card) ? 'lose' : 'win';
    default: {
      const a = rankOf(gate[0]);
      const lo = Math.min(a, t);
      const hi = Math.max(a, t);
      if (r === lo || r === hi) return 'push';
      const inside = r > lo && r < hi;
      return (call === 'inside') === inside ? 'win' : 'lose';
    }
  }
}

function sizeOf(n) {
  return n >= SHOT_STREAK ? 'big' : n >= 3 ? 'medium' : 'small';
}

// A forfeit of this size that has not come up yet this game.
function forfeitFor(state, ctx, size) {
  const list = ctx.content[size] || [];
  if (!list.length) return null;
  let free = list.map((_, i) => i).filter((i) => !state.used[size].includes(i));
  if (!free.length) { state.used[size] = []; free = list.map((_, i) => i); }
  const i = pick(free, ctx.rng);
  state.used[size].push(i);
  return list[i];
}

function resolve(state, ctx) {
  const gate = state.table.slice();
  const { card, reshuffled } = draw(state, ctx);
  const outcomes = {};
  const drinks = [];
  const shotLines = [];
  const drinking = state.variant !== 'standard';
  for (const id of ids(state)) {
    const call = state.calls[id] || null;
    const was = state.streak[id] || 0;
    const o = { call, res: 'idle', streak: was, pot: state.pot[id] || 0 };
    outcomes[id] = o;
    if (!call) continue;
    if (call === 'cash') {
      const banked = state.pot[id];
      addScore(state, id, banked);
      state.streak[id] = 0;
      state.pot[id] = 0;
      Object.assign(o, { res: 'cash', banked, streak: 0, pot: 0, streakWas: was });
      if (was >= 2) stat(state, id, 'chicken');
      if (was >= 3) drinks.push(giveOut(state, id, Math.min(was - 1, 5), 'cashed out a streak'));
      continue;
    }
    const res = judge(state, gate, card, call);
    o.res = res;
    const exact = /^r\d/.test(call);
    if (res === 'win') {
      state.streak[id] = was + 1;
      state.pot[id] += state.streak[id];
      if (was >= 4) stat(state, id, 'brave');
      if (exact) {
        o.jackpot = true;
        addScore(state, id, JACKPOT);
        stat(state, id, 'guesser');
        drinks.push(giveOut(state, id, 5, 'exact rank'));
      }
    } else if (res === 'lose') {
      // An exact-rank miss always costs something, so it is never a free lottery ticket.
      const size = exact ? Math.max(was + 1, 2) : was;
      state.streak[id] = 0;
      state.pot[id] = 0;
      o.lost = was;
      if (!drinking) {
        const f = size >= 2 ? forfeitFor(state, ctx, sizeOf(size)) : null;
        if (f) o.forfeit = f;
      } else if (isDeadly(state) && was >= SHOT_STREAK) {
        const e = shot(state, id, 'busted a big streak');
        drinks.push(e);
        if (e && e.unit !== 'forfeit') {
          shotLines.push({ playerId: id, text: e.unit === 'shot' ? 'takes a shot' : `drinks ${SHOT_SIPS} instead (shot cap)` });
        }
      } else {
        drinks.push(sip(state, id, Math.min(Math.max(size, 1), MAX_SIPS), 'busted a streak'));
      }
    }
    o.streak = state.streak[id];
    o.pot = state.pot[id];
  }
  if (shotLines.length) {
    deadlyMoment(state, {
      kind: 'shot', title: 'Streak bust', sub: `A streak of ${SHOT_STREAK} or more fell`,
      targets: shotLines.map((l) => l.playerId), lines: shotLines,
    });
  }
  state.result = { card, gate, outcomes, drinks: drinks.filter(Boolean), reshuffled };
  state.phase = 'reveal';
}

function finish(state) {
  // Whatever is still riding is banked: the shoe is dry, nobody loses it now.
  for (const id of ids(state)) {
    if (state.pot[id]) addScore(state, id, state.pot[id]);
    state.pot[id] = 0;
    state.streak[id] = 0;
  }
  state.final = { board: leaderboard(state, ids(state)), flips: state.round };
  state.phase = 'final';
  gameOver(state, state.final.board);
}

const allCalled = (state) => ids(state).length > 0 && ids(state).every((id) => state.calls[id]);

export function act(state, a, ctx) {
  switch (a.type) {
    case 'call': {
      if (state.phase !== 'call') return fail('The card has already flipped.');
      if (!inGame(state, a.from)) return fail('You are not in this round.');
      if (!validCall(state, a.from, a.payload)) return fail(a.payload === 'cash' ? 'You have no pot to cash out.' : 'That is not a call on this card.');
      state.calls[a.from] = a.payload;
      // On one phone the shared screen flips, so the table sees the hand-around finish first.
      if (state.mode === 'room' && allCalled(state)) resolve(state, ctx);
      return;
    }
    case 'flip':
      if (!a.host) return fail('Only the host can flip the card.');
      if (state.phase !== 'call') return fail('Already flipped.');
      resolve(state, ctx);
      return;
    case 'next':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'reveal') return fail('Flip the card first.');
      state.table = [state.table[1], state.result.card];
      state.round += 1;
      deadlyCard(state, ctx.rng);
      startCall(state, ctx);
      return;
    case 'finish':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'reveal') return fail('Flip the card first.');
      finish(state);
      return;
    case 'playAgain':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'final') return fail('The game is still going.');
      deal(state, ctx);
      return;
    default:
      return fail('Unknown move.');
  }
}

export function addPlayer(state, player) {
  if (!inGame(state, player.id) && !state.waiting.includes(player.id)) state.waiting.push(player.id);
}

export function removePlayer(state, id, ctx) {
  const was = inGame(state, id);
  state.players = state.players.filter((p) => p.id !== id);
  state.waiting = state.waiting.filter((x) => x !== id);
  if (!was) return;
  delete state.calls[id];
  delete state.streak[id];
  delete state.pot[id];
  if (state.phase === 'call' && state.mode === 'room' && allCalled(state)) resolve(state, ctx);
}

function common(state) {
  const inCall = state.phase === 'call';
  return {
    phase: state.phase,
    round: state.round,
    flips: state.options.flips,
    kind: state.kind,
    table: state.table,
    seen: state.seen,
    left: state.shoe.length,
    players: ids(state),
    waiting: state.waiting,
    // Who has called, never what.
    called: inCall ? ids(state).filter((id) => state.calls[id]) : [],
    streaks: Object.fromEntries(ids(state).map((id) => [id, state.streak[id] || 0])),
    pots: Object.fromEntries(ids(state).map((id) => [id, state.pot[id] || 0])),
    scores: leaderboard(state, ids(state)),
    shotAt: state.variant === 'deadly' ? SHOT_STREAK : null,
    jackpot: !!state.options.jackpot,
    reveal: state.phase === 'reveal' ? state.result : null,
    final: state.final,
    gameKey: state.gameKey || '',
  };
}

export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null, waiting: true, myCall: null, streak: 0, pot: 0, canCash: false };
  return {
    ...base,
    me: playerId,
    // Only this player's own call ever leaves the engine before the flip.
    myCall: state.phase === 'call' ? state.calls[playerId] || null : null,
    streak: state.streak[playerId] || 0,
    pot: state.pot[playerId] || 0,
    canCash: (state.pot[playerId] || 0) > 0,
  };
}

export function tvView(state) {
  return common(state);
}

export function hostActions(state) {
  switch (state.phase) {
    case 'call': {
      if (state.mode === 'pass') {
        const waiting = ids(state).some((id) => !state.calls[id]);
        return [{ type: 'flip', label: 'Flip the card', tone: 'primary', ...(waiting ? { confirm: 'Not everyone has called. Flip anyway?' } : {}) }];
      }
      return [{ type: 'flip', label: 'Flip now', tone: 'secondary', ...(allCalled(state) ? {} : { confirm: 'Not everyone has called. Flip anyway?' }) }];
    }
    case 'reveal':
      return [state.round >= state.options.flips
        ? { type: 'finish', label: 'See the results', tone: 'primary' }
        : { type: 'next', label: 'Next card', tone: 'primary' }];
    case 'final':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

// One phone: hand it round to whoever has not called yet; the shared screen
// flips when everyone has.
export function passTurn(state) {
  if (state.phase !== 'call') return null;
  return ids(state).find((id) => !state.calls[id]) || null;
}

export function bot(state, playerId, ctx) {
  if (playerId === null) {
    const acts = hostActions(state);
    return acts.length ? { type: acts[0].type, payload: null } : null;
  }
  if (state.phase !== 'call' || !inGame(state, playerId) || state.calls[playerId]) return null;
  const choices = [...CALLS[state.kind]];
  if (state.pot[playerId] > 0 && ctx.rng() < 0.3) return { type: 'call', payload: 'cash' };
  if (state.options.jackpot && ctx.rng() < 0.1) return { type: 'call', payload: `r${2 + Math.floor(ctx.rng() * 13)}` };
  return { type: 'call', payload: pick(choices, ctx.rng) };
}
