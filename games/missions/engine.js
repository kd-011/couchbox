// Missions: a team-vote social deduction game. A few players are secretly
// saboteurs. Each round a rotating leader proposes a team, everyone votes
// approve or reject at once, and an approved team plays pass or fail in
// secret. First side to three missions wins. Five rejected teams in a row
// hands the saboteurs the game.
// Phases: roles -> team -> vote -> voteResult -> (team | mission) ->
// missionResult -> (team | hunt) -> final -> (playAgain) roles
//
// Secrecy model: state.roles holds everyone's true role for the whole game,
// server-side only. A saboteur's view lists their fellow saboteurs, the scout's
// view lists all of them, and no other view or the TV ever carries a role until
// state.final. A vote is hidden until the last one is in; a mission's cards are
// kept per player in state.cards only until the team is done, then published as
// one shuffled list with no names.
import {
  shuffle, clamp, fail, addScore, leaderboard,
  sip, shot, shotRoulette, isDrinking, isDeadly, deadlyCard, stat, gameOver,
} from '../_kit/kit.js';

export const MAX_REJECTS = 5;
const WINS = 3;

export const meta = {
  id: 'missions',
  name: 'Missions',
  emoji: '🕵️',
  tagline: 'Pick the team, vote on it, and work out who is sabotaging the mission.',
  blurb: 'A team-vote social deduction game for five to ten: hidden saboteurs, a rotating leader, a vote on every team and a secret pass or fail from the people sent. First side to three missions wins.',
  minPlayers: 5,
  maxPlayers: 10,
  order: 170,
  accent: '#22b8cf',
  pitch: 'Vote on the team, then find who sabotaged the mission',
  minutes: [20, 35],
  vibes: ['bluff'],
  modes: ['pass', 'room'],
  variants: {
    standard: 'The winning side scores 2 each. A hunter who names the scout scores 1 more.',
    drinking: 'A failed mission: its team sips. A rejected team: its leader sips. The losing side drinks 2.',
    deadly: 'The mission that hands over the win spins the wheel on its team. A fifth rejected team costs the leader a shot.',
  },
  options: [
    {
      key: 'extras', label: 'Extra roles', type: 'choice', default: 'none',
      choices: [{ value: 'none', label: 'None' }, { value: 'scout', label: 'Scout' }, { value: 'both', label: 'Scout and Hunter' }],
      help: 'The scout knows the saboteurs. The hunter is a saboteur who can steal the win by naming the scout.',
    },
  ],
  howto: [
    'The leader picks a team and everyone votes on it',
    'The team plays pass or fail in secret. One fail sinks it',
    'First side to three missions wins. Find the saboteurs',
  ],
};

const TEAMS = {
  5: [2, 3, 2, 3, 3],
  6: [2, 3, 4, 3, 4],
  7: [2, 3, 3, 4, 4],
  8: [3, 4, 4, 5, 5],
  9: [3, 4, 4, 5, 5],
  10: [3, 4, 4, 5, 5],
};
const SABOTEURS = { 5: 2, 6: 2, 7: 3, 8: 3, 9: 3, 10: 4 };

// Saboteurs, team size per mission and fails needed to sink each mission for
// n players. The fourth mission needs two fails from seven players up.
export function plan(n) {
  const c = clamp(n, 5, 10);
  return { saboteurs: SABOTEURS[c], teams: TEAMS[c].slice(), fails: [1, 1, 1, c >= 7 ? 2 : 1, 1] };
}

const ids = (s) => s.players.map((p) => p.id);
const inGame = (s, id) => s.players.some((p) => p.id === id);
const isBad = (s, id) => s.roles[id] === 'saboteur' || s.roles[id] === 'hunter';
const badIds = (s) => ids(s).filter((id) => isBad(s, id));
const goodIds = (s) => ids(s).filter((id) => !isBad(s, id));
const teamSize = (s) => Math.min(s.plan.teams[s.mission], s.players.length);
const huntInPlay = (s) => Object.values(s.roles).includes('hunter');

// Pass and play has no leader's phone: the shared screen picks the team.
const leading = (s, a) => (s.mode === 'pass' ? a.from == null && !!a.host : a.from === s.leader);

function startMission(state) {
  state.draft = [];
  state.votes = {};
  state.cards = {};
  state.team = [];
  state.voteResult = null;
  state.missionResult = null;
  state.phase = 'team';
}

function nextLeader(state) {
  const i = state.order.indexOf(state.leader);
  state.leader = state.order[(i + 1) % state.order.length];
}

// Fresh roles for everyone currently in the game (init and playAgain).
function dealNewGame(state, ctx) {
  for (const id of state.waiting) {
    if (!inGame(state, id)) {
      const p = ctx.players.find((x) => x.id === id);
      if (p) state.players.push({ id: p.id, name: p.name, color: p.color });
    }
  }
  state.waiting = [];
  const shuffled = shuffle(ids(state), ctx.rng);
  state.plan = plan(shuffled.length);
  const { extras } = state.options;
  const bad = shuffled.slice(0, state.plan.saboteurs);
  const rest = shuffled.slice(state.plan.saboteurs);
  const roles = {};
  bad.forEach((id, i) => { roles[id] = i === 0 && extras === 'both' ? 'hunter' : 'saboteur'; });
  rest.forEach((id, i) => { roles[id] = i === 0 && extras !== 'none' ? 'scout' : 'crew'; });
  state.roles = roles;
  state.seen = {};
  state.order = shuffle(ids(state), ctx.rng);
  state.leader = state.order[0];
  state.mission = 0;
  state.rejects = 0;
  state.wins = { crew: 0, saboteurs: 0 };
  state.results = [];
  state.log = [];
  state.winner = null;
  state.final = null;
  state.gameNo = (state.gameNo || 0) + 1;
  state.gameKey = `${ctx.now}-${state.gameNo}`;
  startMission(state);
  state.phase = 'roles';
}

export function init(ctx) {
  const state = {
    phase: 'roles',
    players: ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    waiting: [],
    scores: {},
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  dealNewGame(state, ctx);
  return state;
}

function resolveVote(state) {
  const votes = {};
  for (const id of ids(state)) votes[id] = state.votes[id] === 'approve' ? 'approve' : 'reject';
  const yes = Object.values(votes).filter((v) => v === 'approve').length;
  const approved = yes * 2 > ids(state).length;
  state.log.push({ mission: state.mission, leader: state.leader, team: state.draft.slice(), votes, approved, result: null });
  const drinks = [];
  if (approved) {
    state.rejects = 0;
    state.team = state.draft.slice();
  } else {
    state.rejects += 1;
    const last = state.rejects >= MAX_REJECTS;
    if (last) state.winner = 'saboteurs';
    drinks.push(last && isDeadly(state) ? shot(state, state.leader, 'five rejected teams') : sip(state, state.leader, 1, 'team rejected'));
  }
  state.votes = {};
  state.voteResult = { approved, votes, rejects: state.rejects, drinks: drinks.filter(Boolean) };
  state.phase = 'voteResult';
}

function resolveMission(state, ctx) {
  const team = state.team;
  const cards = shuffle(team.map((id) => state.cards[id] || 'success'), ctx.rng);
  const fails = cards.filter((c) => c === 'fail').length;
  const needed = state.plan.fails[state.mission];
  const success = fails < needed;
  state.wins[success ? 'crew' : 'saboteurs'] += 1;
  state.results.push(success ? 'success' : 'fail');
  const drinks = [];
  if (!success) {
    for (const id of team) drinks.push(sip(state, id, 1, 'mission failed'));
    if (state.wins.saboteurs >= WINS && isDeadly(state)) drinks.push(...shotRoulette(state, team, 'the last mission failed', ctx.rng, { title: 'Sabotage', sub: 'The last mission failed' }));
  }
  state.log[state.log.length - 1].result = { success, fails, needed, cards };
  state.missionResult = { success, fails, needed, cards, drinks: drinks.filter(Boolean) };
  state.cards = {};
  if (state.wins.saboteurs >= WINS) state.winner = 'saboteurs';
  else if (state.wins.crew >= WINS && !huntInPlay(state)) state.winner = 'crew';
  state.phase = 'missionResult';
}

function finalize(state, winner, reason, hunt = null) {
  state.winner = winner;
  const bad = badIds(state);
  const good = goodIds(state);
  const winners = winner === 'crew' ? good : bad;
  const losers = winner === 'crew' ? bad : good;
  // Points in every tier (Party Night ranks on them). Every role is public from
  // here, so the drinks and award stats are safe now.
  for (const id of winners) addScore(state, id, 2);
  if (hunt && hunt.hit) addScore(state, hunt.hunter, 1);
  if (winner === 'saboteurs') for (const id of bad) stat(state, id, 'liar');
  else {
    for (const id of good) {
      if (state.log.some((e) => e.votes[id] === 'reject' && e.team.some((t) => isBad(state, t)))) stat(state, id, 'sleuth');
    }
  }
  const drinks = isDrinking(state) ? losers.map((id) => sip(state, id, 2, 'lost the missions')).filter(Boolean) : [];
  state.final = { winner, reason, roles: { ...state.roles }, hunt, drinks };
  state.phase = 'final';
  gameOver(state);
}

function startHunt(state) {
  state.phase = 'hunt';
}

function afterVoteOrMission(state, ctx) {
  // Shared by the host's Continue after a vote result and after a mission result.
  if (state.phase === 'voteResult') {
    if (state.winner) return finalize(state, state.winner, 'rejects');
    if (state.voteResult.approved) {
      state.phase = 'mission';
      state.cards = {};
      return undefined;
    }
    nextLeader(state);
    startMission(state);
    return undefined;
  }
  if (state.winner) return finalize(state, state.winner, 'missions');
  if (state.wins.crew >= WINS) return startHunt(state);
  state.mission += 1;
  nextLeader(state);
  deadlyCard(state, ctx.rng);
  startMission(state);
  return undefined;
}

export function act(state, a, ctx) {
  const { type, payload, from, host } = a;
  switch (type) {
    case 'seen':
      if (state.phase !== 'roles') return fail('The roles are already out.');
      if (!inGame(state, from)) return fail('You are not in this game.');
      state.seen[from] = true;
      if (ids(state).every((id) => state.seen[id])) state.phase = 'team';
      return undefined;
    case 'begin':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'roles') return fail('The roles are already out.');
      state.phase = 'team';
      return undefined;
    case 'pick': {
      if (state.phase !== 'team') return fail('Not picking a team right now.');
      if (!leading(state, a)) return fail(state.mode === 'pass' ? 'The shared screen picks the team.' : 'Only the leader picks the team.');
      if (typeof payload !== 'string' || !inGame(state, payload)) return fail('Pick a player.');
      if (state.draft.includes(payload)) state.draft = state.draft.filter((id) => id !== payload);
      else if (state.draft.length >= teamSize(state)) return fail(`The team is full at ${teamSize(state)}. Take someone off first.`);
      else state.draft.push(payload);
      return undefined;
    }
    case 'propose':
      if (state.phase !== 'team') return fail('Not picking a team right now.');
      if (!leading(state, a)) return fail('Only the leader sends the team.');
      if (state.draft.length !== teamSize(state)) return fail(`Pick exactly ${teamSize(state)} for this mission.`);
      state.phase = 'vote';
      state.votes = {};
      return undefined;
    case 'vote': {
      if (state.phase !== 'vote') return fail('Voting is not open.');
      if (!inGame(state, from)) return fail('You are not in this game.');
      if (payload !== 'approve' && payload !== 'reject') return fail('Approve or reject.');
      if (state.votes[from] === payload) return undefined;
      if (state.votes[from]) return fail('You have already voted.');
      state.votes[from] = payload;
      if (ids(state).every((id) => state.votes[id])) resolveVote(state);
      return undefined;
    }
    case 'closeVote':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'vote') return fail('Voting is not open.');
      resolveVote(state);
      return undefined;
    case 'play': {
      if (state.phase !== 'mission') return fail('No mission is under way.');
      if (!state.team.includes(from)) return fail('You are not on this team.');
      if (payload !== 'success' && payload !== 'fail') return fail('Pass or fail.');
      if (payload === 'fail' && !isBad(state, from)) return fail('The crew always back the mission.');
      if (state.cards[from] === payload) return undefined;
      if (state.cards[from]) return fail('You have already played.');
      state.cards[from] = payload;
      if (state.team.every((id) => state.cards[id])) resolveMission(state, ctx);
      return undefined;
    }
    case 'closeMission':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'mission') return fail('No mission is under way.');
      resolveMission(state, ctx);
      return undefined;
    case 'continue':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'voteResult' && state.phase !== 'missionResult') return fail('Nothing to continue.');
      return afterVoteOrMission(state, ctx);
    case 'skipLeader':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'team') return fail('Not picking a team right now.');
      nextLeader(state);
      state.draft = [];
      return undefined;
    case 'hunt': {
      if (state.phase !== 'hunt') return fail('It is not time to hunt.');
      if (!inGame(state, from) || state.roles[from] !== 'hunter') return fail('Only the hunter can name the scout.');
      if (typeof payload !== 'string' || !inGame(state, payload) || isBad(state, payload)) return fail('Pick one of the crew.');
      const scout = ids(state).find((id) => state.roles[id] === 'scout') || null;
      const hit = state.roles[payload] === 'scout';
      finalize(state, hit ? 'saboteurs' : 'crew', hit ? 'hunt' : 'missions', { hunter: from, guess: payload, scout, hit });
      return undefined;
    }
    case 'skipHunt':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'hunt') return fail('It is not time to hunt.');
      finalize(state, 'crew', 'missions', {
        hunter: ids(state).find((id) => state.roles[id] === 'hunter') || null,
        guess: null,
        scout: ids(state).find((id) => state.roles[id] === 'scout') || null,
        hit: false,
      });
      return undefined;
    case 'playAgain':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'final') return fail('The game is still going.');
      state.scores = {};
      dealNewGame(state, ctx);
      return undefined;
    default:
      return fail('Unknown move.');
  }
}

export function addPlayer(state, player) {
  if (!inGame(state, player.id) && !state.waiting.includes(player.id)) state.waiting.push(player.id);
}

export function removePlayer(state, id, ctx) {
  const wasLeader = state.leader === id;
  const at = state.order.indexOf(id);
  state.players = state.players.filter((p) => p.id !== id);
  state.order = state.order.filter((x) => x !== id);
  state.waiting = state.waiting.filter((x) => x !== id);
  delete state.roles[id];
  delete state.seen[id];
  delete state.votes[id];
  delete state.cards[id];
  state.draft = state.draft.filter((x) => x !== id);
  state.team = state.team.filter((x) => x !== id);
  if (wasLeader && state.order.length) {
    // Before a team is chosen the lead passes on; later, step back so the
    // next Continue lands on the same person it would have.
    const n = state.order.length;
    state.leader = state.phase === 'roles' || state.phase === 'team' ? state.order[at % n] : state.order[(at - 1 + n) % n];
    if (state.phase === 'team') state.draft = [];
  }
  if (state.phase === 'final' || !state.players.length) return;
  if (!badIds(state).length) return finalize(state, 'crew', 'walkout');
  if (!goodIds(state).length) return finalize(state, 'saboteurs', 'walkout');
  if (state.phase === 'roles' && ids(state).every((x) => state.seen[x])) state.phase = 'team';
  else if (state.phase === 'vote' && ids(state).every((x) => state.votes[x])) resolveVote(state);
  else if (state.phase === 'mission' && state.team.every((x) => state.cards[x])) resolveMission(state, ctx);
  else if (state.phase === 'hunt' && !huntInPlay(state)) finalize(state, 'crew', 'missions', null);
  return undefined;
}

export function passTurn(state) {
  switch (state.phase) {
    case 'roles': return ids(state).find((id) => !state.seen[id]) || null;
    case 'vote': return ids(state).find((id) => !state.votes[id]) || null;
    case 'mission': return state.team.find((id) => !state.cards[id]) || null;
    case 'hunt': return ids(state).find((id) => state.roles[id] === 'hunter') || null;
    default: return null;
  }
}

function common(state) {
  const teamNow = state.phase === 'mission' || state.phase === 'missionResult' ? state.team : state.draft;
  return {
    phase: state.phase,
    players: ids(state),
    waiting: state.waiting,
    mission: state.mission,
    plan: state.plan,
    results: state.results,
    passed: state.wins.crew,
    sunk: state.wins.saboteurs,
    leader: state.leader,
    teamSize: teamSize(state),
    team: teamNow,
    rejects: state.rejects,
    maxRejects: MAX_REJECTS,
    seenBy: state.phase === 'roles' ? ids(state).filter((id) => state.seen[id]) : [],
    voted: state.phase === 'vote' ? ids(state).filter((id) => state.votes[id]) : [],
    played: state.phase === 'mission' ? state.team.filter((id) => state.cards[id]) : [],
    voteResult: state.phase === 'voteResult' ? state.voteResult : null,
    missionResult: state.phase === 'missionResult' ? state.missionResult : null,
    log: state.log,
    saboteurCount: state.plan.saboteurs,
    scoutInPlay: state.options.extras !== 'none',
    hunterInPlay: state.options.extras === 'both',
    winner: state.winner || null,
    final: state.final || null,
    scores: leaderboard(state, ids(state)),
    deadly: {
      decisive: isDeadly(state) && state.wins.saboteurs === WINS - 1,
      lastReject: isDeadly(state) && state.rejects === MAX_REJECTS - 1,
    },
    toast: state.toast || null,
    gameKey: state.gameKey || '',
  };
}

export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null, waiting: true };
  const role = state.roles[playerId];
  const view = {
    ...base,
    me: playerId,
    myRole: role,
    myVote: state.votes[playerId] || null,
    myCard: state.cards[playerId] || null,
    seen: !!state.seen[playerId],
  };
  if (isBad(state, playerId)) view.mates = badIds(state).filter((id) => id !== playerId);
  if (role === 'scout') view.sees = badIds(state);
  if (state.phase === 'hunt' && role === 'hunter') view.targets = goodIds(state);
  return view;
}

export function tvView(state) {
  return common(state);
}

export function hostActions(state) {
  const room = state.mode === 'room';
  switch (state.phase) {
    case 'roles':
      return room ? [{ type: 'begin', label: 'Start anyway', tone: 'secondary', confirm: 'Start before everyone has seen their role?' }] : [];
    case 'team':
      return room ? [{ type: 'skipLeader', label: 'Pass the lead', tone: 'secondary', confirm: 'Hand the lead to the next player?' }] : [];
    case 'vote':
      return room ? [{ type: 'closeVote', label: 'Count votes now', tone: 'secondary', confirm: 'Count the votes now? Missing votes reject.' }] : [];
    case 'voteResult':
      return [{ type: 'continue', label: state.voteResult.approved ? 'Send the team' : state.winner ? 'Reveal the ending' : 'Next leader', tone: 'primary' }];
    case 'mission':
      return room ? [{ type: 'closeMission', label: 'Skip waiting', tone: 'secondary', confirm: 'Close the mission now? Missing cards count as pass.' }] : [];
    case 'missionResult':
      return [{ type: 'continue', label: state.winner ? 'Reveal the ending' : state.wins.crew >= WINS ? "Saboteurs' last call" : 'Next mission', tone: 'primary' }];
    case 'hunt':
      return room ? [{ type: 'skipHunt', label: 'Skip the guess', tone: 'secondary', confirm: 'End the game without the hunter naming the scout?' }] : [];
    case 'final':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

const pickRandom = (arr, rng) => arr[Math.floor(rng() * arr.length)];

// A leader's move: add someone to the team until it is full, then send it.
function leaderMove(state, rng) {
  const size = teamSize(state);
  if (state.draft.length >= size) return { type: 'propose', payload: null };
  return { type: 'pick', payload: pickRandom(ids(state).filter((id) => !state.draft.includes(id)), rng) };
}

export function bot(state, playerId, ctx) {
  const { rng } = ctx;
  if (playerId === null) {
    if (state.mode === 'pass') return state.phase === 'team' ? leaderMove(state, rng) : hostBot(state, rng);
    return hostBot(state, rng);
  }
  if (!inGame(state, playerId)) return null;
  switch (state.phase) {
    case 'roles':
      return state.seen[playerId] ? null : { type: 'seen', payload: null };
    case 'team':
      return state.mode === 'room' && state.leader === playerId ? leaderMove(state, rng) : null;
    case 'vote':
      return state.votes[playerId] ? null : { type: 'vote', payload: rng() < 0.6 ? 'approve' : 'reject' };
    case 'mission':
      if (!state.team.includes(playerId) || state.cards[playerId]) return null;
      return { type: 'play', payload: isBad(state, playerId) && rng() < 0.5 ? 'fail' : 'success' };
    case 'hunt':
      return state.roles[playerId] === 'hunter' ? { type: 'hunt', payload: pickRandom(goodIds(state), rng) } : null;
    default:
      return null;
  }
}

// The host's seat: always move the game on, and only rarely cut a wait short.
function hostBot(state, rng) {
  const acts = hostActions(state);
  if (!acts.length) return null;
  const primary = acts.find((x) => x.tone === 'primary');
  if (primary) return { type: primary.type, payload: null };
  return rng() < 0.15 ? { type: acts[0].type, payload: null } : null;
}
