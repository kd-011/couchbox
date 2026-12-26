// The crew: players remembered across nights, for one group's own box. A phone
// holds a random device token; the server keeps a profile per person (name,
// face, colour, and a record across nights) and the SHA-256 of each token that
// belongs to it. No accounts, no passwords, nothing leaves the data directory.
//
// One plain JSON file per profile (crew/c<hex>.json), owner-only, written to a
// temp file and renamed into place, so a crash mid-write keeps the previous
// version. A file that cannot be read costs that one profile: it is logged and
// set aside as .corrupt, never deleted, and everyone else still loads. Nothing
// here throws into the game: a failed write is logged.
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Bump when the shape written below changes incompatibly.
export const CREW_VERSION = 1;
const MAX_TOKENS = 6;
const MAX_GAMES = 100;
const PROFILE_FILE = /^(c[0-9a-f]{10})\.json$/;
const COUNTERS = ['games', 'wins', 'points', 'championships', 'sips', 'shots', 'gives', 'forfeits'];

// 22 to 64 url-safe characters: what the browser mints (24 random bytes, base64url).
export const validToken = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{22,64}$/.test(t);
const hashToken = (t) => createHash('sha256').update(t).digest('hex');
const num = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

function clean(raw, id) {
  if (!raw || typeof raw !== 'object' || raw.v !== CREW_VERSION || raw.id !== id) throw new Error('wrong shape');
  if (typeof raw.name !== 'string' || !raw.name.trim()) throw new Error('wrong shape: no name');
  if (!Array.isArray(raw.tokens) || !raw.tokens.every((h) => typeof h === 'string')) throw new Error('wrong shape: tokens');
  const p = {
    id,
    tokens: raw.tokens.slice(0, MAX_TOKENS),
    name: raw.name,
    color: typeof raw.color === 'string' ? raw.color : '',
    avatar: typeof raw.avatar === 'string' ? raw.avatar : '',
    createdAt: num(raw.createdAt),
    seenAt: num(raw.seenAt),
    perGame: {},
  };
  for (const k of COUNTERS) p[k] = num(raw[k]);
  for (const [gid, g] of Object.entries(raw.perGame && typeof raw.perGame === 'object' ? raw.perGame : {}).slice(0, MAX_GAMES)) {
    p.perGame[gid] = { played: num(g && g.played), wins: num(g && g.wins), best: num(g && g.best) };
  }
  return p;
}

export function makeCrewStore({ dir, log = () => {}, now = Date.now }) {
  const crewDir = join(dir, 'crew');
  const byId = new Map();
  let ready = false;

  function ensure() {
    if (ready) return;
    mkdirSync(crewDir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    chmodSync(crewDir, 0o700);
    ready = true;
  }

  const fileOf = (id) => join(crewDir, `${id}.json`);

  function drop(file) {
    try { unlinkSync(file); } catch (err) { if (err.code !== 'ENOENT') log(`could not delete ${file}: ${err.message}`); }
  }

  function save(p) {
    try {
      ensure();
      const file = fileOf(p.id);
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ v: CREW_VERSION, ...p }), { mode: 0o600 });
      renameSync(tmp, file);
      return true;
    } catch (err) {
      log(`crew write of ${p.id} failed: ${err.message}`);
      return false;
    }
  }

  function load() {
    ensure();
    for (const name of readdirSync(crewDir)) {
      const file = join(crewDir, name);
      if (name.endsWith('.tmp')) { drop(file); continue; }
      const m = PROFILE_FILE.exec(name);
      if (!m) continue;
      try {
        const p = clean(JSON.parse(readFileSync(file, 'utf8')), m[1]);
        if ([...byId.values()].some((x) => sameName(x.name, p.name))) throw new Error(`wrong shape: the name ${p.name} is already taken`);
        byId.set(p.id, p);
      } catch (err) {
        log(`crew profile ${m[1]} is corrupt (${err.message}), set aside as .corrupt`);
        try { renameSync(file, `${file}.corrupt`); } catch { /* it stays where it is and is skipped again */ }
      }
    }
  }
  load();

  const nameTaken = (name, exceptId = null) => [...byId.values()].some((p) => p.id !== exceptId && sameName(p.name, name));
  const newId = () => {
    for (;;) {
      const id = `c${randomBytes(5).toString('hex')}`;
      if (!byId.has(id)) return id;
    }
  };

  // What anyone in the crew may see of anyone: never a token.
  function view(p) {
    const { tokens, ...open } = p;
    void tokens;
    return structuredClone(open);
  }

  return {
    dir,

    byToken(token) {
      if (!validToken(token)) return null;
      const h = hashToken(token);
      for (const p of byId.values()) if (p.tokens.includes(h)) return p;
      return null;
    },

    get: (id) => byId.get(id) || null,
    list: () => [...byId.values()],
    view,

    create({ token, name, color, avatar }) {
      name = typeof name === 'string' ? name.trim() : '';
      if (!validToken(token) || !name) return { error: 'bad' };
      if (this.byToken(token)) return { error: 'has' };
      if (nameTaken(name)) return { error: 'taken' };
      const t = now();
      const p = { id: newId(), tokens: [hashToken(token)], name, color: color || '', avatar: avatar || '', createdAt: t, seenAt: t, perGame: {} };
      for (const k of COUNTERS) p[k] = 0;
      byId.set(p.id, p);
      save(p);
      return { profile: p };
    },

    update(id, patch) {
      const p = byId.get(id);
      if (!p) return { error: 'gone' };
      if (patch.name !== undefined) {
        const name = typeof patch.name === 'string' ? patch.name.trim() : '';
        if (!name) return { error: 'bad' };
        if (nameTaken(name, id)) return { error: 'taken' };
        p.name = name;
      }
      if (patch.color !== undefined) p.color = patch.color;
      if (patch.avatar !== undefined) p.avatar = patch.avatar;
      p.seenAt = now();
      save(p);
      return { profile: p };
    },

    // The phone was seen: keeps "last seen" honest without a write per message.
    touch(id) {
      const p = byId.get(id);
      if (p && now() - p.seenAt > 60_000) { p.seenAt = now(); save(p); }
    },

    addToken(id, token) {
      const p = byId.get(id);
      if (!p || !validToken(token) || this.byToken(token) || p.tokens.length >= MAX_TOKENS) return false;
      p.tokens.push(hashToken(token));
      save(p);
      return true;
    },

    remove(id) {
      if (!byId.delete(id)) return false;
      drop(fileOf(id));
      return true;
    },

    // deltas: Map<profileId, { games: [{ gameId, score, points, win }], tally: { sips, shots, gives, forfeits },
    // champion: +1 | 0 | -1 }>. Returns the profiles that changed. A profile that is gone is skipped.
    fold(deltas) {
      const changed = [];
      for (const [id, d] of deltas) {
        const p = byId.get(id);
        if (!p) continue;
        for (const g of d.games || []) {
          p.games += 1;
          if (g.win) p.wins += 1;
          p.points += num(g.points);
          const pg = p.perGame[g.gameId] || (Object.keys(p.perGame).length < MAX_GAMES ? (p.perGame[g.gameId] = { played: 0, wins: 0, best: 0 }) : null);
          if (!pg) continue;
          pg.played += 1;
          if (g.win) pg.wins += 1;
          pg.best = Math.max(pg.best, num(g.score));
        }
        for (const k of ['sips', 'shots', 'gives', 'forfeits']) p[k] += num((d.tally || {})[k]);
        p.championships = Math.max(0, p.championships + (d.champion || 0));
        save(p);
        changed.push(p);
      }
      return changed;
    },

    // Everyone, best first: points, then wins, then name.
    board() {
      const rows = [...byId.values()].sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name));
      return rows.map((p) => ({ ...view(p), rank: 1 + rows.filter((x) => x.points > p.points || (x.points === p.points && x.wins > p.wins)).length }));
    },
  };
}
