// Reflex: reaction duels. Two players face off on their own phones while the
// TV is the arena. Each phone times its own reaction from the moment it drew
// the signal and reports the number, so network lag never decides a duel; the
// engine's job is to refuse numbers that cannot be true.
// Phases: back -> ready -> (wait | decoy)* -> go -> result -> (next) ...
//
// Secrecy: the delay, the cue list, the signal time and the odd cell live in
// state only. A phone is told the phase, and the grid only at the signal.
// `state.due` is the private deadline; the public timer exists only while
// backing or the result is up, so a timer can never give the delay away.
import {
  shuffle, pick, clamp, fail, addScore, leaderboard,
  startTimer, stopTimer, timerDeadline,
  sip, shot, isDeadly, isDrinking, deadlyCard, stat, gameOver,
} from '../_kit/kit.js';

export const meta = {
  id: 'reflex',
  name: 'Reflex',
  emoji: '⚡',
  tagline: 'Two thumbs, one signal. Fastest reaction wins the duel, and the room backs its favourite.',
  blurb: 'Reaction duels on the phones with the TV as the arena: tap on the signal, find the odd one out, ignore the decoy, hit the count, hold to the beat. Play a bracket or king of the hill, and back a side before every duel.',
  minPlayers: 2,
  maxPlayers: 12,
  order: 180,
  accent: '#ffd43b',
  pitch: 'Reaction duels. Early taps are fouls, losers drink',
  minutes: [10, 20],
  vibes: ['silly'],
  modes: ['pass', 'room'],
  remote: false,  // duels decided by milliseconds, which a link would decide instead
  audience: true,
  howto: [
    'Two players face off. Wait for the signal, then tap',
    'Tap too early and it is a foul. Fastest honest tap wins',
    'Everyone else backs a side before the duel',
  ],
  variants: {
    standard: 'A duel win is 2 points. Backing the winner is 1.',
    drinking: 'The loser sips 2, a fouler 3. Backers of the loser sip 1.',
    deadly: 'Lose the final, or a king on a 3-win streak, and take a shot.',
  },
  options: [
    { key: 'format', label: 'Format', type: 'choice', default: 'bracket',
      choices: [{ value: 'bracket', label: 'Bracket' }, { value: 'hill', label: 'King of the hill' }] },
    { key: 'bestOf', label: 'Best of (bracket)', type: 'stepper', min: 1, max: 5, step: 2, default: 1 },
    { key: 'duels', label: 'Duels (hill)', type: 'stepper', min: 4, max: 30, step: 2, default: 10 },
    { key: 'types', label: 'Duels', type: 'multi', default: ['tap', 'odd', 'decoy', 'count', 'hold'],
      choices: [
        { value: 'tap', label: 'Tap' },
        { value: 'odd', label: 'Odd one out' },
        { value: 'decoy', label: 'Decoy' },
        { value: 'count', label: 'Count' },
        { value: 'hold', label: 'Hold' },
      ] },
  ],
};

// Pack content is the commentator's voice: a line for each way a duel can end.
export const curated = { itemLabel: 'line', required: ['win', 'photo', 'foul', 'slow', 'crown'] };

const TYPES = ['tap', 'odd', 'decoy', 'count', 'hold'];
const QUICK = ['tap', 'odd', 'decoy']; // the first good time closes the window
const MIN_MS = 100; // nobody reacts faster than this to a signal they could not predict
const ODD_MIN_MS = 250; // finding the odd cell takes longer than seeing a colour change
const TOL = 100; // slack on the elapsed-time check: timer granularity, not trust
const MAX_MS = 20_000;
const GRACE = 800; // how long a slower report may still arrive after the first good time
const BACK_MS = 15_000;
const READY_MS = 4_200;
const RESULT_MS = 10_000;
const DECOY_MS = 900;
const CELLS = 12;
const COUNT_STEP = 400;
const MAX_REDOS = 2;
const POINTS = 2;
const BACKER_POINTS = 1;
const CROWN_POINTS = 1;
const CHAMPION_POINTS = 3;
const KING_SHOT_STREAK = 3;
const ODD_PAIRS = [['O', 'Q'], ['E', 'F'], ['M', 'N'], ['B', '8'], ['S', '5'], ['C', 'G'], ['P', 'R'], ['I', 'T'], ['U', 'V'], ['W', 'M']];

const ids = (s) => s.players.map((p) => p.id);
const alive = (s, id) => s.order.includes(id);
const inGame = (s, id) => s.players.some((p) => p.id === id);
const sideOf = (m, id) => (id === m.a ? 0 : 1);

// Private deadlines and the public timer never run together.
function setDue(state, at, type) {
  state.timer = null;
  state.due = { at, type };
}
function setTimer(state, ms, now, type) {
  state.due = null;
  startTimer(state, ms, now, type);
}
function clearClock(state) {
  state.due = null;
  stopTimer(state);
}

function limitFor(d) {
  if (d.type === 'odd') return 7000;
  if (d.type === 'count' || d.type === 'hold') return d.target.ms + (d.type === 'count' ? 2500 : 3500);
  return 3000;
}

function pickType(state, ctx) {
  const on = TYPES.filter((t) => state.types.includes(t));
  const pool = on.length > 1 ? on.filter((t) => t !== state.lastType) : on;
  const type = pick(pool.length ? pool : TYPES, ctx.rng);
  state.lastType = type;
  return type;
}

function oddGrid(rng) {
  const [base, odd] = shuffle(pick(ODD_PAIRS, rng), rng);
  const at = Math.floor(rng() * CELLS);
  return { cells: Array.from({ length: CELLS }, (_, i) => (i === at ? odd : base)), at };
}

function planDuel(type, rng) {
  const span = (lo, n) => lo + Math.floor(rng() * n);
  if (type === 'tap') return { cues: [{ k: 'wait', ms: span(1500, 3500) }] };
  if (type === 'odd') {
    const g = oddGrid(rng);
    return { cues: [{ k: 'wait', ms: span(1200, 2300) }], cells: g.cells, oddAt: g.at };
  }
  if (type === 'decoy') {
    const cues = [];
    for (let i = 1 + Math.floor(rng() * 3); i > 0; i--) cues.push({ k: 'wait', ms: span(800, 1400) }, { k: 'decoy', ms: DECOY_MS });
    cues.push({ k: 'wait', ms: span(1000, 2500) });
    return { cues };
  }
  if (type === 'count') {
    const n = span(5, 6);
    return { cues: [], target: { n, ms: (n - 1) * COUNT_STEP, step: COUNT_STEP } };
  }
  return { cues: [], target: { ms: 2000 + 500 * Math.floor(rng() * 13) } };
}

function backersFor(state) {
  if (state.mode !== 'room' || !state.duel) return [];
  const d = state.duel;
  const crowd = [...ids(state), ...(state.audience || [])];
  return crowd.filter((id) => id !== d.a && id !== d.b);
}

function beginReady(state, ctx) {
  state.phase = 'ready';
  setDue(state, ctx.now + READY_MS, 'cue');
}

function startDuel(state, ctx) {
  const m = state.match;
  const type = pickType(state, ctx);
  state.duelNo += 1;
  state.duel = { no: state.duelNo, type, a: m.a, b: m.b, rep: {}, goAt: null, ci: -1, cues: [], oddAt: null, cells: null, target: null, ...planDuel(type, ctx.rng) };
  state.backs = {};
  state.result = null;
  if (backersFor(state).length) {
    state.phase = 'back';
    setTimer(state, BACK_MS, ctx.now, 'start');
  } else {
    beginReady(state, ctx);
  }
}

function roundNeed(state, final) {
  const need = Math.ceil(state.options.bestOf / 2);
  return final ? Math.max(need, 2) : need;
}

function buildRound(state, entrants) {
  const list = entrants.slice();
  const byes = [];
  if (list.length % 2) {
    let i = list.length - 1;
    while (i > 0 && state.hadBye.includes(list[i])) i--;
    byes.push(...list.splice(i, 1));
    state.hadBye.push(byes[0]);
  }
  const pairs = [];
  for (let i = 0; i < list.length; i += 2) pairs.push([list[i], list[i + 1]]);
  state.br.rounds.push({ pairs, byes, results: [] });
  state.br.idx = 0;
}

function crownChampion(state, champion, runnerUp) {
  state.champion = champion;
  if (champion) addScore(state, champion, CHAMPION_POINTS);
  const rest = leaderboard(state, ids(state)).filter((r) => r.id !== champion && r.id !== runnerUp);
  const top = [champion, runnerUp].filter(Boolean).map((id) => ({ id, score: state.scores[id] || 0 }));
  gameOver(state, [...top, ...rest]);
  clearClock(state);
}

// Pick the next match from the bracket or the hill, skipping anyone who left.
// Returns false when the set has ended.
function beginMatch(state, ctx) {
  if (state.options.format === 'hill') {
    state.queue = state.queue.filter((id) => alive(state, id) && id !== state.king);
    if (!alive(state, state.king)) { state.king = state.queue.shift() || null; state.streak = 0; }
    if (!state.king || !state.queue.length) return endVoid(state);
    state.match = { a: state.king, b: state.queue.shift(), wins: [0, 0], need: 1, final: false, redos: 0, over: null };
    startDuel(state, ctx);
    return true;
  }
  for (;;) {
    const round = state.br.rounds[state.br.rounds.length - 1];
    if (state.br.idx < round.pairs.length) {
      const [a, b] = round.pairs[state.br.idx];
      if (alive(state, a) && alive(state, b)) {
        const final = round.pairs.length === 1 && !round.byes.length;
        state.match = { a, b, wins: [0, 0], need: roundNeed(state, final), final, redos: 0, over: null };
        startDuel(state, ctx);
        return true;
      }
      round.results[state.br.idx] = alive(state, a) ? a : alive(state, b) ? b : null;
      state.br.idx += 1;
      continue;
    }
    const entrants = [...round.results.filter(Boolean), ...round.byes].filter((id) => alive(state, id));
    if (entrants.length < 2) {
      if (!entrants.length) return endVoid(state);
      state.result = state.result || voidResult();
      state.phase = 'result';
      crownChampion(state, entrants[0], null);
      return false;
    }
    buildRound(state, shuffle(entrants, ctx.rng));
  }
}

function voidResult() {
  return { kind: 'void', winner: null, loser: null, rows: [], drinks: [], backers: {}, matchDone: true, champion: null, crowned: null, line: null };
}

function endVoid(state) {
  state.duel = state.duel || null;
  state.result = voidResult();
  state.phase = 'result';
  gameOver(state, leaderboard(state, ids(state)));
  clearClock(state);
  return false;
}

function startFormat(state, ctx) {
  state.scores = {};
  state.hadBye = [];
  state.br = null;
  state.king = null;
  state.queue = [];
  state.streak = 0;
  state.played = 0;
  state.champion = null;
  state.order = ids(state);
  const seed = shuffle(state.order, ctx.rng);
  if (state.options.format === 'hill') {
    state.king = seed[0];
    state.queue = seed.slice(1);
  } else {
    state.br = { rounds: [], idx: 0 };
    buildRound(state, seed);
  }
  beginMatch(state, ctx);
}

export function init(ctx) {
  const players = ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color }));
  const state = {
    phase: 'ready',
    players,
    order: [],
    scores: {},
    prevScores: {},
    types: ctx.options.types.slice(),
    lastType: null,
    duelNo: 0,
    hadBye: [],
    br: null,
    king: null,
    queue: [],
    streak: 0,
    played: 0,
    champion: null,
    match: null,
    duel: null,
    backs: {},
    result: null,
    due: null,
    timer: null,
    // The platform sets this after init too; the first duel needs it now to see the crowd.
    audience: ctx.audience ? ctx.audience.map((p) => p.id) : null,
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  startFormat(state, ctx);
  return state;
}

function lineFor(state, key, ctx) {
  const pool = ctx && ctx.content && ctx.content[key];
  return Array.isArray(pool) && pool.length ? pick(pool, ctx.rng) : null;
}

const rank = (r) => (r.status === 'ok' ? 2 : r.status === 'dnf' ? 1 : 0);

function rowsOf(d) {
  return [d.a, d.b].map((id) => {
    const r = d.rep[id];
    return { id, status: r.status, ms: r.ms ?? null, score: r.score ?? null, why: r.why || null };
  });
}

// A match is over: update the bracket or the hill, and end the set when it is
// the final or the hill's last duel. Returns true when the set has ended.
function finishMatch(state, winner, loser, ctx) {
  const m = state.match;
  m.over = winner;
  if (state.options.format === 'hill') {
    state.played += 1;
    if (loser && alive(state, loser)) state.queue.push(loser);
    let crowned = null;
    if (winner !== state.king) { crowned = winner; state.king = winner; state.streak = 1; } else state.streak += 1;
    if (state.played >= state.options.duels) { gameOver(state, leaderboard(state, ids(state))); clearClock(state); return { crowned, ended: true }; }
    return { crowned, ended: false };
  }
  const round = state.br.rounds[state.br.rounds.length - 1];
  round.results[state.br.idx] = winner;
  state.br.idx += 1;
  if (m.final) { crownChampion(state, winner, loser); return { crowned: null, ended: true }; }
  return { crowned: null, ended: false };
}

function resolve(state, ctx) {
  const d = state.duel;
  const m = state.match;
  const [a, b] = [d.a, d.b];
  state.prevScores = { ...state.scores };
  for (const id of [a, b]) if (!d.rep[id]) d.rep[id] = { status: 'dnf' };
  const ra = d.rep[a];
  const rb = d.rep[b];
  let winner = null;
  let kind = 'win';
  if (rank(ra) !== rank(rb)) winner = rank(ra) > rank(rb) ? a : b;
  else if (ra.status === 'ok') winner = ra.score !== rb.score ? (ra.score < rb.score ? a : b) : (ra.n <= rb.n ? a : b);
  else if (m.redos >= MAX_REDOS) { winner = ctx.rng() < 0.5 ? a : b; kind = 'coin'; } else { kind = 'redo'; m.redos += 1; }

  const result = { kind, winner, loser: null, rows: rowsOf(d), drinks: [], backers: { [a]: [], [b]: [] }, matchDone: false, champion: null, crowned: null, line: null, close: false };
  state.result = result;
  state.phase = 'result';
  state.due = null;
  if (!winner) {
    result.line = lineFor(state, 'slow', ctx);
    setTimer(state, RESULT_MS, ctx.now, 'next');
    return;
  }
  const loser = winner === a ? b : a;
  result.loser = loser;
  const rw = d.rep[winner];
  const rl = d.rep[loser];
  result.close = rw.status === 'ok' && rl.status === 'ok' && Math.abs(rw.score - rl.score) <= (d.type === 'tap' || d.type === 'decoy' ? 40 : 60);

  m.wins[sideOf(m, winner)] += 1;
  const matchDone = m.wins[sideOf(m, winner)] >= m.need;
  const kingLost = state.options.format === 'hill' && loser === state.king;
  addScore(state, winner, POINTS);
  for (const [id, side] of Object.entries(state.backs)) {
    if (side === a || side === b) result.backers[side].push(id);
    if (side === winner) {
      addScore(state, id, BACKER_POINTS);
      stat(state, id, 'guesser');
    }
  }
  if (isDrinking(state)) {
    const finalLost = matchDone && m.final;
    const kingFell = kingLost && state.streak >= KING_SHOT_STREAK;
    if (isDeadly(state) && (finalLost || kingFell)) result.drinks.push(shot(state, loser, finalLost ? 'lost the final' : 'dethroned after a streak'));
    else result.drinks.push(sip(state, loser, rl.status === 'foul' ? 3 : 2, rl.status === 'foul' ? 'jumped the gun' : 'lost the duel'));
    for (const id of result.backers[loser]) result.drinks.push(sip(state, id, 1, 'backed the loser'));
  }
  result.drinks = result.drinks.filter(Boolean);

  let ended = false;
  if (matchDone) {
    const wasKing = state.king;
    const out = finishMatch(state, winner, loser, ctx);
    ended = out.ended;
    result.matchDone = true;
    result.crowned = out.crowned;
    if (out.crowned && wasKing !== winner) addScore(state, winner, CROWN_POINTS);
    if (m.final && ended) result.champion = winner;
  }
  const only = rl.status === 'foul' ? 'foul' : rl.status === 'dnf' ? 'slow' : result.close ? 'photo' : 'win';
  result.line = lineFor(state, m.final && ended ? 'crown' : only, ctx);
  if (ended) clearClock(state);
  else setTimer(state, RESULT_MS, ctx.now, 'next');
}

function record(state, id, entry, ctx) {
  const d = state.duel;
  d.rep[id] = { ...entry, n: Object.keys(d.rep).length };
  if (Object.keys(d.rep).length === 2) return resolve(state, ctx);
  if (state.phase !== 'go' && entry.status === 'foul') return resolve(state, ctx);
  if (QUICK.includes(d.type) && state.phase === 'go' && entry.status === 'ok') {
    const at = ctx.now + GRACE;
    if (state.due && state.due.at > at) setDue(state, at, 'timeout');
  }
}

function onTap(state, a, ctx) {
  const d = state.duel;
  if (!d || !['wait', 'decoy', 'go'].includes(state.phase)) return;
  const p = a.payload;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return fail('That tap did not make sense.');
  let who = a.from;
  if (state.mode === 'pass') {
    if (!a.host) return fail('Only the shared screen can tap in pass and play.');
    who = p.as;
  }
  if (who !== d.a && who !== d.b) return fail('You are not in this duel.');
  if (d.rep[who]) return;
  if (p.foul === true) return record(state, who, { status: 'foul', why: p.why === 'decoy' ? 'decoy' : 'early' }, ctx);
  const ms = p.ms;
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0 || ms > MAX_MS) return fail('That time is not possible.');
  const t = Math.round(ms);
  if (state.phase !== 'go') return record(state, who, { status: 'foul', why: 'early' }, ctx);
  if (t > ctx.now - d.goAt + TOL) return fail('That time is not possible.');
  if (d.type === 'odd') {
    if (!Number.isInteger(p.pick) || p.pick < 0 || p.pick >= d.cells.length) return fail('Pick one of the cells.');
    if (p.pick !== d.oddAt) return record(state, who, { status: 'foul', why: 'wrong', ms: t }, ctx);
  }
  const min = d.type === 'odd' ? ODD_MIN_MS : MIN_MS;
  if ((d.type === 'tap' || d.type === 'decoy' || d.type === 'odd') && t < min) return record(state, who, { status: 'foul', why: 'early', ms: t }, ctx);
  const score = d.target ? Math.abs(t - d.target.ms) : t;
  return record(state, who, { status: 'ok', ms: t, score }, ctx);
}

function onCue(state, ctx) {
  const d = state.duel;
  if (!d || !['ready', 'wait', 'decoy'].includes(state.phase)) return;
  d.ci += 1;
  if (d.ci < d.cues.length) {
    state.phase = d.cues[d.ci].k;
    setDue(state, ctx.now + d.cues[d.ci].ms, 'cue');
    return;
  }
  state.phase = 'go';
  d.goAt = ctx.now;
  setDue(state, ctx.now + limitFor(d), 'timeout');
}

function backReady(state, ctx) {
  if (state.phase !== 'back') return;
  const need = backersFor(state);
  if (need.every((id) => state.backs[id])) beginReady(state, ctx);
}

function advance(state, ctx) {
  const m = state.match;
  if (!m.over) return startDuel(state, ctx);
  const before = state.br ? state.br.rounds.length : 0;
  if (state.options.format === 'hill') { if (state.played % 3 === 0) deadlyCard(state, ctx.rng); }
  beginMatch(state, ctx);
  if (state.br && state.br.rounds.length > before) deadlyCard(state, ctx.rng);
}

export function act(state, a, ctx) {
  switch (a.type) {
    case 'back': {
      if (state.phase !== 'back') return fail('Backing is closed.');
      const d = state.duel;
      if (a.from === d.a || a.from === d.b) return fail('You are in this duel. Others back you.');
      if (!backersFor(state).includes(a.from)) return fail('You are not backing this duel.');
      if (a.payload !== d.a && a.payload !== d.b) return fail('Back one of the two in the duel.');
      state.backs[a.from] = a.payload;
      backReady(state, ctx);
      return;
    }
    case 'start':
      if (!a.host && !a.system) return fail('Only the host can start the duel.');
      if (state.phase === 'back') beginReady(state, ctx);
      return;
    case 'cue':
      if (!a.system) return fail('Not a move.');
      return onCue(state, ctx);
    case 'tap':
      return onTap(state, a, ctx);
    case 'timeout':
      if (!a.system) return fail('Not a move.');
      if (state.phase === 'go') resolve(state, ctx);
      return;
    case 'next':
      if (!a.host && !a.system) return fail('Only the host can start the next duel.');
      if (state.phase !== 'result' || state.$over) return;
      return advance(state, ctx);
    case 'again':
      if (!a.host) return fail('Only the host can start another set.');
      if (!state.$over) return fail('The set is not over.');
      state.lastType = null;
      return startFormat(state, ctx);
    default:
      return fail('Unknown move.');
  }
}

export function deadline(state) {
  return state.due ? { at: state.due.at, type: state.due.type } : timerDeadline(state);
}

// A player joins: they can back from the crowd at once, and in king of the hill
// they join the queue. A bracket is already drawn, so they watch it.
export function addPlayer(state, player) {
  if (inGame(state, player.id)) return;
  state.players.push({ id: player.id, name: player.name, color: player.color });
  if (state.options.format === 'hill') {
    state.order.push(player.id);
    state.queue.push(player.id);
  }
}

export function removePlayer(state, id, ctx) {
  state.players = state.players.filter((p) => p.id !== id);
  state.order = state.order.filter((x) => x !== id);
  state.queue = state.queue.filter((x) => x !== id);
  delete state.backs[id];
  if (state.$over) return;
  if (state.order.length < 2) return void endVoid(state);
  const m = state.match;
  if (m && !m.over && (id === m.a || id === m.b)) {
    const winner = id === m.a ? m.b : m.a;
    state.prevScores = { ...state.scores };
    if (state.king === id) state.king = null;
    const out = finishMatch(state, winner, id, ctx);
    state.result = { ...voidResult(), kind: 'walkover', winner, loser: id, matchDone: true, crowned: out.crowned, champion: out.ended && state.options.format === 'bracket' ? winner : null };
    state.phase = 'result';
    state.due = null;
    if (out.ended) clearClock(state);
    else setTimer(state, RESULT_MS, ctx.now, 'next');
    return;
  }
  if (state.phase === 'back') backReady(state, ctx);
}

function roundName(state) {
  if (state.options.format === 'hill') return `Duel ${Math.min(state.played + 1, state.options.duels)} of ${state.options.duels}`;
  const r = state.br.rounds[state.br.rounds.length - 1];
  if (r.pairs.length === 1 && !r.byes.length) return 'Final';
  if (r.pairs.length === 2 && !r.byes.length) return 'Semifinal';
  return `Round ${state.br.rounds.length}`;
}

function stakes(state) {
  if (!isDeadly(state) || state.$over || state.phase === 'result' || !state.match) return false;
  if (state.options.format === 'hill') return state.streak >= KING_SHOT_STREAK;
  return state.match.final;
}

function common(state) {
  const d = state.duel;
  const m = state.match;
  const playing = d && ['ready', 'wait', 'decoy', 'go', 'back', 'result'].includes(state.phase);
  return {
    phase: state.phase,
    over: !!state.$over,
    format: state.options.format,
    roundName: m ? roundName(state) : '',
    players: ids(state),
    scores: leaderboard(state, ids(state)),
    prevScores: state.prevScores,
    match: m ? { a: m.a, b: m.b, wins: m.wins, need: m.need, final: m.final } : null,
    duel: playing ? { no: d.no, type: d.type, a: d.a, b: d.b } : null,
    target: playing ? d.target : null,
    timer: state.phase === 'back' || state.phase === 'result' ? state.timer : null,
    backed: state.phase === 'back' ? Object.keys(state.backs) : [],
    locked: state.phase === 'go' ? Object.keys(d.rep) : [],
    stakes: stakes(state),
    king: state.options.format === 'hill' ? state.king : null,
    streak: state.options.format === 'hill' ? state.streak : 0,
    queue: state.options.format === 'hill' ? state.queue : [],
    bracket: state.options.format === 'bracket' ? { rounds: state.br.rounds.map((r) => ({ pairs: r.pairs, byes: r.byes, results: r.results })) } : null,
    result: state.phase === 'result' ? state.result : null,
    toast: state.toast || null,
  };
}

function withGrid(state, view) {
  const d = state.duel;
  if (state.phase === 'go' && d && d.type === 'odd') view.cells = d.cells;
  return view;
}

export function playerView(state, playerId) {
  const base = common(state);
  const d = state.duel;
  if (!inGame(state, playerId)) return { ...base, me: null, watching: true, crowd: backersFor(state).includes(playerId), backing: state.backs[playerId] || null };
  const view = { ...base, me: playerId, side: d && playerId === d.a ? 'a' : d && playerId === d.b ? 'b' : null, backing: state.backs[playerId] || null, crowd: backersFor(state).includes(playerId) };
  if (view.side) return withGrid(state, view);
  return view;
}

// The room TV never sees the grid: someone on the sofa would shout the answer.
// On one phone the shared screen is the arena, so it does.
export function tvView(state) {
  const view = common(state);
  return state.mode === 'pass' ? withGrid(state, view) : view;
}

export function hostActions(state) {
  if (state.$over) return [{ type: 'again', label: 'Play again', tone: 'primary' }];
  if (state.phase === 'back') return [{ type: 'start', label: 'Start duel', tone: 'primary' }];
  if (state.phase === 'result') return [{ type: 'next', label: 'Next duel', tone: 'primary' }];
  return [];
}

// The bot reports a believable reaction, never longer than the signal has been
// up (the engine would refuse it), and fouls now and then.
function botTap(state, id, ctx, rng) {
  const d = state.duel;
  const as = state.mode === 'pass' ? { as: id } : {};
  if (state.phase !== 'go') {
    if (rng() < 0.04) return { type: 'tap', payload: { foul: true, why: state.phase === 'decoy' ? 'decoy' : 'early', ...as } };
    return null;
  }
  const elapsed = Math.max(0, ctx.now - d.goAt);
  let raw;
  if (d.type === 'odd') raw = 700 + Math.floor(rng() * 1500);
  else if (d.type === 'count') raw = d.target.ms + (rng() - 0.5) * 300;
  else if (d.type === 'hold') raw = d.target.ms + (rng() - 0.5) * 600;
  else raw = 190 + Math.floor(rng() * 260);
  const payload = { ms: clamp(Math.round(raw), 0, elapsed + TOL), ...as };
  if (d.type === 'odd') payload.pick = rng() < 0.1 ? (d.oddAt + 1) % d.cells.length : d.oddAt;
  return { type: 'tap', payload };
}

export function bot(state, playerId, ctx) {
  const rng = (ctx && ctx.rng) || Math.random;
  const d = state.duel;
  const live = d && ['wait', 'decoy', 'go'].includes(state.phase);
  if (playerId === null) {
    if (state.mode === 'pass' && live) {
      const open = [d.a, d.b].filter((id) => !d.rep[id]);
      if (open.length) return botTap(state, open[Math.floor(rng() * open.length)], ctx, rng);
    }
    const acts = hostActions(state);
    return acts.length ? { type: acts[0].type, payload: null } : null;
  }
  if (state.mode === 'pass') return null;
  if (state.phase === 'back' && backersFor(state).includes(playerId) && !state.backs[playerId]) {
    return { type: 'back', payload: rng() < 0.5 ? d.a : d.b };
  }
  if (live && (playerId === d.a || playerId === d.b) && !d.rep[playerId]) return botTap(state, playerId, ctx, rng);
  return null;
}
