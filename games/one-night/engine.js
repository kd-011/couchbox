// One Night: everyone gets a secret role, three cards sit face down in the
// middle, the roles act once in a fixed order, the table argues, votes once,
// and the reveal replays what really happened. Nobody is eliminated from the
// game: a round is one night, and rounds add up.
// Phases: look -> night -> (dawn, one phone only) -> day -> vote -> reveal ->
// result -> (look again) ... -> final.
//
// Secrecy model: state.dealt / hands / middle / log / seen / choices / votes
// never leave the server before the reveal. A phone gets the role it was
// dealt, what that role saw (state.seen[me]) and nothing about anyone else.
// The night is a fixed clock per step so the pace never shows who acted.
import {
  shuffle, sample, fail, addScore, leaderboard, toast,
  sip, shot, giveOut, shotRoulette, isDrinking, isDeadly, deadlyCard, stat, gameOver,
  startTimer, pauseTimer, resumeTimer, addTime, stopTimer, timerDeadline,
} from '../_kit/kit.js';
import { ROLES, teamOfRole } from './roles.js';

export { ROLES };

export const meta = {
  id: 'one-night',
  name: 'One Night',
  emoji: '🌙',
  tagline: 'One night, one vote. Your card may not be the one you started with.',
  blurb: 'A hidden-role game with no eliminations: everyone is dealt a role, the roles look, swap and rob in secret, then the table has one timed argument and one vote. The TV replays what really happened, step by step.',
  minPlayers: 3,
  maxPlayers: 12,
  order: 115,
  accent: '#4263eb',
  pitch: 'One night, one vote, and your card may have moved',
  minutes: [15, 30],
  vibes: ['bluff'],
  modes: ['pass', 'room'],
  howto: [
    'Check your secret role. Roles act once, in order, while eyes are closed',
    'Cards may have been swapped. Argue it out against the clock',
    'Everyone votes at once. The TV replays the night',
  ],
  variants: {
    standard: 'The winning side scores each round: village 2, wolves 3, a voted-out Jester 4.',
    drinking: 'Everyone on a side that did not win sips 2. A voted-out Jester hands out 3.',
    deadly: 'Whoever the table votes out takes a shot, as the reveal names them.',
  },
  options: [
    { key: 'rounds', label: 'Rounds', type: 'stepper', min: 1, max: 6, step: 1, default: 3 },
    { key: 'discussMinutes', label: 'Discussion', type: 'stepper', min: 1, max: 8, step: 1, default: 3, suffix: ' min' },
    { key: 'stepSeconds', label: 'Night step', type: 'stepper', min: 6, max: 20, step: 2, default: 10, suffix: 's' },
  ],
};

// Role sets are curated packs (games/one-night/packs/): an ordered pool of
// roles, cut to fit the table. The first entries are what a small table plays.
export const curated = {
  itemLabel: 'role',
  minItems: 5,
  required: ['rolePool'],
  check(merged) {
    const problems = [];
    const pool = merged.rolePool || [];
    for (const e of pool) if (!ROLES[e.role]) problems.push(`rolePool: "${e.role}" is not a role (${Object.keys(ROLES).join(', ')})`);
    const total = pool.reduce((n, e) => n + (Number.isInteger(e.n) ? e.n : 0), 0);
    if (total < meta.maxPlayers + 3) problems.push(`rolePool has ${total} cards, a table of ${meta.maxPlayers} needs ${meta.maxPlayers + 3}`);
    const first = pool.slice(0, 3).some((e) => e.role === 'wolf');
    if (!first) problems.push('rolePool must list the wolf among its first three entries, so every table size has one');
    return problems;
  },
};

const BEAT_MS = 4500;
const DISCUSS_FALLBACK = 3;
const VILLAGE_POINTS = 2;
const WOLF_POINTS = 3;
const JESTER_POINTS = 4;
const LOSER_SIPS = 2;
const JESTER_GIVES = 3;
const PASSIVE = ['wolf', 'sidekick', 'twin'];
const VISIBLE = new Set(['peek', 'peekMid', 'swap']);

const ids = (state) => state.players.map((p) => p.id);
const inGame = (state, id) => state.players.some((p) => p.id === id);
const nameOf = (state, id) => (state.players.find((p) => p.id === id) || {}).name || 'A player';
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

// The prankster's two players: a list, or the ticked boxes of the phone's
// form (one "pick:<id>" field per player).
const pairOf = (p) => (Array.isArray(p.players) ? p.players : Object.keys(p).filter((k) => k.startsWith('pick:') && p[k]).map((k) => k.slice(5)));

// n players get n + 3 cards: the pool in order, cut to size and padded with
// villagers. Twins only make sense in pairs, so a lone one becomes a villager.
export function buildDeck(pool, n) {
  const want = n + 3;
  let cards = [];
  for (const e of pool || []) {
    if (!ROLES[e.role]) continue;
    for (let i = 0; i < e.n; i++) cards.push(e.role);
  }
  cards = cards.slice(0, want);
  while (cards.length < want) cards.push('villager');
  if (cards.filter((r) => r === 'twin').length === 1) cards[cards.indexOf('twin')] = 'villager';
  return cards;
}

// Roles with a night step, in the order they wake.
export function stepsOf(deck) {
  return [...new Set(deck)].filter((r) => ROLES[r].order > 0).sort((a, b) => ROLES[a].order - ROLES[b].order);
}

// Players with the most votes, if that is two or more: a tie takes them all.
export function tally(votes, playerIds) {
  const counts = {};
  for (const [voter, target] of Object.entries(votes)) {
    if (playerIds.includes(voter) && playerIds.includes(target)) counts[target] = (counts[target] || 0) + 1;
  }
  const top = Math.max(0, ...Object.values(counts));
  if (top < 2) return [];
  return Object.keys(counts).filter((id) => counts[id] === top);
}

// Who won, from the cards on the table at the end and who died.
// village: caught a wolf (or, with no wolf among the players, nobody died or a
// sidekick did). wolves: village lost and the Jester did not steal the night.
export function judge(hands, dead) {
  const role = (id) => hands[id];
  const wolfAtTable = Object.values(hands).includes('wolf');
  const wolfDied = dead.some((id) => role(id) === 'wolf');
  const sidekickDied = dead.some((id) => role(id) === 'sidekick');
  const jester = dead.filter((id) => role(id) === 'jester');
  const village = wolfAtTable ? wolfDied : dead.length === 0 || sidekickDied;
  const wolves = !village && jester.length === 0;
  const wolfTeam = Object.keys(hands).filter((id) => teamOfRole(role(id)) === 'wolves');
  const kind = village ? 'village' : wolves && wolfTeam.length ? 'wolves' : jester.length ? 'jester' : 'nobody';
  return { village, wolves, jester, kind };
}

function pointsOf(hands, verdict, dead) {
  const points = {};
  for (const id of Object.keys(hands)) {
    const team = teamOfRole(hands[id]);
    if (team === 'village' && verdict.village) points[id] = VILLAGE_POINTS;
    else if (team === 'wolves' && verdict.wolves) points[id] = WOLF_POINTS;
    else if (team === 'jester' && dead.includes(id)) points[id] = JESTER_POINTS;
  }
  return points;
}

function won(hands, verdict, dead, id) {
  const team = teamOfRole(hands[id]);
  if (team === 'village') return verdict.village;
  if (team === 'wolves') return verdict.wolves;
  return dead.includes(id);
}

/* dealing */

function deal(state, ctx) {
  for (const id of state.waiting) {
    if (!inGame(state, id)) {
      const p = ctx.players.find((x) => x.id === id);
      if (p) state.players.push({ id: p.id, name: p.name, color: p.color });
    }
  }
  state.waiting = [];
  const deck = buildDeck(ctx.content.rolePool, state.players.length);
  const cards = shuffle(deck, ctx.rng);
  state.deck = deck.slice().sort((a, b) => ROLES[a].order - ROLES[b].order || a.localeCompare(b));
  state.dealt = {};
  ids(state).forEach((id, i) => { state.dealt[id] = cards[i]; });
  state.dealtMiddle = cards.slice(state.players.length);
  state.hands = { ...state.dealt };
  state.middle = [...state.dealtMiddle];
  state.looked = {};
  state.log = [];
  state.seen = {};
  state.choices = {};
  state.dawnDone = {};
  state.night = null;
  state.votes = {};
  state.reveal = null;
  state.result = null;
  state.phase = 'look';
  state.gameKey = `${ctx.now}-${state.round}`;
  stopTimer(state);
}

export function init(ctx) {
  const state = {
    phase: 'look',
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    waiting: [],
    scores: {},
    prevScores: {},
    round: 1,
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  deal(state, ctx);
  return state;
}

/* the night */

const wolvesDealt = (state) => ids(state).filter((id) => state.dealt[id] === 'wolf');

// What a role learns just by waking, from the cards as dealt (nothing has
// moved before the wolf, sidekick and twin steps).
function introOf(state, id) {
  const role = state.dealt[id];
  if (role === 'wolf') return [{ kind: 'wolves', ids: wolvesDealt(state).filter((x) => x !== id) }];
  if (role === 'sidekick') return [{ kind: 'wolves', ids: wolvesDealt(state) }];
  if (role === 'twin') return [{ kind: 'twins', ids: ids(state).filter((x) => x !== id && state.dealt[x] === 'twin') }];
  return [];
}

// The one thing a role can choose, or 'none'. A wolf only gets a choice alone.
function abilityOf(state, id) {
  const role = state.dealt[id];
  if (role === 'wolf') return wolvesDealt(state).length === 1 ? 'wolf' : 'none';
  return ['oracle', 'pickpocket', 'prankster', 'sleepwalker'].includes(role) ? role : 'none';
}

function checkChoice(state, id, payload) {
  if (!isObj(payload)) return 'Pick something first.';
  if (payload.skip === true) return null;
  const kind = abilityOf(state, id);
  if (kind === 'none') return 'You have no night action. Tap continue.';
  const isPlayer = (x) => typeof x === 'string' && inGame(state, x);
  const isSlot = (x) => Number.isInteger(x) && x >= 0 && x < 3;
  const slots = (n) => Array.isArray(payload.middle) && payload.middle.length === n && payload.middle.every(isSlot) && new Set(payload.middle).size === n;
  switch (kind) {
    case 'oracle': {
      const byPlayer = payload.player !== undefined;
      if (byPlayer === (payload.middle !== undefined)) return 'Look at one player or at two middle cards.';
      if (byPlayer) return isPlayer(payload.player) && payload.player !== id ? null : 'Pick another player.';
      return slots(2) ? null : 'Pick two different middle cards.';
    }
    case 'pickpocket':
      return isPlayer(payload.player) && payload.player !== id ? null : 'Pick another player.';
    case 'prankster': {
      const p = pairOf(payload);
      const ok = Array.isArray(p) && p.length === 2 && p.every((x) => isPlayer(x) && x !== id) && p[0] !== p[1];
      return ok ? null : 'Pick two other players.';
    }
    default:
      return slots(1) ? null : 'Pick one middle card.';
  }
}

function logEvent(state, entry) {
  state.log.push({ ...entry, hands: { ...state.hands }, middle: [...state.middle] });
}

function applyChoice(state, id, payload) {
  const kind = abilityOf(state, id);
  const role = state.dealt[id];
  const mine = state.seen[id];
  if (payload.skip) return;
  if (kind === 'oracle' && payload.player !== undefined) {
    const t = payload.player;
    mine.push({ kind: 'peek', target: t, role: state.hands[t] });
    logEvent(state, { kind: 'peek', actor: id, role, target: { p: t } });
  } else if (kind === 'oracle' || kind === 'wolf') {
    const slots = payload.middle;
    mine.push({ kind: 'peekMid', slots, roles: slots.map((i) => state.middle[i]) });
    logEvent(state, { kind: 'peekMid', actor: id, role, slots });
  } else if (kind === 'pickpocket') {
    const t = payload.player;
    [state.hands[id], state.hands[t]] = [state.hands[t], state.hands[id]];
    mine.push({ kind: 'swapSaw', target: t, role: state.hands[id] });
    logEvent(state, { kind: 'swap', actor: id, role, a: { p: id }, b: { p: t } });
  } else if (kind === 'prankster') {
    const [a, b] = pairOf(payload);
    [state.hands[a], state.hands[b]] = [state.hands[b], state.hands[a]];
    mine.push({ kind: 'swapped', a, b });
    logEvent(state, { kind: 'swap', actor: id, role, a: { p: a }, b: { p: b } });
  } else if (kind === 'sleepwalker') {
    const i = payload.middle[0];
    [state.hands[id], state.middle[i]] = [state.middle[i], state.hands[id]];
    mine.push({ kind: 'swappedMid', slot: i });
    logEvent(state, { kind: 'swap', actor: id, role, a: { p: id }, b: { m: i } });
  }
}

// What waking alone teaches, for every player who holds `role` as dealt.
function passive(state, role) {
  for (const id of ids(state)) {
    if (state.dealt[id] !== role) continue;
    if (PASSIVE.includes(role)) state.seen[id].push(...introOf(state, id));
    if (role === 'night-owl') state.seen[id].push({ kind: 'owl', role: state.hands[id] });
  }
}

function beginNight(state, ctx) {
  state.phase = 'night';
  state.log = [];
  state.seen = Object.fromEntries(ids(state).map((id) => [id, []]));
  state.choices = {};
  state.night = { i: -1, done: {} };
  if (state.mode === 'room') startStep(state, 0, ctx);
}

function startStep(state, i, ctx) {
  const steps = stepsOf(state.deck);
  if (i >= steps.length) { startDay(state, ctx); return; }
  state.night.i = i;
  state.night.done = {};
  passive(state, steps[i]);
  startTimer(state, state.options.stepSeconds * 1000, ctx.now, 'stepEnd');
}

// One phone: every choice is in, so play the whole night out in role order.
function resolvePassNight(state) {
  for (const role of stepsOf(state.deck)) {
    passive(state, role);
    for (const id of ids(state)) {
      if (state.dealt[id] === role && state.choices[id]) applyChoice(state, id, state.choices[id]);
    }
  }
  state.phase = 'dawn';
  state.dawnDone = {};
}

function startDay(state, ctx) {
  state.phase = 'day';
  startTimer(state, (state.options.discussMinutes || DISCUSS_FALLBACK) * 60_000, ctx.now, 'dayEnd');
}

/* the vote and the reveal */

function startVote(state) {
  stopTimer(state);
  state.votes = {};
  state.phase = 'vote';
}


function buildBeats(state, dead, chain, verdict, points) {
  const beats = [{ kind: 'dealt', hands: { ...state.dealt }, middle: [...state.dealtMiddle] }];
  for (const e of state.log) {
    if (!VISIBLE.has(e.kind)) continue;
    beats.push({ kind: 'event', e: JSON.parse(JSON.stringify({ kind: e.kind, actor: e.actor, role: e.role, target: e.target, slots: e.slots, a: e.a, b: e.b })), hands: e.hands, middle: e.middle });
  }
  beats.push({ kind: 'final', hands: { ...state.hands }, middle: [...state.middle] });
  beats.push({ kind: 'votes', votes: { ...state.votes } });
  beats.push({ kind: 'verdict', dead, chain, verdict, points, hands: { ...state.hands } });
  return beats;
}

function resolveVote(state, ctx) {
  stopTimer(state);
  const playerIds = ids(state);
  const votes = Object.fromEntries(Object.entries(state.votes).filter(([v, t]) => playerIds.includes(v) && playerIds.includes(t)));
  state.votes = votes;
  const dead = tally(votes, playerIds);
  const chain = [];
  for (const id of [...dead]) {
    const target = votes[id];
    if (state.hands[id] === 'avenger' && target && !dead.includes(target)) {
      dead.push(target);
      chain.push({ avenger: id, target });
    }
  }
  const verdict = judge(state.hands, dead);
  const points = pointsOf(state.hands, verdict, dead);
  state.result = { dead, chain, verdict, points, drinks: [] };
  state.reveal = { beats: buildBeats(state, dead, chain, verdict, points), i: 0 };
  state.phase = 'reveal';
  startTimer(state, BEAT_MS, ctx.now, 'beat');
}

// Points, stats and drinks wait for the verdict beat: a Deadly takeover or a
// score chip before the replay would name the dead first.
function settle(state, ctx) {
  stopTimer(state);
  const { dead, verdict, points } = state.result;
  const hands = state.hands;
  state.prevScores = { ...state.scores };
  for (const [id, n] of Object.entries(points)) addScore(state, id, n);
  const wolfTeam = Object.keys(hands).filter((id) => teamOfRole(hands[id]) === 'wolves');
  if (verdict.kind === 'wolves') for (const id of wolfTeam) stat(state, id, 'liar');
  for (const j of verdict.jester) stat(state, j, 'liar');
  for (const [voter, target] of Object.entries(state.votes)) {
    if (teamOfRole(hands[voter]) !== 'wolves' && hands[target] === 'wolf') stat(state, voter, 'sleuth');
  }
  const drinks = [];
  if (isDrinking(state)) {
    for (const id of ids(state)) if (!won(hands, verdict, dead, id)) drinks.push(sip(state, id, LOSER_SIPS, 'on the losing side'));
    for (const j of verdict.jester) drinks.push(giveOut(state, j, JESTER_GIVES, 'voted out as the Jester'));
  }
  if (isDeadly(state) && dead.length) {
    if (dead.length === 1) drinks.push(shot(state, dead[0], 'voted out'));
    else drinks.push(...shotRoulette(state, dead, 'tied for the vote', ctx.rng, { title: 'Tied vote', sub: 'The wheel picks who is out' }));
  }
  state.result.drinks = drinks.filter(Boolean);
  state.phase = 'result';
}

function advanceBeat(state, ctx) {
  const r = state.reveal;
  if (r.i < r.beats.length - 1) r.i += 1;
  if (r.i >= r.beats.length - 1) settle(state, ctx);
  else startTimer(state, BEAT_MS, ctx.now, 'beat');
}

function nextRound(state, ctx) {
  if (state.round >= state.options.rounds) {
    state.phase = 'final';
    stopTimer(state);
    gameOver(state);
    return;
  }
  state.round += 1;
  deadlyCard(state, ctx.rng);
  deal(state, ctx);
}

/* actions */

export function act(state, a, ctx) {
  const { type, payload, from, host } = a;
  const needHost = () => (host ? null : fail('Only the host can do that.'));
  switch (type) {
    case 'look':
      if (state.phase !== 'look') return fail('Too late to look.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      state.looked[from] = true;
      if (ids(state).every((id) => state.looked[id])) beginNight(state, ctx);
      return;
    case 'beginNight':
      if (needHost()) return needHost();
      if (state.phase !== 'look') return fail('The night has begun.');
      beginNight(state, ctx);
      return;
    case 'night': {
      if (state.phase !== 'night') return fail('It is not night.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      const err = checkChoice(state, from, payload);
      if (err) return fail(err);
      if (state.mode === 'pass') {
        if (state.choices[from]) return fail('You have already gone.');
        state.choices[from] = payload;
        if (ids(state).every((id) => state.choices[id])) resolvePassNight(state);
        return;
      }
      const role = stepsOf(state.deck)[state.night.i];
      if (state.dealt[from] !== role) return fail('Wait for your role to be called.');
      if (state.night.done[from]) return fail('You have already acted tonight.');
      state.night.done[from] = true;
      applyChoice(state, from, payload);
      return;
    }
    case 'stepEnd':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'night' && state.mode === 'room') startStep(state, state.night.i + 1, ctx);
      return;
    case 'endNight': {
      if (needHost()) return needHost();
      if (state.phase !== 'night') return fail('It is not night.');
      if (state.mode === 'pass') { resolvePassNight(state); return; }
      const steps = stepsOf(state.deck);
      for (let i = state.night.i + 1; i < steps.length; i++) passive(state, steps[i]);
      startDay(state, ctx);
      return;
    }
    case 'dawnSeen':
      if (state.phase !== 'dawn') return fail('It is not dawn.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      state.dawnDone[from] = true;
      if (ids(state).every((id) => state.dawnDone[id])) startDay(state, ctx);
      return;
    case 'pause':
    case 'resume':
      if (needHost()) return needHost();
      if (state.phase !== 'day' && state.phase !== 'reveal') return fail('The clock is not running.');
      if (type === 'pause') pauseTimer(state, ctx.now);
      else resumeTimer(state, ctx.now);
      return;
    case 'addMinute':
      if (needHost()) return needHost();
      if (state.phase !== 'day') return fail('The clock is not running.');
      addTime(state, 60_000, ctx.now);
      return;
    case 'dayEnd':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'day') startVote(state);
      return;
    case 'startVote':
      if (needHost()) return needHost();
      if (state.phase !== 'day') return fail('Not the time to vote.');
      startVote(state);
      return;
    case 'vote':
      if (state.phase !== 'vote') return fail('Voting is not open.');
      if (!inGame(state, from)) return fail('You are not in this round.');
      if (typeof payload !== 'string' || !inGame(state, payload)) return fail('Pick a player.');
      if (payload === from) return fail('You cannot vote for yourself.');
      state.votes[from] = payload;
      if (ids(state).every((id) => state.votes[id])) resolveVote(state, ctx);
      return;
    case 'closeVote':
      if (needHost()) return needHost();
      if (state.phase !== 'vote') return fail('Voting is not open.');
      resolveVote(state, ctx);
      return;
    case 'beat':
      if (!a.system) return fail('Only the clock can do that.');
      if (state.phase === 'reveal') advanceBeat(state, ctx);
      return;
    case 'nextBeat':
      if (needHost()) return needHost();
      if (state.phase !== 'reveal') return fail('Nothing to skip.');
      advanceBeat(state, ctx);
      return;
    case 'nextRound':
      if (needHost()) return needHost();
      if (state.phase !== 'result') return fail('Finish this round first.');
      nextRound(state, ctx);
      return;
    case 'playAgain':
      if (needHost()) return needHost();
      if (state.phase !== 'final') return fail('The game is still going.');
      state.scores = {};
      state.prevScores = {};
      state.round = 1;
      deal(state, ctx);
      return;
    default:
      return fail('Unknown move.');
  }
}

export const deadline = timerDeadline;

export function addPlayer(state, player) {
  if (!inGame(state, player.id) && !state.waiting.includes(player.id)) state.waiting.push(player.id);
}

// A leaver changes who holds what, so the round is dealt again (not scored
// twice, not stranded). Under three players the game is over.
export function removePlayer(state, id, ctx) {
  state.waiting = state.waiting.filter((x) => x !== id);
  if (!inGame(state, id)) return;
  const name = nameOf(state, id);
  state.players = state.players.filter((p) => p.id !== id);
  delete state.scores[id];
  delete state.prevScores[id];
  if (state.phase === 'final') return;
  if (state.players.length < meta.minPlayers) {
    stopTimer(state);
    state.phase = 'final';
    gameOver(state);
    return;
  }
  if (state.phase === 'result') {
    nextRound(state, ctx);
    return;
  }
  deal(state, ctx);
  toast(state, `${name} left. Dealing this round again.`);
}

/* views */

function counts(deck) {
  const out = {};
  for (const r of deck) out[r] = (out[r] || 0) + 1;
  return out;
}

function common(state) {
  const steps = state.night && state.mode === 'room' && state.phase === 'night' ? stepsOf(state.deck) : null;
  const r = state.reveal;
  return {
    phase: state.phase,
    round: state.round,
    rounds: state.options.rounds,
    players: ids(state),
    waiting: state.waiting,
    timer: state.timer || null,
    toast: state.toast || null,
    gameKey: state.gameKey || '',
    deck: counts(state.deck),
    steps: steps || null,
    step: steps && state.night.i >= 0 && state.night.i < steps.length ? { role: steps[state.night.i], i: state.night.i, of: steps.length } : null,
    looked: ids(state).filter((id) => state.looked[id]),
    voted: ids(state).filter((id) => state.votes[id]),
    reveal: r ? { i: r.i, beats: state.phase === 'reveal' ? r.beats.slice(0, r.i + 1) : r.beats } : null,
    result: state.phase === 'result' ? { drinks: state.result.drinks } : null,
    scores: leaderboard(state, ids(state)),
    prevScores: state.prevScores || {},
  };
}

export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null, myRole: null, waiting: true };
  const view = {
    ...base,
    me: playerId,
    myRole: state.dealt[playerId],
    myVote: state.votes[playerId] || null,
    seen: (state.seen && state.seen[playerId]) || [],
    intro: [],
    act: null,
  };
  if (state.phase === 'night') {
    const kind = abilityOf(state, playerId);
    if (state.mode === 'pass') {
      view.intro = introOf(state, playerId);
      view.act = { kind, active: !state.choices[playerId], done: !!state.choices[playerId] };
    } else if (state.night && base.step) {
      const mine = state.dealt[playerId] === base.step.role;
      const done = !!state.night.done[playerId];
      view.act = { kind: mine ? kind : 'none', active: mine && kind !== 'none' && !done, done };
    }
  }
  return view;
}

export function tvView(state) {
  return common(state);
}

export function hostActions(state) {
  const pass = state.mode === 'pass';
  switch (state.phase) {
    case 'look':
      return pass ? [] : [{ type: 'beginNight', label: 'Start the night', tone: 'primary' }];
    case 'night':
      return pass ? [] : [{ type: 'endNight', label: 'End the night now', tone: 'secondary', confirm: 'Skip the rest of the night?' }];
    case 'day':
      return [
        state.timer && state.timer.paused
          ? { type: 'resume', label: 'Resume', tone: 'secondary' }
          : { type: 'pause', label: 'Pause', tone: 'secondary' },
        { type: 'addMinute', label: '+1 min', tone: 'secondary' },
        { type: 'startVote', label: 'Vote now', tone: 'primary' },
      ];
    case 'vote':
      return pass ? [] : [{ type: 'closeVote', label: 'Count the votes', tone: 'secondary', confirm: 'Count the votes now?' }];
    case 'reveal':
      return [
        { type: 'nextBeat', label: 'Next', tone: 'primary' },
        state.timer && state.timer.paused
          ? { type: 'resume', label: 'Resume', tone: 'secondary' }
          : { type: 'pause', label: 'Pause', tone: 'secondary' },
      ];
    case 'result':
      return [{ type: 'nextRound', label: state.round >= state.options.rounds ? 'Final scores' : 'Next round', tone: 'primary' }];
    case 'final':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

// One phone: every player in seat order for each private step, villagers and
// all, so who holds a power never shows in who gets the phone.
export function passTurn(state) {
  if (state.mode !== 'pass') return null;
  const pending = { look: state.looked, night: state.choices, dawn: state.dawnDone, vote: state.votes }[state.phase];
  if (!pending) return null;
  return ids(state).find((id) => !pending[id]) || null;
}

/* bots */

function pickOne(arr, rng) {
  return arr[Math.floor(rng() * arr.length)];
}

function randomChoice(state, id, rng) {
  const kind = abilityOf(state, id);
  const others = ids(state).filter((x) => x !== id);
  switch (kind) {
    case 'oracle':
      return rng() < 0.5 ? { player: pickOne(others, rng) } : { middle: sample([0, 1, 2], 2, rng) };
    case 'pickpocket':
      return { player: pickOne(others, rng) };
    case 'prankster':
      return { players: sample(others, 2, rng) };
    case 'sleepwalker':
    case 'wolf':
      return { middle: [Math.floor(rng() * 3)] };
    default:
      return { skip: true };
  }
}

export function bot(state, playerId, ctx) {
  if (playerId === null) {
    const acts = hostActions(state);
    return acts.length ? { type: pickOne(acts, ctx.rng).type, payload: null } : null;
  }
  if (!inGame(state, playerId)) return null;
  switch (state.phase) {
    case 'look':
      return state.looked[playerId] ? null : { type: 'look' };
    case 'night': {
      if (state.mode === 'pass') {
        if (state.choices[playerId]) return null;
        return { type: 'night', payload: ctx.rng() < 0.15 ? { skip: true } : randomChoice(state, playerId, ctx.rng) };
      }
      const steps = stepsOf(state.deck);
      const mine = state.night && state.dealt[playerId] === steps[state.night.i];
      if (!mine || state.night.done[playerId] || abilityOf(state, playerId) === 'none') return null;
      return { type: 'night', payload: randomChoice(state, playerId, ctx.rng) };
    }
    case 'dawn':
      return state.dawnDone[playerId] ? null : { type: 'dawnSeen' };
    case 'vote': {
      if (state.votes[playerId]) return null;
      return { type: 'vote', payload: pickOne(ids(state).filter((x) => x !== playerId), ctx.rng) };
    }
    default:
      return null;
  }
}
