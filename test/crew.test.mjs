// The crew store: players remembered across nights as plain files under data/crew/.
// One file per profile, written atomically, owner-only; a corrupt file costs that
// one profile and nothing else; a device token is kept only as a hash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeCrewStore, validToken } from '../lib/crew.mjs';

function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'games-crew-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const TOKEN = (n) => `device-token-number-${String(n).padStart(4, '0')}-abcdef`;
const open = (dir, logs = []) => makeCrewStore({ dir, log: (m) => logs.push(m), now: () => 1_700_000_000_000 });

test('a token is validated by shape, and the profile it makes is found by it', (t) => {
  assert.equal(validToken(TOKEN(1)), true);
  for (const bad of ['', 'short', 'x'.repeat(200), 'has space in it......................', 12345, null, {}]) assert.equal(validToken(bad), false, String(bad));
  const store = open(tmp(t));
  const r = store.create({ token: TOKEN(1), name: 'Sam', color: '#ff6b6b', avatar: '🦊' });
  assert.ok(r.profile, JSON.stringify(r));
  assert.equal(store.byToken(TOKEN(1)).id, r.profile.id);
  assert.equal(store.byToken(TOKEN(2)), null);
  assert.equal(store.byToken('nonsense'), null);
});

test('writes are owner-only plain files, the raw token never reaches the disk, and a new store reads them back', (t) => {
  const dir = tmp(t);
  const a = open(dir);
  const { profile } = a.create({ token: TOKEN(1), name: 'Sam', color: '#ff6b6b', avatar: '🦊' });
  a.fold(new Map([[profile.id, { games: [{ gameId: 'wyr', score: 4, points: 3, win: true }], tally: { sips: 2, shots: 1, gives: 0, forfeits: 0 }, champion: 1 }]]));
  const files = readdirSync(join(dir, 'crew'));
  assert.deepEqual(files, [`${profile.id}.json`], 'one file per profile and no temp file left behind');
  assert.equal(statSync(join(dir, 'crew')).mode & 0o077, 0, 'directory is owner-only');
  assert.equal(statSync(join(dir, 'crew', files[0])).mode & 0o077, 0, 'file is owner-only');
  assert.ok(!readFileSync(join(dir, 'crew', files[0]), 'utf8').includes(TOKEN(1)), 'the token itself is not stored');
  const b = open(dir);
  const back = b.byToken(TOKEN(1));
  assert.equal(back.name, 'Sam');
  assert.equal(back.points, 3);
  assert.equal(back.wins, 1);
  assert.equal(back.championships, 1);
  assert.equal(back.sips, 2);
  assert.equal(back.shots, 1);
});

test('a temp file left by a crash is ignored and cleaned, and the last good file still loads', (t) => {
  const dir = tmp(t);
  const a = open(dir);
  const { profile } = a.create({ token: TOKEN(1), name: 'Sam', color: '#ff6b6b', avatar: '🦊' });
  writeFileSync(join(dir, 'crew', `${profile.id}.json.123.tmp`), '{"half": ');
  const b = open(dir);
  assert.equal(b.byToken(TOKEN(1)).name, 'Sam');
  assert.ok(!readdirSync(join(dir, 'crew')).some((f) => f.endsWith('.tmp')));
});

test('a corrupt or wrong-shaped file costs that one profile: logged, set aside, everyone else loads and writes still work', (t) => {
  const dir = tmp(t);
  const a = open(dir);
  const ann = a.create({ token: TOKEN(1), name: 'Ann', color: '#ff6b6b', avatar: '🦊' }).profile;
  const bob = a.create({ token: TOKEN(2), name: 'Bob', color: '#4dabf7', avatar: '🐸' }).profile;
  const cat = a.create({ token: TOKEN(3), name: 'Cat', color: '#51cf66', avatar: '🐱' }).profile;
  writeFileSync(join(dir, 'crew', `${bob.id}.json`), '{"v":1,"name":');
  writeFileSync(join(dir, 'crew', `${cat.id}.json`), JSON.stringify({ v: 1, id: cat.id, name: 42, tokens: 'nope' }));
  const logs = [];
  const b = open(dir, logs);
  assert.deepEqual(b.list().map((p) => p.name), ['Ann']);
  assert.equal(logs.filter((m) => /corrupt|unreadable|wrong shape/i.test(m)).length, 2, logs.join('\n'));
  assert.ok(existsSync(join(dir, 'crew', `${bob.id}.json.corrupt`)), 'kept aside for a person to look at');
  assert.ok(b.create({ token: TOKEN(4), name: 'Dee', color: '#ffd43b', avatar: '🐼' }).profile, 'the store still takes new profiles');
  assert.equal(open(dir).list().length, 2);
  assert.equal(ann.id, b.byToken(TOKEN(1)).id);
});

test('a profile from another version is skipped, not guessed at', (t) => {
  const dir = tmp(t);
  const a = open(dir);
  const { profile } = a.create({ token: TOKEN(1), name: 'Ann', color: '#ff6b6b', avatar: '🦊' });
  const file = join(dir, 'crew', `${profile.id}.json`);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), v: 99 }));
  const logs = [];
  assert.equal(open(dir, logs).list().length, 0);
  assert.ok(logs.length);
});

test('names are unique across the crew, ignoring case, on create and on rename', (t) => {
  const store = open(tmp(t));
  const sam = store.create({ token: TOKEN(1), name: 'Sam', color: '#ff6b6b', avatar: '🦊' }).profile;
  assert.equal(store.create({ token: TOKEN(2), name: 'sam', color: '#ff6b6b', avatar: '🦊' }).error, 'taken');
  const ben = store.create({ token: TOKEN(3), name: 'Ben', color: '#4dabf7', avatar: '🐸' }).profile;
  assert.equal(store.update(ben.id, { name: ' SAM ' }).error, 'taken');
  assert.equal(store.update(sam.id, { name: 'SAM' }).profile.name, 'SAM', 'your own name in other letters is fine');
  assert.equal(store.update(ben.id, { name: 'Benny', avatar: '🐙' }).profile.avatar, '🐙');
  assert.equal(store.get(ben.id).name, 'Benny');
});

test('the same token cannot make two profiles', (t) => {
  const store = open(tmp(t));
  store.create({ token: TOKEN(1), name: 'Sam', color: '#ff6b6b', avatar: '🦊' });
  assert.equal(store.create({ token: TOKEN(1), name: 'Other', color: '#ff6b6b', avatar: '🦊' }).error, 'has');
});

test('a second device is added to a profile, up to a cap', (t) => {
  const store = open(tmp(t));
  const { profile } = store.create({ token: TOKEN(1), name: 'Sam', color: '#ff6b6b', avatar: '🦊' });
  assert.equal(store.addToken(profile.id, TOKEN(2)), true);
  assert.equal(store.byToken(TOKEN(2)).id, profile.id);
  assert.equal(open(store.dir).byToken(TOKEN(2)).id, profile.id, 'persisted');
  let added = 0;
  for (let i = 3; i < 30; i++) if (store.addToken(profile.id, TOKEN(i))) added++;
  assert.ok(added < 10, 'there is a cap on devices per profile');
});

test('remove deletes the file and forgets every device', (t) => {
  const dir = tmp(t);
  const store = open(dir);
  const { profile } = store.create({ token: TOKEN(1), name: 'Sam', color: '#ff6b6b', avatar: '🦊' });
  store.addToken(profile.id, TOKEN(2));
  assert.equal(store.remove(profile.id), true);
  assert.equal(store.byToken(TOKEN(1)), null);
  assert.equal(store.byToken(TOKEN(2)), null);
  assert.deepEqual(readdirSync(join(dir, 'crew')), []);
  assert.equal(store.remove(profile.id), false);
});

test('fold adds games, wins, points, drinks and championships, and keeps the best score per game', (t) => {
  const store = open(tmp(t));
  const a = store.create({ token: TOKEN(1), name: 'Ann', color: '#ff6b6b', avatar: '🦊' }).profile;
  const b = store.create({ token: TOKEN(2), name: 'Bob', color: '#4dabf7', avatar: '🐸' }).profile;
  const tally = (sips, shots, gives = 0, forfeits = 0) => ({ sips, shots, gives, forfeits });
  const out = store.fold(new Map([
    [a.id, { games: [{ gameId: 'wyr', score: 5, points: 3, win: true }, { gameId: 'imposter', score: 2, points: 1, win: false }], tally: tally(3, 1, 2, 1), champion: 1 }],
    [b.id, { games: [{ gameId: 'wyr', score: 2, points: 2, win: false }], tally: tally(0, 0), champion: 0 }],
    ['cnope', { games: [{ gameId: 'wyr', score: 9, points: 3, win: true }], tally: tally(1, 1), champion: 1 }],
  ]));
  assert.equal(out.length, 2, 'an unknown profile is skipped');
  store.fold(new Map([[a.id, { games: [{ gameId: 'wyr', score: 4, points: 3, win: true }], tally: tally(1, 0), champion: 0 }]]));
  const A = store.get(a.id);
  assert.equal(A.games, 3);
  assert.equal(A.wins, 2);
  assert.equal(A.points, 7);
  assert.equal(A.championships, 1);
  assert.equal(A.sips, 4);
  assert.equal(A.shots, 1);
  assert.equal(A.gives, 2);
  assert.equal(A.forfeits, 1);
  assert.deepEqual(A.perGame.wyr, { played: 2, wins: 2, best: 5 }, 'best stays at the higher score');
  assert.deepEqual(A.perGame.imposter, { played: 1, wins: 0, best: 2 });
  assert.equal(store.get(b.id).points, 2);
  assert.equal(open(store.dir).get(a.id).points, 7, 'persisted');
});

test('a championship can be taken back, and never goes below zero', (t) => {
  const store = open(tmp(t));
  const a = store.create({ token: TOKEN(1), name: 'Ann', color: '#ff6b6b', avatar: '🦊' }).profile;
  store.fold(new Map([[a.id, { games: [], tally: {}, champion: 1 }]]));
  store.fold(new Map([[a.id, { games: [], tally: {}, champion: -1 }]]));
  store.fold(new Map([[a.id, { games: [], tally: {}, champion: -1 }]]));
  assert.equal(store.get(a.id).championships, 0);
});

test('the board ranks by points, then wins, then name, and never carries a token', (t) => {
  const store = open(tmp(t));
  const mk = (n, name) => store.create({ token: TOKEN(n), name, color: '#ff6b6b', avatar: '🦊' }).profile;
  const [a, b, c, d] = [mk(1, 'Ann'), mk(2, 'Bob'), mk(3, 'Cat'), mk(4, 'Dee')];
  const g = (points, win) => ({ games: [{ gameId: 'wyr', score: points, points, win }], tally: {}, champion: 0 });
  store.fold(new Map([[a.id, g(3, true)], [b.id, g(3, false)], [c.id, g(5, true)], [d.id, g(0, false)]]));
  const board = store.board();
  assert.deepEqual(board.map((r) => [r.name, r.rank]), [['Cat', 1], ['Ann', 2], ['Bob', 3], ['Dee', 4]]);
  assert.ok(!JSON.stringify(board).includes('tokens'));
  assert.ok(!JSON.stringify(board).includes(TOKEN(1)));
});
