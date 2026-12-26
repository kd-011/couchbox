// The phone status strip (client.now) must never hint at a role: at every
// phase, players in the same public position (on the team, off it, anyone
// during the hunt) read the same line whatever they are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from './engine.js';
import { now } from './client.js';
import { createGame, applyAction, playerViewOf } from '../_kit/runtime.js';

const PLAYERS = ['Ana', 'Ben', 'Cy', 'Dee', 'Eve', 'Fin'].map((name, i) => ({ id: `p${i + 1}`, name, color: '#ff6b6b' }));
const ctx = { players: PLAYERS, content: {}, rng: Math.random, now: 1_000 };
const ui = (p) => ({ surface: 'player', mode: 'room', isHost: false, me: p.id, name: (id) => PLAYERS.find((x) => x.id === id)?.name || 'Someone' });
const line = (state, p) => JSON.stringify(now(playerViewOf(engine, state, p.id, ctx), ui(p)));
const play = (state, type, payload, from, host = false) => {
  const r = applyAction(engine, state, { type, payload, from, host }, ctx);
  assert.ok(r.state, r.error);
  return r.state;
};

test('missions now(): the strip never differs by role', () => {
  let { state } = createGame(engine, { players: PLAYERS, variant: 'standard', mode: 'room', options: { extras: 'both' }, content: {}, now: 1_000 });
  const role = (p) => state.roles[p.id];
  const same = (group, why) => assert.equal(new Set(group.map((p) => line(state, p))).size, 1, why);
  for (const p of PLAYERS) state = play(state, 'seen', null, p.id);
  // Team: the leader's line is public, the rest read alike.
  const lead = state.leader;
  const bad = PLAYERS.filter((p) => ['saboteur', 'hunter'].includes(role(p)));
  const team = [bad[0].id, ...PLAYERS.filter((p) => !bad.includes(p)).map((p) => p.id)].slice(0, state.plan.teams[0]);
  for (const id of team) state = play(state, 'pick', id, lead);
  same(PLAYERS.filter((p) => p.id !== lead), 'team: everyone but the leader');
  state = play(state, 'propose', null, lead);
  same(PLAYERS, 'vote: nobody has voted yet');
  for (const p of PLAYERS) state = play(state, 'vote', 'approve', p.id);
  same(PLAYERS, 'vote result');
  state = play(state, 'continue', null, null, true);
  same(PLAYERS.filter((p) => team.includes(p.id)), 'mission: the team, saboteur or not');
  same(PLAYERS.filter((p) => !team.includes(p.id)), 'mission: everyone off the team');
  // Run the crew to three so the hunt phase opens.
  for (const id of team) state = play(state, 'play', 'success', id);
  assert.equal(state.phase, 'missionResult');
  state.wins.crew = 3;
  state = play(state, 'continue', null, null, true);
  assert.equal(state.phase, 'hunt');
  same(PLAYERS, 'hunt: the hunter reads what everyone reads');
});
