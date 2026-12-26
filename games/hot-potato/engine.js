// Hot Potato: a bomb with a hidden fuse. The holder names something in the
// category and passes it on; whoever is holding it when it goes off pays.
// Phases: ready (count-in) -> hold -> boom -> (next) ready ...
//                              \-> vote -> hold (a challenge freezes the fuse)
//
// Secrecy: state.fuse never reaches a view. The holder's playerView carries a
// heat level (0 to 4) so their phone can tick faster, never a time, and the
// room TV carries nothing about it. On one phone the shared screen is the
// potato itself, so its view carries the heat.
import {
  shuffle, pick, fail, addScore, leaderboard, toast,
  sip, shot, isDeadly, deadlyCard, stat, gameOver,
  startTimer, stopTimer, timerDeadline,
} from '../_kit/kit.js';

export const meta = {
  id: 'hot-potato',
  name: 'Hot Potato',
  emoji: '💣',
  tagline: 'Name something in the category, pass the bomb on, and do not be holding it when it goes off.',
  blurb: 'A bomb with a hidden fuse for the lounge room. The category sits on the TV, the holder says something that fits and passes it to anyone, and the fuse is random, so nobody knows. The holder\'s phone ticks faster as it runs down.',
  minPlayers: 3,
  maxPlayers: 12,
  order: 180,
  accent: '#fa5252',
  pitch: 'Name one, pass it on, and do not hold it when it blows',
  minutes: [10, 20],
  vibes: ['silly'],
  modes: ['pass', 'room'],
  howto: [
    'Say something that fits the category, then pass the bomb on',
    'Repeat or dud? Anyone can challenge and the room votes',
    'The fuse is hidden. Whoever holds it at the blast pays',
  ],
  variants: {
    standard: 'The holder loses a life. Last one standing wins.',
    drinking: 'The holder drinks 3. A dud costs the passer a sip.',
    deadly: 'The blast that knocks you out takes a shot.',
  },
  options: [
    { key: 'passing', label: 'Passing', type: 'choice', default: 'choose', choices: [{ value: 'choose', label: 'Anyone' }, { value: 'circle', label: 'In a circle' }] },
    { key: 'format', label: 'Format', type: 'choice', default: 'lives', choices: [{ value: 'lives', label: 'Lives' }, { value: 'points', label: 'Points' }] },
    { key: 'lives', label: 'Lives', type: 'stepper', min: 1, max: 5, step: 1, default: 3 },
    { key: 'goal', label: 'Points to win', type: 'stepper', min: 3, max: 20, step: 1, default: 8 },
    { key: 'fuse', label: 'Fuse', type: 'choice', default: 'normal', choices: [{ value: 'short', label: 'Short' }, { value: 'normal', label: 'Normal' }, { value: 'long', label: 'Long' }] },
  ],
};

// Categories are the whole deck: a pack swaps the list.
export const curated = { itemLabel: 'category', minItems: 25 };

const FUSE_MS = { short: [8_000, 20_000], normal: [12_000, 35_000], long: [20_000, 50_000] };
// How far through the fuse each heat step lands. Four steps, then the blast.
const HEAT_AT = [0.35, 0.6, 0.8, 0.92];
const READY_MS = 3_400;
const VOTE_MS = 8_000;
const BLAST_SIPS = 3;
const NASTY_EVERY = 3; // points format: every third burn is the Deadly shot
const FALLBACK = ['Things you find in a kitchen'];

const inGame = (state, id) => state.order.includes(id);
const livesFormat = (state) => state.options.format !== 'points';
const isAlive = (state, id) => inGame(state, id) && (!livesFormat(state) || (state.lives[id] || 0) > 0);
const aliveIds = (state) => state.order.filter((id) => isAlive(state, id));
const holderId = (state) => state.trail[state.trail.length - 1] ?? null;
const gaveBy = (state) => (state.trail.length > 1 ? state.trail[state.trail.length - 2] : null);
const challengeOpen = (state) => state.phase === 'hold' && state.trail.length > 1 && !state.lastChallenged;
const isShared = (state, a) => state.mode === 'pass' && a.from === null;

// The next living player after `id` round the seats, skipping anyone out.
function nextAlive(state, id, order = state.order) {
  const at = order.indexOf(id);
  for (let i = 1; i <= order.length; i++) {
    const cand = order[(at + i) % order.length];
    if (isAlive(state, cand) && cand !== id) return cand;
  }
  return null;
}

function drawCategory(state, ctx) {
  const list = ctx.content && Array.isArray(ctx.content.categories) && ctx.content.categories.length ? ctx.content.categories : FALLBACK;
  if (!state.deck.length) state.deck = shuffle(list, ctx.rng);
  state.category = state.deck.pop();
}

function beginRound(state, ctx) {
  drawCategory(state, ctx);
  state.trail = [state.starter];
  state.lastChallenged = true;
  state.fuse = null;
  state.vote = null;
  state.ruled = null;
  state.result = null;
  state.phase = 'ready';
  startTimer(state, READY_MS, ctx.now, 'start');
}

function freshTable(state, ctx) {
  state.lives = {};
  state.burns = {};
  state.out = [];
  state.scores = {};
  state.winners = null;
  for (const id of state.order) { state.lives[id] = livesFormat(state) ? state.options.lives : 0; state.burns[id] = 0; }
  state.round = 1;
  state.gameKey = String(ctx.now);
  state.starter = state.order[Math.floor(ctx.rng() * state.order.length)];
  beginRound(state, ctx);
}

export function init(ctx) {
  const players = ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color }));
  const state = {
    phase: 'ready',
    round: 1,
    gameKey: '',
    players,
    order: players.map((p) => p.id),
    starter: null,
    lives: {},
    burns: {},
    out: [],
    scores: {},
    winners: null,
    deck: [],
    category: '',
    trail: [],
    lastChallenged: true,
    fuse: null,
    vote: null,
    ruled: null,
    result: null,
    rulings: 0,
    timer: null,
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  freshTable(state, ctx);
  return state;
}

/* the fuse */

// When heat step h lands, in room time.
const stageAt = (fuse, h) => Math.round(fuse.at - fuse.total + fuse.total * HEAT_AT[h]);

function light(state, ctx) {
  const [lo, hi] = FUSE_MS[state.options.fuse] || FUSE_MS.normal;
  const total = Math.round(lo + ctx.rng() * (hi - lo));
  state.fuse = { total, at: ctx.now + total, left: 0, heat: 0 };
  stopTimer(state);
  state.phase = 'hold';
}

function heatUp(state, ctx) {
  const f = state.fuse;
  let heat = 0;
  while (heat < HEAT_AT.length && ctx.now >= stageAt(f, heat)) heat++;
  f.heat = Math.max(heat, Math.min(HEAT_AT.length, f.heat + 1));
}

export function deadline(state) {
  if (state.phase === 'ready' || state.phase === 'vote') return timerDeadline(state);
  if (state.phase !== 'hold' || !state.fuse) return null;
  const f = state.fuse;
  if (f.heat < HEAT_AT.length) {
    const at = stageAt(f, f.heat);
    if (at < f.at) return { at, type: 'heat' };
  }
  return { at: f.at, type: 'boom' };
}

/* the blast */

function explode(state, ctx) {
  const h = holderId(state);
  const others = aliveIds(state).filter((id) => id !== h);
  const prev = { ...state.scores };
  state.burns[h] = (state.burns[h] || 0) + 1;
  let out = false;
  if (livesFormat(state)) {
    state.lives[h] = Math.max(0, (state.lives[h] || 0) - 1);
    out = state.lives[h] === 0;
  }
  for (const id of others) addScore(state, id, 1);
  const knockout = livesFormat(state) ? out : state.burns[h] % NASTY_EVERY === 0;
  const hit = isDeadly(state) && knockout ? shot(state, h, 'held it when it blew') : sip(state, h, BLAST_SIPS, 'held it when it blew');
  if (out) state.out.push(h);
  state.result = {
    holder: h,
    passes: state.trail.length - 1,
    category: state.category,
    out,
    gains: others,
    prev,
    drinks: [hit].filter(Boolean),
  };
  state.fuse = null;
  state.ruled = null;
  state.phase = 'boom';
  state.starter = nextAlive(state, h) || h;
  finishIfDone(state);
}

function finishIfDone(state) {
  if (livesFormat(state)) {
    const left = aliveIds(state);
    if (left.length > 1) return;
    return crown(state, left.slice(0, 1));
  }
  const top = Math.max(0, ...state.order.map((id) => state.scores[id] || 0));
  if (top >= state.options.goal) crown(state, state.order.filter((id) => (state.scores[id] || 0) === top));
}

// Last one standing is worth the top score and one more, so the TV names one winner.
function crown(state, winners) {
  if (livesFormat(state) && winners.length === 1) {
    const top = Math.max(0, ...state.order.map((id) => state.scores[id] || 0));
    addScore(state, winners[0], top + 1 - (state.scores[winners[0]] || 0));
  }
  state.winners = winners;
  const outRank = (id) => state.out.indexOf(id);
  const board = state.order.map((id) => ({ id, score: state.scores[id] || 0 })).sort((a, b) => {
    const w = Number(winners.includes(b.id)) - Number(winners.includes(a.id));
    return w || b.score - a.score || outRank(b.id) - outRank(a.id);
  });
  gameOver(state, board);
}

/* challenges */

function freeze(state, ctx) {
  state.fuse.left = Math.max(1_000, state.fuse.at - ctx.now);
}

function thaw(state, ctx) {
  state.fuse.at = ctx.now + state.fuse.left;
  state.fuse.left = 0;
}

function settle(state, ctx, forced = null) {
  const v = state.vote;
  const votes = Object.values(v.votes);
  const bad = votes.filter((x) => x === 'bad').length;
  const fine = votes.length - bad;
  const outcome = forced || (bad > fine ? 'bad' : 'ok');
  const drinks = [];
  if (outcome === 'bad') {
    state.trail.pop(); // the pass is undone: it goes back to the passer
    stat(state, v.challenger, 'sleuth');
    drinks.push(sip(state, v.accused, 1, 'a dud answer'));
  } else {
    drinks.push(sip(state, v.challenger, 1, 'a false alarm'));
  }
  thaw(state, ctx);
  state.lastChallenged = true;
  state.rulings += 1;
  state.ruled = { id: `${state.round}-${state.rulings}`, outcome, accused: v.accused, challenger: v.challenger, drinks: drinks.filter(Boolean) };
  const [first] = state.ruled.drinks;
  if (first) toast(state, `${state.players.find((p) => p.id === first.playerId)?.name || 'Someone'} sips ${first.n}`, 'drink');
  state.vote = null;
  stopTimer(state);
  state.phase = 'hold';
}

// Everyone who can vote has: the accused sits it out, and out players are the jury.
const voters = (state) => state.order.filter((id) => id !== state.vote.accused);

export function act(state, a, ctx) {
  const { type, payload, from } = a;
  switch (type) {
    case 'start':
      if (!a.system || state.phase !== 'ready') return fail('Not now.');
      light(state, ctx);
      return;
    case 'heat':
      if (!a.system || state.phase !== 'hold' || !state.fuse) return fail('Not now.');
      heatUp(state, ctx);
      return;
    case 'boom':
      if (!a.system || state.phase !== 'hold' || !state.fuse) return fail('Not now.');
      explode(state, ctx);
      return;
    case 'voteEnd':
      if (!a.system || state.phase !== 'vote') return fail('Not now.');
      settle(state, ctx);
      return;
    case 'pass': {
      if (state.phase !== 'hold') return fail('The bomb is not in play.');
      const h = holderId(state);
      if (from !== h && !isShared(state, a)) return fail('You are not holding it.');
      const seats = aliveIds(state);
      let target;
      if (state.options.passing === 'circle') target = nextAlive(state, h);
      else {
        if (typeof payload !== 'string' || !seats.includes(payload)) return fail('Pick who gets it.');
        if (payload === h) return fail('You cannot pass it to yourself.');
        if (payload === gaveBy(state) && seats.length > 2) return fail('No passing it straight back.');
        target = payload;
      }
      state.trail.push(target);
      state.lastChallenged = false;
      state.ruled = null;
      return;
    }
    case 'challenge': {
      if (!challengeOpen(state)) return fail('Nothing to challenge.');
      if (state.mode === 'room') {
        if (!isAlive(state, from)) return fail('Only players still in can challenge.');
        if (from === gaveBy(state)) return fail('You cannot challenge your own answer.');
      } else if (from !== null) return fail('Challenge from the shared screen.');
      freeze(state, ctx);
      state.vote = { accused: gaveBy(state), challenger: from, votes: from ? { [from]: 'bad' } : {} };
      state.phase = 'vote';
      if (state.mode === 'room') {
        startTimer(state, VOTE_MS, ctx.now, 'voteEnd');
        if (voters(state).every((id) => state.vote.votes[id])) settle(state, ctx);
      }
      return;
    }
    case 'vote': {
      if (state.phase !== 'vote') return fail('No vote is open.');
      if (state.mode !== 'room') return fail('The table votes out loud.');
      if (!inGame(state, from) || from === state.vote.accused) return fail('You cannot vote on this one.');
      if (payload !== 'bad' && payload !== 'ok') return fail('Dud or fine.');
      if (state.vote.votes[from]) return fail('You already voted.');
      state.vote.votes[from] = payload;
      if (voters(state).every((id) => state.vote.votes[id])) settle(state, ctx);
      return;
    }
    case 'ruling':
      if (state.phase !== 'vote') return fail('No vote is open.');
      if (!isShared(state, a)) return fail('Only the shared screen rules on one phone.');
      if (payload !== 'bad' && payload !== 'ok') return fail('Dud or fine.');
      settle(state, ctx, payload);
      return;
    case 'next':
      if (state.phase !== 'boom') return fail('The bomb is still live.');
      if (state.$over) return fail('The game is over.');
      if (!a.host && !(from && from === state.result.holder)) return fail('Only the host or the one it got can start the next.');
      state.round += 1;
      deadlyCard(state, ctx.rng);
      beginRound(state, ctx);
      return;
    case 'again':
      if (!a.host) return fail('Only the host can start again.');
      if (!state.$over) return fail('Play the game out first.');
      freshTable(state, ctx);
      return;
    default:
      return fail('Unknown move.');
  }
}

/* the roster */

export function addPlayer(state, player) {
  if (inGame(state, player.id)) return;
  state.players.push({ id: player.id, name: player.name, color: player.color });
  state.order.push(player.id);
  state.lives[player.id] = livesFormat(state) ? state.options.lives : 0;
  state.burns[player.id] = 0;
}

// A leaver can never wedge the bomb: if they held it, the next player gets it
// with the fuse as it was; a vote about them is called off.
export function removePlayer(state, id, ctx) {
  const idx = state.order.indexOf(id);
  if (idx === -1) return;
  const was = state.order.slice();
  const wasHolder = state.phase !== 'boom' && holderId(state) === id;
  const wasStarter = state.starter === id;
  state.players = state.players.filter((p) => p.id !== id);
  state.order.splice(idx, 1);
  delete state.lives[id];
  state.out = state.out.filter((x) => x !== id);
  if (state.vote && state.vote.challenger === id) state.vote.challenger = null;
  const left = livesFormat(state) ? aliveIds(state) : state.order;
  if (state.order.length < 2 || left.length < 2) {
    if (state.phase === 'vote') { thaw(state, ctx); state.vote = null; stopTimer(state); }
    if (state.phase !== 'boom') {
      state.fuse = null;
      stopTimer(state);
      state.result = { holder: null, passes: 0, category: state.category, out: false, void: true, gains: [], prev: { ...state.scores }, drinks: [] };
      state.phase = 'boom';
    }
    if (!state.$over) crown(state, livesFormat(state) ? left.slice(0, 1) : left.length ? [left[0]] : []);
    return;
  }
  const seatAfter = () => {
    for (let i = 1; i <= was.length; i++) {
      const cand = was[(idx + i) % was.length];
      if (cand !== id && state.order.includes(cand) && isAlive(state, cand)) return cand;
    }
    return left[0];
  };
  if (wasStarter) state.starter = seatAfter();
  if (state.phase === 'boom') return;
  if (state.phase === 'vote' && (wasHolder || id === state.vote.accused)) {
    thaw(state, ctx);
    state.vote = null;
    stopTimer(state);
    state.phase = 'hold';
  }
  if (wasHolder) {
    state.trail = [seatAfter()];
    state.lastChallenged = true;
  } else {
    state.trail = state.trail.filter((x, i, arr) => x !== id && x !== arr[i + 1]);
    if (state.trail.length < 2) state.lastChallenged = true;
  }
  if (state.phase === 'vote') {
    delete state.vote.votes[id];
    if (voters(state).every((x) => state.vote.votes[x])) settle(state, ctx);
  }
}

/* views */

// The last life, or the burn that is a shot: worth telegraphing before it lands.
function shotLive(state) {
  const h = holderId(state);
  if (!h || state.phase === 'boom') return false;
  return livesFormat(state) ? state.lives[h] === 1 : (state.burns[h] || 0) % NASTY_EVERY === NASTY_EVERY - 1;
}

function common(state) {
  return {
    phase: state.phase,
    round: state.round,
    gameKey: state.gameKey,
    over: !!state.$over,
    format: state.options.format,
    maxLives: state.options.lives,
    passing: state.options.passing,
    goal: state.options.goal,
    players: state.order.slice(),
    alive: aliveIds(state),
    lives: livesFormat(state) ? state.lives : {},
    burns: state.burns,
    holder: holderId(state),
    from: gaveBy(state),
    category: state.category,
    passes: Math.max(0, state.trail.length - 1),
    shotLive: shotLive(state),
    challengeOpen: challengeOpen(state),
    vote: state.vote ? { accused: state.vote.accused, challenger: state.vote.challenger, voted: Object.keys(state.vote.votes) } : null,
    ruled: state.phase === 'hold' ? state.ruled : null,
    timer: state.timer,
    result: state.phase === 'boom' ? state.result : null,
    winners: state.$over ? state.winners : null,
    scores: leaderboard(state, state.order),
    toast: state.toast || null,
  };
}

export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null, watching: true };
  const alive = isAlive(state, playerId);
  const view = {
    ...base,
    me: playerId,
    out: !alive,
    isHolder: state.phase !== 'boom' && playerId === holderId(state),
    canChallenge: challengeOpen(state) && alive && playerId !== gaveBy(state),
    canVote: state.phase === 'vote' && state.mode === 'room' && playerId !== state.vote.accused && !state.vote.votes[playerId],
  };
  if (state.phase === 'hold' && state.fuse && playerId === holderId(state)) view.heat = state.fuse.heat;
  return view;
}

// The room TV: nothing about the fuse. On one phone the shared screen is the
// potato, so it carries the heat and the buttons.
export function tvView(state) {
  const view = common(state);
  if (state.mode === 'pass') {
    view.canChallenge = challengeOpen(state);
    if (state.phase === 'hold' && state.fuse) view.heat = state.fuse.heat;
  }
  return view;
}

export function hostActions(state) {
  if (state.phase !== 'boom') return [];
  return state.$over
    ? [{ type: 'again', label: 'Play again', tone: 'secondary' }]
    : [{ type: 'next', label: 'Next bomb', tone: 'primary' }];
}

export const passTurn = () => null;

export function bot(state, playerId, ctx) {
  const rng = (ctx && ctx.rng) || Math.random;
  const shared = playerId === null;
  if (state.phase === 'boom') {
    if (state.$over) return shared ? { type: 'again', payload: null } : null;
    return shared || playerId === state.result.holder ? { type: 'next', payload: null } : null;
  }
  if (state.phase === 'hold') {
    const h = holderId(state);
    if (shared ? state.mode === 'pass' : playerId === h) {
      if (state.options.passing === 'circle') return { type: 'pass', payload: null };
      const seats = aliveIds(state).filter((id) => id !== h && (id !== gaveBy(state) || aliveIds(state).length <= 2));
      return { type: 'pass', payload: pick(seats, rng) };
    }
    if (challengeOpen(state) && rng() < 0.2) {
      if (shared ? state.mode === 'pass' : isAlive(state, playerId) && playerId !== gaveBy(state)) return { type: 'challenge', payload: null };
    }
    return null;
  }
  if (state.phase === 'vote') {
    if (shared) return state.mode === 'pass' ? { type: 'ruling', payload: rng() < 0.5 ? 'bad' : 'ok' } : null;
    if (state.mode === 'room' && inGame(state, playerId) && playerId !== state.vote.accused && !state.vote.votes[playerId]) {
      return { type: 'vote', payload: rng() < 0.5 ? 'bad' : 'ok' };
    }
  }
  return null;
}
