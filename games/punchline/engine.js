// Punchline: head-to-head joke answers with a room vote. Every player writes
// an answer to two prompts, each shared with one rival. The TV shows a prompt
// with its two anonymous answers, everyone not in the duel votes, then the
// authors and the split are revealed. A final round gives everyone the same
// prompt and the room spreads its votes across every answer.
// Phases: write -> vote -> reveal -> (next duel) vote ... -> standings ->
// (next round) write ... -> final write -> vote -> reveal -> over.
import {
  shuffle, pick, fail, addScore, leaderboard,
  sip, shot, giveOut, social, isDrinking, isDeadly, deadlyReady, deadlyCard, lastPlaceShot, stat, gameOver,
  startTimer, stopTimer, timerDeadline,
} from '../_kit/kit.js';
import { screen, HARD_BLOCKED } from './filter.js';

export { HARD_BLOCKED };

export const meta = {
  id: 'punchline',
  name: 'Punchline',
  emoji: '🎤',
  tagline: 'Two answers, one prompt, the room decides who is funnier.',
  blurb: 'A joke-writing party game: everyone answers two prompts, each shared with a rival, then the room votes duel by duel. A final round lets everyone spread their votes.',
  minPlayers: 3,
  maxPlayers: 8,
  order: 170,
  accent: '#3bc9db',
  pitch: 'Write the funnier answer, win the room vote',
  minutes: [15, 25],
  vibes: ['silly'],
  modes: ['pass', 'room'],
  howto: [
    'Answer two prompts, each one shared with a rival',
    'Everyone else votes for the funnier answer, then authors are revealed',
    'Win every vote for a clean sweep bonus. The final round is open to all',
  ],
  variants: {
    standard: 'Every vote scores, rounds pay more as the game goes on, and a clean sweep earns a bonus.',
    drinking: 'The loser of a duel sips 1. A clean sweep costs them 2 and lets the winner hand out 2. A blank answer costs 2.',
    deadly: 'A clean sweep sends the loser a shot, when no other Deadly moment has just fired. Last place at the end takes a shot.',
  },
  options: [
    { key: 'rounds', label: 'Duel rounds', type: 'stepper', min: 1, max: 3, step: 1, default: 2 },
    { key: 'writeSeconds', label: 'Write time', type: 'stepper', min: 45, max: 120, step: 15, default: 75, suffix: 's' },
    { key: 'filter', label: 'Profanity filter', type: 'toggle', default: false },
  ],
};

// Curated packs (games/punchline/packs/): prompts flagged "spicy": true are the
// adult ones, dropped when the profanity filter is on.
export const curated = { itemLabel: 'prompt', minItems: 30 };

// A host's own deck: one prompt per item.
export const pack = {
  label: 'Punchline prompts',
  itemLabel: 'prompt',
  fields: [{ key: 'prompt', label: 'Prompt', type: 'textarea', maxLength: 90 }],
  minItems: 12,
  maxItems: 150,
  aiHint: 'Punchline is a joke-writing party game. Each item is one short open prompt that players answer with a funny line, like "The worst name for a pub" or "What the sat nav says right before you crash". One sentence, under 90 characters, no blanks, nothing that needs an answer key, and keep it to jokes a group of friends would share.',
  apply(content, items) {
    return { prompts: items.map((it, i) => ({ id: `c${i + 1}`, text: it.prompt })), standIns: content.standIns };
  },
};

const VOTE = 100; // points per vote, times the round
const SWEEP = 250; // clean sweep bonus, times the round
const FINAL_MUL = 2; // the final round's votes count double on top of its round
const SWEEP_MIN = 2; // fewer voters than this cannot sweep
const MAX_PICKS = 3;
const ANSWER_MAX = 80;
const VOTE_MS = 25_000;
const FINAL_VOTE_MS = 45_000;
const REVEAL_MS = 8_000;
const SWEEP_REVEAL_MS = 10_000;
const STANDINGS_MS = 12_000;
const FALLBACK_STAND_INS = ['No comment.'];

const ids = (state) => state.players.map((p) => p.id);
const inGame = (state, id) => state.players.some((p) => p.id === id);
const room = (state) => state.mode === 'room';
const isFinalRound = (state) => state.round > state.options.rounds;
const current = (state) => state.matches[state.cur] || null;

// Timers only run in a room: on one phone the group takes as long as it likes.
function clock(state, ctx, ms, onEnd) {
  if (room(state)) startTimer(state, ms, ctx.now, onEnd);
  else stopTimer(state);
}

// Lowercase, strip accents and punctuation, so "Pickled onions!" and
// "pickled   ONIONS" count as the same answer.
function norm(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function drawPrompts(state, ctx, n) {
  const filtered = ctx.content.prompts.filter((p) => !(state.options.filter && p.spicy));
  const all = filtered.length ? filtered : ctx.content.prompts;
  let pool = all.filter((p) => !state.used.includes(p.id));
  const out = [];
  while (out.length < n) {
    if (!pool.length) pool = all.filter((p) => !out.some((o) => o.id === p.id));
    if (!pool.length) pool = all.slice();
    const p = pick(pool, ctx.rng);
    out.push(p);
    pool = pool.filter((x) => x.id !== p.id);
  }
  state.used = [...state.used.slice(-120), ...out.map((p) => p.id)];
  return out.map((p) => ({ id: p.id, text: p.text }));
}

function startRound(state, ctx) {
  for (const id of state.waiting) if (!inGame(state, id)) {
    const p = ctx.players.find((x) => x.id === id);
    if (p) state.players.push({ id: p.id, name: p.name, color: p.color });
  }
  state.waiting = [];
  state.roundStart = { ...state.scores };
  const players = ids(state);
  const n = players.length;
  if (isFinalRound(state) || n < 2) {
    state.matches = [{ id: 'm0', kind: 'all', authors: players, prompt: drawPrompts(state, ctx, 1)[0], answers: {} }];
  } else {
    // A ring: prompt i goes to players i and i + 1, so everyone has two
    // prompts and a different rival for each.
    const order = shuffle(players, ctx.rng);
    const prompts = drawPrompts(state, ctx, n);
    state.matches = order.map((a, i) => ({ id: `m${i}`, kind: 'duel', authors: [a, order[(i + 1) % n]], prompt: prompts[i], answers: {} }));
  }
  state.cur = -1;
  state.voteOptions = null;
  state.votes = {};
  state.picks = {};
  state.tally = {};
  state.result = null;
  state.phase = 'write';
  clock(state, ctx, state.options.writeSeconds * 1000, 'writeTimeUp');
}

export function init(ctx) {
  const state = {
    phase: 'write',
    round: 1,
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    waiting: [],
    used: [],
    scores: {},
    roundStart: {},
    matches: [],
    cur: -1,
    voteOptions: null,
    votes: {},
    picks: {},
    tally: {},
    result: null,
    ending: null,
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
    // Unique per game, for the client's once-only effects (confetti).
    gameKey: String(ctx.now),
  };
  startRound(state, ctx);
  return state;
}

/* writing */

const liveMatches = (state) => state.matches.filter((m) => !m.skipped);
const unanswered = (state, id) => liveMatches(state).filter((m) => m.authors.includes(id) && m.answers[id] === undefined);
const pendingWriters = (state) => ids(state).filter((id) => unanswered(state, id).length > 0);

// A blank answer gets a stand-in line so the duel can still be played.
function fillStandIns(state, ctx) {
  const lines = shuffle(ctx.content.standIns && ctx.content.standIns.length ? ctx.content.standIns : FALLBACK_STAND_INS, ctx.rng);
  let k = 0;
  for (const m of liveMatches(state)) {
    for (const a of m.authors) if (m.answers[a] === undefined) m.answers[a] = { text: lines[k++ % lines.length], standIn: true };
  }
}

function openVote(state, ctx) {
  stopTimer(state);
  fillStandIns(state, ctx);
  state.cur = -1;
  nextDuel(state, ctx);
}

function nextDuel(state, ctx) {
  for (;;) {
    state.cur += 1;
    if (state.cur >= state.matches.length) { endRound(state, ctx); return; }
    const m = state.matches[state.cur];
    if (m.skipped) continue;
    if (!m.authors.some((a) => m.answers[a] && !m.answers[a].standIn)) { m.skipped = true; continue; }
    break;
  }
  const m = current(state);
  const options = m.authors.map((a) => ({ authorId: a, text: m.answers[a].text, standIn: !!m.answers[a].standIn }));
  state.voteOptions = shuffle(options, ctx.rng).map((o, i) => ({ id: `o${i}`, ...o }));
  state.votes = {};
  state.picks = {};
  state.tally = {};
  state.result = null;
  state.phase = 'vote';
  clock(state, ctx, m.kind === 'all' ? FINAL_VOTE_MS : VOTE_MS, 'voteTimeUp');
  if (voters(state).length === 0) resolve(state, ctx);
}

/* voting */

function voters(state) {
  const m = current(state);
  if (!m) return [];
  return m.kind === 'all' ? ids(state) : ids(state).filter((id) => !m.authors.includes(id));
}

function maxPicks(state) {
  const m = current(state);
  return m && m.kind === 'all' ? Math.max(1, Math.min(MAX_PICKS, state.voteOptions.length - 1)) : 1;
}

function tallyCap(state) {
  return voters(state).length * maxPicks(state);
}

function countsOf(state) {
  const counts = Object.fromEntries(state.voteOptions.map((o) => [o.id, 0]));
  if (room(state)) {
    for (const picks of Object.values(state.votes)) for (const o of picks) if (o in counts) counts[o] += 1;
  } else {
    for (const [o, n] of Object.entries(state.tally)) if (o in counts) counts[o] = n;
  }
  return counts;
}

const allVoted = (state) => voters(state).every((id) => state.votes[id] !== undefined);

function resolve(state, ctx) {
  stopTimer(state);
  const m = current(state);
  const final = m.kind === 'all';
  const counts = countsOf(state);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const options = state.voteOptions.map((o) => ({
    id: o.id,
    text: o.text,
    authorId: o.authorId,
    standIn: o.standIn,
    votes: counts[o.id],
    voterIds: room(state) ? Object.entries(state.votes).filter(([, picks]) => picks.includes(o.id)).map(([v]) => v) : [],
  }));
  const top = Math.max(0, ...options.map((o) => o.votes));
  const winners = top > 0 ? options.filter((o) => o.votes === top && !o.standIn).map((o) => o.authorId) : [];
  const mult = state.round;
  const unit = VOTE * mult * (final ? FINAL_MUL : 1);
  const sweep = !final && total >= SWEEP_MIN ? options.find((o) => o.votes === total && !o.standIn) : null;
  const points = {};
  for (const o of options) {
    if (o.standIn || !o.votes) continue;
    points[o.authorId] = o.votes * unit + (sweep && sweep.id === o.id ? SWEEP * mult : 0);
  }
  for (const [id, n] of Object.entries(points)) addScore(state, id, n);

  const drinks = [];
  for (const o of options) if (o.standIn) drinks.push(sip(state, o.authorId, 2, 'left it blank'));
  if (final) {
    for (const id of winners) drinks.push(giveOut(state, id, 2, 'funniest answer'));
  } else if (sweep) {
    const loser = options.find((o) => o.id !== sweep.id);
    if (loser && !loser.standIn) {
      drinks.push(isDeadly(state) && deadlyReady(state) ? shot(state, loser.authorId, 'swept') : sip(state, loser.authorId, 2, 'swept'));
    }
    drinks.push(giveOut(state, sweep.authorId, 2, 'clean sweep'));
  } else if (total > 0 && winners.length === 1) {
    const loser = options.find((o) => o.authorId !== winners[0] && !o.standIn);
    if (loser) drinks.push(sip(state, loser.authorId, 1, 'lost the duel'));
  }

  // The votes are public from here, so the award stats are safe to record.
  if (!final && room(state) && total >= SWEEP_MIN) {
    for (const o of options) {
      const other = options.find((x) => x.id !== o.id);
      if (o.votes > other.votes) for (const v of o.voterIds) stat(state, v, 'crowd');
      else if (o.votes === 1 && other.votes >= 2) for (const v of o.voterIds) stat(state, v, 'rebel');
    }
  }

  state.result = {
    kind: m.kind,
    prompt: m.prompt.text,
    options,
    winners,
    sweepBy: sweep ? sweep.authorId : null,
    points,
    drinks: drinks.filter(Boolean),
    matchNo: state.cur + 1,
    last: !state.matches.slice(state.cur + 1).some((x) => !x.skipped),
  };
  state.phase = 'reveal';
  clock(state, ctx, sweep ? SWEEP_REVEAL_MS : REVEAL_MS, 'advance');
}

/* between rounds and the end */

function endRound(state, ctx) {
  if (isFinalRound(state)) { finish(state, ctx); return; }
  state.voteOptions = null;
  state.phase = 'standings';
  clock(state, ctx, STANDINGS_MS, 'advance');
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
  stopTimer(state);
  const board = leaderboard(state, ids(state));
  state.ending = { board, drinks: finishDrinks(state, ctx, board) };
  state.voteOptions = null;
  state.phase = 'over';
  gameOver(state, board);
}

/* actions */

export function act(state, a, ctx) {
  const { type, payload, from, host, system } = a;
  switch (type) {
    case 'write': {
      if (state.phase !== 'write') return fail('Writing is closed for this round.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      if (!payload || typeof payload.text !== 'string' || typeof payload.match !== 'string') return fail('Write something first.');
      const m = liveMatches(state).find((x) => x.id === payload.match);
      if (!m || !m.authors.includes(from)) return fail('That prompt is not yours.');
      const text = payload.text.trim().replace(/\s+/g, ' ').slice(0, ANSWER_MAX);
      if (!text) return fail('Write something first.');
      const mine = m.answers[from];
      if (mine) return mine.text === text ? undefined : fail('That answer is locked in.');
      const hit = screen(text);
      if (hit === 'hard') return fail('That one is not going on the TV. Write something else.');
      if (hit === 'soft' && state.options.filter) return fail('The profanity filter is on. Keep it clean.');
      if (m.authors.some((id) => id !== from && m.answers[id] && norm(m.answers[id].text) === norm(text))) return fail('Your rival wrote that too. Try another.');
      m.answers[from] = { text };
      if (pendingWriters(state).length === 0) openVote(state, ctx);
      return;
    }
    case 'writeTimeUp':
      if (!system) return fail('Only the clock can do that.');
      if (state.phase === 'write') openVote(state, ctx);
      return;
    case 'forceVote':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'write') return fail('Not writing right now.');
      openVote(state, ctx);
      return;
    case 'vote': {
      if (state.phase !== 'vote') return fail('Voting is not open.');
      if (!room(state)) return fail('On one phone the group votes together on the shared screen.');
      if (current(state).kind === 'all') return fail('Pick your favourites, then lock them in.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      if (!voters(state).includes(from)) return fail('Your answer is in this duel. Sit this one out.');
      if (typeof payload !== 'string' || !state.voteOptions.some((o) => o.id === payload)) return fail('Pick one of the two answers.');
      if (state.votes[from]) return state.votes[from][0] === payload ? undefined : fail('Your vote is already in.');
      state.votes[from] = [payload];
      if (allVoted(state)) resolve(state, ctx);
      return;
    }
    case 'pick': {
      if (state.phase !== 'vote' || current(state).kind !== 'all') return fail('Nothing to pick right now.');
      if (!room(state)) return fail('On one phone the group votes together on the shared screen.');
      if (!voters(state).includes(from)) return fail('You are not voting.');
      if (state.votes[from]) return fail('Your votes are locked in.');
      const opt = state.voteOptions.find((o) => o.id === payload);
      if (!opt) return fail('Pick one of the answers.');
      if (opt.authorId === from) return fail('Your own answer is off limits.');
      const picks = state.picks[from] || [];
      if (picks.includes(opt.id)) state.picks[from] = picks.filter((x) => x !== opt.id);
      else if (picks.length >= maxPicks(state)) return fail(`That is ${maxPicks(state)} picks. Tap one to drop it first.`);
      else state.picks[from] = [...picks, opt.id];
      return;
    }
    case 'lock': {
      if (state.phase !== 'vote' || current(state).kind !== 'all') return fail('Nothing to lock in right now.');
      if (!room(state)) return fail('On one phone the group votes together on the shared screen.');
      if (!voters(state).includes(from)) return fail('You are not voting.');
      if (state.votes[from]) return undefined;
      if (!(state.picks[from] || []).length) return fail('Pick at least one answer first.');
      state.votes[from] = state.picks[from].slice();
      if (allVoted(state)) resolve(state, ctx);
      return;
    }
    case 'voteTimeUp':
      if (!system) return fail('Only the clock can do that.');
      if (state.phase === 'vote') resolve(state, ctx);
      return;
    case 'closeVote':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'vote') return fail('Voting is not open.');
      resolve(state, ctx);
      return;
    case 'tally':
    case 'untally': {
      // One phone: the group votes out loud and the host taps each vote in.
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'vote') return fail('Voting is not open.');
      if (room(state)) return fail('In a room, everyone votes on their own phone.');
      if (!state.voteOptions.some((o) => o.id === payload)) return fail('Pick one of the answers.');
      const have = state.tally[payload] || 0;
      if (type === 'untally') { if (have > 0) state.tally[payload] = have - 1; return; }
      if (Object.values(state.tally).reduce((x, y) => x + y, 0) >= tallyCap(state)) return fail('That is every vote in.');
      state.tally[payload] = have + 1;
      return;
    }
    case 'reveal':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'vote') return fail('Voting is not open.');
      resolve(state, ctx);
      return;
    case 'advance':
      if (!host && !system) return fail('Only the host can do that.');
      if (state.phase === 'reveal') { nextDuel(state, ctx); return; }
      if (state.phase === 'standings') {
        state.round += 1;
        deadlyCard(state, ctx.rng);
        startRound(state, ctx);
        return;
      }
      if (system) return;
      return fail('Nothing to skip right now.');
    case 'playAgain':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'over') return fail('The game is still going.');
      state.round = 1;
      state.scores = {};
      state.ending = null;
      state.gameKey = String(ctx.now);
      startRound(state, ctx);
      return;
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
  delete state.votes[id];
  delete state.picks[id];
  if (state.phase === 'over' || !state.players.length) return;
  const wasHere = current(state);
  const lostDuel = wasHere && wasHere.authors.includes(id);
  for (const m of state.matches) {
    if (!m.authors.includes(id)) continue;
    m.authors = m.authors.filter((a) => a !== id);
    delete m.answers[id];
    if (m.kind === 'duel' ? m.authors.length < 2 : m.authors.length < 1) m.skipped = true;
  }
  if (state.phase === 'write') {
    if (pendingWriters(state).length === 0) openVote(state, ctx);
  } else if (state.phase === 'vote') {
    if (lostDuel && wasHere.skipped) nextDuel(state, ctx);
    else if (voters(state).length === 0 || (room(state) && allVoted(state))) resolve(state, ctx);
  }
}

/* views */

function publicOptions(state, forId = null) {
  if (!state.voteOptions) return null;
  return state.voteOptions.map((o) => (forId && o.authorId === forId ? { id: o.id, text: o.text, mine: true } : { id: o.id, text: o.text }));
}

function common(state) {
  const m = current(state);
  const view = {
    phase: state.phase,
    round: state.round,
    roundsTotal: state.options.rounds,
    lastRound: isFinalRound(state),
    players: ids(state),
    waiting: state.waiting,
    timer: state.timer || null,
    scores: leaderboard(state, ids(state)),
    roundStart: state.roundStart,
    gameKey: state.gameKey || '',
    filter: !!state.options.filter,
    ending: state.ending || null,
    pending: state.phase === 'write' ? pendingWriters(state) : [],
    matchNo: Math.max(0, state.cur + 1),
    matchCount: state.matches.length,
  };
  if (state.phase === 'vote' && m) {
    view.prompt = m.prompt.text;
    view.kind = m.kind;
    view.options = publicOptions(state);
    view.voters = voters(state);
    view.maxPicks = maxPicks(state);
    view.voted = room(state) ? voters(state).filter((id) => state.votes[id] !== undefined) : [];
    if (!room(state)) {
      view.tally = { ...state.tally };
      view.tallyTotal = Object.values(state.tally).reduce((a, b) => a + b, 0);
      view.tallyCap = tallyCap(state);
    }
  }
  if (state.phase === 'reveal') view.result = state.result;
  return view;
}

export function playerView(state, playerId) {
  const view = common(state);
  if (!inGame(state, playerId)) return { ...view, me: null, mine: [] };
  view.me = playerId;
  if (state.phase === 'write') {
    view.mine = liveMatches(state).filter((m) => m.authors.includes(playerId)).map((m) => ({
      id: m.id,
      prompt: m.prompt.text,
      answer: m.answers[playerId] ? m.answers[playerId].text : null,
    }));
  }
  if (state.phase === 'vote') {
    view.options = publicOptions(state, playerId);
    view.canVote = view.voters.includes(playerId);
    view.myVote = state.votes[playerId] && view.kind === 'duel' ? state.votes[playerId][0] : null;
    view.myPicks = state.picks[playerId] || [];
    view.locked = state.votes[playerId] !== undefined;
  }
  return view;
}

export function tvView(state) {
  return common(state);
}

export function hostActions(state) {
  switch (state.phase) {
    case 'write':
      return room(state) ? [{ type: 'forceVote', label: 'Start voting now', tone: 'secondary', confirm: 'Move on? Anyone who has not answered gets a stand-in.' }] : [];
    case 'vote':
      return room(state)
        ? [{ type: 'closeVote', label: 'Reveal now', tone: 'secondary', confirm: 'Count the votes so far?' }]
        : [{ type: 'reveal', label: 'Reveal', tone: 'primary' }];
    case 'reveal':
      return [{ type: 'advance', label: state.result && !state.result.last ? 'Next duel' : isFinalRound(state) ? 'See the winner' : 'Standings', tone: 'primary' }];
    case 'standings':
      return [{ type: 'advance', label: state.round >= state.options.rounds ? 'Final round' : 'Next round', tone: 'primary' }];
    case 'over':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

// One phone: answers are written privately, one player at a time. The votes
// are taken out loud on the shared screen.
export function passTurn(state) {
  return state.phase === 'write' ? pendingWriters(state)[0] || null : null;
}

export function bot(state, playerId, ctx) {
  if (playerId === null) {
    if (state.phase === 'vote' && !room(state)) {
      const total = Object.values(state.tally).reduce((a, b) => a + b, 0);
      if (total < voters(state).length && total < tallyCap(state)) return { type: 'tally', payload: pick(state.voteOptions, ctx.rng).id };
      return { type: 'reveal', payload: null };
    }
    const acts = hostActions(state);
    return acts.length ? { type: pick(acts, ctx.rng).type, payload: null } : null;
  }
  if (!inGame(state, playerId)) return null;
  if (state.phase === 'write') {
    const left = unanswered(state, playerId);
    return left.length ? { type: 'write', payload: { match: left[0].id, text: `Bot answer ${Math.floor(ctx.rng() * 1e6)}` } } : null;
  }
  if (state.phase === 'vote' && room(state) && voters(state).includes(playerId) && state.votes[playerId] === undefined) {
    const m = current(state);
    if (m.kind === 'duel') return { type: 'vote', payload: pick(state.voteOptions, ctx.rng).id };
    const picks = state.picks[playerId] || [];
    const left = state.voteOptions.filter((o) => o.authorId !== playerId && !picks.includes(o.id));
    if (picks.length >= maxPicks(state) || !left.length || (picks.length && ctx.rng() < 0.4)) return picks.length ? { type: 'lock', payload: null } : null;
    return { type: 'pick', payload: pick(left, ctx.rng).id };
  }
  return null;
}
