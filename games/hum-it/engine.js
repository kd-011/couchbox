// Hum It: one player hums, whistles or la-las a song, with no words, and their
// team shouts guesses. The hummer's phone shows the title and taps Got it or
// Skip against a timer. When the timer ends the other team gets one guess at
// the song that was on screen: a steal.
// Phases: teams (one phone, 4+ players) -> ready -> count (rooms only) -> play ->
// steal -> turnEnd -> ready ... -> final -> (playAgain) ready
//
// Secrecy: state.song and state.deck are server-side only. The live song reaches
// exactly one screen, the hummer's own playerView. A song that was got is public
// the moment it lands; a skipped one stays hidden until the turn's recap.
import {
  shuffle, clamp, fail, toast, addScore, leaderboard,
  sip, shot, isDrinking, isDeadly, deadlyMoment, lastPlaceShot, teamSip, teamShot, deadlyCard, stat, gameOver,
  startTimer, pauseTimer, resumeTimer, stopTimer, timerDeadline,
} from '../_kit/kit.js';

export const meta = {
  id: 'hum-it',
  name: 'Hum It',
  emoji: '🎶',
  tagline: 'Hum the song, no words. Your team shouts the answer before time runs out.',
  blurb: 'A music round for the sofa: one player hums, whistles or la-las a song for their team, who shout guesses. Got it, skip, and a steal for the other team when the clock ends.',
  minPlayers: 3,
  maxPlayers: 16,
  order: 180,
  accent: '#9775fa',
  pitch: 'Hum a song, your team names it, the other can steal',
  minutes: [15, 30],
  vibes: ['silly'],
  modes: ['pass', 'room'],
  teams: true,
  howto: [
    'Hum, whistle or la-la the song on your phone. No words',
    'Your team shouts guesses. Tap Got it for each right one',
    'When time is up the other team gets one guess to steal',
  ],
  variants: {
    standard: 'A point for each song your team names, and one for a steal.',
    drinking: 'Skips and stolen songs cost sips. A turn with no song is 3.',
    deadly: 'Hum a whole turn with no song across and take a shot.',
  },
  options: [
    { key: 'seconds', label: 'Turn length', type: 'stepper', min: 15, max: 120, step: 15, default: 60, suffix: 's' },
    { key: 'turns', label: 'Turns each', type: 'stepper', min: 1, max: 3, step: 1, default: 2 },
  ],
};

// Curated packs (games/hum-it/packs/) need no code here; this only names one
// item in the pack picker.
export const curated = { itemLabel: 'song' };

const COUNT_MS = 3_000;
const STEAL_MS = 15_000;
const SKIP_SIPS = 1;
const STEAL_SIPS = 1;
const BLANK_SIPS = 3;
const LAST_PLACE_SIPS = 3;
const PASS_TEAMS_FROM = 4; // one phone: this many players or more split into two teams
const MIN_TEAM = 2; // a team of one has nobody to guess its hum
const PASS_TEAMS = [
  { id: 'team-1', name: 'Team Blue', color: '#5b8cff' },
  { id: 'team-2', name: 'Team Red', color: '#ff5d73' },
];

const ids = (state) => state.players.map((p) => p.id);
const inGame = (state, id) => state.players.some((p) => p.id === id);
const hummerId = (state) => state.queue[state.turnIndex] ?? null;
const unitOf = (state, playerId) => state.units.find((u) => u.memberIds.includes(playerId)) || null;
const unitById = (state, id) => state.units.find((u) => u.id === id) || null;
const nameOf = (state, id) => (state.players.find((p) => p.id === id) || {}).name || 'Someone';

function soloUnits(players) {
  return players.map((p) => ({ id: p.id, name: p.name, color: p.color, memberIds: [p.id] }));
}

function autoTeams(state, ctx) {
  const shuffled = shuffle(ids(state), ctx.rng);
  state.units = PASS_TEAMS.map((t) => ({ ...t, memberIds: [] }));
  shuffled.forEach((id, i) => state.units[i % 2].memberIds.push(id));
}

function buildDeck(ctx) {
  const seen = new Set();
  const songs = [];
  for (const s of (ctx.content && ctx.content.songs) || []) {
    if (!s || typeof s.title !== 'string' || typeof s.artist !== 'string') continue;
    const key = `${s.title}|${s.artist}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    songs.push([s.title, s.artist]);
  }
  return shuffle(songs, ctx.rng);
}

function nextSong(state, ctx) {
  if (state.deckPos >= state.deck.length) {
    state.deck = buildDeck(ctx);
    state.deckPos = 0;
  }
  const [title, artist] = state.deck[state.deckPos++] || ['Any song you know', ''];
  state.songId += 1;
  state.song = { id: state.songId, title, artist };
}

// Every player hums once a lap. With teams the sides alternate, and a smaller
// team's members hum again so each team gets as many turns as the biggest.
function buildQueue(state, ctx) {
  const laps = clamp(Number(state.options.turns) || 2, 1, 3);
  const queue = [];
  if (!state.teamsOn) {
    for (let lap = 0; lap < laps; lap++) queue.push(...shuffle(ids(state), ctx.rng));
    return queue;
  }
  const teams = shuffle(state.units.filter((u) => u.memberIds.length), ctx.rng);
  const rosters = teams.map((t) => shuffle(t.memberIds, ctx.rng));
  const slots = Math.max(...rosters.map((r) => r.length));
  const at = teams.map(() => 0);
  for (let lap = 0; lap < laps; lap++) {
    for (let i = 0; i < slots; i++) teams.forEach((t, ti) => queue.push(rosters[ti][at[ti]++ % rosters[ti].length]));
  }
  return queue;
}

function startRotation(state, ctx) {
  state.queue = buildQueue(state, ctx);
  state.turnIndex = 0;
  state.phase = 'ready';
  state.turn = null;
  state.song = null;
  state.final = null;
  state.prev = {};
  stopTimer(state);
}

export function init(ctx) {
  const players = ctx.players.map((p) => ({ id: p.id, name: p.name, color: p.color }));
  const state = {
    phase: 'ready',
    players,
    teamsOn: false,
    units: [],
    queue: [],
    turnIndex: 0,
    deck: [],
    deckPos: 0,
    songId: 0,
    song: null,
    turn: null,
    scores: {},
    prev: {},
    final: null,
    timer: null,
    mode: ctx.mode,
    variant: ctx.variant,
    options: ctx.options,
  };
  const given = ctx.mode === 'room' && ctx.teams && ctx.teams.length >= 2
    ? ctx.teams.map((t) => ({ id: t.id, name: t.name, color: t.color, memberIds: t.memberIds.filter((id) => players.some((p) => p.id === id)) }))
    : null;
  if (given && given.every((t) => t.memberIds.length >= MIN_TEAM)) {
    state.teamsOn = true;
    state.units = given;
  } else if (ctx.mode === 'pass' && players.length >= PASS_TEAMS_FROM) {
    state.teamsOn = true;
    autoTeams(state, ctx);
    state.phase = 'teams';
  } else {
    state.units = soloUnits(players);
  }
  state.deck = buildDeck(ctx);
  if (state.phase !== 'teams') startRotation(state, ctx);
  return state;
}

function startTurn(state, ctx) {
  const h = hummerId(state);
  const unit = unitOf(state, h);
  state.turn = { hummer: h, unit: unit.id, played: [], drinks: [], guessers: [] };
  state.prev = { ...state.scores };
  // One phone: the runner puts the hand-over gate back up after every timer,
  // so a count-in would cost the hummer a tap as the turn starts. The gate
  // before Start is their ready beat.
  if (state.mode === 'pass') return beginPlay(state, ctx);
  state.phase = 'count';
  startTimer(state, COUNT_MS, ctx.now, 'go');
}

function beginPlay(state, ctx) {
  nextSong(state, ctx);
  startTimer(state, state.options.seconds * 1000, ctx.now, 'timeUp');
  state.phase = 'play';
}

// One phone: the table's guess is spoken while the hand-over gate is up, so the
// steal waits for the hummer instead of racing a clock.
function endPlay(state, ctx) {
  state.phase = 'steal';
  if (state.mode === 'pass') stopTimer(state);
  else startTimer(state, STEAL_MS, ctx.now, 'stealEnd');
}

// The steal is settled: the last song goes to the stealing unit, or to nobody.
function settle(state, stolenBy) {
  const t = state.turn;
  const s = state.song;
  stopTimer(state);
  if (stolenBy) {
    t.played.push({ title: s.title, artist: s.artist, how: 'steal', by: stolenBy });
    addScore(state, stolenBy, 1);
    t.drinks.push(...teamSip(state, unitById(state, t.unit), STEAL_SIPS, 'song stolen'));
  } else {
    t.played.push({ title: s.title, artist: s.artist, how: 'miss' });
  }
  if (!t.played.some((p) => p.how === 'got')) {
    const e = isDeadly(state) ? shot(state, t.hummer, 'no song across') : sip(state, t.hummer, BLANK_SIPS, 'no song across');
    t.drinks.push(e);
    if (isDeadly(state) && e) deadlyMoment(state, { kind: 'shot', title: 'Hummed For Nothing', sub: 'A whole turn and no song got across' });
  }
  t.drinks = t.drinks.filter(Boolean);
  // Public now: the recap names every song, so crediting guessers can wait until here.
  for (const id of t.guessers) stat(state, id, 'guesser');
  state.song = null;
  state.phase = 'turnEnd';
}

// A Deadly card may turn up between turns, but not when someone leaves.
function advance(state, ctx, card = true) {
  state.turnIndex += 1;
  state.turn = null;
  state.song = null;
  stopTimer(state);
  if (state.turnIndex >= state.queue.length) return finish(state, ctx);
  state.phase = 'ready';
  if (card) deadlyCard(state, ctx.rng);
}

// The board gameOver wants is one row per player, so a team's score fans out to its members.
function playerBoard(state, table) {
  return table.flatMap((r) => (unitById(state, r.id).memberIds.map((id) => ({ id, score: r.score }))));
}

function finish(state, ctx) {
  stopTimer(state);
  const table = leaderboard(state, state.units.map((u) => u.id));
  const drinks = [];
  if (isDrinking(state) && table.length > 1 && table[0].score !== table[table.length - 1].score) {
    const low = table[table.length - 1].score;
    const lasts = table.filter((r) => r.score === low).map((r) => unitById(state, r.id));
    if (!isDeadly(state)) for (const u of lasts) drinks.push(...teamSip(state, u, LAST_PLACE_SIPS, 'last place'));
    else if (state.teamsOn) for (const u of lasts) drinks.push(...teamShot(state, u, 'last place'));
    else drinks.push(...lastPlaceShot(state, table, 'last place', ctx.rng));
  }
  state.final = { drinks: drinks.filter(Boolean) };
  state.phase = 'final';
  state.turn = null;
  state.song = null;
  gameOver(state, playerBoard(state, table));
}

const isHummer = (state, a) => a.from !== null && a.from === hummerId(state);

export function act(state, a, ctx) {
  const { type, payload, from, host } = a;
  switch (type) {
    case 'shuffleTeams':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'teams') return fail('Teams are already set.');
      autoTeams(state, ctx);
      return;
    case 'confirmTeams':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'teams') return fail('Teams are already set.');
      startRotation(state, ctx);
      return;
    case 'start':
      if (state.phase !== 'ready') return fail('A turn is already running.');
      if (!(host || isHummer(state, a))) return fail('Only the hummer or the host can start the turn.');
      startTurn(state, ctx);
      return;
    case 'go':
      if (a.system && state.phase === 'count') beginPlay(state, ctx);
      return;
    case 'got':
    case 'skip': {
      if (state.phase !== 'play') return fail('No song is being hummed.');
      if (!isHummer(state, a)) return fail('Only the hummer marks songs.');
      if (!payload || typeof payload !== 'object' || !Number.isInteger(payload.id)) return fail('That move is not valid.');
      // Two quick taps on one song must only count once.
      if (payload.id !== state.song.id) return;
      const t = state.turn;
      const { title, artist } = state.song;
      if (type === 'got') {
        let by = null;
        if (!state.teamsOn) {
          by = payload.by;
          if (typeof by !== 'string' || by === from || !inGame(state, by)) return fail('Pick who called it.');
          addScore(state, by, 1);
          t.guessers.push(by);
        }
        addScore(state, t.unit, 1);
        t.played.push({ title, artist, how: 'got', by });
      } else {
        t.played.push({ title, artist, how: 'skip' });
        const e = sip(state, t.hummer, SKIP_SIPS, 'skipped');
        if (e) {
          t.drinks.push(e);
          toast(state, e.unit === 'forfeit' ? `${nameOf(state, t.hummer)}: forfeit instead of a sip` : `${nameOf(state, t.hummer)} sips ${SKIP_SIPS}`, 'drink');
        }
      }
      nextSong(state, ctx);
      return;
    }
    case 'timeUp':
      if (a.system && state.phase === 'play') endPlay(state, ctx);
      return;
    case 'endTurn':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'play') return fail('No turn running.');
      endPlay(state, ctx);
      return;
    case 'steal': {
      if (state.phase !== 'steal') return fail('Nothing to steal right now.');
      if (!isHummer(state, a)) return fail('Only the hummer can call a steal.');
      const by = payload && payload.by;
      if (typeof by !== 'string' || by === state.turn.unit || !unitById(state, by)) return fail('Pick the team that stole it.');
      settle(state, by);
      return;
    }
    case 'noSteal':
      if (state.phase !== 'steal') return fail('Nothing to steal right now.');
      if (!(host || isHummer(state, a))) return fail('Only the hummer or the host can do that.');
      settle(state, null);
      return;
    case 'stealEnd':
      if (a.system && state.phase === 'steal') settle(state, null);
      return;
    case 'pause':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'play') return fail('No turn running.');
      pauseTimer(state, ctx.now);
      return;
    case 'resume':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'play') return fail('No turn running.');
      resumeTimer(state, ctx.now);
      return;
    case 'nextTurn':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'turnEnd') return fail('Finish this turn first.');
      advance(state, ctx);
      return;
    case 'skipTurn':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'ready') return fail('Only before a turn starts.');
      advance(state, ctx);
      return;
    case 'playAgain':
      if (!host) return fail('Only the host can do that.');
      if (state.phase !== 'final') return fail('The game is still going.');
      state.scores = {};
      if (state.teamsOn && state.mode === 'pass') {
        autoTeams(state, ctx);
        state.phase = 'teams';
        state.queue = [];
        state.final = null;
      } else {
        startRotation(state, ctx);
      }
      return;
    default:
      return fail('Unknown move.');
  }
}

export const deadline = timerDeadline;

// A late joiner takes the smaller team, and a place at the end of the order.
export function addPlayer(state, player) {
  if (inGame(state, player.id)) return;
  state.players.push({ id: player.id, name: player.name, color: player.color });
  if (state.teamsOn) {
    const smallest = state.units.reduce((a, b) => (a.memberIds.length <= b.memberIds.length ? a : b));
    smallest.memberIds.push(player.id);
  } else {
    state.units.push({ id: player.id, name: player.name, color: player.color, memberIds: [player.id] });
  }
  if (state.phase !== 'final' && state.phase !== 'teams') state.queue.push(player.id);
}

export function removePlayer(state, id, ctx) {
  if (!inGame(state, id)) return;
  const wasHummer = hummerId(state) === id;
  let before = 0;
  const queue = [];
  state.queue.forEach((pid, i) => {
    if (pid !== id) queue.push(pid);
    else if (i <= state.turnIndex) before += 1;
  });
  state.queue = queue;
  // Step back past everyone removed at or before the current turn, so the
  // next advance lands on whoever slid into the slot.
  state.turnIndex -= before;
  state.players = state.players.filter((p) => p.id !== id);
  for (const u of state.units) u.memberIds = u.memberIds.filter((m) => m !== id);
  state.units = state.units.filter((u) => u.memberIds.length);
  if (state.phase === 'final') return;
  if (state.players.length < 2 || (state.teamsOn && state.units.length < 2)) {
    finish(state, ctx);
    return;
  }
  if (state.phase === 'teams') {
    autoTeams(state, ctx);
    return;
  }
  if (wasHummer && state.phase !== 'turnEnd') advance(state, ctx, false);
}

function unitView(u) {
  return { id: u.id, name: u.name, color: u.color, memberIds: u.memberIds.slice() };
}

function common(state) {
  const t = state.turn;
  const h = t ? t.hummer : hummerId(state);
  const hu = t ? t.unit : (h && (unitOf(state, h) || {}).id) || null;
  const live = state.phase === 'play' || state.phase === 'steal';
  const table = leaderboard(state, state.units.map((u) => u.id));
  const got = t ? t.played.filter((p) => p.how === 'got') : [];
  return {
    phase: state.phase,
    players: ids(state),
    teamsOn: state.teamsOn,
    units: state.teamsOn ? state.units.map(unitView) : null,
    hummer: h,
    hummerUnit: hu,
    turnNo: Math.min(state.turnIndex + 1, state.queue.length),
    turnsTotal: state.queue.length,
    upNext: state.queue[state.turnIndex + 1] || null,
    timer: state.timer || null,
    got: got.length,
    skips: t ? t.played.filter((p) => p.how === 'skip').length : 0,
    // Songs that were got show as they land; skipped and unfinished ones wait for the recap.
    gotList: live ? got.map((p) => ({ title: p.title, artist: p.artist })) : null,
    stealers: state.phase === 'steal' ? state.units.map((u) => u.id).filter((id) => id !== hu) : null,
    recap: state.phase === 'turnEnd' && t ? { played: t.played, drinks: t.drinks } : null,
    table,
    scores: state.teamsOn ? playerBoard(state, table) : table,
    prev: state.prev || {},
    final: state.final,
    toast: state.toast || null,
  };
}

// The live song is only ever in the hummer's own view, from the first song to the end of the steal.
export function playerView(state, playerId) {
  const base = common(state);
  if (!inGame(state, playerId)) return { ...base, me: null, watching: true };
  const view = { ...base, me: playerId, isHummer: playerId === base.hummer };
  if (view.isHummer && state.song && (state.phase === 'play' || state.phase === 'steal')) {
    view.song = { id: state.song.id, title: state.song.title, artist: state.song.artist };
  }
  return view;
}

// The TV, and the shared phone in pass and play: never the song in play.
export function tvView(state) {
  return common(state);
}

export function hostActions(state) {
  switch (state.phase) {
    case 'teams':
      return [
        { type: 'shuffleTeams', label: 'Shuffle teams', tone: 'secondary' },
        { type: 'confirmTeams', label: 'Start the game', tone: 'primary' },
      ];
    case 'ready':
      return [
        { type: 'start', label: 'Start the turn', tone: 'primary' },
        { type: 'skipTurn', label: 'Skip this player', tone: 'secondary' },
      ];
    case 'play':
      return [
        state.timer && state.timer.paused
          ? { type: 'resume', label: 'Resume', tone: 'secondary' }
          : { type: 'pause', label: 'Pause', tone: 'secondary' },
        { type: 'endTurn', label: 'End turn', tone: 'secondary', confirm: 'End this turn now?' },
      ];
    case 'steal':
      return [{ type: 'noSteal', label: 'No steal', tone: 'secondary' }];
    case 'turnEnd':
      return [{ type: 'nextTurn', label: state.turnIndex + 1 >= state.queue.length ? 'See the results' : 'Next player', tone: 'primary' }];
    case 'final':
      return [{ type: 'playAgain', label: 'Play again', tone: 'primary' }];
    default:
      return [];
  }
}

// One phone: the hummer holds it for the whole turn, from the ready screen to
// the steal. Everyone looks at the shared screen for the teams and the recap.
export function passTurn(state) {
  return ['ready', 'count', 'play', 'steal'].includes(state.phase) ? hummerId(state) : null;
}

export function bot(state, playerId, ctx) {
  const rng = (ctx && ctx.rng) || Math.random;
  if (playerId === null) {
    switch (state.phase) {
      case 'teams': return { type: 'confirmTeams', payload: null };
      case 'ready': return { type: 'start', payload: null };
      case 'play': return rng() < 0.05 ? { type: 'endTurn', payload: null } : null;
      case 'steal': return { type: 'noSteal', payload: null };
      case 'turnEnd': return { type: 'nextTurn', payload: null };
      case 'final': return { type: 'playAgain', payload: null };
      default: return null;
    }
  }
  if (!inGame(state, playerId) || playerId !== hummerId(state)) return null;
  if (state.phase === 'ready') return { type: 'start', payload: null };
  if (state.phase === 'play') {
    const id = state.song.id;
    if (rng() < 0.3) return { type: 'skip', payload: { id } };
    const others = ids(state).filter((p) => p !== playerId);
    return { type: 'got', payload: state.teamsOn ? { id } : { id, by: others[Math.floor(rng() * others.length)] } };
  }
  if (state.phase === 'steal') {
    const unit = unitOf(state, playerId);
    const rivals = state.units.filter((u) => u.id !== unit.id);
    if (rng() < 0.5) return { type: 'noSteal', payload: null };
    return { type: 'steal', payload: { by: rivals[Math.floor(rng() * rivals.length)].id } };
  }
  return null;
}
