// Own-device rooms: held in memory, server-authoritative, no database. With a
// `store` (lib/snapshots.mjs) they are also snapshotted to plain files, so a
// restart or deploy does not end them (see "persistence" below).
//
// Transport-agnostic so it can be unit tested without sockets: a connection
// is any object with send(obj) and close(). server.mjs wires real WebSockets
// in; test/rooms.test.mjs drives it with fake connections and a fake clock.
//
// Wire protocol (JSON). Client -> server, every message may carry `id`, which
// is echoed back on the matching { t:'ack' } or { t:'error' }:
//   { t:'create', name, avatar?, gameId, variant, options, shotCap?, packCode?, crew? }
//   { t:'join', code, name?, avatar?, token?, crew? } token = rejoin as that player;
//                                             crew = this phone's device token (the crew
//                                             record, lib/crew.mjs): a phone with a profile
//                                             joins as it, name and all
//   { t:'tv', code }                          big-screen viewer, no identity
//   { t:'peek', code }                        what a join link leads to, before joining:
//                                             replies { t:'peeked', code, gameId, variant, players, host }
//   { t:'act', type, payload }                a game action
//   { t:'host', op, ... }                     setGame | setVariant | setOptions
//                                             | setPack {packCode: string|null}
//                                             | setShotCap {shotCap}
//                                             | setTeams {teams: [{name, memberIds}]|null}
//                                             | setAudience {playerId, audience}
//                                             | start | restart | end
//                                             | passHost {to} | kick {playerId}
//                                             | forget {playerId}: delete that player's crew record
//                                             Party Night: queueAdd {gameId}
//                                             | queueRemove {index} | standings
//                                             | next {gameId?} | recap | newNight
//   { t:'drink', out }                        "I'm out": my drinks become forfeits
//   { t:'react', emoji }                      floats across every screen, no game involved
//   { t:'profile', name?, color?, avatar? }
//   { t:'crew', op, token, ... }              the crew record, no room needed. op: me | edit {name?,
//                                             color?, avatar?} | delete | link | claim {code}.
//                                             Answers { t:'crew', profile, crew, link? } then acks
//   { t:'ready', on }                         lobby only: I'm ready (reset when a game starts)
//   { t:'remote', on }                        "I can't see the TV": from then on this player's
//                                             state also carries `tv`, the shared view. create and
//                                             join take `remote: true` too
//   { t:'leave' }
//   { t:'ping', c?, rtt? }                    c is the phone's clock, echoed in the pong so it can
//                                             measure the link; rtt is the last round trip it saw,
//                                             which sets the deadline allowance (lagAllowance)
// Server -> client:
//   { t:'joined', code, playerId, token, crew } only ever to that connection; crew is
//                                             null | { state:'taken' } | { state:'linked', name, avatar, color }
//   { t:'state', now, room, view, actions, platform, drink, tv?, tvError? }
//                                             per player, their view only; tv is the TV's public
//                                             view, sent only to a player marked remote
//   { t:'tv', now, room, view, drink }        public view only
//   room.phase: lobby | game | between (Party Night standings) | recap
//   room.pack: { code, title } | null         the active content pack, if any
//   room.teams, room.audienceIds             null/[] when not set up this run
//   { t:'reaction', from, emoji }             fanned to every socket in the room
//   { t:'ack', id } | { t:'error', id, code, message } | { t:'pong', now, c? }
//   { t:'kicked' } | { t:'closed', reason }
import { randomBytes, randomInt } from 'node:crypto';
import * as rt from '../games/_kit/runtime.js';
import { COLORS, TEAM_COLORS, AVATARS } from '../games/_kit/palette.js';
import { newLedger, withLedger, publicDrink } from '../games/_kit/drinks.js';
import { newNight, archiveGame, awards, MAX_QUEUE } from '../games/_kit/night.js';
import { CURATED_PREFIX, curatedIdOf } from './curated.mjs';
import { makeCrewStore, validToken } from './crew.mjs';

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O
export const CODE_LENGTH = 4;
export { COLORS, TEAM_COLORS, AVATARS };
const MAX_PLAYERS = 24;
const MAX_TVS = 6;
const NAME_MAX = 20;
const MAX_TEAMS = 6;
const REACTIONS = new Set(['😂', '🔥', '👀', '😬', '🍻', '💀']);
const LINK_TTL_MS = 5 * 60_000;
const LINK_LENGTH = 6;
const CLAIM_FAILS = 10; // wrong codes a minute, across everyone, before claiming pauses
// A deadline waits this long, plus the slowest remote player's reported round
// trip, before it fires: a tap that left a slow phone on time still lands.
// Capped so a client reporting a huge round trip cannot stall the room.
const LAG_BASE_MS = 250;
const LAG_MAX_MS = 3000;

// [{ id, name, color, memberIds }], 2-MAX_TEAMS teams, trimmed to real
// players and deduped (a player named in two teams keeps only the first).
function validateTeams(input, players) {
  if (!Array.isArray(input) || input.length < 2 || input.length > MAX_TEAMS) {
    return { error: `Pick between 2 and ${MAX_TEAMS} teams.` };
  }
  const seen = new Set();
  const teams = input.map((t, i) => {
    const raw = Array.isArray((t || {}).memberIds) ? t.memberIds : [];
    const memberIds = [...new Set(raw)].filter((id) => players.has(id) && !seen.has(id));
    memberIds.forEach((id) => seen.add(id));
    return { id: `t${i + 1}`, name: cleanName((t || {}).name) || `Team ${i + 1}`, color: TEAM_COLORS[i % TEAM_COLORS.length], memberIds };
  });
  if (!teams.some((t) => t.memberIds.length)) return { error: 'Assign at least one player to a team.' };
  return { teams };
}

// Teams for the game about to start: only the active roster, teams left
// with nobody dropped. Fewer than 2 non-empty teams left: no teams this run.
function trimTeams(teams, activeIds) {
  if (!teams) return null;
  const set = new Set(activeIds);
  const trimmed = teams.map((t) => ({ ...t, memberIds: t.memberIds.filter((id) => set.has(id)) })).filter((t) => t.memberIds.length);
  return trimmed.length >= 2 ? trimmed : null;
}

const realTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h),
};

export function cleanName(raw) {
  if (typeof raw !== 'string') return '';
  // Strip control characters and collapse whitespace; names are rendered
  // escaped everywhere, this is just to keep them tidy.
  return raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}

export class RoomManager {
  constructor({
    games,
    now = Date.now,
    timers = realTimers,
    rng = Math.random,
    hostGraceMs = 30_000,
    emptyTtlMs = 15 * 60_000,
    idleTtlMs = 3 * 60 * 60_000,
    maxRooms = 2000,
    log = () => {},
    packs = null,
    store = null,
    crew,
    saveDebounceMs = 1000,
  }) {
    this.games = games;
    // The room clock is the wall clock minus the time the server has spent
    // down (restore() raises `skew`), so a timer that was running when the
    // server stopped has the same time left when it comes back.
    this.wall = now;
    this.skew = 0;
    this.now = () => this.wall() - this.skew;
    this.timers = timers;
    this.rng = rng;
    this.hostGraceMs = hostGraceMs;
    this.emptyTtlMs = emptyTtlMs;
    this.idleTtlMs = idleTtlMs;
    this.maxRooms = maxRooms;
    this.log = log;
    this.packs = packs; // lib/packs.mjs, optional (tests may omit it: packs just never apply)
    this.rooms = new Map();
    this.store = store;
    this.saveDebounceMs = saveDebounceMs;
    this.dirty = new Set();
    this.gone = new Set();
    this.saveTimer = null;
    // The crew record lives beside the room snapshots; no data directory, no crew.
    this.crew = crew !== undefined ? crew : null;
    if (crew === undefined && store) {
      try { this.crew = makeCrewStore({ dir: store.dir, log: (m) => this.log(m), now: () => this.now() }); } catch (err) {
        this.log(`crew record not kept: ${err.message}`);
      }
    }
    this.links = new Map(); // claim code -> { profileId, expires }; never written to disk
    this.claimFails = [];
  }

  // The pack the room wants to play with right now, if any, validated
  // against the game it is actually for: a curated pack (c:<id>, shipped in
  // games/<id>/packs/) or a custom one (lib/packs.mjs). Anything else is
  // refused up front; a pack that later goes stale degrades to the built-in
  // content instead of breaking the room.
  checkPack(gameId, packCode) {
    if (packCode === undefined || packCode === null || packCode === '') return { code: null };
    const g = this.games.get(gameId);
    if (typeof packCode !== 'string') return { error: 'That pack code was not found.' };
    if (packCode.startsWith(CURATED_PREFIX)) {
      const id = curatedIdOf(packCode);
      if (!g || !id || !g.curated || !g.curated.has(id)) return { error: 'That pack is not available for this game.' };
      return { code: packCode };
    }
    if (!this.packs) return { error: 'That pack is not available right now.' };
    if (!g || !g.engine.pack) return { error: `${g ? g.engine.meta.name : 'That game'} does not take packs.` };
    const rec = this.packs.get(packCode);
    if (!rec || rec.gameId !== gameId) return { error: 'That pack code was not found.' };
    return { code: packCode };
  }

  contentFor(gameId, packCode) {
    const g = this.games.get(gameId);
    const cid = curatedIdOf(packCode);
    if (cid) {
      const p = g && g.curated && g.curated.get(cid);
      return p ? p.merged : g ? g.content : {};
    }
    if (this.packs) return this.packs.contentFor(gameId, packCode);
    return g ? g.content : {};
  }

  packInfo(room) {
    const cid = curatedIdOf(room.packCode);
    if (cid) {
      const g = this.games.get(room.gameId);
      const p = g && g.curated && g.curated.get(cid);
      return p ? { code: p.code, title: p.title, emoji: p.emoji, count: p.count, curated: true } : null;
    }
    if (!room.packCode || !this.packs) return null;
    const rec = this.packs.get(room.packCode);
    return rec ? { code: rec.code, title: rec.title, count: rec.items.length, curated: false } : null;
  }

  /* connections */

  connect(conn) {
    const c = { conn, room: null, playerId: null, tv: false, bucket: 40, bucketAt: this.now() };
    return {
      message: (msg) => this.onMessage(c, msg),
      close: () => this.onClose(c),
    };
  }

  send(c, msg) {
    try { c.conn.send(msg); } catch { /* socket already gone */ }
  }

  reply(c, msg, ok) {
    if (msg && msg.id !== undefined) this.send(c, ok === true ? { t: 'ack', id: msg.id } : { t: 'error', id: msg.id, ...ok });
    else if (ok !== true) this.send(c, { t: 'error', ...ok });
  }

  // Token bucket: 20 messages a second, bursts of 40.
  allow(c) {
    const t = this.now();
    c.bucket = Math.min(40, c.bucket + ((t - c.bucketAt) / 1000) * 20);
    c.bucketAt = t;
    if (c.bucket < 1) return false;
    c.bucket -= 1;
    return true;
  }

  onMessage(c, msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
    if (!this.allow(c)) return this.reply(c, msg, { code: 'slow', message: 'Too many taps, slow down a second.' });
    if (msg.t === 'ping') {
      if (Number.isFinite(msg.rtt) && msg.rtt >= 0) c.rtt = msg.rtt;
      return this.send(c, { t: 'pong', now: this.now(), ...(Number.isFinite(msg.c) ? { c: msg.c } : {}) });
    }
    const room = c.room ? this.rooms.get(c.room) : null;
    if (room) room.lastActivity = this.now();
    switch (msg.t) {
      case 'create': return this.reply(c, msg, this.create(c, msg));
      case 'join': return this.reply(c, msg, this.join(c, msg));
      case 'tv': return this.reply(c, msg, this.watch(c, msg));
      case 'peek': return this.reply(c, msg, this.peek(c, msg));
      case 'act': return this.reply(c, msg, this.act(c, msg));
      case 'host': return this.reply(c, msg, this.hostOp(c, msg));
      case 'profile': return this.reply(c, msg, this.profile(c, msg));
      case 'crew': return this.reply(c, msg, this.crewOp(c, msg));
      case 'ready': return this.reply(c, msg, this.setReady(c, msg));
      case 'remote': return this.reply(c, msg, this.setRemote(c, msg));
      case 'leave': return this.reply(c, msg, this.leave(c));
      case 'drink': return this.reply(c, msg, this.drinkOut(c, msg));
      case 'react': return this.reply(c, msg, this.react(c, msg));
      default: return this.reply(c, msg, { code: 'bad', message: 'Unknown message.' });
    }
  }

  onClose(c) {
    const room = c.room ? this.rooms.get(c.room) : null;
    if (!room) return;
    if (c.tv) {
      room.tvs.delete(c);
    } else if (c.playerId) {
      const p = room.players.get(c.playerId);
      if (p) {
        p.sockets.delete(c);
        if (p.sockets.size === 0) {
          p.connected = false;
          p.disconnectedAt = this.now();
          if (room.hostId === p.id) this.armFailover(room);
        }
      }
    }
    c.room = null;
    this.markEmpty(room);
    this.broadcast(room);
  }

  detach(c) {
    if (c.room) this.onClose(c);
  }

  /* rooms */

  newCode() {
    for (let i = 0; i < 50; i++) {
      let code = '';
      for (let j = 0; j < CODE_LENGTH; j++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
    return null;
  }

  create(c, msg) {
    const game = this.games.get(msg.gameId);
    if (!game) return { code: 'nogame', message: 'That game does not exist.' };
    if (!(game.engine.meta.modes || ['pass', 'room']).includes('room')) {
      return { code: 'nomode', message: `${game.engine.meta.name} is one-phone only.` };
    }
    if (!rt.VARIANTS.includes(msg.variant)) return { code: 'bad', message: 'Pick Standard, Drinking or Deadly.' };
    const known = this.crewOf(msg.crew);
    const name = known ? known.name : cleanName(msg.name);
    if (!name) return { code: 'name', message: 'Type your name first.' };
    const packCheck = this.checkPack(msg.gameId, msg.packCode);
    if (packCheck.error) return { code: 'bad', message: packCheck.error };
    if (this.rooms.size >= this.maxRooms) return { code: 'full', message: 'The server is full right now. Try again in a few minutes.' };
    const code = this.newCode();
    if (!code) return { code: 'full', message: 'Could not find a free room code. Try again.' };
    const t = this.now();
    const room = {
      code,
      gameId: game.id,
      variant: msg.variant,
      options: rt.normaliseOptions(game.engine.meta.options, msg.options),
      optionsByGame: {},
      packCode: packCheck.code,
      packByGame: packCheck.code ? { [game.id]: packCheck.code } : {},
      ledger: newLedger({ tier: msg.variant, shotCap: msg.shotCap, now: t }),
      night: newNight(t),
      crewIds: {}, // room player id -> crew profile id, kept for the whole night even if they leave
      stage: 'lobby',
      hostId: null,
      players: new Map(),
      tvs: new Set(),
      teams: null,
      forcedAudience: new Set(),
      audienceIds: [],
      state: null,
      createdAt: t,
      lastActivity: t,
      emptySince: null,
      // Play telemetry (see "play telemetry" below): the running game, and
      // counters for the one summary line written when the room closes.
      play: null,
      lobbySince: t,
      tele: { peak: 0, games: 0, finished: 0, rounds: 0, tierDrops: 0 },
      failoverTimer: null,
      deadlineTimer: null,
      seq: 0,
    };
    this.rooms.set(code, room);
    const p = this.seat(room, msg, known, name);
    room.hostId = p.id;
    this.bind(c, room, p);
    this.log(`room ${code} created (${game.id}, ${msg.variant})`);
    this.broadcast(room);
    return true;
  }

  // The crew profile a device token belongs to, if any.
  crewOf(token) {
    return this.crew && validToken(token) ? this.crew.byToken(token) : null;
  }

  // Seat a newcomer. A phone whose token has a profile sits as that profile (name, face, colour). One that
  // has none gets a profile made from the typed name only if someone from the crew is at the table, or the
  // crew is empty and this phone starts it: hosting or joining a stranger's room never makes anyone crew,
  // because the crew can be read by its members. A name another phone already holds in the crew plays
  // unrecorded rather than being turned away.
  seat(room, msg, known, name) {
    let profile = known;
    let taken = false;
    const admitted = this.crew && (!this.crew.list().length || Object.values(room.crewIds).some((id) => this.crew.get(id)));
    if (!profile && admitted && validToken(msg.crew)) {
      const r = this.crew.create({ token: msg.crew, name, avatar: AVATARS.includes(msg.avatar) ? msg.avatar : '' });
      if (r.profile) profile = r.profile;
      else taken = r.error === 'taken';
    }
    const p = this.addPlayer(room, name, profile && profile.avatar ? profile.avatar : msg.avatar, profile, msg.remote === true);
    if (taken) p.crewTaken = true;
    return p;
  }

  addPlayer(room, name, avatar, profile = null, remote = false) {
    const used = new Set([...room.players.values()].map((p) => p.color));
    const liked = profile && COLORS.includes(profile.color) && !used.has(profile.color) ? profile.color : null;
    const color = liked || COLORS.find((col) => !used.has(col)) || COLORS[room.players.size % COLORS.length];
    const faces = new Set([...room.players.values()].map((p) => p.avatar));
    const face = AVATARS.includes(avatar) && !faces.has(avatar) ? avatar
      : AVATARS.find((a) => !faces.has(a)) || AVATARS[room.players.size % AVATARS.length];
    const t = this.now();
    const p = {
      id: `p${randomBytes(5).toString('hex')}`,
      token: randomBytes(18).toString('base64url'),
      name,
      color,
      avatar: face,
      ready: false,
      remote,
      joinedAt: t,
      connectedSince: t,
      connected: false,
      disconnectedAt: t,
      sockets: new Set(),
    };
    room.players.set(p.id, p);
    if (profile) {
      room.crewIds[p.id] = profile.id;
      // A first profile takes the colour and face this seat was given; an existing one keeps its own.
      const patch = {};
      if (!COLORS.includes(profile.color)) patch.color = color;
      if (!AVATARS.includes(profile.avatar)) patch.avatar = face;
      if (Object.keys(patch).length) this.crew.update(profile.id, patch);
    }
    room.tele.peak = Math.max(room.tele.peak, room.players.size);
    if (room.state) {
      const g = this.games.get(room.gameId);
      room.state = rt.addPlayerTo(g.engine, room.state, p, this.ctx(room));
    }
    return p;
  }

  bind(c, room, p) {
    this.detach(c);
    c.room = room.code;
    c.playerId = p.id;
    c.tv = false;
    if (!p.connected) {
      p.connected = true;
      p.connectedSince = this.now();
    }
    p.sockets.add(c);
    room.emptySince = null;
    const prof = this.crew && room.crewIds[p.id] ? this.crew.get(room.crewIds[p.id]) : null;
    const crew = prof ? { state: 'linked', name: prof.name, avatar: prof.avatar, color: prof.color } : p.crewTaken ? { state: 'taken' } : null;
    this.send(c, { t: 'joined', code: room.code, playerId: p.id, token: p.token, crew });
    // A host who has been gone past the grace period while nobody else was
    // around to take over hands over as soon as someone is.
    const host = room.players.get(room.hostId);
    if (host && !host.connected && this.now() - host.disconnectedAt >= this.hostGraceMs) this.failover(room);
  }

  join(c, msg) {
    const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
    const room = this.rooms.get(code);
    if (!room) return { code: 'noroom', message: `No room called ${code || '?'}. Check the code, or it may have ended.` };
    if (typeof msg.token === 'string' && msg.token) {
      const p = [...room.players.values()].find((x) => x.token === msg.token);
      if (p) {
        this.bind(c, room, p);
        this.broadcast(room);
        return true;
      }
      if (!msg.name) return { code: 'gone', message: 'You are no longer in this room. Join again with your name.' };
    }
    const known = this.crewOf(msg.crew);
    if (this.crew && validToken(msg.crew) && !known && !cleanName(msg.name)) {
      return { code: 'nocrew', message: 'This phone is not in the crew yet. Type your name.' };
    }
    const name = known ? known.name : cleanName(msg.name);
    if (!name) return { code: 'name', message: 'Type your name first.' };
    if (room.players.size >= MAX_PLAYERS) return { code: 'full', message: 'This room is full.' };
    const lower = name.toLowerCase();
    if ([...room.players.values()].some((x) => x.name.toLowerCase() === lower)) {
      return { code: 'name', message: `Someone here is already called ${name}. Pick another name.` };
    }
    const p = this.seat(room, msg, known, name);
    if (!room.hostId) room.hostId = p.id;
    this.bind(c, room, p);
    this.broadcast(room);
    return true;
  }

  // The join screen shows what you're walking into (game, tier, how many,
  // who's hosting) before you type a name. Public facts only: anyone with
  // the code can already join and see far more.
  peek(c, msg) {
    const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
    const room = this.rooms.get(code);
    if (!room) return { code: 'noroom', message: `No room called ${code || '?'}. Check the code, or it may have ended.` };
    const host = room.players.get(room.hostId);
    this.send(c, { t: 'peeked', code, gameId: room.gameId, variant: room.variant, players: room.players.size, host: host ? host.name : null });
    return true;
  }

  watch(c, msg) {
    const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
    const room = this.rooms.get(code);
    if (!room) return { code: 'noroom', message: `No room called ${code || '?'}.` };
    if (room.tvs.size >= MAX_TVS) return { code: 'full', message: 'Too many screens on this room already.' };
    this.detach(c);
    c.room = room.code;
    c.tv = true;
    c.playerId = null;
    room.tvs.add(c);
    room.emptySince = null;
    this.sendTv(room, c, this.ctx(room));
    return true;
  }

  nameOf(room, id) {
    const p = room.players.get(id);
    return p ? p.name : '';
  }

  me(c) {
    const room = c.room ? this.rooms.get(c.room) : null;
    if (!room || c.tv || !c.playerId) return {};
    return { room, p: room.players.get(c.playerId) };
  }

  // A phone re-sends a tap it never saw acknowledged when its socket drops and
  // comes back (public/js/net.js). The repeat carries the same `rid`: answer it
  // the same way and do not apply it, or broadcast, a second time.
  act(c, msg) {
    const { p } = this.me(c);
    const rid = typeof msg.rid === 'string' && msg.rid.length <= 64 ? msg.rid : null;
    if (!p || !rid) return this.applyAct(c, msg);
    if (!p.rids) p.rids = new Map();
    if (p.rids.has(rid)) return p.rids.get(rid);
    const result = this.applyAct(c, msg);
    p.rids.set(rid, result);
    if (p.rids.size > 64) p.rids.delete(p.rids.keys().next().value);
    return result;
  }

  applyAct(c, msg) {
    const { room, p } = this.me(c);
    if (!p) return { code: 'noroom', message: 'You are not in a room.' };
    if (!room.state) return { code: 'lobby', message: 'The game has not started yet.' };
    const g = this.games.get(room.gameId);
    const action = { type: msg.type, payload: msg.payload ?? null, from: p.id, host: room.hostId === p.id };
    const r = rt.applyAction(g.engine, room.state, action, this.ctx(room));
    if (r.error) {
      if (r.detail) this.log(`engine ${room.gameId} threw on ${msg.type}: ${r.detail}`);
      return { code: 'rejected', message: r.error };
    }
    room.state = r.state;
    this.afterChange(room);
    return true;
  }

  hostOp(c, msg) {
    const { room, p } = this.me(c);
    if (!p) return { code: 'noroom', message: 'You are not in a room.' };
    if (room.hostId !== p.id) return { code: 'nothost', message: 'Only the host can do that.' };
    const lobbyOnly = ['setGame', 'setOptions', 'setPack', 'setTeams', 'setAudience'];
    if (lobbyOnly.includes(msg.op) && room.state) return { code: 'ingame', message: 'End the game first to change that.' };
    switch (msg.op) {
      case 'setGame': {
        const g = this.roomGame(msg.gameId);
        if (!g) return { code: 'nogame', message: 'That game is not available.' };
        room.gameId = g.id;
        room.options = rt.normaliseOptions(g.engine.meta.options, room.optionsByGame[g.id] || {});
        room.packCode = room.packByGame[g.id] || null;
        break;
      }
      case 'setPack': {
        const packCheck = this.checkPack(room.gameId, msg.packCode);
        if (packCheck.error) return { code: 'bad', message: packCheck.error };
        room.packCode = packCheck.code;
        room.packByGame[room.gameId] = packCheck.code;
        break;
      }
      case 'setVariant': {
        if (!rt.VARIANTS.includes(msg.variant)) return { code: 'bad', message: 'Pick Standard, Drinking or Deadly.' };
        if (room.state) {
          // Mid-game the tier can only go down, never up.
          if (rt.tierRank(msg.variant) >= rt.tierRank(room.variant)) return { code: 'ingame', message: 'Mid-game the tier can only go down. Raise it between games.' };
          room.state = rt.withDrinkPatch(room.state, { tier: msg.variant });
        }
        this.logTierChange(room, msg.variant);
        room.variant = msg.variant;
        room.ledger = withLedger(room.ledger, { tier: msg.variant });
        break;
      }
      case 'setShotCap':
        this.patchLedger(room, { shotCap: msg.shotCap });
        break;
      case 'setTeams': {
        const g = this.games.get(room.gameId);
        if (!g.engine.meta.teams) return { code: 'noteams', message: `${g.engine.meta.name} does not support teams.` };
        if (msg.teams === null) { room.teams = null; break; }
        const r = validateTeams(msg.teams, room.players);
        if (r.error) return { code: 'bad', message: r.error };
        room.teams = r.teams;
        break;
      }
      case 'setAudience': {
        const target = room.players.get(msg.playerId);
        if (!target) return { code: 'bad', message: 'That player is not in the room.' };
        if (msg.audience) room.forcedAudience.add(target.id);
        else room.forcedAudience.delete(target.id);
        break;
      }
      case 'setOptions': {
        const g = this.games.get(room.gameId);
        room.options = rt.normaliseOptions(g.engine.meta.options, { ...room.options, ...(msg.options || {}) });
        room.optionsByGame[room.gameId] = room.options;
        break;
      }
      case 'start':
      case 'restart': {
        if (msg.op === 'start' && room.state) return { code: 'ingame', message: 'The game is already running.' };
        if (msg.op === 'restart' && !room.state) return { code: 'lobby', message: 'No game is running.' };
        const err = this.startGame(room, room.gameId);
        if (err) return err;
        break;
      }
      case 'end':
        this.stopGame(room, false, 'host-end');
        room.stage = 'lobby';
        break;
      case 'queueAdd': {
        const g = this.roomGame(msg.gameId);
        if (!g) return { code: 'nogame', message: 'That game is not available.' };
        if (room.night.queue.length >= MAX_QUEUE) return { code: 'full', message: `The night already has ${MAX_QUEUE} games lined up.` };
        room.night = { ...room.night, queue: [...room.night.queue, g.id] };
        if (room.stage === 'between' && room.night.queue.length === 1) this.lineUpNext(room);
        break;
      }
      case 'queueRemove': {
        const i = Number(msg.index);
        if (!Number.isInteger(i) || i < 0 || i >= room.night.queue.length) return { code: 'bad', message: 'That game is not in the queue.' };
        room.night = { ...room.night, queue: room.night.queue.filter((_, j) => j !== i) };
        if (room.stage === 'between' && i === 0) this.lineUpNext(room);
        break;
      }
      case 'standings':
        // End the running game (finished or not), fold it into the night and
        // show the standings between games.
        if (!room.state) return { code: 'lobby', message: 'No game is running.' };
        this.stopGame(room, true, 'standings');
        room.stage = 'between';
        this.lineUpNext(room);
        break;
      case 'next': {
        if (room.state) return { code: 'ingame', message: 'Finish this game first.' };
        const queue = room.night.queue.slice();
        let id = typeof msg.gameId === 'string' ? msg.gameId : null;
        if (!id) id = queue.shift();
        else if (queue[0] === id) queue.shift();
        if (!id) return { code: 'bad', message: 'Pick the next game first.' };
        if (!this.roomGame(id)) return { code: 'nogame', message: 'That game is not available.' };
        const err = this.startGame(room, id);
        if (err) return err;
        room.night = { ...room.night, queue };
        break;
      }
      case 'recap':
        if (room.state) this.stopGame(room, true, 'recap');
        if (!room.night.played.length) return { code: 'bad', message: 'Play a game first, then the awards.' };
        room.stage = 'recap';
        this.log(`room ${room.code}: recap after ${room.night.played.length} games`);
        this.foldCrew(room, { awards: true });
        break;
      case 'newNight':
        this.stopGame(room, false, 'new-night');
        room.night = newNight(this.now());
        room.ledger = withLedger(room.ledger, { reset: true, now: this.now() });
        room.stage = 'lobby';
        break;
      case 'forget': {
        const pid = room.crewIds[msg.playerId];
        if (!room.players.has(msg.playerId) || !pid || !this.crew || !this.crew.get(pid)) return { code: 'bad', message: 'That player has no crew record.' };
        this.forgetProfile(pid);
        break;
      }
      case 'passHost': {
        const to = room.players.get(msg.to);
        if (!to) return { code: 'bad', message: 'That player is not in the room.' };
        if (!to.connected) return { code: 'offline', message: `${to.name} is offline right now.` };
        this.setHost(room, to.id);
        break;
      }
      case 'kick': {
        if (msg.playerId === p.id) return { code: 'bad', message: 'Use Leave room to leave.' };
        const target = room.players.get(msg.playerId);
        if (!target) return { code: 'bad', message: 'That player is not in the room.' };
        for (const s of target.sockets) {
          this.send(s, { t: 'kicked' });
          s.room = null;
          s.playerId = null;
        }
        this.removePlayer(room, target.id);
        break;
      }
      default:
        return { code: 'bad', message: 'Unknown host action.' };
    }
    this.afterChange(room);
    return true;
  }

  roomGame(id) {
    const g = typeof id === 'string' ? this.games.get(id) : null;
    return g && (g.engine.meta.modes || ['pass', 'room']).includes('room') ? g : null;
  }

  // Between games the next queued game becomes the room's game, so the
  // host can set its options (setOptions) before starting it.
  lineUpNext(room) {
    const g = this.roomGame(room.night.queue[0]);
    if (!g) return;
    room.gameId = g.id;
    room.options = rt.normaliseOptions(g.engine.meta.options, room.optionsByGame[g.id] || {});
    room.packCode = room.packByGame[g.id] || null;
  }

  // Start `gameId` with everyone in the room, carrying the night's drink
  // ledger. Anyone past the game's player cap (and anyone the host forced to
  // the crowd) watches as audience instead of a hard "room full" refusal.
  // Returns an error reply or null.
  startGame(room, gameId) {
    const g = this.games.get(gameId);
    const options = gameId === room.gameId ? room.options : rt.normaliseOptions(g.engine.meta.options, room.optionsByGame[gameId] || {});
    const packCode = gameId === room.gameId ? room.packCode : (room.packByGame[gameId] || null);
    const all = [...room.players.values()];
    const away = g.engine.meta.remote === false ? all.filter((p) => p.remote) : [];
    if (away.length) {
      return { code: 'remote', message: `${g.engine.meta.name} needs everyone in the same room, and ${away.map((p) => p.name).join(', ')} ${away.length === 1 ? 'is' : 'are'} not. Pick another game.` };
    }
    const ordered = all.filter((p) => !room.forcedAudience.has(p.id)).sort((a, b) => a.joinedAt - b.joinedAt);
    const active = ordered.slice(0, g.engine.meta.maxPlayers);
    const overflow = ordered.slice(g.engine.meta.maxPlayers);
    const audienceList = [...all.filter((p) => room.forcedAudience.has(p.id)), ...overflow];
    const players = active.map(({ id, name, color }) => ({ id, name, color }));
    const audience = g.engine.meta.audience && audienceList.length
      ? audienceList.map(({ id, name, color }) => ({ id, name, color }))
      : null;
    const teams = g.engine.meta.teams ? trimTeams(room.teams, players.map((p) => p.id)) : null;
    if (room.state) room.ledger = room.state.$drink || room.ledger;
    const r = rt.createGame(g.engine, {
      players, variant: room.variant, mode: 'room', options, teams, audience,
      content: this.contentFor(gameId, packCode), rng: this.rng, now: this.now(), drink: room.ledger,
    });
    if (r.error) return { code: 'players', message: r.error };
    if (room.play) this.endPlay(room, 'restart'); // flushes the old run from the old state
    room.gameId = gameId;
    room.options = options;
    room.packCode = packCode;
    room.state = r.state;
    room.stage = 'game';
    for (const pl of room.players.values()) pl.ready = false;
    room.audienceIds = audienceList.map((p) => p.id);
    this.beginPlay(room, players.length, audienceList.length);
    return null;
  }

  // Stop the running game. The drink ledger always survives (drinks taken
  // were taken); `archive` also folds its scores and stats into the night.
  stopGame(room, archive, reason = 'stopped') {
    if (!room.state) return;
    this.endPlay(room, reason);
    room.ledger = room.state.$drink || room.ledger;
    if (archive) {
      const g = this.games.get(room.gameId);
      room.night = archiveGame(room.night, { gameId: room.gameId, name: g.engine.meta.name, state: room.state, now: this.now() });
    }
    room.state = null;
  }

  ledger(room) {
    return (room.state && room.state.$drink) || room.ledger;
  }

  patchLedger(room, patch) {
    room.ledger = withLedger(this.ledger(room), patch);
    if (room.state) room.state = rt.withDrinkPatch(room.state, patch);
  }

  // Any player: "I'm out" (or back in). Their drinks become forfeits.
  drinkOut(c, msg) {
    const { room, p } = this.me(c);
    if (!p) return { code: 'noroom', message: 'You are not in a room.' };
    this.patchLedger(room, { out: [p.id, !!msg.out] });
    this.broadcast(room);
    return true;
  }

  // A quick emoji, mostly for the audience: floats across every screen.
  // Platform-only, no game involved; not stored, just fanned straight out.
  react(c, msg) {
    const { room, p } = this.me(c);
    if (!p) return { code: 'noroom', message: 'You are not in a room.' };
    if (!REACTIONS.has(msg.emoji)) return { code: 'bad', message: 'Pick one of the reactions.' };
    const out = { t: 'reaction', from: p.id, emoji: msg.emoji };
    for (const pl of room.players.values()) for (const s of pl.sockets) this.send(s, out);
    for (const s of room.tvs) this.send(s, out);
    return true;
  }

  profile(c, msg) {
    const { room, p } = this.me(c);
    if (!p) return { code: 'noroom', message: 'You are not in a room.' };
    const patch = {};
    if (msg.name !== undefined) {
      const name = cleanName(msg.name);
      if (!name) return { code: 'name', message: 'Name cannot be empty.' };
      const lower = name.toLowerCase();
      if ([...room.players.values()].some((x) => x.id !== p.id && x.name.toLowerCase() === lower)) {
        return { code: 'name', message: `Someone here is already called ${name}.` };
      }
      patch.name = name;
    }
    if (msg.color !== undefined) {
      if (!COLORS.includes(msg.color)) return { code: 'bad', message: 'Pick one of the colours.' };
      patch.color = msg.color;
    }
    if (msg.avatar !== undefined) {
      if (!AVATARS.includes(msg.avatar)) return { code: 'bad', message: 'Pick one of the faces.' };
      patch.avatar = msg.avatar;
    }
    // A seat tied to a crew profile keeps the profile in step, and a name the crew already has is refused.
    const pid = this.crew && room.crewIds[p.id];
    if (pid && this.crew.get(pid)) {
      const r = this.crew.update(pid, patch);
      if (r.error === 'taken') return { code: 'name', message: `${patch.name} is already in the crew.` };
    }
    Object.assign(p, patch);
    this.broadcast(room);
    return true;
  }

  // "I can't see the TV": the server then sends this player the shared view
  // with their own (broadcast). Any time, in any phase; a game that needs the
  // room is only checked when it starts (startGame).
  setRemote(c, msg) {
    const { room, p } = this.me(c);
    if (!p) return { code: 'noroom', message: 'You are not in a room.' };
    p.remote = msg.on === true;
    this.scheduleDeadline(room);
    this.broadcast(room);
    return true;
  }

  // Lobby only: a player says they are ready. Purely a signal for the host;
  // starting never waits on it. Everyone resets when a game starts.
  setReady(c, msg) {
    const { room, p } = this.me(c);
    if (!p) return { code: 'noroom', message: 'You are not in a room.' };
    if (room.state || room.stage === 'between' || room.stage === 'recap') return { code: 'ingame', message: 'Ready only counts in the lobby.' };
    p.ready = !!msg.on;
    this.broadcast(room);
    return true;
  }

  leave(c) {
    const { room, p } = this.me(c);
    if (!p) return true;
    for (const s of p.sockets) { s.room = null; s.playerId = null; }
    this.removePlayer(room, p.id);
    if (this.rooms.has(room.code)) this.afterChange(room);
    return true;
  }

  removePlayer(room, playerId) {
    room.players.delete(playerId);
    room.forcedAudience.delete(playerId);
    if (room.teams) room.teams = room.teams.map((t) => ({ ...t, memberIds: t.memberIds.filter((id) => id !== playerId) }));
    if (room.state) {
      const g = this.games.get(room.gameId);
      room.state = rt.removePlayerFrom(g.engine, room.state, playerId, this.ctx(room));
    }
    if (room.players.size === 0) return this.closeRoom(room, 'Everyone left.', 'all-left');
    if (room.hostId === playerId) {
      room.hostId = null;
      this.failover(room, true);
    }
    this.markEmpty(room);
  }

  /* the crew record
     A phone proves who it is with a device token it minted itself (public/js/crew.js); the server keeps
     the hash. Seats are tied to profiles in room.crewIds. The night is folded into the records at the
     awards, and again (games only, no title) if the room closes without them. */

  // Delete a profile and cut every seat tied to it.
  forgetProfile(id) {
    if (!this.crew || !this.crew.remove(id)) return;
    for (const room of this.rooms.values()) {
      let hit = false;
      for (const [seat, pid] of Object.entries(room.crewIds)) if (pid === id) { delete room.crewIds[seat]; hit = true; }
      if (hit) this.broadcast(room);
    }
  }

  // The profile changed elsewhere (the crew screen): seats tied to it show the new name, face and colour.
  syncSeats(profile) {
    for (const room of this.rooms.values()) {
      let hit = false;
      for (const [seat, pid] of Object.entries(room.crewIds)) {
        const p = room.players.get(seat);
        if (pid !== profile.id || !p) continue;
        const clash = [...room.players.values()].some((x) => x.id !== p.id && x.name.toLowerCase() === profile.name.toLowerCase());
        if (!clash) p.name = profile.name;
        if (AVATARS.includes(profile.avatar)) p.avatar = profile.avatar;
        if (COLORS.includes(profile.color)) p.color = profile.color;
        hit = true;
      }
      if (hit) this.broadcast(room);
    }
  }

  crewOp(c, msg) {
    if (!this.crew) return { code: 'off', message: 'The crew record is not kept on this server.' };
    if (!validToken(msg.token)) return { code: 'bad', message: 'This phone has no crew key yet.' };
    const t = this.now();
    let prof = this.crew.byToken(msg.token);
    let link = null;
    const none = { code: 'nocrew', message: 'This phone is not in the crew yet. Join a room first.' };
    switch (msg.op) {
      case 'me':
        break;
      case 'edit': {
        if (!prof) return none;
        const patch = {};
        if (msg.name !== undefined) {
          patch.name = cleanName(msg.name);
          if (!patch.name) return { code: 'name', message: 'Name cannot be empty.' };
        }
        if (msg.color !== undefined) {
          if (!COLORS.includes(msg.color)) return { code: 'bad', message: 'Pick one of the colours.' };
          patch.color = msg.color;
        }
        if (msg.avatar !== undefined) {
          if (!AVATARS.includes(msg.avatar)) return { code: 'bad', message: 'Pick one of the faces.' };
          patch.avatar = msg.avatar;
        }
        const r = this.crew.update(prof.id, patch);
        if (r.error === 'taken') return { code: 'name', message: `${patch.name} is already in the crew.` };
        if (r.error) return { code: 'bad', message: 'Could not save that.' };
        prof = r.profile;
        this.syncSeats(prof);
        break;
      }
      case 'delete':
        if (prof) this.forgetProfile(prof.id);
        prof = null;
        break;
      case 'link': {
        if (!prof) return none;
        for (const [k, v] of this.links) if (v.expires <= t || v.profileId === prof.id) this.links.delete(k);
        let code = '';
        do {
          code = '';
          for (let i = 0; i < LINK_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
        } while (this.links.has(code));
        this.links.set(code, { profileId: prof.id, expires: t + LINK_TTL_MS });
        link = { code, ttlMs: LINK_TTL_MS };
        break;
      }
      case 'claim': {
        this.claimFails = this.claimFails.filter((x) => t - x < 60_000);
        if (this.claimFails.length >= CLAIM_FAILS) return { code: 'slow', message: 'Too many wrong codes. Wait a minute and try again.' };
        const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
        const hit = this.links.get(code);
        if (!hit || hit.expires <= t || !this.crew.get(hit.profileId)) {
          this.claimFails.push(t);
          return { code: 'badcode', message: 'That code is wrong or has run out. Ask for a new one on the other phone.' };
        }
        if (!prof || prof.id !== hit.profileId) {
          if (prof && prof.games > 0) return { code: 'has', message: `This phone already has ${prof.name}'s record. Delete it first to take another.` };
          if (prof) this.forgetProfile(prof.id);
          if (!this.crew.addToken(hit.profileId, msg.token)) return { code: 'full', message: 'That profile is on as many phones as it can be.' };
        }
        this.links.delete(code);
        prof = this.crew.get(hit.profileId);
        break;
      }
      default:
        return { code: 'bad', message: 'Unknown crew request.' };
    }
    // Only a phone with a profile gets to see the crew.
    const board = prof ? this.crew.board().map((r) => ({ ...r, isMe: r.id === prof.id })) : [];
    this.send(c, { t: 'crew', profile: prof ? board.find((r) => r.isMe) : null, crew: board, ...(link ? { link } : {}) });
    return true;
  }

  // Fold what the night added since the last fold into the crew records. Games count when they finished or
  // decided points (the same call the night's standings make); drinks are the ledger's growth; the night's
  // title is given at the awards and moves if a later game changes the champion.
  foldCrew(room, { awards: withAwards }) {
    if (!this.crew) return;
    try {
      const night = room.night;
      const done = night.crew || { games: 0, tally: {}, champions: [] };
      const pidOf = (id) => (room.crewIds[id] && this.crew.get(room.crewIds[id]) ? room.crewIds[id] : null);
      const deltas = new Map();
      const delta = (pid) => {
        if (!deltas.has(pid)) deltas.set(pid, { games: [], tally: { sips: 0, shots: 0, gives: 0, forfeits: 0 }, champion: 0 });
        return deltas.get(pid);
      };
      for (const g of night.played.slice(done.games)) {
        if (!g.finished && !Object.keys(g.delta).length) continue;
        for (const r of g.board) {
          const pid = pidOf(r.id);
          if (pid) delta(pid).games.push({ gameId: g.gameId, score: r.score, points: g.delta[r.id] || 0, win: g.delta[r.id] === 3 });
        }
      }
      const tally = this.ledger(room).tally || {};
      const nextTally = {};
      for (const [id, tl] of Object.entries(tally)) {
        const prev = done.tally[id] || {};
        nextTally[id] = {};
        const pid = pidOf(id);
        for (const k of ['sips', 'shots', 'gives', 'forfeits']) {
          nextTally[id][k] = tl[k] || 0;
          if (pid) delta(pid).tally[k] += Math.max(0, (tl[k] || 0) - (prev[k] || 0));
        }
      }
      let champions = done.champions;
      if (withAwards) {
        const top = awards(night, tally, [...room.players.keys()]).find((a) => a.key === 'points');
        const next = top ? top.winners.map(pidOf).filter(Boolean) : [];
        for (const pid of champions) if (!next.includes(pid)) delta(pid).champion -= 1;
        for (const pid of next) if (!champions.includes(pid)) delta(pid).champion += 1;
        champions = next;
      }
      this.crew.fold(deltas);
      const board = this.crew.board();
      const moment = withAwards
        ? [...room.players.values()].filter((p) => pidOf(p.id)).map((p) => {
          const at = board.findIndex((r) => r.id === pidOf(p.id));
          const r = board[at];
          return { at, id: p.id, rank: r.rank, points: r.points, wins: r.wins, championships: r.championships, gain: night.points[p.id] || 0, champion: champions.includes(r.id) };
        }).sort((a, b) => a.at - b.at).map(({ at, ...row }) => { void at; return row; })
        : done.moment;
      room.night = { ...night, crew: { games: night.played.length, tally: nextTally, champions, moment } };
    } catch (err) {
      this.log(`crew fold failed in ${room.code}: ${err.stack || err.message}`);
    }
  }

  /* host */

  setHost(room, id) {
    room.hostId = id;
    if (room.failoverTimer) { this.timers.clear(room.failoverTimer); room.failoverTimer = null; }
  }

  armFailover(room) {
    if (room.failoverTimer) this.timers.clear(room.failoverTimer);
    room.failoverTimer = this.timers.set(() => {
      room.failoverTimer = null;
      if (!this.rooms.has(room.code)) return;
      const host = room.players.get(room.hostId);
      if (host && host.connected) return;
      if (this.failover(room)) this.broadcast(room);
    }, this.hostGraceMs);
  }

  // Hand host to the player who has been connected the longest without a
  // break. Returns true if the host changed.
  failover(room, force = false) {
    const host = room.players.get(room.hostId);
    if (host && host.connected && !force) return false;
    const candidates = [...room.players.values()]
      .filter((p) => p.connected && p.id !== room.hostId)
      .sort((a, b) => a.connectedSince - b.connectedSince || a.joinedAt - b.joinedAt);
    if (!candidates.length) {
      // Nobody online: keep the old host (if any) or the earliest joiner.
      if (!room.players.get(room.hostId)) room.hostId = [...room.players.values()][0]?.id || null;
      return false;
    }
    this.setHost(room, candidates[0].id);
    this.log(`room ${room.code}: host -> ${candidates[0].id}`);
    return true;
  }

  /* state fan-out */

  ctx(room) {
    return {
      players: [...room.players.values()].map(({ id, name, color }) => ({ id, name, color })),
      content: this.contentFor(room.gameId, room.packCode),
      rng: this.rng,
      now: this.now(),
    };
  }

  afterChange(room) {
    room.lastActivity = this.now();
    this.trackPlay(room);
    if (room.state && room.state.$drink) room.ledger = room.state.$drink;
    this.scheduleDeadline(room);
    this.broadcast(room);
  }

  scheduleDeadline(room) {
    if (room.deadlineTimer) { this.timers.clear(room.deadlineTimer); room.deadlineTimer = null; }
    if (!room.state) return;
    const g = this.games.get(room.gameId);
    const d = rt.deadlineOf(g.engine, room.state);
    if (!d) return;
    const fire = () => {
      room.deadlineTimer = null;
      if (!this.rooms.has(room.code) || !room.state) return;
      // The allowance can grow after the timer was set (a ping reported a slower link).
      const wait = d.at + this.lagAllowance(room) - this.now();
      if (wait > 0) { room.deadlineTimer = this.timers.set(fire, wait); return; }
      const before = room.state;
      room.state = rt.runDeadlines(g.engine, room.state, this.ctx(room));
      if (room.state !== before) this.afterChange(room);
      else this.scheduleDeadline(room);
    };
    room.deadlineTimer = this.timers.set(fire, Math.max(0, d.at + this.lagAllowance(room) - this.now()));
  }

  // How long to hold a deadline for a player on a slow link. Deadlines stay
  // the server's: this only delays the moment it acts, so a tap that left a
  // remote phone when its countdown still had time on it is not turned away.
  // Zero unless a remote player is connected, so a room on one wifi plays
  // exactly as before.
  lagAllowance(room) {
    let rtt = -1;
    for (const p of room.players.values()) {
      if (!p.remote) continue;
      for (const s of p.sockets) rtt = Math.max(rtt, s.rtt || 0);
    }
    return rtt < 0 ? 0 : Math.min(LAG_MAX_MS, LAG_BASE_MS + rtt);
  }

  roomInfo(room) {
    return {
      code: room.code,
      gameId: room.gameId,
      variant: room.variant,
      options: room.options,
      pack: this.packInfo(room),
      hostId: room.hostId,
      phase: room.state ? 'game' : room.stage === 'game' ? 'lobby' : room.stage,
      // Party Night: what is queued, what has been played, the running
      // points and (finished games only) the award stats.
      night: room.night,
      over: !!(room.state && room.state.$over),
      players: [...room.players.values()].map((p) => ({
        id: p.id, name: p.name, color: p.color, avatar: p.avatar, ready: !!p.ready, remote: !!p.remote, connected: p.connected, host: p.id === room.hostId,
        crew: !!(this.crew && room.crewIds[p.id] && this.crew.get(room.crewIds[p.id])),
      })),
      // Ids the running game knows about. Anyone else joined mid-game and
      // watches until the next one, unless the engine took them in.
      inGame: room.state ? this.inGameIds(room) : null,
      // Teams set up for the current game (null = none); who is forced to
      // the crowd by the host; who is actually watching as audience this
      // run (set at the last start, meaningful while a game is running).
      teams: room.teams,
      forcedAudience: [...room.forcedAudience],
      audienceIds: room.state ? room.audienceIds : [],
    };
  }

  inGameIds(room) {
    const s = room.state;
    if (s && Array.isArray(s.players)) return s.players.map((p) => (typeof p === 'string' ? p : p.id));
    return [...room.players.keys()];
  }

  broadcast(room) {
    if (!this.rooms.has(room.code)) return;
    this.markDirty(room);
    room.seq++;
    const ctx = this.ctx(room);
    const info = this.roomInfo(room);
    const g = this.games.get(room.gameId);
    let actions = [];
    if (room.state) {
      try { actions = rt.hostActionsOf(g.engine, room.state, ctx); } catch (err) { this.log(`hostActions threw: ${err.stack}`); }
    }
    // Platform buttons for the host bar once the game is over.
    const platform = [];
    if (room.state && room.state.$over) {
      const next = room.night.queue[0];
      const ng = next && this.games.get(next);
      platform.push({ op: 'standings', label: ng ? `Standings, then ${ng.engine.meta.name}` : 'Standings', tone: 'primary' });
    }
    const drink = publicDrink(this.ledger(room), ctx.now);
    let shared = null; // the TV's view, built once for however many remote players there are
    for (const p of room.players.values()) {
      if (!p.sockets.size) continue;
      let view = null;
      let viewError = null;
      if (room.state) {
        try { view = rt.playerViewOf(g.engine, room.state, p.id, ctx); } catch (err) {
          viewError = String(err.message || err);
          this.log(`playerView threw: ${err.stack}`);
        }
      }
      const msg = {
        t: 'state', seq: room.seq, now: ctx.now, room: { ...info, you: p.id }, view, viewError,
        actions: p.id === room.hostId ? actions : [],
        platform: p.id === room.hostId ? platform : [],
        drink,
      };
      if (p.remote) {
        shared ||= this.tvPayload(room, ctx);
        msg.tv = shared.view;
        if (shared.viewError) msg.tvError = shared.viewError;
      }
      for (const s of p.sockets) this.send(s, msg);
    }
    for (const s of room.tvs) this.sendTv(room, s, ctx, info, drink);
  }

  tvPayload(room, ctx) {
    let view = null;
    let viewError = null;
    if (room.state) {
      try { view = rt.tvViewOf(this.games.get(room.gameId).engine, room.state, ctx); } catch (err) {
        viewError = String(err.message || err);
      }
    }
    return { view, viewError };
  }

  sendTv(room, s, ctx, info = this.roomInfo(room), drink = publicDrink(this.ledger(room), ctx.now)) {
    const { view, viewError } = this.tvPayload(room, ctx);
    this.send(s, { t: 'tv', seq: room.seq, now: ctx.now, room: info, view, viewError, drink });
  }

  /* play telemetry
     Greppable `[rooms]` lines in the journal, key=value, never a name, so
     "audit what we played" has evidence (`npm run plays`, lib/plays.mjs):
       room X game start game= tier= players= audience= tvs= pack= phase= lobby_ms=
       room X phase game= round= phase=<entered> prev=<left> prev_ms=
       room X game over game= round= rounds= ms=          (reached the end)
       room X game end game= reason= rounds= ms= finished= phase= phase_ms=
       room X: tier -> <to> from= game= round= game_ms= room_ms=
       room X summary reason= ms= active_ms= games= finished= rounds= tier_drops= peak_players=
     `rounds` is the engine's own state.round when it has one, else the
     number of passes through the game's first phase. */

  tl(room, text) {
    this.log(`room ${room.code} ${text}`);
  }

  roundOf(room) {
    const s = room.state;
    return s && Number.isInteger(s.round) ? s.round : room.play ? room.play.rounds : 0;
  }

  beginPlay(room, players, audience) {
    const s = room.state;
    const t = this.now();
    room.play = {
      gameId: room.gameId, startedAt: t, phase: s.phase, phaseAt: t, firstPhase: s.phase,
      round: Number.isInteger(s.round) ? s.round : null, rounds: 1, finished: false,
    };
    room.tele.games += 1;
    const pack = !room.packCode ? 'none' : curatedIdOf(room.packCode) ? room.packCode : 'custom';
    this.tl(room, `game start game=${room.gameId} tier=${room.variant} players=${players} audience=${audience} tvs=${room.tvs.size} pack=${pack} phase=${s.phase} lobby_ms=${t - room.lobbySince}`);
  }

  // After every state change: count rounds, and log a phase line when the
  // phase moved (entered, left, and how long the one we left lasted).
  trackPlay(room) {
    const s = room.state;
    const p = room.play;
    if (!s || !p) return;
    const t = this.now();
    if (Number.isInteger(s.round)) {
      if (s.round !== p.round) { p.round = s.round; p.rounds += 1; }
    } else if (s.phase !== p.phase && s.phase === p.firstPhase) {
      p.rounds += 1;
    }
    if (s.phase !== p.phase) {
      this.tl(room, `phase game=${p.gameId} round=${this.roundOf(room)} phase=${s.phase} prev=${p.phase} prev_ms=${t - p.phaseAt}`);
      p.phase = s.phase;
      p.phaseAt = t;
    }
    if (s.$over && !p.finished) {
      p.finished = true;
      room.tele.finished += 1;
      this.tl(room, `game over game=${p.gameId} round=${this.roundOf(room)} rounds=${p.rounds} ms=${t - p.startedAt}`);
    }
  }

  endPlay(room, reason) {
    const p = room.play;
    if (!p) return;
    this.trackPlay(room);
    const t = this.now();
    this.tl(room, `game end game=${p.gameId} reason=${reason} rounds=${p.rounds} ms=${t - p.startedAt} finished=${p.finished ? 1 : 0} phase=${p.phase} phase_ms=${t - p.phaseAt}`);
    room.tele.rounds += p.rounds;
    room.play = null;
    room.lobbySince = t;
  }

  logTierChange(room, to) {
    const t = this.now();
    const p = room.play;
    if (rt.tierRank(to) < rt.tierRank(room.variant)) room.tele.tierDrops += 1;
    this.log(`room ${room.code}: tier -> ${to} from=${room.variant} game=${p ? p.gameId : 'none'} round=${p ? this.roundOf(room) : 0} game_ms=${p ? t - p.startedAt : 0} room_ms=${t - room.createdAt}`);
  }

  logSummary(room, reason) {
    const t = this.now();
    const k = room.tele;
    this.tl(room, `summary reason=${reason} ms=${t - room.createdAt} active_ms=${room.lastActivity - room.createdAt} games=${k.games} finished=${k.finished} rounds=${k.rounds} tier_drops=${k.tierDrops} peak_players=${k.peak}`);
  }

  /* persistence
     Every change that reaches broadcast() marks the room dirty; a debounced
     flush writes the dirty rooms, SIGTERM writes them all (saveAll), and
     restore() brings them back at start-up. Sockets, timers and the TVs are not
     saved: phones and screens reconnect by themselves and rejoin by token.
     The clock file records the wall time and skew of the last write, so a
     restore can tell how long the server was down and move `skew` on by that. */

  markDirty(room) {
    if (!this.store) return;
    this.dirty.add(room.code);
    this.armSave();
  }

  armSave() {
    if (this.saveTimer) return;
    this.saveTimer = this.timers.set(() => {
      this.saveTimer = null;
      this.flush();
    }, this.saveDebounceMs);
  }

  flush() {
    if (!this.store) return;
    if (this.saveTimer) { this.timers.clear(this.saveTimer); this.saveTimer = null; }
    if (!this.dirty.size && !this.gone.size) return;
    this.store.saveClock({ wallAt: this.wall(), skew: this.skew });
    for (const code of this.gone) this.store.removeRoom(code);
    for (const code of this.dirty) {
      const room = this.rooms.get(code);
      if (room) this.store.saveRoom(code, this.serialize(room));
    }
    this.dirty.clear();
    this.gone.clear();
  }

  // SIGTERM: every room, now.
  saveAll() {
    if (!this.store) return;
    for (const code of this.rooms.keys()) this.dirty.add(code);
    this.flush();
    this.store.saveClock({ wallAt: this.wall(), skew: this.skew });
  }

  serialize(room) {
    return {
      code: room.code,
      gameId: room.gameId,
      variant: room.variant,
      options: room.options,
      optionsByGame: room.optionsByGame,
      packCode: room.packCode,
      packByGame: room.packByGame,
      ledger: room.ledger,
      night: room.night,
      crewIds: room.crewIds,
      stage: room.stage,
      hostId: room.hostId,
      players: [...room.players.values()].map((p) => ({
        id: p.id, token: p.token, name: p.name, color: p.color, avatar: p.avatar, ready: p.ready, remote: !!p.remote,
        joinedAt: p.joinedAt, connectedSince: p.connectedSince, rids: p.rids ? [...p.rids] : [],
      })),
      teams: room.teams,
      forcedAudience: [...room.forcedAudience],
      audienceIds: room.audienceIds,
      state: room.state,
      createdAt: room.createdAt,
      lastActivity: room.lastActivity,
      emptySince: room.emptySince,
      play: room.play,
      lobbySince: room.lobbySince,
      tele: room.tele,
      seq: room.seq,
    };
  }

  // Start-up: read the data directory and put the rooms back. Returns how
  // many came back. A room that cannot be read is logged and dropped; it never
  // stops the server starting.
  restore() {
    if (!this.store) return 0;
    const { clock, rooms: found } = this.store.load();
    const wallNow = this.wall();
    const down = clock ? Math.max(0, wallNow - clock.wallAt) : 0;
    if (clock) this.skew = clock.skew + down;
    let restored = 0;
    for (const { code, data } of found) {
      try {
        if (!clock) throw new Error('there is no usable clock file, so its timers cannot be placed');
        // Nobody could have been connected for that long: it would have expired.
        if (down >= this.emptyTtlMs) throw new Error(`the server was down for ${Math.round(down / 1000)}s, so it expired while down`);
        this.rooms.set(code, this.restoreRoom(code, data));
        restored++;
      } catch (err) {
        this.log(`room ${code} skipped: ${err.message}`);
        this.store.removeRoom(code);
      }
    }
    if (clock) this.store.saveClock({ wallAt: wallNow, skew: this.skew });
    if (found.length) this.log(`restored ${restored} room${restored === 1 ? '' : 's'} of ${found.length} after ${Math.round(down / 1000)}s down`);
    return restored;
  }

  restoreRoom(code, d) {
    const game = this.games.get(d.gameId);
    if (d.code !== code) throw new Error('its code does not match its file');
    if (!game) throw new Error(`the game ${d.gameId} is no longer here`);
    if (!rt.VARIANTS.includes(d.variant)) throw new Error(`unknown tier ${d.variant}`);
    if (!Array.isArray(d.players) || !d.players.length) throw new Error('it has no players');
    const t = this.now();
    const players = new Map();
    for (const p of d.players) {
      if (typeof p.id !== 'string' || typeof p.token !== 'string' || typeof p.name !== 'string') throw new Error('a player record is malformed');
      players.set(p.id, {
        id: p.id, token: p.token, name: p.name, color: p.color, avatar: p.avatar, ready: !!p.ready, remote: p.remote === true,
        joinedAt: p.joinedAt, connectedSince: p.connectedSince ?? p.joinedAt,
        // Everyone is offline until their phone comes back; the host gets the usual grace to do it.
        connected: false, disconnectedAt: t, sockets: new Set(),
        rids: new Map(Array.isArray(p.rids) ? p.rids : []),
      });
    }
    const optionsFor = (id, given) => { const g = this.games.get(id); return g ? rt.normaliseOptions(g.engine.meta.options, given) : {}; };
    const optionsByGame = {};
    for (const [id, o] of Object.entries(d.optionsByGame || {})) if (this.games.has(id)) optionsByGame[id] = optionsFor(id, o);
    const room = {
      code,
      gameId: d.gameId,
      variant: d.variant,
      options: optionsFor(d.gameId, d.options),
      optionsByGame,
      packCode: d.packCode || null,
      packByGame: d.packByGame || {},
      ledger: d.ledger || newLedger({ tier: d.variant, now: t }),
      night: d.night && Array.isArray(d.night.queue) ? d.night : newNight(t),
      crewIds: d.crewIds && typeof d.crewIds === 'object' ? d.crewIds : {},
      stage: d.stage || 'lobby',
      hostId: players.has(d.hostId) ? d.hostId : [...players.keys()][0],
      players,
      tvs: new Set(),
      teams: d.teams || null,
      forcedAudience: new Set(d.forcedAudience || []),
      audienceIds: d.audienceIds || [],
      state: d.state || null,
      createdAt: d.createdAt ?? t,
      lastActivity: d.lastActivity ?? t,
      // Nobody is connected now: the room expires from here if no one comes back.
      emptySince: Number.isFinite(d.emptySince) ? d.emptySince : t,
      play: d.play || null,
      lobbySince: d.lobbySince ?? t,
      tele: d.tele || { peak: players.size, games: 0, finished: 0, rounds: 0, tierDrops: 0 },
      failoverTimer: null,
      deadlineTimer: null,
      // A client drops any state whose seq is not newer than its last one, and the
      // last snapshot can be a little behind the last broadcast.
      seq: (d.seq || 0) + 1000,
    };
    if (room.state) this.checkState(room, game);
    this.scheduleDeadline(room);
    this.armFailover(room);
    return room;
  }

  // An engine that changed since the snapshot may not understand it any more:
  // better to drop the room than to serve phones a broken game.
  checkState(room, game) {
    const s = room.state;
    if (typeof s.phase !== 'string' || !Array.isArray(s.players)) throw new Error('its saved game state has no phase or players');
    const ctx = this.ctx(room);
    try {
      rt.tvViewOf(game.engine, s, ctx);
      rt.hostActionsOf(game.engine, s, ctx);
      for (const p of room.players.values()) rt.playerViewOf(game.engine, s, p.id, ctx);
    } catch (err) {
      throw new Error(`${game.engine.meta.name} could not read its saved state (${err.message})`);
    }
  }

  /* expiry */

  socketCount(room) {
    let n = room.tvs.size;
    for (const p of room.players.values()) n += p.sockets.size;
    return n;
  }

  markEmpty(room) {
    if (this.socketCount(room) === 0 && room.emptySince === null) room.emptySince = this.now();
  }

  // Called every minute by the server. Rooms die after emptyTtlMs with
  // nobody connected, or idleTtlMs with no messages at all.
  sweep() {
    if (this.store) this.store.saveClock({ wallAt: this.wall(), skew: this.skew });
    const t = this.now();
    for (const room of [...this.rooms.values()]) {
      if (t - room.lastActivity >= this.idleTtlMs) this.closeRoom(room, 'This room timed out after a long quiet spell.', 'idle');
      else if (room.emptySince !== null && t - room.emptySince >= this.emptyTtlMs) this.closeRoom(room, 'Everyone left, so the room closed.', 'empty');
    }
  }

  closeRoom(room, reason, code = 'closed') {
    this.endPlay(room, 'closed');
    this.foldCrew(room, { awards: false });
    this.logSummary(room, code);
    if (room.failoverTimer) this.timers.clear(room.failoverTimer);
    if (room.deadlineTimer) this.timers.clear(room.deadlineTimer);
    const sockets = [...room.tvs];
    for (const p of room.players.values()) sockets.push(...p.sockets);
    for (const s of sockets) {
      this.send(s, { t: 'closed', reason });
      s.room = null;
      s.playerId = null;
    }
    this.rooms.delete(room.code);
    if (this.store) {
      this.dirty.delete(room.code);
      this.gone.add(room.code);
      this.armSave();
    }
    this.log(`room ${room.code} closed: ${reason}`);
  }

  stats() {
    let players = 0;
    for (const r of this.rooms.values()) players += r.players.size;
    return { rooms: this.rooms.size, players };
  }
}
