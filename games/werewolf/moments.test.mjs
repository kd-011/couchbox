// Werewolf: a default role set for 6 to 8 players, a count-in into every night, one timed prompt per role,
// the night-kill reveal and the winner on the shared moments, and rules that fit one screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const noop = () => {};
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realSetInterval(...a); t.unref?.(); return t; };
const el = () => ({ dataset: {}, style: {}, classList: { add: noop, remove: noop, toggle: noop }, appendChild: noop, setAttribute: noop, addEventListener: noop, querySelector: () => null, querySelectorAll: () => [] });
globalThis.document ??= { ...el(), body: el(), documentElement: el(), createElement: el, getElementById: () => null };
globalThis.localStorage ??= { getItem: () => null, setItem: noop, removeItem: noop };
const { makeApi } = await import('../../public/js/surface.js');
const engine = await import('./engine.js');
const client = await import('./client.js');
const rt = await import('../_kit/runtime.js');

const NAMES = ['Ana', 'Ben', 'Cy', 'Dee', 'Eve', 'Fin', 'Gus', 'Hal'];
const players = (n) => NAMES.slice(0, n).map((name, i) => ({ id: `p${i + 1}`, name, color: '#ff6b6b' }));
const clock = { now: 1_700_000_000_000 };
const ctxFor = (ps) => () => ({ players: ps, content: {}, rng: Math.random, now: clock.now });

function room(n, options = {}) {
  const ps = players(n);
  const r = rt.createGame(engine, { players: ps, variant: 'standard', mode: 'room', options: { seer: true, doctor: true, werewolves: 'auto', nightSeconds: 30, ...options }, content: {}, rng: Math.random, now: clock.now });
  assert.ok(!r.error, r.error);
  const h = { ps, state: r.state, ctx: ctxFor(ps) };
  h.act = (type, payload, from, host = false, system = false) => {
    const x = rt.applyAction(engine, h.state, { type, payload, from, host, system }, h.ctx());
    assert.ok(x.state, x.error);
    h.state = x.state;
  };
  h.toNight = () => h.act('duskTimeUp', null, null, false, true);
  h.ui = (surface, me) => makeApi({ surface, me, players: ps, mode: 'room', variant: 'standard', isHost: false });
  return h;
}
const text = (m) => String(m).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const counts = (roles) => Object.values(roles).reduce((c, r) => ({ ...c, [r]: (c[r] || 0) + 1 }), {});

test('werewolf: the default role set for 6 to 8 players', () => {
  const opts = { werewolves: 'auto', seer: true, doctor: true };
  assert.deepEqual(engine.roleSet(6, opts), { wolves: 1, seer: 1, doctor: 1, villagers: 3 });
  assert.deepEqual(engine.roleSet(7, opts), { wolves: 2, seer: 1, doctor: 1, villagers: 3 });
  assert.deepEqual(engine.roleSet(8, opts), { wolves: 2, seer: 1, doctor: 1, villagers: 4 });
  assert.deepEqual(engine.roleSet(8, { ...opts, seer: false }), { wolves: 2, seer: 0, doctor: 1, villagers: 5 });
  assert.deepEqual(engine.roleSet(12, opts), { wolves: 3, seer: 1, doctor: 1, villagers: 7 });
});

test('werewolf: the deal matches the role set and the table is told what is in the box', () => {
  for (const n of [6, 7, 8]) {
    const h = room(n);
    const set = engine.roleSet(n, h.state.options);
    const c = counts(h.state.roles);
    assert.deepEqual({ wolves: c.werewolf || 0, seer: c.seer || 0, doctor: c.doctor || 0, villagers: c.villager || 0 }, set, `${n} players`);
    assert.deepEqual(engine.tvView(h.state).roleSet, set);
    assert.deepEqual(engine.playerView(h.state, 'p1').roleSet, set);
  }
});

test('werewolf: every night opens with a count-in, then the night clock starts', () => {
  const h = room(6);
  assert.equal(h.state.phase, 'dusk');
  assert.equal(h.state.timer.onEnd, 'duskTimeUp');
  assert.ok(h.state.timer.total >= 3000 && h.state.timer.total <= 5000);
  const early = rt.applyAction(engine, h.state, { type: 'duskTimeUp', payload: null, from: 'p1', host: false }, h.ctx());
  assert.ok(early.error, 'only the clock ends the dusk');
  const wolf = h.ps.find((p) => h.state.roles[p.id] === 'werewolf').id;
  const early2 = rt.applyAction(engine, h.state, { type: 'nightKill', payload: 'p1', from: wolf, host: false }, h.ctx());
  assert.ok(early2.error, 'no night moves during the count-in');
  assert.match(String(client.tv(engine.tvView(h.state), h.ui('tv', null))), /mt-countin/, 'dusk draws the count-in');
  h.toNight();
  assert.equal(h.state.phase, 'night');
  assert.equal(h.state.timer.onEnd, 'nightTimeUp');
  assert.equal(h.state.timer.total, 30_000);
});

test('werewolf: the second night has its own count-in', () => {
  const h = room(6);
  h.toNight();
  h.act('resolveNightNow', null, null, true);
  h.act('startDiscuss', null, null, true);
  h.act('startVote', null, null, true);
  h.act('accuse', null, null, true);
  h.act('nextRound', null, null, true);
  assert.equal(h.state.phase, 'dusk');
  assert.equal(h.state.round, 2);
});

test('werewolf: every role gets one prompt with the night clock as a ring', () => {
  const h = room(6);
  h.toNight();
  const seen = new Set();
  for (const p of h.ps) {
    const role = h.state.roles[p.id];
    const markup = String(client.player(engine.playerView(h.state, p.id, h.ctx()), h.ui('player', p.id)));
    assert.match(markup, /cd-ring/, `${role} sees the clock as a ring`);
    seen.add(role);
    if (role === 'villager') assert.equal((markup.match(/data-act=/g) || []).length, 0, 'villagers have nothing to tap at night');
    else assert.equal(new Set([...markup.matchAll(/data-act="(\w+)"/g)].map((m) => m[1])).size, 1, `${role} has one kind of prompt`);
  }
  assert.deepEqual([...seen].sort(), ['doctor', 'seer', 'villager', 'werewolf']);
});

test('werewolf: the night kill is revealed under the shared cover on the TV and the phones', () => {
  const h = room(6);
  h.toNight();
  const wolf = h.ps.find((p) => h.state.roles[p.id] === 'werewolf').id;
  const victim = h.ps.find((p) => h.state.roles[p.id] === 'villager').id;
  h.act('nightKill', victim, wolf);
  h.act('seerCheck', victim, h.ps.find((p) => h.state.roles[p.id] === 'seer').id);
  h.act('doctorSave', wolf, h.ps.find((p) => h.state.roles[p.id] === 'doctor').id);
  assert.equal(h.state.phase, 'day');
  assert.match(String(client.tv(engine.tvView(h.state), h.ui('tv', null))), /mt-reveal/);
  assert.match(String(client.player(engine.playerView(h.state, victim, h.ctx()), h.ui('player', victim))), /mt-reveal/);
});

test('werewolf: the lynch reveals under the cover, and the winners take the stage with a score chip', () => {
  const h = room(3, { seer: false, doctor: false });
  h.toNight();
  const wolf = h.ps.find((p) => h.state.roles[p.id] === 'werewolf').id;
  h.act('resolveNightNow', null, null, true);
  h.act('startDiscuss', null, null, true);
  h.act('startVote', null, null, true);
  h.act('accuse', wolf, null, true);
  assert.equal(h.state.winner, 'village');
  assert.match(String(client.tv(engine.tvView(h.state), h.ui('tv', null))), /mt-reveal/);
  h.act('finishGame', null, null, true);
  const tv = String(client.tv(engine.tvView(h.state), h.ui('tv', null)));
  assert.match(tv, /mt-winner/);
  assert.match(tv, /mt-delta/);
  const phone = String(client.player(engine.playerView(h.state, 'p1', h.ctx()), h.ui('player', 'p1')));
  assert.match(phone, /mt-winner/);
});

test('werewolf: the host bar and the status strip cover the count-in', () => {
  const h = room(6);
  assert.deepEqual(rt.hostActionsOf(engine, h.state, h.ctx()), []);
  const line = client.now(engine.playerView(h.state, 'p1', h.ctx()), { surface: 'player', mode: 'room', isHost: false, me: 'p1', name: (id) => id });
  assert.ok(line && line.text, 'a strip line at dusk');
  const lines = new Set(h.ps.map((p) => JSON.stringify(client.now(engine.playerView(h.state, p.id, h.ctx()), { surface: 'player', mode: 'room', isHost: false, me: p.id, name: (id) => id }))));
  assert.equal(lines.size, 1, 'the dusk line is the same for every role');
});

test('werewolf: the rules fit one screen', () => {
  const lines = readFileSync(new URL('./rules.md', import.meta.url), 'utf8').trimEnd().split('\n');
  assert.ok(lines.length <= 22, `rules.md is ${lines.length} lines`);
});
