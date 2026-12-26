// Mashup: players write the parts, other players assemble them, the
// creations fight. Round one everyone writes slogans and things from prompts.
// Round two each player is dealt other people's parts and pairs one slogan
// with one thing into a billboard. The billboards then meet head to head in a
// bracket and the room votes every duel. Credit goes to the assembler and to
// whoever wrote each part.
// Phases: write -> build -> duel <-> result ... -> crown -> final -> (playAgain) write
import {
  shuffle, pick, fail, addScore, leaderboard,
  sip, shot, giveOut, isDeadly, deadlyCard, stat, gameOver,
  startTimer, stopTimer, timerDeadline,
} from '../_kit/kit.js';

export const meta = {
  id: 'mashup',
  name: 'Mashup',
  emoji: '🪧',
  tagline: 'Write the parts. Build each other\'s billboards. Watch them fight.',
  blurb: 'A writing party game: everyone writes slogans and things, then assembles other people\'s into billboards that duel in a bracket the room votes on.',
  minPlayers: 3,
  maxPlayers: 12,
  order: 36,
  accent: '#c0eb3f',
  pitch: 'Write parts, build billboards, vote them through a bracket',
  minutes: [10, 20],
  vibes: ['silly'],
  modes: ['pass', 'room'],
  variants: {
    standard: 'Win a duel to pay the assembler 2 and each writer 1. The champion pays more.',
    drinking: 'A lost duel costs its assembler 2 sips. A won duel gives out 2.',
    deadly: 'Lose the final and the assembler takes a shot.',
  },
  options: [
    { key: 'parts', label: 'Parts each', type: 'stepper', min: 2, max: 4, step: 1, default: 3 },
    { key: 'writeSeconds', label: 'Write time', type: 'stepper', min: 60, max: 180, step: 15, default: 120, suffix: 's' },
    { key: 'buildSeconds', label: 'Build time', type: 'stepper', min: 30, max: 120, step: 15, default: 60, suffix: 's' },
    { key: 'voteSeconds', label: 'Vote time', type: 'stepper', min: 15, max: 60, step: 5, default: 30, suffix: 's' },
  ],
  howto: [
    'Write slogans and things from the prompts',
    'Pair one slogan with one thing from the parts you are dealt',
    'The room votes each billboard duel until one is crowned',
  ],
};

export const curated = { itemLabel: 'prompt' };

export const DUEL_WIN = 2;
export const WRITER_WIN = 1;
export const CROWN_ASSEMBLER = 3;
export const CROWN_WRITER = 2;
const MAX_LINE = 80;
const MAX_THING = 48;

const ids = (s) => s.players.map((p) => p.id);
const inGame = (s, id) => s.players.some((p) => p.id === id);
const room = (s) => s.mode === 'room';
const clean = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const part = (s, id) => s.parts.find((p) => p.id === id);
const bb = (s, id) => s.billboards.find((b) => b.id === id);

function deal(state, ctx) {
  const k = state.options.parts;
  const order = ids(state);
  const lines = shuffle(ctx.content.lines, ctx.rng);
  const things = shuffle(ctx.content.things, ctx.rng);
  state.kind = ctx.content.kind || 'Billboard';
  // Prompts wrap round a short deck, so two players can share one: a different
  // answer to the same prompt is half the fun.
  state.prompts = Object.fromEntries(order.map((id, i) => [id, {
    lines: Array.from({ length: k }, (_, j) => lines[(i * k + j) % lines.length]),
    things: Array.from({ length: k }, (_, j) => things[(i * k + j) % things.length]),
  }]));
  state.names = { ...state.names, ...Object.fromEntries(state.players.map((p) => [p.id, p.name])) };
  state.scores = {};
  state.written = {};
  state.parts = [];
  state.hands = {};
  state.built = {};
  state.billboards = [];
  state.bracket = null;
  state.duel = null;
  state.result = null;
  state.crown = null;
  state.champion = null;
  state.final = null;
  state.gameKey = String(ctx.now);
  state.phase = 'write';
  if (room(state)) startTimer(state, state.options.writeSeconds * 1000, ctx.now, 'writeTimeUp');
  else stopTimer(state);
}

export function init(ctx) {
  const state = {
    phase: 'write',
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    waiting: [],
    names: {},
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  deal(state, ctx);
  return state;
}

/* round two: parts and hands */

// Every slot nobody filled is a house part, so a slow table never stalls the game.
function makeParts(state, ctx) {
  const k = state.options.parts;
  const house = { line: shuffle(ctx.content.houseLines, ctx.rng), thing: shuffle(ctx.content.houseThings, ctx.rng) };
  let n = 0;
  state.parts = [];
  for (const id of ids(state)) {
    const w = state.written[id];
    for (const kind of ['line', 'thing']) {
      for (let j = 0; j < k; j++) {
        const written = w && w[`${kind}s`][j];
        state.parts.push({ id: `${kind[0]}${n++}`, kind, owner: id, slot: j, text: written || house[kind][n % house[kind].length], by: written ? id : null });
      }
    }
  }
}

// Each player gets k parts of each kind, none of their own, and every part is
// dealt exactly once. Part j of the author at seat m goes to the player 1 + j
// seats before them in a shuffled circle, so a hand spreads across authors.
function dealHands(state, ctx) {
  const order = ids(state);
  const P = order.length;
  state.hands = Object.fromEntries(order.map((id) => [id, { lines: [], things: [] }]));
  if (P < 2) return;
  const k = state.options.parts;
  for (const kind of ['line', 'thing']) {
    const seats = shuffle(order, ctx.rng);
    seats.forEach((author, m) => {
      for (let j = 0; j < k; j++) {
        const target = seats[(((m - 1 - (j % (P - 1))) % P) + P) % P];
        const p = state.parts.find((x) => x.owner === author && x.kind === kind && x.slot === j);
        state.hands[target][`${kind}s`].push(p.id);
      }
    });
  }
  for (const id of order) {
    state.hands[id].lines = shuffle(state.hands[id].lines, ctx.rng);
    state.hands[id].things = shuffle(state.hands[id].things, ctx.rng);
  }
}

function startBuild(state, ctx) {
  makeParts(state, ctx);
  dealHands(state, ctx);
  state.built = {};
  state.phase = 'build';
  if (room(state)) startTimer(state, state.options.buildSeconds * 1000, ctx.now, 'buildTimeUp');
  else stopTimer(state);
}

/* the bracket */

function seedRound(state, entries) {
  const br = state.bracket;
  br.round += 1;
  let list = entries.slice();
  br.bye = null;
  if (list.length % 2) {
    // The bye goes to a billboard that has not had one yet.
    const fresh = list.filter((id) => !br.byes.includes(id));
    const from = fresh.length ? fresh : list;
    br.bye = from[from.length - 1];
    br.byes.push(br.bye);
    list = list.filter((id) => id !== br.bye);
  }
  br.pairs = [];
  for (let i = 0; i < list.length; i += 2) br.pairs.push([list[i], list[i + 1]]);
  br.i = 0;
  br.winners = [];
  br.tree.push({ duels: br.pairs.map(([a, b]) => ({ a, b, w: null })), bye: br.bye });
}

function startDuel(state, ctx) {
  const br = state.bracket;
  const [a, b] = br.pairs[br.i];
  for (const id of [a, b]) if (!br.shown.includes(id)) br.shown.push(id);
  state.duel = { no: br.played + 1, a, b, votes: {} };
  state.result = null;
  state.phase = 'duel';
  if (room(state)) startTimer(state, state.options.voteSeconds * 1000, ctx.now, 'voteTimeUp');
  else stopTimer(state);
}

function startDuels(state, ctx) {
  stopTimer(state);
  for (const id of ids(state)) {
    if (state.built[id]) continue;
    const h = state.hands[id];
    if (h && h.lines.length && h.things.length) state.built[id] = { line: pick(h.lines, ctx.rng), thing: pick(h.things, ctx.rng), auto: true };
  }
  state.billboards = ids(state).filter((id) => state.built[id]).map((id, i) => ({ id: `b${i}`, by: id, ...state.built[id] }));
  const n = state.billboards.length;
  if (n === 0) { finish(state); return; }
  if (n === 1) { state.champion = state.billboards[0].id; startCrown(state); return; }
  state.bracket = {
    n, round: 0, rounds: Math.ceil(Math.log2(n)), total: n - 1, played: 0,
    pairs: [], i: 0, bye: null, byes: [], winners: [], shown: [], tree: [],
  };
  seedRound(state, shuffle(state.billboards.map((b) => b.id), ctx.rng));
  startDuel(state, ctx);
}

const eligibleVoters = (state) => {
  const d = state.duel;
  const sides = [bb(state, d.a).by, bb(state, d.b).by];
  return ids(state).filter((id) => !sides.includes(id));
};

function credit(state, id) {
  const b = bb(state, id);
  return {
    line: part(state, b.line).text, thing: part(state, b.thing).text,
    by: b.by, lineBy: part(state, b.line).by, thingBy: part(state, b.thing).by, auto: !!b.auto,
  };
}

function paid(state, list, id, n, role) {
  if (!id) return;
  addScore(state, id, n);
  list.push({ id, n, role });
}

// forced: 'a' or 'b' when the one-phone table has already decided.
function resolveDuel(state, ctx, forced = null) {
  stopTimer(state);
  const d = state.duel;
  const br = state.bracket;
  const voters = (side) => Object.entries(d.votes).filter(([id, s]) => s === side && inGame(state, id)).map(([id]) => id);
  const votes = { a: voters('a'), b: voters('b') };
  let winner = forced;
  let coin = false;
  if (!winner) {
    if (votes.a.length !== votes.b.length) winner = votes.a.length > votes.b.length ? 'a' : 'b';
    else { winner = pick(['a', 'b'], ctx.rng); coin = true; }
  }
  const loser = winner === 'a' ? 'b' : 'a';
  const won = credit(state, d[winner]);
  const lost = credit(state, d[loser]);
  const final = d.no === br.total;
  const points = [];
  paid(state, points, won.by, DUEL_WIN, 'assembler');
  paid(state, points, won.lineBy, WRITER_WIN, 'slogan');
  paid(state, points, won.thingBy, WRITER_WIN, 'thing');

  const drinks = [];
  if (inGame(state, lost.by)) drinks.push(final && isDeadly(state) ? shot(state, lost.by, 'lost the final') : sip(state, lost.by, 2, 'lost the duel'));
  if (inGame(state, won.by)) drinks.push(giveOut(state, won.by, 2, final ? 'won the final' : 'won the duel'));
  const decisive = !coin && !forced && votes[winner].length > votes[loser].length;
  if (decisive) {
    for (const id of votes[winner]) stat(state, id, 'crowd');
    if (votes[loser].length === 1 && votes[winner].length >= 2) stat(state, votes[loser][0], 'rebel');
    for (const id of votes[loser]) drinks.push(sip(state, id, 1, 'backed the loser'));
  }

  br.played += 1;
  br.winners.push(d[winner]);
  br.tree[br.round - 1].duels[br.i].w = winner;
  if (final) state.champion = d[winner];
  state.result = {
    no: d.no, round: br.round, rounds: br.rounds, total: br.total, final,
    a: credit(state, d.a), b: credit(state, d.b),
    winner, coin, table: !!forced, votes, points, drinks: drinks.filter(Boolean),
  };
  state.duel = null;
  state.phase = 'result';
}

function startCrown(state) {
  const c = credit(state, state.champion);
  const points = [];
  paid(state, points, c.by, CROWN_ASSEMBLER, 'assembler');
  paid(state, points, c.lineBy, CROWN_WRITER, 'slogan');
  paid(state, points, c.thingBy, CROWN_WRITER, 'thing');
  const drinks = inGame(state, c.by) ? [giveOut(state, c.by, 3, 'crowned the champion')].filter(Boolean) : [];
  state.crown = { points, drinks };
  state.phase = 'crown';
}

function finish(state) {
  const board = leaderboard(state, ids(state));
  state.final = { board };
  state.phase = 'final';
  gameOver(state, board);
}

/* actions */

// The write form posts flat fields (l0, t0, l1 ...); tests and bots send lists.
function readWrite(payload, k) {
  if (!payload || typeof payload !== 'object') return null;
  if (Array.isArray(payload.lines) && Array.isArray(payload.things)) return { lines: payload.lines, things: payload.things };
  const list = (key) => Array.from({ length: k }, (_, i) => payload[`${key}${i}`]);
  return { lines: list('l'), things: list('t') };
}

const SIDE = (v) => (v === 'a' || v === 'b' ? v : null);

export function act(state, a, ctx) {
  const { type, payload, from, host } = a;
  switch (type) {
    case 'write': {
      if (state.phase !== 'write') return fail('Writing is closed.');
      if (!inGame(state, from)) return fail('You are not in this game.');
      const k = state.options.parts;
      const w = readWrite(payload, k);
      if (!w || w.lines.length !== k || w.things.length !== k) return fail(`Write ${k} slogans and ${k} things.`);
      const lines = w.lines.map((t) => clean(t, MAX_LINE));
      const things = w.things.map((t) => clean(t, MAX_THING));
      if ([...lines, ...things].some((t) => !t)) return fail('Fill in every one.');
      state.written[from] = { lines, things };
      if (ids(state).every((id) => state.written[id])) startBuild(state, ctx);
      return;
    }
    case 'writeTimeUp':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'write') startBuild(state, ctx);
      return;
    case 'forceBuild':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'write') return fail('Not writing right now.');
      startBuild(state, ctx);
      return;
    case 'build': {
      if (state.phase !== 'build') return fail('Building has not opened.');
      if (!inGame(state, from)) return fail('You are not in this game.');
      const hand = state.hands[from];
      if (!payload || !hand || !hand.lines.includes(payload.line) || !hand.things.includes(payload.thing)) return fail('Pick one slogan and one thing from your own hand.');
      state.built[from] = { line: payload.line, thing: payload.thing };
      if (ids(state).every((id) => state.built[id])) startDuels(state, ctx);
      return;
    }
    case 'buildTimeUp':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'build') startDuels(state, ctx);
      return;
    case 'forceDuels':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'build') return fail('Not building right now.');
      startDuels(state, ctx);
      return;
    case 'vote': {
      if (state.phase !== 'duel') return fail('No duel is open.');
      if (!room(state)) return fail('On one phone the table decides: tap the winner.');
      if (!inGame(state, from)) return fail('You are not in this game.');
      const side = SIDE(payload);
      if (!side) return fail('Pick a billboard.');
      if (!eligibleVoters(state).includes(from)) return fail('Your own billboard is in this duel.');
      state.duel.votes[from] = side;
      if (eligibleVoters(state).every((id) => state.duel.votes[id])) resolveDuel(state, ctx);
      return;
    }
    case 'pick': {
      if (state.phase !== 'duel') return fail('No duel is open.');
      if (room(state)) return fail('Everyone votes on their own phone.');
      if (!host) return fail('The table picks on the shared screen.');
      const side = SIDE(payload);
      if (!side) return fail('Pick a billboard.');
      resolveDuel(state, ctx, side);
      return;
    }
    case 'voteTimeUp':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'duel') resolveDuel(state, ctx);
      return;
    case 'closeVote':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'duel') return fail('No duel is open.');
      resolveDuel(state, ctx);
      return;
    case 'next': {
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'result') return fail('Finish the duel first.');
      const br = state.bracket;
      if (br.played >= br.total) { startCrown(state); return; }
      if (br.i + 1 < br.pairs.length) br.i += 1;
      else {
        seedRound(state, [...br.winners, ...(br.bye ? [br.bye] : [])]);
        deadlyCard(state, ctx.rng);
      }
      startDuel(state, ctx);
      return;
    }
    case 'finish':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'crown') return fail('Crown the champion first.');
      finish(state);
      return;
    case 'playAgain':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'final') return fail('The game is still going.');
      for (const id of state.waiting) {
        const p = ctx.players.find((x) => x.id === id);
        if (p && !inGame(state, id) && state.players.length < meta.maxPlayers) state.players.push({ id: p.id, name: p.name, color: p.color });
      }
      state.waiting = [];
      deal(state, ctx);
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
  delete state.written[id];
  delete state.built[id];
  if (state.phase === 'write' && ids(state).every((x) => state.written[x])) startBuild(state, ctx);
  else if (state.phase === 'build' && ids(state).every((x) => state.built[x])) startDuels(state, ctx);
  else if (state.phase === 'duel') {
    delete state.duel.votes[id];
    if (eligibleVoters(state).every((x) => state.duel.votes[x])) resolveDuel(state, ctx);
  }
}

/* views */

// Texts of a billboard, no names: who made what stays hidden until the duel closes.
function shown(state, id) {
  const b = bb(state, id);
  return { line: part(state, b.line).text, thing: part(state, b.thing).text };
}

// The bracket as columns: a billboard's name is its thing, and only once it has
// stood in a duel. Rounds not seeded yet are empty slots.
function tree(state) {
  const br = state.bracket;
  const label = (id) => (id && br.shown.includes(id) ? part(state, bb(state, id).thing).text : null);
  const cols = [];
  let n = br.n;
  for (let r = 0; r < br.rounds; r++) {
    const seeded = br.tree[r];
    const slots = seeded
      ? seeded.duels.map((d, i) => ({ a: label(d.a), b: label(d.b), w: d.w, live: r === br.round - 1 && i === br.i && state.phase === 'duel' }))
      : Array.from({ length: Math.floor(n / 2) }, () => ({ a: null, b: null, w: null, live: false }));
    if (seeded ? seeded.bye : n % 2) slots.push({ bye: true, a: seeded ? label(seeded.bye) : null });
    cols.push(slots);
    n = Math.ceil(n / 2);
  }
  return cols;
}

function common(state) {
  const live = state.phase === 'duel' ? state.duel : null;
  const br = state.bracket;
  return {
    phase: state.phase,
    players: ids(state),
    names: state.names,
    waiting: state.waiting,
    timer: state.timer || null,
    kind: state.kind,
    parts: state.options.parts,
    scores: leaderboard(state, ids(state)),
    written: state.phase === 'write' ? ids(state).filter((id) => state.written[id]) : [],
    built: state.phase === 'build' ? ids(state).filter((id) => state.built[id]) : [],
    deadlyFinal: isDeadly(state),
    duel: live ? {
      no: live.no, total: br.total, round: br.round, rounds: br.rounds, final: live.no === br.total,
      a: shown(state, live.a), b: shown(state, live.b),
      voted: ids(state).filter((id) => live.votes[id]),
      // How many votes will come, never who: the two assemblers stay hidden until the duel closes.
      voters: eligibleVoters(state).length,
    } : null,
    tree: br && (state.phase === 'duel' || state.phase === 'result') ? tree(state) : null,
    result: state.phase === 'result' ? state.result : null,
    champion: state.champion && (state.phase === 'crown' || state.phase === 'final') ? credit(state, state.champion) : null,
    crown: state.phase === 'crown' ? state.crown : null,
    final: state.final,
    gameKey: state.gameKey || '',
  };
}

export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null };
  const view = { ...base, me: playerId };
  if (state.phase === 'write') {
    view.prompts = state.prompts[playerId];
    view.myWrite = state.written[playerId] || null;
  } else if (state.phase === 'build') {
    const h = state.hands[playerId] || { lines: [], things: [] };
    const hand = (list) => list.map((id) => ({ id, text: part(state, id).text }));
    view.hand = { lines: hand(h.lines), things: hand(h.things) };
    const mine = state.built[playerId];
    view.myBuild = mine ? { line: part(state, mine.line).text, thing: part(state, mine.thing).text, lineId: mine.line, thingId: mine.thing } : null;
  } else if (state.phase === 'duel') {
    const d = state.duel;
    const sides = [bb(state, d.a).by, bb(state, d.b).by];
    view.mine = sides[0] === playerId ? 'a' : sides[1] === playerId ? 'b' : null;
    view.eligible = !view.mine;
    view.myVote = d.votes[playerId] || null;
  }
  return view;
}

export function tvView(state) {
  return common(state);
}

export function hostActions(state) {
  switch (state.phase) {
    case 'write':
      return room(state) ? [{ type: 'forceBuild', label: 'Start building now', tone: 'secondary', confirm: 'Move on? Anyone who has not written gets house parts.' }] : [];
    case 'build':
      return room(state) ? [{ type: 'forceDuels', label: 'Start the duels now', tone: 'secondary', confirm: 'Start the duels? Anyone who has not built gets a random pair.' }] : [];
    case 'duel': {
      if (!room(state)) return [];
      const open = eligibleVoters(state).some((id) => !state.duel.votes[id]);
      return [{ type: 'closeVote', label: 'Close the vote', tone: 'secondary', ...(open ? { confirm: 'Not everyone has voted. Count the votes now?' } : {}) }];
    }
    case 'result': {
      const br = state.bracket;
      const label = state.result.final ? 'Crown the champion' : br.i + 1 < br.pairs.length ? 'Next duel' : 'Next round';
      return [{ type: 'next', label, tone: 'primary' }];
    }
    case 'crown':
      return [{ type: 'finish', label: 'Final scores', tone: 'primary' }];
    case 'final':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

// One phone: each player writes, then builds, in private; the duels run on the
// shared screen, where the table taps the winner.
export function passTurn(state) {
  if (state.phase === 'write') return ids(state).find((id) => !state.written[id]) || null;
  if (state.phase === 'build') return ids(state).find((id) => !state.built[id]) || null;
  return null;
}

export function bot(state, playerId, ctx) {
  if (playerId === null) {
    if (state.phase === 'duel' && !room(state)) return { type: 'pick', payload: pick(['a', 'b'], ctx.rng) };
    const acts = hostActions(state);
    return acts.length ? { type: pick(acts, ctx.rng).type, payload: null } : null;
  }
  if (!inGame(state, playerId)) return null;
  if (state.phase === 'write' && !state.written[playerId]) {
    const k = state.options.parts;
    const n = Math.floor(ctx.rng() * 100000);
    return { type: 'write', payload: { lines: Array.from({ length: k }, (_, i) => `A slogan ${n} ${i}`), things: Array.from({ length: k }, (_, i) => `A thing ${n} ${i}`) } };
  }
  if (state.phase === 'build' && !state.built[playerId]) {
    const h = state.hands[playerId];
    if (!h || !h.lines.length || !h.things.length) return null;
    return { type: 'build', payload: { line: pick(h.lines, ctx.rng), thing: pick(h.things, ctx.rng) } };
  }
  if (state.phase === 'duel' && room(state) && eligibleVoters(state).includes(playerId) && !state.duel.votes[playerId]) {
    return { type: 'vote', payload: pick(['a', 'b'], ctx.rng) };
  }
  return null;
}
