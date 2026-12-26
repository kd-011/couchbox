// Never Have I Ever: one prompt per round, everyone secretly declares "I
// have" or "I haven't", then the room finds out who has.
// Phases: prompt -> reveal -> (next) prompt ... -> final. Deadly adds dare rounds.
import {
  pick, fail, addScore, leaderboard, SHOT_SIPS,
  sip, shot, isDeadly, deadlyMoment, deadlyCard, stat, gameOver,
} from '../_kit/kit.js';

export const meta = {
  id: 'nhie',
  name: 'Never Have I Ever',
  emoji: '🙊',
  tagline: 'Secretly confess, then see who else has.',
  blurb: 'A classic party confession game: read the prompt, say whether you have or haven’t done it, then see the split.',
  minPlayers: 2,
  maxPlayers: 16,
  order: 30,
  accent: '#4fd1c5',
  pitch: 'Confess in secret, then see who else has',
  minutes: [10, 30],
  vibes: ['silly'],
  modes: ['pass', 'room'],
  howto: [
    'Read the prompt out: never have I ever...',
    'Everyone answers I have or I haven\'t, honestly',
    'Reveal the split and see who has done it',
  ],
  variants: {
    standard: 'Say "I have" to a prompt and score a confession point. See who’s lived the wildest.',
    drinking: 'Everyone who says "I have" drinks 1.',
    deadly: 'The only one who has takes a shot. Dare rounds hand a dare to someone who has.',
  },
  options: [
    { key: 'rounds', label: 'Rounds', type: 'stepper', min: 5, max: 30, step: 1, default: 12, suffix: ' rounds' },
    { key: 'spicy', label: 'Spicy prompts', type: 'toggle', default: false },
  ],
};

// A custom pack replaces the built-in prompts outright (no separate spicy
// list of its own: the "Spicy prompts" option just has nothing extra to add
// while a pack is loaded).
export const pack = {
  label: 'Confession prompts',
  itemLabel: 'prompt',
  fields: [
    { key: 'prompt', label: 'Prompt', type: 'textarea', maxLength: 140, placeholder: 'e.g. forgotten a close friend’s birthday' },
  ],
  minItems: 8,
  maxItems: 150,
  aiHint: 'This is Never Have I Ever: each prompt finishes the sentence "Never have I ever...", written in the second half only (lowercase, no "Never have I ever" prefix), something a player may or may not have done. Invent prompts that fit the theme, playful rather than cruel.',
  apply(content, items) {
    return { prompts: items.map((it) => it.prompt), spicy: [] };
  },
};

// Curated packs (games/nhie/packs/): a pack's `spicy` list only plays with
// "Spicy prompts" on; a pack without one keeps the built-in spicy list.
export const curated = { spicyKeys: ['spicy'] };

const ids = (state) => state.players.map((p) => p.id);
const inGame = (state, id) => state.players.some((p) => p.id === id);

function pool(state, ctx) {
  const main = ctx.content.prompts || [];
  const spicy = state.options.spicy && ctx.content.spicy ? ctx.content.spicy : [];
  return spicy.length ? [...main, ...spicy] : main;
}

// Deadly only, never the first round and never twice running: a prompt from the
// dare pool, with its dare held back until the reveal.
const DARE_ODDS = 0.3;

function pickDare(state, ctx) {
  const dares = ctx.content.deadly || [];
  if (!dares.length || !isDeadly(state) || state.round < 2 || state.lastDare || ctx.rng() >= DARE_ODDS) return null;
  const unused = dares.filter((d) => !state.used.includes(d.prompt));
  const d = pick(unused.length ? unused : dares, ctx.rng);
  state.used = [...state.used.slice(-120), d.prompt];
  return d;
}

function pickPrompt(state, ctx) {
  const all = pool(state, ctx);
  const unused = all.filter((p) => !state.used.includes(p));
  const prompt = pick(unused.length ? unused : all, ctx.rng);
  state.used = [...state.used.slice(-120), prompt];
  return prompt;
}

function deal(state, ctx) {
  // Late joiners are dealt in from the next round.
  for (const id of state.waiting) if (!state.players.some((p) => p.id === id)) {
    const p = ctx.players.find((x) => x.id === id);
    if (p) state.players.push({ id: p.id, name: p.name, color: p.color });
  }
  state.waiting = [];
  state.promptId += 1;
  const dare = pickDare(state, ctx);
  state.dare = dare ? dare.dare : null;
  state.lastDare = !!dare;
  state.prompt = dare ? dare.prompt : pickPrompt(state, ctx);
  state.prevScores = Object.fromEntries(ids(state).map((id) => [id, state.scores[id] || 0]));
  state.votes = {};
  state.passHas = [];
  state.result = null;
  state.phase = 'prompt';
}

export function init(ctx) {
  const state = {
    phase: 'prompt',
    round: 1,
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    waiting: [],
    used: [],
    scores: {},
    promptId: 0,
    prompt: null,
    dare: null,
    lastDare: false,
    prevScores: {},
    votes: {},
    passHas: [],
    result: null,
    final: null,
    // Unique per game, so a once-only moment never mistakes this game's rounds for an earlier game's.
    gameKey: String(ctx.now),
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  deal(state, ctx);
  return state;
}

// A rule shot with its own takeover title. The line is written here (not
// left to the runtime) so the moment names the player on every path.
function namedShot(state, id, why, title, sub) {
  const e = shot(state, id, why);
  if (e && isDeadly(state) && e.unit !== 'forfeit') {
    const text = e.unit === 'shot' ? 'takes a shot' : `drinks ${SHOT_SIPS} instead (shot cap)`;
    deadlyMoment(state, { kind: 'shot', title, sub, targets: [id], lines: [{ playerId: id, text }] });
  }
  return e;
}

function revealRound(state, ctx) {
  const everyone = ids(state);
  const hasIds = state.mode === 'pass'
    ? state.passHas.filter((id) => everyone.includes(id))
    : everyone.filter((id) => state.votes[id] === true);
  // Deadly: the only one at a table of 3+ who has done it takes a shot.
  const lonely = isDeadly(state) && hasIds.length === 1 && everyone.length >= 3;
  const drinks = [];
  for (const id of hasIds) {
    addScore(state, id, 1); // a confession point, every tier
    stat(state, id, 'guilty');
    drinks.push(lonely
      ? namedShot(state, id, 'lonely confession', 'Lonely Confession', 'The only one who has: take a shot')
      : sip(state, id, 1, 'said "I have"'));
  }
  // The dare goes to one of the people who has; the sip is theirs to dodge by doing it.
  const dare = state.dare && isDeadly(state) && hasIds.length
    ? { text: state.dare, targetId: hasIds[ctx ? Math.floor(ctx.rng() * hasIds.length) : 0], status: 'open' }
    : null;
  state.result = { hasIds, lonely, dare, drinks: drinks.filter(Boolean) };
  state.phase = 'reveal';
}

function finish(state) {
  const board = leaderboard(state, ids(state));
  const drinks = [];
  const max = board.length ? board[0].score : 0;
  if (max > 0) for (const r of board) if (r.score === max) drinks.push(sip(state, r.id, 3, `most confessions (${max})`));
  state.final = { board, winners: max > 0 ? board.filter((r) => r.score === max).map((r) => r.id) : [], drinks: drinks.filter(Boolean) };
  state.phase = 'final';
  gameOver(state, board);
}

export function act(state, a, ctx) {
  switch (a.type) {
    case 'vote': {
      if (state.phase !== 'prompt') return fail('Not answering right now.');
      if (state.mode !== 'room') return fail('On one phone the host marks everyone’s answer.');
      if (!inGame(state, a.from)) return fail('You are not in this round.');
      if (!a.payload || typeof a.payload !== 'object') return fail('Bad answer.');
      if (a.payload.promptId !== state.promptId) return; // stale tap, ignore quietly
      if (typeof a.payload.has !== 'boolean') return fail('Bad answer.');
      state.votes[a.from] = a.payload.has;
      if (ids(state).every((id) => state.votes[id] !== undefined)) revealRound(state, ctx);
      return;
    }
    case 'markPass': {
      if (state.phase !== 'prompt') return fail('Not answering right now.');
      if (state.mode !== 'pass') return fail('Players answer on their own phones in a room.');
      if (!a.host) return fail('Only the shared screen can mark answers.');
      if (!a.payload || typeof a.payload !== 'object') return fail('Bad mark.');
      if (a.payload.promptId !== state.promptId) return; // stale tap, ignore quietly
      const pid = a.payload.playerId;
      if (typeof pid !== 'string' || !inGame(state, pid)) return fail('Pick a player in this round.');
      if (state.passHas.includes(pid)) state.passHas = state.passHas.filter((id) => id !== pid);
      else state.passHas.push(pid);
      return;
    }
    case 'reveal':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'prompt') return fail('Already revealed.');
      revealRound(state, ctx);
      return;
    case 'dare': {
      const d = state.phase === 'reveal' && state.result ? state.result.dare : null;
      if (!d) return fail('There is no dare to mark.');
      if (d.status !== 'open') return fail('That dare is already marked.');
      if (!a.host && a.from !== d.targetId) return fail('Only the person dared or the host can mark it.');
      if (a.payload !== 'did' && a.payload !== 'skip') return fail('Mark it done or skipped.');
      if (a.payload === 'did') {
        addScore(state, d.targetId, 1);
        stat(state, d.targetId, 'brave');
        d.status = 'done';
      } else {
        stat(state, d.targetId, 'chicken');
        d.status = 'skipped';
        const e = sip(state, d.targetId, 2, 'skipped the dare');
        if (e) state.result.drinks.push(e);
      }
      return;
    }
    case 'next':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'reveal') return fail('Reveal this round first.');
      if (state.round >= state.options.rounds) { finish(state); return; }
      state.round += 1;
      deadlyCard(state, ctx.rng);
      deal(state, ctx);
      return;
    case 'playAgain':
      if (!a.host) return fail('Only the host can do that.');
      if (state.phase !== 'final') return fail('The game is still going.');
      state.scores = {};
      state.round = 1;
      state.lastDare = false;
      state.gameKey = String(ctx.now);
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
  state.players = state.players.filter((p) => p.id !== id);
  state.waiting = state.waiting.filter((x) => x !== id);
  delete state.votes[id];
  state.passHas = state.passHas.filter((x) => x !== id);
  if (state.result && state.result.dare && state.result.dare.targetId === id && state.result.dare.status === 'open') state.result.dare = null;
  if (state.phase === 'prompt' && state.mode === 'room' && state.players.length && ids(state).every((x) => state.votes[x] !== undefined)) {
    revealRound(state, ctx);
  }
  if (state.players.length < meta.minPlayers && state.phase !== 'final') finish(state);
}

function common(state) {
  return {
    phase: state.phase,
    round: state.round,
    rounds: state.options.rounds,
    players: ids(state),
    waiting: state.waiting,
    prompt: state.prompt,
    promptId: state.promptId,
    gameKey: state.gameKey || '',
    answered: state.mode === 'room' ? ids(state).filter((id) => state.votes[id] !== undefined) : [],
    passHas: state.mode === 'pass' ? state.passHas : [],
    scores: leaderboard(state, ids(state)),
    prevScores: state.prevScores,
    dareRound: state.dare !== null && state.phase === 'prompt' && isDeadly(state),
    result: state.phase === 'reveal' ? state.result : null,
    final: state.final,
  };
}

export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null, watching: true };
  const voted = Object.prototype.hasOwnProperty.call(state.votes, playerId);
  return { ...base, me: playerId, myVote: voted ? state.votes[playerId] : null };
}

export function tvView(state) {
  return common(state);
}

export function hostActions(state) {
  switch (state.phase) {
    case 'prompt':
      return state.mode === 'pass'
        ? [{ type: 'reveal', label: 'Reveal', tone: 'primary' }]
        : [{ type: 'reveal', label: 'Reveal now', tone: 'secondary', confirm: 'Reveal before everyone has answered?' }];
    case 'reveal': {
      const open = state.result && state.result.dare && state.result.dare.status === 'open';
      const next = { type: 'next', label: state.round >= state.options.rounds ? 'See the results' : 'Next prompt', tone: open ? 'secondary' : 'primary' };
      return open
        ? [{ type: 'dare', label: 'Did the dare', payload: 'did', tone: 'primary' }, { type: 'dare', label: 'Skipped it', payload: 'skip', tone: 'secondary' }, next]
        : [next];
    }
    case 'final':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

// Never Have I Ever has no privacy need on one phone: everyone's at the
// table, so there is never a private pass-the-phone step.
export function passTurn() {
  return null;
}

export function bot(state, playerId, ctx) {
  if (playerId === null) {
    if (state.phase === 'prompt' && state.mode === 'pass') {
      if (!ids(state).length || ctx.rng() < 0.25) return { type: 'reveal', payload: null };
      return { type: 'markPass', payload: { promptId: state.promptId, playerId: pick(ids(state), ctx.rng) } };
    }
    const acts = hostActions(state);
    if (!acts.length) return null;
    const a = pick(acts, ctx.rng);
    return { type: a.type, payload: a.payload ?? null };
  }
  if (!inGame(state, playerId)) return null;
  const dare = state.phase === 'reveal' && state.result ? state.result.dare : null;
  if (dare && dare.status === 'open' && dare.targetId === playerId) return { type: 'dare', payload: ctx.rng() < 0.7 ? 'did' : 'skip' };
  if (state.phase === 'prompt' && state.mode === 'room' && state.votes[playerId] === undefined) {
    return { type: 'vote', payload: { promptId: state.promptId, has: ctx.rng() < 0.5 } };
  }
  return null;
}
