// Kings Cup: draw a card, the phones run the rule. Every rank is a mechanic
// (a waterfall chain, a reaction race, a pointing vote, a turn timer...), the
// rule set comes from a pack, the fourth king ends the round.
// Phases: draw -> play -> result -> (draw) ... -> final -> (playAgain) draw ...
import {
  shuffle, sample, pick, fail, addScore, leaderboard, toast, SHOT_SIPS,
  sip, shot, waterfall, social, isDrinking, isDeadly, deadlyReady, deadlyMoment, deadlyCard, stat, gameOver,
  startTimer, stopTimer, timerDeadline,
} from '../_kit/kit.js';

export const meta = {
  id: 'kings-cup',
  name: 'Kings Cup',
  emoji: '👑',
  tagline: 'Draw a card and the phones run the rule. The fourth king drinks the cup.',
  blurb: 'The drinking classic with every card run by the phones: reaction races, a timed waterfall, pointing votes, rhymes and categories on a clock, rules you invent and pin to the TV, and a finale when the fourth king lands.',
  minPlayers: 3,
  maxPlayers: 12,
  order: 50,
  accent: '#e6b422',
  pitch: 'Draw a card, the phones run the rule',
  minutes: [20, 40],
  vibes: ['silly'],
  modes: ['pass', 'room'],
  howto: [
    'Draw a card: each rank is a rule the phones run',
    'Lose the race, the vote or the clock and you pay up',
    'The fourth king ends the round and drinks the cup',
  ],
  variants: {
    standard: 'Classic: a forfeit instead of a drink, and every card you dodge scores a point.',
    drinking: 'Losers drink 2, a waterfall everyone joins, and mates drink together.',
    deadly: 'The fourth king takes a shot. The slowest phone in a race takes one too, when no moment landed in 3 minutes.',
  },
  options: [
    { key: 'cards', label: 'Cards in the deck', type: 'stepper', min: 16, max: 52, step: 4, default: 32 },
    { key: 'seconds', label: 'Turn timer', type: 'stepper', min: 5, max: 15, step: 1, default: 8, suffix: 's' },
  ],
};

// Rule sets are curated packs (games/kings-cup/packs/). A pack always brings
// all 13 ranks in order, and the king always pours.
export const KINDS = ['waterfall', 'pick', 'self', 'race', 'point', 'trait', 'mate', 'rhyme', 'category', 'rule', 'master', 'pour', 'social'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['S', 'H', 'D', 'C'];
const DECKS = ['categories', 'rhymes', 'points', 'traits'];

export const curated = {
  itemLabel: 'card',
  minItems: 50,
  required: ['rules'],
  check(merged) {
    const problems = [];
    const rules = merged.rules || [];
    if (rules.map((r) => r.rank).join() !== RANKS.join()) problems.push('rules must cover A, 2 to 10, J, Q, K once each, in that order');
    for (const r of rules) {
      if (!KINDS.includes(r.kind)) problems.push(`rule ${r.rank}: kind "${r.kind}" is not one of ${KINDS.join(', ')}`);
      if (r.kind === 'race' && !r.action) problems.push(`rule ${r.rank}: a race needs an action`);
      if (r.kind === 'pour' && r.rank !== 'K') problems.push(`rule ${r.rank}: only the king pours`);
    }
    const king = rules.find((r) => r.rank === 'K');
    if (king && king.kind !== 'pour') problems.push('the king must pour');
    for (const k of DECKS) if ((merged[k] || []).length < 5) problems.push(`${k} needs at least 5 entries`);
    return problems;
  },
};

const SIPS = 2;
const CUP_SIPS = 5;
const RULE_MAX = 4;
const RULE_LEN = 80;
const LAPS = 3;
const WAIT_MIN_MS = 2500;
const WAIT_SPAN_MS = 3500;
const GO_MS = 7000;
const CHAIN_MS = 45_000;
// Once half the table has answered, everyone else gets this long.
const GRACE_MS = 25_000;
const FALLBACK_FORFEITS = ['Do 5 star jumps', 'Say something kind about the player on your left', 'Hold a plank for 15 seconds'];

const ids = (s) => s.players.map((p) => p.id);
const inGame = (s, id) => s.players.some((p) => p.id === id);
const nameOf = (s, id) => (s.players.find((p) => p.id === id) || {}).name || 'Someone';
const isPass = (s) => s.mode === 'pass';

function nextAfter(state, id) {
  const list = ids(state);
  if (!list.length) return null;
  return list[(list.indexOf(id) + 1) % list.length];
}

function buildDeck(cards, rng) {
  const kings = SUITS.map((suit) => ({ rank: 'K', suit }));
  const rest = [];
  for (const rank of RANKS) if (rank !== 'K') for (const suit of SUITS) rest.push({ rank, suit });
  return shuffle([...kings, ...sample(rest, Math.max(0, cards - 4), rng)], rng);
}

function fresh(state, ctx) {
  state.deck = buildDeck(state.options.cards, ctx.rng);
  state.drawn = 0;
  state.kings = 0;
  state.cup = 0;
  state.card = null;
  state.play = null;
  state.result = null;
  state.final = null;
  state.rules = [];
  state.mates = [];
  state.used = {};
  state.timer = null;
  state.phase = 'draw';
}

export function init(ctx) {
  const state = {
    phase: 'draw',
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    waiting: [],
    drawer: ctx.players[0] ? ctx.players[0].id : null,
    scores: {},
    ruleSeq: 0,
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  fresh(state, ctx);
  return state;
}

/* penalties: a drink in Drinking and Deadly, a forfeit in Classic */

function forfeitEntry(state, ctx, id, n) {
  const pool = (ctx.content && ctx.content.forfeits) || FALLBACK_FORFEITS;
  return { playerId: id, n, unit: 'forfeit', why: '', text: pick(pool, ctx.rng) };
}

function charge(state, ctx, id, n, why, asShot) {
  if (!isDrinking(state)) return forfeitEntry(state, ctx, id, n);
  return asShot && isDeadly(state) ? shot(state, id, why) : sip(state, id, n, why);
}

const matesOf = (state, id) => state.mates.filter((m) => m.includes(id)).map((m) => (m[0] === id ? m[1] : m[0]));

// items: [{ id, n, why, asShot }]. Mates of anyone hit drink one too, once.
function penalise(state, ctx, items) {
  const entries = [];
  const hit = [];
  for (const it of items) {
    if (!inGame(state, it.id) || hit.includes(it.id)) continue;
    hit.push(it.id);
    entries.push(charge(state, ctx, it.id, it.n, it.why, it.asShot));
  }
  for (const id of [...hit]) {
    for (const mate of matesOf(state, id)) {
      if (!inGame(state, mate) || hit.includes(mate)) continue;
      hit.push(mate);
      entries.push(charge(state, ctx, mate, 1, `mate of ${nameOf(state, id)}`, false));
    }
  }
  return { entries: entries.filter(Boolean), ids: hit };
}

// The takeover for a shot the runtime already queued, with our own title
// (it would call it "Shot"). Joins the pending line, never doubles it.
function shotMoment(state, e, id, title, sub) {
  if (!e || !isDeadly(state) || e.unit === 'forfeit') return;
  const text = e.unit === 'shot' ? 'takes a shot' : `drinks ${SHOT_SIPS} instead (shot cap)`;
  deadlyMoment(state, { kind: 'shot', title, sub, targets: [id], lines: [{ playerId: id, text }] });
}

// Every card ends here: charge the losers, score everyone who dodged, show
// the result, pass the draw on.
function settle(state, ctx, items, extra = []) {
  const prev = { ...state.scores };
  const pen = penalise(state, ctx, items);
  if (pen.ids.length) for (const id of ids(state)) if (!pen.ids.includes(id)) addScore(state, id, 1);
  return { pen, prev, drinks: [...extra, ...pen.entries].filter(Boolean) };
}

function finish(state, ctx, { items = [], extra = [], headline = '', detail = null } = {}) {
  const { pen, prev, drinks } = settle(state, ctx, items, extra);
  state.result = { headline, penalised: pen.ids, drinks, detail, prev, by: state.card ? state.card.by : state.drawer };
  stopTimer(state);
  state.play = null;
  state.drawer = nextAfter(state, state.drawer);
  state.phase = 'result';
}

function finale(state, ctx) {
  const drawer = state.drawer;
  const { pen, prev, drinks } = settle(state, ctx, [{ id: drawer, n: CUP_SIPS, why: 'the fourth king', asShot: true }]);
  shotMoment(state, drinks.find((d) => d.playerId === drawer), drawer, 'The Cup', 'The fourth king drinks the cup as a shot');
  const board = leaderboard(state, ids(state));
  state.final = { drawer, drinks, penalised: pen.ids, prev, cup: state.cup, board };
  stopTimer(state);
  state.play = null;
  state.phase = 'final';
  gameOver(state, board);
}

/* drawing */

function drawFrom(state, ctx, key) {
  const pool = ctx.content[key] || [];
  if (!pool.length) return '';
  const used = state.used[key] || [];
  const unused = pool.filter((x) => !used.includes(x));
  const choice = pick(unused.length ? unused : pool, ctx.rng);
  state.used[key] = unused.length ? [...used, choice] : [choice];
  return choice;
}

function ruleFor(ctx, rank) {
  const rules = (ctx.content && ctx.content.rules) || [];
  return rules.find((r) => r.rank === rank) || { rank, kind: 'self', title: 'Me', text: 'The drawer pays up.' };
}

function beginTurns(state, ctx) {
  const order = ids(state);
  const start = order.indexOf(state.drawer);
  const lined = [...order.slice(start), ...order.slice(0, start)];
  state.play.order = lined;
  state.play.at = lined[0];
  state.play.count = 0;
  startTimer(state, state.options.seconds * 1000, ctx.now, 'timeUp');
}

function pinMaster(state) {
  state.ruleSeq += 1;
  state.rules = state.rules.filter((r) => r.kind !== 'master');
  state.rules.push({ id: `r${state.ruleSeq}`, owner: state.drawer, kind: 'master', text: '' });
}

function startCard(state, ctx, card) {
  const rule = ruleFor(ctx, card.rank);
  state.card = { rank: card.rank, suit: card.suit, kind: rule.kind, title: rule.title, text: rule.text, action: rule.action || null, by: state.drawer };
  const drawer = state.drawer;
  switch (rule.kind) {
    case 'waterfall': {
      const order = ids(state);
      const start = order.indexOf(drawer);
      state.play = { kind: 'waterfall', order: [...order.slice(start), ...order.slice(0, start)], stopped: [] };
      startTimer(state, CHAIN_MS, ctx.now, 'timeUp');
      break;
    }
    case 'pick':
    case 'mate':
    case 'rule':
    case 'pour':
      state.play = { kind: rule.kind };
      break;
    case 'self':
      return finish(state, ctx, { items: [{ id: drawer, n: SIPS, why: 'drew it' }], headline: `${nameOf(state, drawer)} pays up` });
    case 'social':
      return finish(state, ctx, { extra: [social(state, 1, 'cheers')], headline: 'Cheers' });
    case 'master':
      pinMaster(state);
      return finish(state, ctx, { headline: `${nameOf(state, drawer)} is Question Master` });
    case 'race':
      if (isPass(state)) state.play = { kind: 'race', step: 'judge', action: rule.action, early: [], taps: [] };
      else {
        state.play = { kind: 'race', step: 'wait', action: rule.action, early: [], taps: [] };
        startTimer(state, WAIT_MIN_MS + Math.floor(ctx.rng() * WAIT_SPAN_MS), ctx.now, 'go');
      }
      break;
    case 'point':
      state.play = { kind: 'point', prompt: drawFrom(state, ctx, 'points'), votes: {} };
      break;
    case 'trait':
      state.play = { kind: 'trait', prompt: drawFrom(state, ctx, 'traits'), answers: {}, hits: [] };
      break;
    case 'rhyme':
    case 'category':
      state.play = { kind: 'turns', mode: rule.kind, subject: drawFrom(state, ctx, rule.kind === 'rhyme' ? 'rhymes' : 'categories') };
      beginTurns(state, ctx);
      break;
    default:
      return finish(state, ctx, { headline: 'Skipped' });
  }
  state.phase = 'play';
}

/* resolving each mechanic */

const raceShot = (state) => isDeadly(state) && deadlyReady(state);

function resolveRace(state, ctx, slowest, detail) {
  const items = [
    ...state.play.early.map((id) => ({ id, n: 1, why: 'false start' })),
    ...slowest.map((id) => ({ id, n: SIPS, why: 'slowest', asShot: raceShot(state) })),
  ];
  const names = slowest.map((id) => nameOf(state, id));
  finish(state, ctx, { items, headline: names.length ? `${names.join(' and ')} ${names.length > 1 ? 'were' : 'was'} slowest` : 'Nobody was slow', detail });
}

function raceDone(state, ctx) {
  const p = state.play;
  const racers = ids(state).filter((id) => !p.early.includes(id));
  const missing = racers.filter((id) => !p.taps.includes(id));
  if (p.step === 'go' && !missing.length) {
    resolveRace(state, ctx, p.taps.length ? [p.taps[p.taps.length - 1]] : [], { taps: p.taps, early: p.early });
    return true;
  }
  return false;
}

function raceTimeUp(state, ctx) {
  const p = state.play;
  const racers = ids(state).filter((id) => !p.early.includes(id));
  const missing = racers.filter((id) => !p.taps.includes(id));
  resolveRace(state, ctx, missing.length ? missing : p.taps.slice(-1), { taps: p.taps, early: p.early });
}

function tally(votes) {
  const counts = {};
  for (const t of Object.values(votes)) counts[t] = (counts[t] || 0) + 1;
  const entries = Object.entries(counts);
  if (!entries.length) return [];
  const max = Math.max(...entries.map(([, n]) => n));
  return entries.filter(([, n]) => n === max).map(([id]) => id);
}

function resolvePoint(state, ctx, winners) {
  const votes = { ...state.play.votes };
  for (const id of winners) stat(state, id, 'guilty');
  finish(state, ctx, {
    items: winners.map((id) => ({ id, n: winners.length > 1 ? 1 : SIPS, why: winners.length > 1 ? 'tied for the most points' : 'most pointed at' })),
    headline: winners.length === 0 ? 'Nobody stood out' : winners.length === 1 ? `Everyone points at ${nameOf(state, winners[0])}` : `${winners.map((id) => nameOf(state, id)).join(' and ')} tie`,
    detail: { prompt: state.play.prompt, votes, winners },
  });
}

function resolveTrait(state, ctx, hits) {
  finish(state, ctx, {
    items: hits.map((id) => ({ id, n: 1, why: 'owned up' })),
    headline: hits.length === 0 ? 'Nobody owned up' : `${hits.length} owned up`,
    detail: { prompt: state.play.prompt, hits },
  });
}

function bustSpeaker(state, ctx) {
  const id = state.play.at;
  finish(state, ctx, { items: [{ id, n: SIPS, why: 'busted' }], headline: `${nameOf(state, id)} is out`, detail: { subject: state.play.subject, mode: state.play.mode } });
}

function advanceTurn(state, ctx) {
  const p = state.play;
  p.count += 1;
  if (p.count >= p.order.length * LAPS) {
    finish(state, ctx, { headline: 'Nobody cracked', detail: { subject: p.subject, mode: p.mode } });
    return;
  }
  p.at = p.order[(p.order.indexOf(p.at) + 1) % p.order.length];
  startTimer(state, state.options.seconds * 1000, ctx.now, 'timeUp');
}

function finishWaterfall(state, ctx) {
  finish(state, ctx, { extra: [waterfall(state, state.drawer, 'everyone drinks')], headline: 'Waterfall done' });
}

// Half the table in (at least two) starts the clock for everyone else.
function armGrace(state, ctx) {
  if (state.mode !== 'room' || state.timer) return;
  const done = state.play.kind === 'point' ? Object.keys(state.play.votes) : Object.keys(state.play.answers);
  const cast = ids(state).filter((id) => done.includes(id)).length;
  if (cast >= Math.max(2, Math.ceil(ids(state).length / 2))) startTimer(state, GRACE_MS, ctx.now, 'timeUp');
}

function votesDone(state) {
  const p = state.play;
  if (p.kind === 'point') return ids(state).every((id) => p.votes[id]);
  if (p.kind === 'trait') return ids(state).every((id) => id in p.answers);
  return false;
}

function closeBallot(state, ctx) {
  const p = state.play;
  if (p.kind === 'point') resolvePoint(state, ctx, tally(p.votes));
  else resolveTrait(state, ctx, p.hits.length ? p.hits : ids(state).filter((id) => p.answers[id] === true));
}

/* pinned rules */

function cleanRule(payload) {
  if (!payload || typeof payload.text !== 'string') return null;
  const text = payload.text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length >= 2 && text.length <= RULE_LEN ? text : null;
}

function pinRule(state, text) {
  state.ruleSeq += 1;
  const rule = { id: `r${state.ruleSeq}`, owner: state.drawer, kind: 'rule', text };
  const kept = state.rules.filter((r) => r.kind === 'rule');
  const dropped = kept.length >= RULE_MAX ? kept.slice(0, kept.length - RULE_MAX + 1) : [];
  state.rules = [...state.rules.filter((r) => !dropped.includes(r)), rule];
  return rule;
}

/* actions */

const drawerOrHost = (state, a) => a.host || a.from === state.drawer;

export function act(state, a, ctx) {
  const { type, payload, from, host } = a;
  const p = state.play;
  switch (type) {
    case 'draw': {
      if (state.phase !== 'draw' && state.phase !== 'result') return fail('Finish this card first.');
      if (!drawerOrHost(state, a)) return fail('It is not your draw.');
      for (const w of state.waiting) if (!inGame(state, w.id)) state.players.push({ id: w.id, name: w.name, color: w.color });
      state.waiting = [];
      if (!inGame(state, state.drawer)) state.drawer = ids(state)[0];
      state.result = null;
      // A skipped king can leave the deck dry before the fourth pour: the cup ends it.
      if (!state.deck.length) { state.cup = Math.max(state.cup, 4); finale(state, ctx); return; }
      const card = state.deck.shift();
      state.drawn += 1;
      if (state.drawn % 5 === 0) deadlyCard(state, ctx.rng);
      startCard(state, ctx, card);
      return;
    }
    case 'stop': {
      if (state.phase !== 'play' || p.kind !== 'waterfall') return fail('There is no waterfall.');
      const who = isPass(state) && host && typeof payload === 'string' ? payload : from;
      const i = p.order.indexOf(who);
      if (i < 0) return fail('You are not in the chain.');
      if (p.stopped.includes(who)) return;
      if (i > 0 && !p.stopped.includes(p.order[i - 1])) return fail(`Wait for ${nameOf(state, p.order[i - 1])} to stop.`);
      p.stopped.push(who);
      if (p.order.every((id) => p.stopped.includes(id))) finishWaterfall(state, ctx);
      return;
    }
    case 'choose': {
      if (state.phase !== 'play' || (p.kind !== 'pick' && p.kind !== 'mate')) return fail('Nothing to pick.');
      if (!drawerOrHost(state, a)) return fail('Only the drawer picks.');
      if (!inGame(state, payload)) return fail('Pick a player in this round.');
      if (payload === state.drawer) return fail('Pick someone else.');
      if (p.kind === 'pick') {
        finish(state, ctx, { items: [{ id: payload, n: SIPS, why: `picked by ${nameOf(state, state.drawer)}` }], headline: `${nameOf(state, payload)} pays up` });
      } else {
        const pair = [state.drawer, payload];
        if (!state.mates.some((m) => pair.every((id) => m.includes(id)))) state.mates.push(pair);
        finish(state, ctx, { headline: `${nameOf(state, state.drawer)} and ${nameOf(state, payload)} are mates` });
      }
      return;
    }
    case 'tap': {
      if (state.phase !== 'play' || p.kind !== 'race' || p.step === 'judge') return fail('There is no race.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      if (p.step === 'wait') {
        if (!p.early.includes(from)) p.early.push(from);
        return;
      }
      if (p.early.includes(from)) return fail('You jumped the gun.');
      if (p.taps.includes(from)) return;
      p.taps.push(from);
      raceDone(state, ctx);
      return;
    }
    case 'go': {
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase !== 'play' || p.kind !== 'race' || p.step !== 'wait') return fail('No race to start.');
      p.step = 'go';
      startTimer(state, GO_MS, ctx.now, 'timeUp');
      return;
    }
    case 'callSlowest': {
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'play' || p.kind !== 'race' || p.step !== 'judge') return fail('Nothing to judge.');
      if (payload !== null && !inGame(state, payload)) return fail('Pick a player in this round.');
      resolveRace(state, ctx, payload === null ? [] : [payload], { slowest: payload });
      return;
    }
    case 'vote': {
      if (state.phase !== 'play' || p.kind !== 'point') return fail('Voting is not open.');
      if (state.mode !== 'room') return fail('On one phone the host records the vote.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      if (payload === from) return fail('You cannot point at yourself.');
      if (!inGame(state, payload)) return fail('Pick a player in this round.');
      p.votes[from] = payload;
      if (votesDone(state)) closeBallot(state, ctx);
      else armGrace(state, ctx);
      return;
    }
    case 'accuse': {
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'play' || p.kind !== 'point') return fail('Voting is not open.');
      if (state.mode !== 'pass') return fail('In a room, everyone votes on their own phone.');
      if (payload !== null && !inGame(state, payload)) return fail('Pick a player in this round.');
      resolvePoint(state, ctx, payload === null ? [] : [payload]);
      return;
    }
    case 'answer': {
      if (state.phase !== 'play' || p.kind !== 'trait') return fail('No question is open.');
      if (state.mode !== 'room') return fail('On one phone the host ticks who it is true for.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      if (typeof payload !== 'boolean') return fail('Answer me or not me.');
      p.answers[from] = payload;
      if (votesDone(state)) closeBallot(state, ctx);
      else armGrace(state, ctx);
      return;
    }
    case 'toggle': {
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'play' || p.kind !== 'trait' || state.mode !== 'pass') return fail('Nothing to tick.');
      if (!inGame(state, payload)) return fail('Pick a player in this round.');
      p.hits = p.hits.includes(payload) ? p.hits.filter((id) => id !== payload) : [...p.hits, payload];
      return;
    }
    case 'confirm': {
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'play' || p.kind !== 'trait' || state.mode !== 'pass') return fail('Nothing to confirm.');
      resolveTrait(state, ctx, p.hits.slice());
      return;
    }
    case 'said': {
      if (state.phase !== 'play' || p.kind !== 'turns') return fail('Nobody is on the clock.');
      if (!host && from !== p.at) return fail('It is not your turn.');
      advanceTurn(state, ctx);
      return;
    }
    case 'bust': {
      if (state.phase !== 'play' || p.kind !== 'turns') return fail('Nobody is on the clock.');
      if (!host && from === p.at) return fail('You cannot bust yourself.');
      if (!host && !inGame(state, from)) return fail('You are not in this round.');
      bustSpeaker(state, ctx);
      return;
    }
    case 'makeRule': {
      if (state.phase !== 'play' || p.kind !== 'rule') return fail('No rule to make.');
      if (!drawerOrHost(state, a)) return fail('Only the drawer makes the rule.');
      const text = cleanRule(payload);
      if (!text) return fail(`Write a rule of 2 to ${RULE_LEN} characters.`);
      const rule = pinRule(state, text);
      finish(state, ctx, { headline: 'New rule', detail: { rule: rule.id } });
      return;
    }
    case 'pour': {
      if (state.phase !== 'play' || p.kind !== 'pour') return fail('Nothing to pour.');
      if (!drawerOrHost(state, a)) return fail('Only the drawer pours.');
      state.kings += 1;
      state.cup += 1;
      if (state.kings >= 4) finale(state, ctx);
      else finish(state, ctx, { headline: state.kings === 3 ? 'One king left' : `King ${state.kings} pours`, detail: { cup: state.cup } });
      return;
    }
    case 'caught': {
      if (state.phase === 'final') return fail('The round is over.');
      const rule = payload && state.rules.find((r) => r.id === payload.rule);
      if (!rule) return fail('That rule is not pinned any more.');
      if (!host && from !== rule.owner) return fail('Only the rule\'s owner catches people.');
      if (!inGame(state, payload.player) || payload.player === rule.owner) return fail('Pick another player.');
      const pen = penalise(state, ctx, [{ id: payload.player, n: 1, why: rule.kind === 'master' ? 'answered the Question Master' : 'broke a rule' }]);
      if (inGame(state, rule.owner)) addScore(state, rule.owner, 1);
      const e = pen.entries[0];
      toast(state, e && e.unit === 'forfeit' ? `${nameOf(state, payload.player)} owes a forfeit: ${e.text}` : `${nameOf(state, payload.player)} sips 1`, 'drink');
      if (state.phase === 'result' && state.result) state.result.drinks = [...state.result.drinks, ...pen.entries];
      return;
    }
    case 'skip': {
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'play') return fail('Nothing to skip.');
      finish(state, ctx, { headline: 'Skipped' });
      return;
    }
    case 'end': {
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'play' || p.kind !== 'waterfall') return fail('There is no waterfall.');
      finishWaterfall(state, ctx);
      return;
    }
    case 'closeVote': {
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'play' || (p.kind !== 'point' && p.kind !== 'trait') || state.mode !== 'room') return fail('Nothing to close.');
      closeBallot(state, ctx);
      return;
    }
    case 'finale': {
      if (!host) return fail('Only the host can do that.');
      if (state.phase === 'final') return fail('The round is over.');
      state.kings = 4;
      state.cup = Math.max(state.cup, 4);
      state.card = state.card || { rank: 'K', suit: 'S', kind: 'pour', title: 'King', text: '', action: null, by: state.drawer };
      finale(state, ctx);
      return;
    }
    case 'timeUp': {
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase !== 'play') return fail('No clock is running.');
      if (p.kind === 'waterfall') finishWaterfall(state, ctx);
      else if (p.kind === 'race') raceTimeUp(state, ctx);
      else if (p.kind === 'point' || p.kind === 'trait') closeBallot(state, ctx);
      else if (p.kind === 'turns') bustSpeaker(state, ctx);
      else return fail('No clock is running.');
      return;
    }
    case 'playAgain': {
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'final') return fail('The round is still going.');
      state.scores = {};
      for (const w of state.waiting) if (!inGame(state, w.id)) state.players.push({ id: w.id, name: w.name, color: w.color });
      state.waiting = [];
      state.drawer = ids(state)[0];
      fresh(state, ctx);
      return;
    }
    default:
      return fail('Unknown move.');
  }
}

export function addPlayer(state, player) {
  if (!inGame(state, player.id) && !state.waiting.some((w) => w.id === player.id)) {
    state.waiting.push({ id: player.id, name: player.name, color: player.color });
  }
}

export function removePlayer(state, id, ctx) {
  state.waiting = state.waiting.filter((w) => w.id !== id);
  if (!inGame(state, id)) return;
  const p = state.play;
  const solo = ['pick', 'mate', 'rule', 'pour'];
  // The drawer left mid-card: drop the card, nobody pays.
  if (state.phase === 'play' && state.card && state.card.by === id && p && solo.includes(p.kind)) finish(state, ctx, { headline: 'Skipped' });
  const wasDrawer = state.drawer === id;
  const after = wasDrawer ? nextAfter(state, id) : state.drawer;
  state.players = state.players.filter((x) => x.id !== id);
  state.mates = state.mates.filter((m) => !m.includes(id));
  state.rules = state.rules.filter((r) => r.owner !== id);
  if (!state.players.length) return;
  if (wasDrawer || state.drawer === id) state.drawer = after === id ? ids(state)[0] : after;
  if (!inGame(state, state.drawer)) state.drawer = ids(state)[0];
  const q = state.play;
  if (state.phase !== 'play' || !q) return;
  if (state.players.length < 2) { finish(state, ctx, { headline: 'Skipped' }); return; }
  if (q.kind === 'waterfall') {
    q.order = q.order.filter((x) => x !== id);
    q.stopped = q.stopped.filter((x) => x !== id);
    if (q.order.every((x) => q.stopped.includes(x))) finishWaterfall(state, ctx);
  } else if (q.kind === 'race') {
    q.early = q.early.filter((x) => x !== id);
    q.taps = q.taps.filter((x) => x !== id);
    if (q.step === 'go') raceDone(state, ctx);
  } else if (q.kind === 'point') {
    delete q.votes[id];
    for (const [voter, target] of Object.entries(q.votes)) if (target === id) delete q.votes[voter];
    if (votesDone(state)) closeBallot(state, ctx);
  } else if (q.kind === 'trait') {
    delete q.answers[id];
    q.hits = q.hits.filter((x) => x !== id);
    if (votesDone(state)) closeBallot(state, ctx);
  } else if (q.kind === 'turns') {
    const i = q.order.indexOf(id);
    const was = q.at === id;
    q.order = q.order.filter((x) => x !== id);
    if (was) {
      q.at = q.order[i % q.order.length];
      if (ctx) startTimer(state, state.options.seconds * 1000, ctx.now, 'timeUp');
    }
  }
}

export const deadline = timerDeadline;

/* views */

function playView(state, playerId) {
  const p = state.play;
  if (!p) return null;
  switch (p.kind) {
    case 'waterfall':
      return { kind: p.kind, order: p.order, stopped: p.stopped };
    case 'race':
      return { kind: p.kind, step: p.step, action: p.action, taps: p.taps, earlyCount: p.early.length, early: p.step === 'wait' ? [] : p.early, mine: p.early.includes(playerId) ? 'early' : p.taps.includes(playerId) ? 'tapped' : null };
    case 'point':
      return { kind: p.kind, prompt: p.prompt, voted: ids(state).filter((id) => p.votes[id]), mine: (playerId && p.votes[playerId]) || null };
    case 'trait':
      return {
        kind: p.kind,
        prompt: p.prompt,
        answered: ids(state).filter((id) => id in p.answers),
        mine: playerId && playerId in p.answers ? p.answers[playerId] : null,
        hits: isPass(state) ? p.hits : null,
      };
    case 'turns':
      return { kind: p.kind, mode: p.mode, subject: p.subject, order: p.order, at: p.at, count: p.count, total: p.order.length * LAPS };
    default:
      return { kind: p.kind };
  }
}

function common(state) {
  return {
    phase: state.phase,
    players: ids(state),
    drawer: state.drawer,
    waiting: state.waiting.map((w) => w.id),
    left: state.deck.length,
    drawn: state.drawn,
    kings: state.kings,
    cup: state.cup,
    rules: state.rules,
    mates: state.mates,
    scores: leaderboard(state, ids(state)),
    card: state.card,
    result: state.phase === 'result' ? state.result : null,
    final: state.final,
    timer: state.timer || null,
    toast: state.toast || null,
    seconds: state.options.seconds,
    shotLive: isDeadly(state) && deadlyReady(state),
    lastKing: state.kings === 3,
  };
}

export function playerView(state, playerId) {
  const base = common(state);
  const me = playerId && inGame(state, playerId) ? playerId : null;
  return { ...base, me, play: playView(state, me) };
}

export function tvView(state) {
  return { ...common(state), play: playView(state, null) };
}

export function hostActions(state) {
  switch (state.phase) {
    case 'draw':
    case 'result':
      return [
        // Everyone draws from the big button on their own screen; the host's is for a drawer who wandered off.
        ...(state.mode === 'room' ? [{ type: 'draw', label: 'Draw for them', tone: 'secondary' }] : []),
        { type: 'finale', label: 'Cup now', tone: 'danger', confirm: 'End the round with the cup now?' },
      ];
    case 'play': {
      const kind = state.play && state.play.kind;
      const acts = [];
      if (kind === 'waterfall') acts.push({ type: 'end', label: 'End waterfall', tone: 'secondary', confirm: 'End the waterfall now?' });
      if ((kind === 'point' || kind === 'trait') && state.mode === 'room') acts.push({ type: 'closeVote', label: 'Count it now', tone: 'secondary', confirm: 'Count what is in now?' });
      if (kind === 'trait' && state.mode === 'pass') acts.push({ type: 'confirm', label: 'Done', tone: 'primary' });
      acts.push({ type: 'skip', label: 'Skip card', tone: 'secondary', confirm: 'Skip this card?' });
      return acts;
    }
    case 'final':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

// Nothing here is a private look: on one phone the group does it out loud on
// the shared screen.
export function passTurn() {
  return null;
}

const SAMPLE_RULES = ['No pointing', 'Say cheers before every sip', 'Nobody says the word drink', 'Talk like a pirate'];

export function bot(state, playerId, ctx) {
  const rng = ctx.rng;
  const p = state.play;
  const others = (id) => ids(state).filter((x) => x !== id);
  if (state.phase === 'final') return playerId === null ? { type: 'playAgain', payload: null } : null;
  if (state.phase === 'draw' || state.phase === 'result') {
    if (playerId === null) return isPass(state) || rng() < 0.3 ? { type: 'draw', payload: null } : null;
    return playerId === state.drawer ? { type: 'draw', payload: null } : null;
  }
  const pass = isPass(state);
  if (playerId === null) {
    if (!pass) return rng() < 0.03 ? { type: 'skip', payload: null } : null;
    switch (p.kind) {
      case 'waterfall': {
        const next = p.order.find((id) => !p.stopped.includes(id));
        return next ? { type: 'stop', payload: next } : null;
      }
      case 'pick': case 'mate': return { type: 'choose', payload: pick(others(state.drawer), rng) };
      case 'race': return { type: 'callSlowest', payload: rng() < 0.15 ? null : pick(ids(state), rng) };
      case 'point': return { type: 'accuse', payload: rng() < 0.15 ? null : pick(ids(state), rng) };
      case 'trait': return rng() < 0.5 ? { type: 'toggle', payload: pick(ids(state), rng) } : { type: 'confirm', payload: null };
      case 'turns': return rng() < 0.85 ? { type: 'said', payload: null } : { type: 'bust', payload: null };
      case 'rule': return { type: 'makeRule', payload: { text: pick(SAMPLE_RULES, rng) } };
      case 'pour': return { type: 'pour', payload: null };
      default: return null;
    }
  }
  if (!inGame(state, playerId) || !p) return null;
  switch (p.kind) {
    case 'waterfall': {
      const i = p.order.indexOf(playerId);
      return i >= 0 && !p.stopped.includes(playerId) && (i === 0 || p.stopped.includes(p.order[i - 1])) ? { type: 'stop', payload: null } : null;
    }
    case 'pick': case 'mate':
      return playerId === state.drawer ? { type: 'choose', payload: pick(others(playerId), rng) } : null;
    case 'race':
      if (p.early.includes(playerId) || p.taps.includes(playerId)) return null;
      return p.step === 'wait' && rng() > 0.1 ? null : { type: 'tap', payload: null };
    case 'point':
      return p.votes[playerId] ? null : { type: 'vote', payload: pick(others(playerId), rng) };
    case 'trait':
      return playerId in p.answers ? null : { type: 'answer', payload: rng() < 0.5 };
    case 'turns':
      if (p.at === playerId) return { type: 'said', payload: null };
      return rng() < 0.03 ? { type: 'bust', payload: null } : null;
    case 'rule':
      return playerId === state.drawer ? { type: 'makeRule', payload: { text: pick(SAMPLE_RULES, rng) } } : null;
    case 'pour':
      return playerId === state.drawer ? { type: 'pour', payload: null } : null;
    default:
      return null;
  }
}
