// Who Said It: everyone answers one prompt about themselves in secret, then
// the room works out who wrote what. A guess round shows the answers one at a
// time and everyone else picks the author; a vote round lists them all and the
// room votes for a favourite before the authors are named.
// Phases: write -> guess -> reveal (per answer) | vote -> tally -> (next) write ...
//         -> final -> (playAgain) write ...
import {
  shuffle, pick, fail, addScore, leaderboard, SHOT_SIPS,
  sip, shot, giveOut, social, isDrinking, isDeadly, deadlyReady, deadlyMoment, shotRoulette, lastPlaceShot, deadlyCard,
  stat, gameOver, startTimer, stopTimer, timerDeadline,
} from '../_kit/kit.js';

export const meta = {
  id: 'who-said-it',
  name: 'Who Said It',
  emoji: '🕵️',
  tagline: 'Everyone answers in secret. Then work out who wrote what.',
  blurb: 'A party game for people who know each other: everyone answers a prompt about themselves anonymously, the answers hit the TV one at a time, and the room guesses who wrote each one.',
  minPlayers: 3,
  maxPlayers: 12,
  order: 170,
  accent: '#22b8cf',
  pitch: 'Answer in secret, then guess who wrote what',
  minutes: [15, 30],
  vibes: ['bluff', 'silly'],
  modes: ['pass', 'room'],
  howto: [
    'Everyone answers one prompt about themselves, in secret',
    'Answers hit the TV one at a time: guess who wrote each',
    'Right guesses score, and so does fooling the room',
  ],
  variants: {
    standard: 'A right guess scores 1. Fool the room with your answer and you score too.',
    drinking: 'Fooled guessers sip 1. An open book, found by everyone, sips 2.',
    deadly: 'An open book takes a shot. In a vote round a tie for best spins the Shot Roulette. Last place at the end takes a shot.',
  },
  options: [
    { key: 'rounds', label: 'Rounds', type: 'stepper', min: 4, max: 12, step: 1, default: 6 },
    { key: 'writeSeconds', label: 'Write time', type: 'stepper', min: 30, max: 120, step: 10, default: 60, suffix: 's' },
    { key: 'mix', label: 'Round types', type: 'choice', default: 'mixed',
      choices: [{ value: 'mixed', label: 'Mixed' }, { value: 'guess', label: 'Guess only' }, { value: 'vote', label: 'Vote only' }] },
    { key: 'spicy', label: 'Spicy prompts', type: 'toggle', default: false },
  ],
};

// Curated packs (games/who-said-it/packs/) need no code here; this only names
// one item in the pack picker.
export const curated = { itemLabel: 'prompt' };

const ANSWER_MAX = 80;
// A big table only guesses this many answers a round, least-featured authors first.
const GUESS_CAP = 6;
const GUESS_MS = 30_000;
const REVEAL_MS = 10_000;
const VOTE_MS = 45_000;

const ids = (state) => state.players.map((p) => p.id);
const inGame = (state, id) => state.players.some((p) => p.id === id);
const live = (state) => state.order.filter((o) => !o.void);
const nextLive = (state, from) => state.order.findIndex((o, i) => i > from && !o.void);

// Lowercase, strip accents and punctuation, so "Pineapple pizza!" and
// "pineapple  pizza" count as the same answer. Letters in any script and emoji
// are kept, and an answer of pure symbols falls back to its raw text, so two
// different emoji never collapse into one empty string.
function norm(s) {
  const raw = String(s).toLowerCase();
  const n = raw.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}\p{Extended_Pictographic}]+/gu, ' ').trim();
  return n || raw.trim();
}

function kindFor(state) {
  const mix = state.options.mix;
  if (mix === 'guess' || mix === 'vote') return mix;
  return state.round % 3 === 0 ? 'vote' : 'guess';
}

function pool(state, ctx) {
  const all = (ctx.content && ctx.content.prompts) || [];
  return state.options.spicy ? all : all.filter((q) => !q.spicy);
}

function deal(state, ctx) {
  // Late joiners are dealt in from the next round.
  for (const id of state.waiting) if (!inGame(state, id)) {
    const p = ctx.players.find((x) => x.id === id);
    if (p) state.players.push({ id: p.id, name: p.name, color: p.color });
  }
  state.waiting = [];
  const all = pool(state, ctx);
  const unused = all.filter((q) => !state.used.includes(q.text));
  const q = pick(unused.length ? unused : all, ctx.rng);
  state.used = [...state.used.slice(-120), q.text];
  state.prompt = q.text;
  state.kind = kindFor(state);
  state.answers = {};
  state.order = [];
  state.cur = 0;
  state.guesses = {};
  state.votes = {};
  state.result = null;
  state.prevScores = null;
  state.phase = 'write';
  // One phone is passed round for private turns, so no clock runs there.
  if (state.mode === 'room') startTimer(state, state.options.writeSeconds * 1000, ctx.now, 'timeUp');
  else stopTimer(state);
}

export function init(ctx) {
  const state = {
    phase: 'write',
    kind: 'guess',
    round: 1,
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    waiting: [],
    used: [],
    featured: {},
    scores: {},
    prompt: null,
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
    final: null,
    gameKey: String(ctx.now),
  };
  deal(state, ctx);
  return state;
}

function emptyRound(state) {
  stopTimer(state);
  state.result = { empty: true, drinks: [] };
  state.prevScores = null;
  state.phase = 'tally';
}

function startGuess(state, ctx, i) {
  state.cur = i;
  state.phase = 'guess';
  if (state.mode === 'room') startTimer(state, GUESS_MS, ctx.now, 'timeUp');
  else stopTimer(state);
}

function endWrite(state, ctx) {
  stopTimer(state);
  const authors = ids(state).filter((id) => state.answers[id] !== undefined);
  if (authors.length < 2) return emptyRound(state);
  const entry = (id, i) => ({ id: `a${i}`, authorId: id, text: state.answers[id], void: false });
  if (state.kind === 'vote') {
    state.order = shuffle(authors, ctx.rng).map(entry);
    state.votes = {};
    state.phase = 'vote';
    if (state.mode === 'room') startTimer(state, VOTE_MS, ctx.now, 'timeUp');
    return;
  }
  // Whoever sat out the last guess round goes first.
  const ranked = shuffle(authors, ctx.rng).sort((x, y) => (state.featured[x] || 0) - (state.featured[y] || 0)).slice(0, GUESS_CAP);
  for (const id of ranked) state.featured[id] = (state.featured[id] || 0) + 1;
  state.order = shuffle(ranked, ctx.rng).map(entry);
  state.guesses = {};
  startGuess(state, ctx, 0);
}

// The answer this player still has to guess on one phone: they take the whole
// round in one sitting. In a room everyone guesses the answer on the TV.
function pendingFor(state, id) {
  if (state.mode === 'room') {
    const a = state.order[state.cur];
    return a && !a.void && a.authorId !== id && !(state.guesses[a.id] || {})[id] ? a : null;
  }
  return state.order.find((o) => !o.void && o.authorId !== id && !(state.guesses[o.id] || {})[id]) || null;
}

function guessesDone(state) {
  if (state.mode === 'room') {
    const a = state.order[state.cur];
    return !a || a.void || ids(state).every((id) => id === a.authorId || (state.guesses[a.id] || {})[id]);
  }
  return ids(state).every((id) => !pendingFor(state, id));
}

// A rule shot with its own takeover title, so the moment names the player.
function namedShot(state, id, why, title, sub) {
  const e = shot(state, id, why);
  if (e && isDeadly(state) && e.unit !== 'forfeit') {
    const text = e.unit === 'shot' ? 'takes a shot' : `drinks ${SHOT_SIPS} instead (shot cap)`;
    deadlyMoment(state, { kind: 'shot', title, sub, targets: [id], lines: [{ playerId: id, text }] });
  }
  return e;
}

// An open book needs at least two guessers to mean anything; the 3 minute gap
// after any Deadly moment (deadlyReady) keeps it rare at a small table.
function shotWorthy(state, guessers) {
  return isDeadly(state) && guessers >= 2 && deadlyReady(state);
}

function reveal(state, ctx, i) {
  stopTimer(state);
  const ans = state.order[i];
  const given = state.guesses[ans.id] || {};
  const guesses = {};
  for (const [g, who] of Object.entries(given)) if (inGame(state, g) && g !== ans.authorId) guesses[g] = who;
  const guessers = Object.keys(guesses);
  const right = guessers.filter((g) => guesses[g] === ans.authorId);
  const fooled = guessers.length >= 2 && right.length * 2 < guessers.length;
  const mystery = guessers.length >= 2 && right.length === 0;
  const openBook = guessers.length >= 2 && right.length === guessers.length;
  state.prevScores = { ...state.scores };
  for (const g of right) { addScore(state, g, 1); stat(state, g, 'guesser'); }
  if (fooled) { addScore(state, ans.authorId, mystery ? 2 : 1); stat(state, ans.authorId, 'liar'); }
  const drinks = [];
  for (const g of guessers) if (guesses[g] !== ans.authorId) drinks.push(sip(state, g, 1, 'fooled'));
  if (openBook && inGame(state, ans.authorId)) {
    if (shotWorthy(state, guessers.length)) drinks.push(namedShot(state, ans.authorId, 'an open book', 'Open Book', 'Everyone guessed it: take a shot'));
    else drinks.push(sip(state, ans.authorId, 2, 'an open book'));
  }
  state.cur = i;
  state.result = {
    answerId: ans.id, text: ans.text, authorId: ans.authorId, guesses, right, fooled, mystery, openBook,
    index: live(state).indexOf(ans), total: live(state).length, last: nextLive(state, i) < 0,
    drinks: drinks.filter(Boolean),
  };
  state.phase = 'reveal';
  if (state.mode === 'room' && nextLive(state, i) >= 0) startTimer(state, REVEAL_MS, ctx.now, 'timeUp');
}

function tally(state, ctx) {
  stopTimer(state);
  const options = live(state).map((o) => ({
    id: o.id, text: o.text, authorId: o.authorId,
    voters: Object.entries(state.votes).filter(([v, oid]) => oid === o.id && inGame(state, v)).map(([v]) => v),
  }));
  options.sort((a, b) => b.voters.length - a.voters.length);
  const top = options.length ? options[0].voters.length : 0;
  const best = top > 0 ? options.filter((o) => o.voters.length === top) : [];
  state.prevScores = { ...state.scores };
  for (const o of options) {
    if (o.voters.length) addScore(state, o.authorId, o.voters.length);
  }
  for (const o of best) for (const v of o.voters) stat(state, v, 'crowd');
  const drinks = [];
  for (const o of best) if (inGame(state, o.authorId)) drinks.push(giveOut(state, o.authorId, 2, 'best answer'));
  if (ids(state).length >= 4) for (const o of options) if (!o.voters.length && inGame(state, o.authorId)) drinks.push(sip(state, o.authorId, 1, 'nobody voted for it'));
  if (best.length >= 2 && top >= 2 && deadlyReady(state)) {
    drinks.push(...shotRoulette(state, best.map((o) => o.authorId).filter((id) => inGame(state, id)), 'tied for best', ctx.rng, { title: 'Shot Roulette', sub: 'A tie for the best answer' }));
  }
  state.result = { options, winners: best.map((o) => o.authorId), drinks: drinks.filter(Boolean) };
  state.phase = 'tally';
}

function finishDrinks(state, ctx, board) {
  if (!isDrinking(state) || board.length < 2) return [];
  const low = board[board.length - 1].score;
  const high = board[0].score;
  if (high === low) return [social(state, 1, 'all tied')].filter(Boolean);
  const drinks = [];
  if (isDeadly(state)) drinks.push(...lastPlaceShot(state, board, 'last place', ctx.rng));
  else for (const r of board) if (r.score === low) drinks.push(sip(state, r.id, 2, 'lowest score'));
  for (const r of board) if (r.score === high) drinks.push(giveOut(state, r.id, 2, 'top score'));
  return drinks.filter(Boolean);
}

function finish(state, ctx) {
  const board = leaderboard(state, ids(state));
  state.final = { board, drinks: finishDrinks(state, ctx, board) };
  state.phase = 'final';
  gameOver(state, board);
}

function endRound(state, ctx) {
  if (state.round >= state.options.rounds) return finish(state, ctx);
  state.round += 1;
  deadlyCard(state, ctx.rng);
  deal(state, ctx);
}

// Moves the phase on when its clock runs out or the host says so.
function advance(state, ctx) {
  switch (state.phase) {
    case 'write': return endWrite(state, ctx);
    case 'guess': return state.mode === 'room' ? reveal(state, ctx, state.cur) : undefined;
    case 'vote': return tally(state, ctx);
    case 'reveal': {
      const n = nextLive(state, state.cur);
      if (n >= 0) { if (state.mode === 'room') startGuess(state, ctx, n); else reveal(state, ctx, n); }
      return undefined;
    }
    default: return undefined;
  }
}

export function act(state, a, ctx) {
  const { type, payload, from, host } = a;
  switch (type) {
    case 'write': {
      if (state.phase !== 'write') return fail('Writing is closed for this round.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      if (!payload || typeof payload.text !== 'string') return fail('Write something first.');
      const text = payload.text.replace(/\s+/g, ' ').trim().slice(0, ANSWER_MAX);
      if (!text) return fail('Write something first.');
      // Two identical answers would show twice on the TV.
      if (Object.entries(state.answers).some(([id, t]) => id !== from && norm(t) === norm(text))) return fail('Someone wrote that too. Make it more you.');
      state.answers[from] = text;
      if (ids(state).every((id) => state.answers[id] !== undefined)) endWrite(state, ctx);
      return undefined;
    }
    case 'guess': {
      if (state.phase !== 'guess') return fail('Guessing is closed for this answer.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      if (!payload || typeof payload !== 'object' || typeof payload.a !== 'string' || typeof payload.who !== 'string') return fail('Pick a player.');
      const ans = state.order.find((o) => o.id === payload.a && !o.void);
      if (!ans) return fail('That answer is gone.');
      if (state.mode === 'room' && ans !== state.order[state.cur]) return fail('That answer is not up any more.');
      if (ans.authorId === from) return fail('That one is yours.');
      if (payload.who === from) return fail('You cannot pick yourself.');
      if (!inGame(state, payload.who)) return fail('Pick a player in this round.');
      (state.guesses[ans.id] = state.guesses[ans.id] || {})[from] = payload.who;
      if (guessesDone(state)) reveal(state, ctx, state.mode === 'room' ? state.cur : state.order.findIndex((o) => !o.void));
      return undefined;
    }
    case 'vote': {
      if (state.phase !== 'vote') return fail('Voting is not open.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      if (typeof payload !== 'string') return fail('Pick an answer.');
      const opt = state.order.find((o) => o.id === payload && !o.void);
      if (!opt) return fail('Pick an answer from the list.');
      if (opt.authorId === from) return fail('You cannot vote for your own answer.');
      state.votes[from] = payload;
      if (ids(state).every((id) => state.votes[id])) tally(state, ctx);
      return undefined;
    }
    case 'timeUp':
      if (!a.system) return fail('Only the clock can do that.');
      return advance(state, ctx);
    case 'skip':
      if (!host) return fail('Only the host can do that.');
      if (!['write', 'guess', 'vote'].includes(state.phase)) return fail('Nothing to skip right now.');
      return advance(state, ctx);
    case 'next':
      if (!host) return fail('Only the host can do that.');
      if (state.phase === 'reveal' && nextLive(state, state.cur) >= 0) return advance(state, ctx);
      if (state.phase === 'reveal' || state.phase === 'tally') return endRound(state, ctx);
      return fail('Finish this round first.');
    case 'playAgain':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'final') return fail('The game is still going.');
      state.scores = {};
      state.featured = {};
      state.round = 1;
      state.final = null;
      state.gameKey = String(ctx.now);
      deal(state, ctx);
      return undefined;
    default:
      return fail('Unknown move.');
  }
}

export const deadline = timerDeadline;

export function addPlayer(state, player) {
  if (!inGame(state, player.id) && !state.waiting.includes(player.id)) state.waiting.push(player.id);
}

export function removePlayer(state, id, ctx) {
  state.players = state.players.filter((p) => p.id !== id);
  state.waiting = state.waiting.filter((x) => x !== id);
  delete state.answers[id];
  delete state.votes[id];
  for (const gs of Object.values(state.guesses)) {
    delete gs[id];
    for (const [g, who] of Object.entries(gs)) if (who === id) delete gs[g];
  }
  for (const o of state.order) if (o.authorId === id) o.void = true;
  if (!state.players.length) return;
  switch (state.phase) {
    case 'write':
      if (ids(state).every((x) => state.answers[x] !== undefined)) endWrite(state, ctx);
      break;
    case 'guess': {
      if (!live(state).length) return emptyRound(state);
      if (state.mode === 'room' && state.order[state.cur].void) {
        const n = nextLive(state, state.cur);
        if (n < 0) return emptyRound(state);
        return startGuess(state, ctx, n);
      }
      if (guessesDone(state)) reveal(state, ctx, state.mode === 'room' ? state.cur : state.order.findIndex((o) => !o.void));
      break;
    }
    case 'vote':
      for (const [v, oid] of Object.entries(state.votes)) if (!state.order.some((o) => o.id === oid && !o.void)) delete state.votes[v];
      if (live(state).length < 2) return emptyRound(state);
      if (ids(state).every((x) => state.votes[x])) tally(state, ctx);
      break;
    default:
  }
  return undefined;
}

function rule(state) {
  // Deadly telegraph: what could pour a shot right now. Never in the gap after a moment.
  if (!isDeadly(state) || !deadlyReady(state)) return null;
  // A tie of two votes each takes at least four voters, so a small table never sees that note.
  if (state.kind === 'vote') return ids(state).length >= 5 ? 'tie' : null;
  return ids(state).length >= 3 ? 'open' : null;
}

function common(state) {
  return {
    phase: state.phase,
    kind: state.kind,
    round: state.round,
    roundsTotal: state.options.rounds,
    prompt: state.prompt,
    players: ids(state),
    waiting: state.waiting,
    scores: leaderboard(state, ids(state)),
    prevScores: state.prevScores,
    timer: state.timer || null,
    rule: rule(state),
    final: state.final,
    gameKey: state.gameKey,
    mode: state.mode,
    written: state.phase === 'write' ? ids(state).filter((id) => state.answers[id] !== undefined) : [],
    voted: state.phase === 'vote' ? ids(state).filter((id) => state.votes[id]) : [],
    // Counts only: who has guessed would out the author, who never does.
    ...(state.phase === 'guess' ? guessProgress(state) : {}),
    ...(state.phase === 'reveal' || state.phase === 'tally' ? { result: state.result } : {}),
    ...(state.phase === 'vote' ? { options: state.order.filter((o) => !o.void).map((o) => ({ id: o.id, text: o.text })) } : {}),
  };
}

function guessProgress(state) {
  if (state.mode === 'room') {
    const a = state.order[state.cur];
    return {
      guessed: Object.keys((a && state.guesses[a.id]) || {}).filter((g) => inGame(state, g)).length,
      guessers: Math.max(0, ids(state).length - 1),
      answer: a ? { id: a.id, text: a.text, index: live(state).indexOf(a), total: live(state).length } : null,
    };
  }
  return { guessed: ids(state).filter((id) => !pendingFor(state, id)).length, guessers: ids(state).length, answer: null };
}

export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null, waiting: true, answer: null };
  const view = { ...base, me: playerId };
  if (state.phase === 'write') view.myAnswer = state.answers[playerId] !== undefined ? state.answers[playerId] : null;
  if (state.phase === 'guess') {
    if (state.mode === 'room') {
      const a = state.order[state.cur];
      view.mine = !!a && a.authorId === playerId;
      view.myGuess = a && (state.guesses[a.id] || {})[playerId] || null;
    } else {
      const p = pendingFor(state, playerId);
      view.mine = false;
      view.myGuess = null;
      view.answer = p ? { id: p.id, text: p.text, index: live(state).indexOf(p), total: live(state).length } : null;
    }
    view.picks = ids(state).filter((id) => id !== playerId);
  }
  if (state.phase === 'vote') {
    const own = state.order.find((o) => o.authorId === playerId && !o.void);
    view.mineOption = own ? own.id : null;
    view.myVote = state.votes[playerId] || null;
  }
  return view;
}

export function tvView(state) {
  const view = common(state);
  // On the one-phone screen guesses are private turns: nothing public to show.
  if (state.mode === 'pass' && state.phase === 'guess') view.answer = null;
  return view;
}

export function hostActions(state) {
  const room = state.mode === 'room';
  switch (state.phase) {
    case 'write':
      return room ? [{ type: 'skip', label: state.kind === 'vote' ? 'Start voting now' : 'Start guessing now', tone: 'secondary', confirm: 'Move on? Anyone who has not answered sits this round out.' }] : [];
    case 'guess':
      return room ? [{ type: 'skip', label: 'Reveal now', tone: 'secondary' }] : [];
    case 'vote':
      return room ? [{ type: 'skip', label: 'Count the votes', tone: 'secondary', confirm: 'Count the votes now?' }] : [];
    case 'reveal': {
      if (nextLive(state, state.cur) >= 0) return [{ type: 'next', label: 'Next answer', tone: 'primary' }];
      return [{ type: 'next', label: state.round >= state.options.rounds ? 'See the results' : 'Next round', tone: 'primary' }];
    }
    case 'tally':
      return [{ type: 'next', label: state.round >= state.options.rounds ? 'See the results' : 'Next round', tone: 'primary' }];
    case 'final':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

// One phone: writing, guessing a whole round and voting are all private turns.
export function passTurn(state) {
  if (state.phase === 'write') return ids(state).find((id) => state.answers[id] === undefined) || null;
  if (state.phase === 'guess') return ids(state).find((id) => pendingFor(state, id)) || null;
  if (state.phase === 'vote') return ids(state).find((id) => !state.votes[id]) || null;
  return null;
}

export function bot(state, playerId, ctx) {
  if (playerId === null) {
    const acts = hostActions(state);
    return acts.length ? { type: pick(acts, ctx.rng).type, payload: null } : null;
  }
  if (!inGame(state, playerId)) return null;
  if (state.phase === 'write' && state.answers[playerId] === undefined) {
    const me = state.players.find((p) => p.id === playerId);
    return { type: 'write', payload: { text: `${me.name} says ${Math.floor(ctx.rng() * 100000)}` } };
  }
  if (state.phase === 'guess') {
    const a = pendingFor(state, playerId);
    if (!a) return null;
    return { type: 'guess', payload: { a: a.id, who: pick(ids(state).filter((id) => id !== playerId), ctx.rng) } };
  }
  if (state.phase === 'vote' && !state.votes[playerId]) {
    const choices = state.order.filter((o) => !o.void && o.authorId !== playerId);
    return choices.length ? { type: 'vote', payload: pick(choices, ctx.rng).id } : null;
  }
  return null;
}
