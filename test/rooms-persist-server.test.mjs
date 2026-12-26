// The real server: rooms written under GAMES_DATA_DIR, never served over HTTP, restored by a second
// process after SIGTERM, with the same seats. Starts server.mjs on spare ports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

async function startServer(t, scratch, dataDir) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, GAMES_PORT: String(port), GAMES_HOST: '127.0.0.1', GAMES_SITE_URL: '', GAMES_PACKS_DIR: join(scratch, 'packs'), GAMES_DATA_DIR: dataDir, OPENROUTER_API_KEY: '' },
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const exited = new Promise((r) => child.once('exit', (code, sig) => r({ code, sig })));
  t.after(() => child.kill('SIGKILL'));
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) break; } catch { /* starting */ }
    await sleep(100);
  }
  return { port, child, exited, output: () => out };
}

function open(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const bot = { ws, msgs: [], seq: 0, waiters: new Map() };
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    bot.msgs.push(m);
    const w = bot.waiters.get(m.id);
    if (w) { bot.waiters.delete(m.id); w(m); }
  });
  bot.req = (msg) => { const id = ++bot.seq; ws.send(JSON.stringify({ ...msg, id })); return new Promise((r) => bot.waiters.set(id, r)); };
  bot.last = (t) => bot.msgs.findLast((m) => m.t === t);
  return new Promise((r) => ws.once('open', () => r(bot)));
}

async function waitFor(fn, ms = 6000) {
  for (let t0 = Date.now(); Date.now() - t0 < ms;) { const v = await fn(); if (v) return v; await sleep(100); }
  return null;
}

test('snapshots are private on disk, never served, and a second process restores the room after SIGTERM', async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'games-persist-srv-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const dataDir = join(scratch, 'data');
  const one = await startServer(t, scratch, dataDir);

  const host = await open(one.port);
  assert.equal((await host.req({ t: 'create', gameId: 'imposter', variant: 'standard', name: 'Ana' })).t, 'ack');
  const { code, token, playerId } = host.last('joined');
  const guest = await open(one.port);
  await guest.req({ t: 'join', code, name: 'Ben' });
  await guest.req({ t: 'join', code, name: 'Cy' }).catch(() => {});
  const third = await open(one.port);
  await third.req({ t: 'join', code, name: 'Cy' });
  assert.equal((await host.req({ t: 'host', op: 'start' })).t, 'ack');

  const file = join(dataDir, 'rooms', `${code}.json`);
  assert.ok(await waitFor(() => existsSync(file)), 'the room is written without anyone asking');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(dataDir).mode & 0o777, 0o700);

  for (const path of [`/data/rooms/${code}.json`, `/rooms/${code}.json`, `/../data/rooms/${code}.json`, `/%2e%2e/data/rooms/${code}.json`, '/data/clock.json', '/clock.json', `/games/_kit/../../data/rooms/${code}.json`]) {
    const res = await fetch(`http://127.0.0.1:${one.port}${path}`);
    assert.equal(res.status, 404, `${path} must not be served`);
  }

  one.child.kill('SIGTERM');
  const gone = await one.exited;
  assert.equal(gone.code, 0, `a SIGTERM stop is a clean exit:\n${one.output()}`);
  assert.ok(existsSync(file), 'the room is on disk after the stop');

  const two = await startServer(t, scratch, dataDir);
  assert.match(two.output(), /restored 1 room/i);
  const back = await open(two.port);
  const r = await back.req({ t: 'join', code, token });
  assert.equal(r.t, 'ack', JSON.stringify(r));
  assert.equal(back.last('joined').playerId, playerId, 'same seat');
  const s = back.last('state');
  assert.equal(s.room.phase, 'game', 'still mid-game');
  assert.equal(s.room.hostId, playerId, 'still the host');
  assert.equal(s.room.players.length, 3);
});

test('a data directory under public/ or games/ switches persistence off instead of serving it', async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'games-persist-guard-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const bad = join(ROOT, 'public', `.persist-guard-${process.pid}`);
  t.after(() => rmSync(bad, { recursive: true, force: true }));
  const srv = await startServer(t, scratch, bad);
  assert.match(srv.output(), /not persisting/i);
  const host = await open(srv.port);
  await host.req({ t: 'create', gameId: 'imposter', variant: 'standard', name: 'Ana' });
  await sleep(1800);
  assert.ok(!existsSync(bad), 'nothing was written inside the served folder');
});

test('the Docker setup keeps data/ across restarts: a writable /app/data on its own volume, and time to save on stop', async () => {
  const { readFileSync } = await import('node:fs');
  const docker = readFileSync(join(ROOT, 'Dockerfile'), 'utf8');
  assert.match(docker, /mkdir -p [^\n]*\/app\/data[^\n]*&& chown node [^\n]*\/app\/data/);
  const compose = readFileSync(join(ROOT, 'compose.yaml'), 'utf8');
  assert.match(compose, /^\s+- rooms:\/app\/data$/m);
  assert.match(compose, /^volumes:\n(?:  \w+:\n)*  rooms:$/m);
  assert.match(compose, /stop_grace_period/);
  assert.ok(readFileSync(join(ROOT, '.dockerignore'), 'utf8').split('\n').includes('data'), 'the build never copies a local data/ in');
});
