// Room snapshots: plain JSON files under the data directory, so a restart or a
// deploy does not end the rooms people are playing in. One file per room
// (rooms/ABCD.json) plus clock.json, which records how much wall-clock time
// the server has spent down (see RoomManager.restore).
//
// They hold rejoin tokens and every player's secrets, so the directory is
// owner-only and server.mjs refuses a data directory it would serve over HTTP.
// Writes go to a temp file and rename into place, so a crash mid-write leaves
// the previous snapshot intact. Nothing here ever throws into the game: a
// failed write is logged, a bad file is logged and skipped.
import { chmodSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Bump when the shape RoomManager.serialize writes changes incompatibly.
export const SNAPSHOT_VERSION = 1;

const ROOM_FILE = /^([A-Z]{4})\.json$/;

export function makeSnapshotStore({ dir, log = () => {} }) {
  const roomsDir = join(dir, 'rooms');
  let ready = false;

  function ensure() {
    if (ready) return;
    mkdirSync(roomsDir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    chmodSync(roomsDir, 0o700);
    ready = true;
  }

  function writeAtomic(file, body) {
    ensure();
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(body), { mode: 0o600 });
    renameSync(tmp, file);
  }

  function attempt(what, fn) {
    try { fn(); return true; } catch (err) {
      log(`snapshot ${what} failed: ${err.message}`);
      return false;
    }
  }

  function drop(file) {
    try { unlinkSync(file); } catch (err) { if (err.code !== 'ENOENT') log(`could not delete ${file}: ${err.message}`); }
  }

  return {
    dir,

    saveRoom(code, data) {
      return attempt(`write of ${code}`, () => writeAtomic(join(roomsDir, `${code}.json`), { v: SNAPSHOT_VERSION, code, data }));
    },

    saveClock({ wallAt, skew }) {
      return attempt('clock write', () => writeAtomic(join(dir, 'clock.json'), { v: SNAPSHOT_VERSION, wallAt, skew }));
    },

    removeRoom(code) {
      drop(join(roomsDir, `${code}.json`));
    },

    // Everything on disk: { clock: {wallAt, skew} | null, rooms: [{ code, data }] }.
    // A file that is corrupt or from another snapshot version is logged and
    // deleted, so it neither crashes the start nor comes back on every one.
    load() {
      ensure();
      let clock = null;
      try {
        const c = JSON.parse(readFileSync(join(dir, 'clock.json'), 'utf8'));
        if (c.v !== SNAPSHOT_VERSION || !Number.isFinite(c.wallAt) || !Number.isFinite(c.skew)) throw new Error('unexpected shape');
        clock = { wallAt: c.wallAt, skew: c.skew };
      } catch (err) {
        if (err.code !== 'ENOENT') log(`clock.json is corrupt or from another version (${err.message}), ignoring it`);
      }
      const rooms = [];
      for (const name of readdirSync(roomsDir)) {
        const file = join(roomsDir, name);
        if (name.endsWith('.tmp')) { drop(file); continue; }
        const m = ROOM_FILE.exec(name);
        if (!m) continue;
        const code = m[1];
        let rec;
        try { rec = JSON.parse(readFileSync(file, 'utf8')); } catch (err) {
          log(`snapshot ${code} is corrupt (${err.message}), skipping it`);
          drop(file);
          continue;
        }
        if (!rec || rec.v !== SNAPSHOT_VERSION) {
          log(`snapshot ${code} is version ${rec && rec.v}, this build reads version ${SNAPSHOT_VERSION}, skipping it`);
          drop(file);
          continue;
        }
        if (rec.code !== code || !rec.data || typeof rec.data !== 'object') {
          log(`snapshot ${code} is corrupt (wrong shape), skipping it`);
          drop(file);
          continue;
        }
        rooms.push({ code, data: rec.data });
      }
      return { clock, rooms };
    },
  };
}
