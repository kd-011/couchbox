// Categories: a letter is rolled, everyone answers every category before the
// clock runs out, matching answers cancel, the room throws out the dodgy ones,
// and whatever nobody else wrote scores. Alliteration scores more.
// Phases: roll -> write -> judge <-> scored (per category) -> standings ... -> final -> (playAgain) roll
import {
  shuffle, pick, fail, addScore, leaderboard,
  sip, giveOut, isDrinking, isDeadly, deadlyCard, lastPlaceShot, stat, gameOver,
  startTimer, stopTimer, timerDeadline,
} from '../_kit/kit.js';
import { groupAnswers, isValid, alliterates, AWKWARD } from './match.js';

export const meta = {
  id: 'categories',
  name: 'Categories',
  emoji: '🔠',
  tagline: 'One letter, a list, and answers nobody else thought of.',
  blurb: 'A word party game: a letter is rolled, everyone races to answer every category, matching answers cancel and the room votes out the dodgy ones.',
  minPlayers: 2,
  maxPlayers: 12,
  order: 190,
  accent: '#ffe066',
  pitch: 'Race a letter, beat everyone to the answer nobody else wrote',
  minutes: [15, 30],
  vibes: ['brain', 'silly'],
  modes: ['pass', 'room'],
  variants: {
    standard: 'Answers nobody else wrote score. Alliteration scores more.',
    drinking: 'A match sips 1. A thrown out answer sips 2. Alliteration gives out 2.',
    deadly: 'Fewest points after the last letter takes a shot.',
  },
  options: [
    { key: 'rounds', label: 'Letters', type: 'stepper', min: 3, max: 10, step: 1, default: 5 },
    { key: 'categories', label: 'Categories each', type: 'stepper', min: 4, max: 10, step: 1, default: 6 },
    { key: 'seconds', label: 'Answer time', type: 'stepper', min: 45, max: 180, step: 15, default: 90, suffix: 's' },
    { key: 'hardLetters', label: 'Hard letters', type: 'toggle', default: false },
  ],
  howto: [
    'A letter is rolled. Answer every category with it',
    'Matching answers cancel, dodgy ones get voted out',
    'Answers nobody else wrote score, alliteration more',
  ],
};

// The adult list plays only in the Drinking tiers.
export const curated = { itemLabel: 'category', spicyKeys: ['spicy'], minItems: 30 };

export const pack = {
  label: 'Category list',
  itemLabel: 'category',
  fields: [{ key: 'category', label: 'Category', type: 'text', maxLength: 60 }],
  minItems: 12,
  maxItems: 120,
  aiHint: 'Categories for a letter game like Scattergories: short prompts a person answers with one word or a short phrase, such as "Things in a handbag" or "Famous bridges". Anything with an obvious answer for every letter works. No questions, no full stops.',
  apply(content, items) {
    return { categories: items.map((it) => it.category), spicy: [] };
  },
};

export const UNIQUE = 2;
export const ALLITERATION = 2;
export const ROLL_MS = 3600;
export const JUDGE_MS = 15_000;
export const SHOW_MS = 5000;
export const SHOW_EMPTY_MS = 2200;
export const MAX_ANSWER = 40;

const ids = (s) => s.players.map((p) => p.id);
const inGame = (s, id) => s.players.some((p) => p.id === id);
const room = (s) => s.mode === 'room';
const clean = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MAX_ANSWER).trim() : '');

/* a game and its rounds */

// Adult categories take about a third of each round, and only in the Drinking
// tiers. Nothing repeats until a list has been used up.
function dealCats(state, ctx) {
  const k = state.options.categories;
  const deck = state.deck;
  const adultN = isDrinking(state) ? Math.min(deck.adult.length, Math.max(1, Math.round(k / 3))) : 0;
  const cats = deck.adult.splice(0, adultN);
  if (deck.clean.length < k - cats.length) deck.clean = shuffle(ctx.content.categories.filter((c) => !cats.includes(c)), ctx.rng);
  cats.push(...deck.clean.splice(0, k - cats.length));
  return shuffle(cats, ctx.rng);
}

function startRound(state, ctx) {
  state.round += 1;
  state.letter = state.letters[state.round - 1];
  state.cats = dealCats(state, ctx);
  state.answers = {};
  state.submitted = {};
  state.cat = 0;
  state.judge = null;
  state.result = null;
  state.roundStart = { ...state.scores };
  state.phase = 'roll';
  if (room(state)) startTimer(state, ROLL_MS, ctx.now, 'rollTimeUp');
  else stopTimer(state);
}

function newGame(state, ctx) {
  const pool = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].filter((l) => state.options.hardLetters || !AWKWARD.includes(l));
  state.letters = shuffle(pool, ctx.rng).slice(0, state.options.rounds);
  state.deck = { clean: shuffle(ctx.content.categories, ctx.rng), adult: shuffle(ctx.content.spicy || [], ctx.rng) };
  state.names = { ...state.names, ...Object.fromEntries(state.players.map((p) => [p.id, p.name])) };
  state.scores = {};
  state.round = 0;
  state.final = null;
  state.gameKey = String(ctx.now);
  startRound(state, ctx);
}

export function init(ctx) {
  const state = {
    phase: 'roll',
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    waiting: [],
    names: {},
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  newGame(state, ctx);
  return state;
}

function beginWrite(state, ctx) {
  state.phase = 'write';
  if (room(state)) startTimer(state, state.options.seconds * 1000, ctx.now, 'writeTimeUp');
  else stopTimer(state);
}

/* judging a category */

// Everyone's answer to the category on the table, blanks left out. A wrong
// letter is void before anyone votes; answers that match share a group.
function table(state, skip = []) {
  const rows = ids(state).map((id) => ({ id, text: (state.answers[id] || [])[state.cat] || '' })).filter((r) => r.text);
  for (const r of rows) r.void = !isValid(r.text, state.letter);
  const live = rows.filter((r) => !r.void && !skip.includes(r.id));
  const labels = new Map();
  for (const g of groupAnswers(live)) if (g.length > 1) for (const id of g) labels.set(id, `g-${g[0]}`);
  for (const r of rows) r.group = labels.get(r.id) || null;
  return rows;
}

const votable = (state) => table(state).filter((r) => !r.void).map((r) => r.id);

function openCat(state, ctx, i) {
  state.cat = i;
  state.result = null;
  if (!votable(state).length) { scoreCat(state, ctx); return; }
  state.judge = { votes: {}, done: {}, table: [] };
  state.phase = 'judge';
  if (room(state)) startTimer(state, JUDGE_MS, ctx.now, 'voteTimeUp');
  else stopTimer(state);
}

function startJudging(state, ctx) {
  stopTimer(state);
  for (const id of ids(state)) if (!state.submitted[id]) state.answers[id] = [];
  openCat(state, ctx, 0);
}

function paid(state, points, id, n, role) {
  addScore(state, id, n);
  points.push({ id, n, role });
}

function scoreCat(state, ctx) {
  stopTimer(state);
  const j = state.judge || { votes: {}, table: [] };
  const players = ids(state);
  const of = players.length - 1;
  const rows = table(state);
  const rejectors = (id) => (room(state) ? players.filter((v) => v !== id && (j.votes[v] || []).includes(id)) : []);
  const struck = new Set();
  for (const r of rows) {
    if (r.void) continue;
    const n = rejectors(r.id).length;
    if (room(state) ? n * 2 > of : j.table.includes(r.id)) struck.add(r.id);
  }
  // A thrown out answer cannot cancel an honest one, so groups form again without it.
  const after = table(state, [...struck]);
  const points = [];
  const drinks = [];
  const out = rows.map((r) => {
    const a = after.find((x) => x.id === r.id);
    const rejects = r.void ? 0 : rejectors(r.id).length;
    const kind = r.void ? 'void' : struck.has(r.id) ? 'struck' : a.group ? 'match' : 'unique';
    const alli = kind === 'unique' && alliterates(r.text, state.letter);
    let n = 0;
    if (kind === 'unique') {
      n = UNIQUE + (alli ? ALLITERATION : 0);
      paid(state, points, r.id, UNIQUE, 'unique');
      if (alli) {
        paid(state, points, r.id, ALLITERATION, 'alliteration');
        drinks.push(giveOut(state, r.id, 2, 'alliteration'));
      }
    }
    if (kind === 'match') drinks.push(sip(state, r.id, 1, 'matched'));
    if (kind === 'struck') {
      drinks.push(sip(state, r.id, 2, 'thrown out'));
      for (const v of rejectors(r.id)) stat(state, v, 'sleuth');
    }
    return { id: r.id, text: r.text, kind, group: kind === 'match' ? a.group : null, rejects, of, points: n, alliteration: alli };
  });
  state.result = { i: state.cat, n: state.cats.length, text: state.cats[state.cat], answers: out, points, drinks: drinks.filter(Boolean) };
  state.judge = null;
  state.phase = 'scored';
  if (room(state)) startTimer(state, rows.length ? SHOW_MS : SHOW_EMPTY_MS, ctx.now, 'showTimeUp');
  else stopTimer(state);
}

function advance(state, ctx) {
  if (state.cat + 1 < state.cats.length) { openCat(state, ctx, state.cat + 1); return; }
  stopTimer(state);
  state.phase = 'standings';
}

function finish(state, ctx) {
  stopTimer(state);
  const board = leaderboard(state, ids(state));
  const drinks = lastPlaceShot(state, board, 'fewest points', ctx.rng).filter(Boolean);
  state.final = { board, drinks };
  state.phase = 'final';
  gameOver(state, board);
}

/* actions */

function readAnswers(payload, n) {
  if (!payload || typeof payload !== 'object') return null;
  if (Array.isArray(payload.answers)) {
    if (payload.answers.length !== n || payload.answers.some((x) => typeof x !== 'string')) return null;
    return payload.answers;
  }
  // The form posts flat fields: a0, a1, ...
  if (!('a0' in payload)) return null;
  return Array.from({ length: n }, (_, i) => (typeof payload[`a${i}`] === 'string' ? payload[`a${i}`] : ''));
}

const allIn = (state) => ids(state).every((id) => state.submitted[id]);
const allReady = (state) => ids(state).every((id) => state.judge.done[id]);

export function act(state, a, ctx) {
  const { type, payload, from, host } = a;
  switch (type) {
    case 'start':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'roll') return fail('The letter is already out.');
      beginWrite(state, ctx);
      return;
    case 'rollTimeUp':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'roll') beginWrite(state, ctx);
      return;
    case 'answers': {
      if (state.phase !== 'write') return fail('Answers are closed.');
      if (!inGame(state, from)) return fail('You are not in this game.');
      if (state.submitted[from]) return fail('Your answers are already in.');
      const list = readAnswers(payload, state.cats.length);
      if (!list) return fail(`Answer all ${state.cats.length} categories, even if some are blank.`);
      state.answers[from] = list.map(clean);
      state.submitted[from] = true;
      if (allIn(state)) startJudging(state, ctx);
      return;
    }
    case 'writeTimeUp':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'write') startJudging(state, ctx);
      return;
    case 'closeWrite':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'write') return fail('Not answering right now.');
      startJudging(state, ctx);
      return;
    case 'reject': {
      if (state.phase !== 'judge') return fail('Nothing is up for a vote.');
      if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string' || typeof payload.on !== 'boolean') return fail('Pick an answer.');
      const { id, on } = payload;
      if (!votable(state).includes(id)) return fail('That answer is not up for a vote.');
      const add = (list) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id));
      if (room(state)) {
        if (!inGame(state, from)) return fail('You are not in this game.');
        if (from === id) return fail('You cannot vote on your own answer.');
        state.judge.votes[from] = add(state.judge.votes[from] || []);
      } else {
        if (!host) return fail('The table decides on the shared screen.');
        state.judge.table = add(state.judge.table);
      }
      return;
    }
    case 'ready':
      if (state.phase !== 'judge') return fail('Nothing is up for a vote.');
      if (!room(state)) return fail('On one phone the table taps Score it.');
      if (!inGame(state, from)) return fail('You are not in this game.');
      state.judge.done[from] = true;
      if (allReady(state)) scoreCat(state, ctx);
      return;
    case 'voteTimeUp':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'judge') scoreCat(state, ctx);
      return;
    case 'closeVote':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'judge') return fail('Nothing is up for a vote.');
      scoreCat(state, ctx);
      return;
    case 'showTimeUp':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'scored') advance(state, ctx);
      return;
    case 'next':
      if (!host) return fail('Only the host can do that.');
      if (state.phase === 'scored') { advance(state, ctx); return; }
      if (state.phase === 'standings') {
        if (state.round >= state.letters.length) { finish(state, ctx); return; }
        deadlyCard(state, ctx.rng);
        startRound(state, ctx);
        return;
      }
      return fail('Nothing to move on from.');
    case 'playAgain':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'final') return fail('The game is still going.');
      for (const id of state.waiting) {
        const p = ctx.players.find((x) => x.id === id);
        if (p && !inGame(state, id) && state.players.length < meta.maxPlayers) state.players.push({ id: p.id, name: p.name, color: p.color });
      }
      state.waiting = [];
      newGame(state, ctx);
      return;
    default:
      return fail('Unknown move.');
  }
}

export const deadline = timerDeadline;

export function addPlayer(state, player) {
  if (!inGame(state, player.id) && !state.waiting.includes(player.id)) state.waiting.push(player.id);
  state.names[player.id] = player.name;
}

export function removePlayer(state, id, ctx) {
  const was = inGame(state, id);
  state.players = state.players.filter((p) => p.id !== id);
  state.waiting = state.waiting.filter((x) => x !== id);
  if (!was || !state.players.length) return;
  delete state.answers[id];
  delete state.submitted[id];
  if (state.phase === 'write') {
    if (allIn(state)) startJudging(state, ctx);
  } else if (state.phase === 'judge') {
    const j = state.judge;
    delete j.votes[id];
    delete j.done[id];
    for (const v of Object.keys(j.votes)) j.votes[v] = j.votes[v].filter((x) => x !== id);
    j.table = j.table.filter((x) => x !== id);
    if (!votable(state).length || allReady(state)) scoreCat(state, ctx);
  }
}

/* views */

function judgeView(state) {
  const j = state.judge;
  return {
    i: state.cat,
    n: state.cats.length,
    text: state.cats[state.cat],
    answers: table(state).map((r) => ({ id: r.id, text: r.text, void: r.void, group: r.group })),
    // Who is done, never what they chose: the votes stay secret until the close.
    voted: ids(state).filter((id) => j.done[id]),
    voters: ids(state).length,
    table: room(state) ? null : j.table,
  };
}

function common(state) {
  return {
    phase: state.phase,
    players: ids(state),
    names: state.names,
    waiting: state.waiting,
    round: state.round,
    rounds: state.letters.length,
    letter: state.letter,
    cats: state.cats,
    timer: state.timer || null,
    scores: leaderboard(state, ids(state)),
    prevScores: state.phase === 'standings' ? state.roundStart : null,
    written: state.phase === 'write' ? ids(state).filter((id) => state.submitted[id]) : [],
    judge: state.phase === 'judge' ? judgeView(state) : null,
    result: state.phase === 'scored' ? state.result : null,
    final: state.final,
    deadlyFinal: isDeadly(state),
    gameKey: state.gameKey || '',
  };
}

export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null };
  const view = { ...base, me: playerId };
  if (state.phase === 'write') view.mine = state.submitted[playerId] ? state.answers[playerId] : null;
  else if (state.phase === 'judge') {
    view.myRejects = state.judge.votes[playerId] || [];
    view.iReady = !!state.judge.done[playerId];
  }
  return view;
}

export function tvView(state) {
  return common(state);
}

export function hostActions(state) {
  switch (state.phase) {
    case 'roll':
      return room(state) ? [] : [{ type: 'start', label: 'Start answering', tone: 'primary' }];
    case 'write':
      return room(state) ? [{ type: 'closeWrite', label: 'Time up now', tone: 'secondary', confirm: 'Close answers now? Anyone still typing loses what they have not sent.' }] : [];
    case 'judge':
      return [{ type: 'closeVote', label: 'Score it', tone: room(state) ? 'secondary' : 'primary' }];
    case 'scored':
      return [{ type: 'next', label: state.cat + 1 < state.cats.length ? 'Next category' : 'Round scores', tone: 'primary' }];
    case 'standings':
      return [{ type: 'next', label: state.round >= state.letters.length ? 'Final scores' : 'Next letter', tone: 'primary' }];
    case 'final':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

// One phone: each player answers in private, the table judges together.
export function passTurn(state) {
  if (state.phase === 'write') return ids(state).find((id) => !state.submitted[id]) || null;
  return null;
}

/* the bot */

const BITS = ['ear', 'ark', 'ug', 'ox', 'oat', 'ig'];

export function bot(state, playerId, ctx) {
  if (playerId === null) {
    if (state.phase === 'judge' && !room(state) && ctx.rng() < 0.5) {
      const from = votable(state);
      if (from.length) return { type: 'reject', payload: { id: pick(from, ctx.rng), on: ctx.rng() < 0.7 } };
    }
    const acts = hostActions(state);
    return acts.length ? { type: pick(acts, ctx.rng).type, payload: null } : null;
  }
  if (!inGame(state, playerId)) return null;
  if (state.phase === 'write' && !state.submitted[playerId]) {
    const L = state.letter;
    const answers = state.cats.map(() => {
      const r = ctx.rng();
      if (r < 0.1) return '';
      if (r < 0.15) return '7 wrong';
      return r < 0.3 ? `${L}ig ${L}ird` : `${L}${pick(BITS, ctx.rng)}`;
    });
    return { type: 'answers', payload: { answers } };
  }
  if (state.phase === 'judge' && room(state) && !state.judge.done[playerId]) {
    const others = votable(state).filter((id) => id !== playerId);
    if (others.length && ctx.rng() < 0.3) return { type: 'reject', payload: { id: pick(others, ctx.rng), on: true } };
    return { type: 'ready', payload: null };
  }
  return null;
}
