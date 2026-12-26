// The table-top remote hardware was dropped. Nothing may answer for it: the
// room protocol refuses its messages, its old routes fall through to the
// custom 404, and no tracked file still talks about it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoomManager } from '../lib/rooms.mjs';
import { loadGames } from '../lib/registry.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const games = await loadGames(join(ROOT, 'games'), { strict: true });

// Built from pieces so this file is not its own hit.
const WORDS = new RegExp(['host[ -]?', 'box|', 'host', 'box|box', 'button'].join(''), 'i');

let seq = 0;
function client(rooms) {
  const c = { inbox: [] };
  c.handle = rooms.connect({ send: (m) => c.inbox.push(structuredClone(m)), close() {} });
  c.send = (m) => { const id = ++seq; c.handle.message({ ...m, id }); return c.inbox.findLast((x) => x.id === id); };
  return c;
}

test('the room protocol no longer accepts box messages', () => {
  const rooms = new RoomManager({ games, now: () => 1_000_000, timers: { set: () => 0, clear: () => {} } });
  const host = client(rooms);
  assert.equal(host.send({ t: 'create', name: 'Host', gameId: 'imposter', variant: 'standard' }).t, 'ack');
  for (const msg of [{ t: 'device', boxId: 'fw123' }, { t: 'press' }, { t: 'longpress' }, { t: 'heartbeat' }]) {
    const r = host.send(msg);
    assert.equal(r.t, 'error', msg.t);
    assert.equal(r.code, 'bad', msg.t);
  }
  const pair = host.send({ t: 'host', op: 'pairBox', boxId: 'fw123' });
  assert.equal(pair.t, 'error');
  const state = host.inbox.findLast((m) => m.t === 'state');
  assert.ok(!('box' in state.room), 'room state has no box field');
});

test('the old remote control routes serve the custom 404', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'games-nobox-'));
  const port = await new Promise((res) => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, HOME: home, GAMES_PACKS_DIR: join(home, 'packs'), GAMES_PORT: String(port), GAMES_HOST: '', GAMES_SITE_URL: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  after(() => { child.kill(); rmSync(home, { recursive: true, force: true }); });
  await new Promise((res, rej) => { child.stdout.on('data', (d) => String(d).includes('games on') && res()); child.on('exit', () => rej(new Error('server exited'))); });
  const get = (path) => new Promise((res, rej) => {
    request({ host: '127.0.0.1', port, path }, (r) => { let b = ''; r.setEncoding('utf8'); r.on('data', (c) => (b += c)); r.on('end', () => res({ status: r.statusCode, body: b })); }).on('error', rej).end();
  });
  const name = ['host', 'box'].join('');
  for (const path of [`/${name}`, `/${name}.html`, `/${name}.css`, `/js/${name}sim.js`, `/${name}/voice/${'a'.repeat(40)}.wav`]) {
    const r = await get(path);
    assert.equal(r.status, 404, path);
    // The custom page, not the bare 'Not found' text.
    assert.match(r.body, /This page is the imposter/, `${path} serves the custom 404 page`);
  }
});

test('no tracked file still mentions it, bar the changelog', (t) => {
  let files;
  try { files = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean); } catch { return t.skip('not a git checkout'); }
  const hits = [];
  for (const f of files) {
    if (f === 'CHANGELOG.md' || !existsSync(join(ROOT, f))) continue;
    if (WORDS.test(f)) { hits.push(f); continue; }
    if (/\.(png|jpe?g|webp|gif|ico|woff2?|wav|mp3|zip)$/i.test(f)) continue;
    if (WORDS.test(readFileSync(join(ROOT, f), 'utf8'))) hits.push(f);
  }
  assert.deepEqual(hits, []);
});
