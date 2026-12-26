// Never Have I Ever: the Deadly-only dare round, and the shape of a round's reveal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import * as rt from '../_kit/runtime.js';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const g = await loadGame(GAMES_DIR, 'nhie');
const engine = g.engine;

function game({ n = 3, variant = 'deadly', mode = 'room', rng = () => 0.1 } = {}) {
  const players = ['Ana', 'Ben', 'Cy', 'Dee'].slice(0, n).map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const h = { players, rng };
  const ctx = () => ({ players, content: g.content, rng: () => h.rng(), now: 1_700_000_000_000 });
  const created = rt.createGame(engine, { players, variant, mode, options: { rounds: 12, spicy: false }, content: g.content, rng: () => h.rng(), now: 1_700_000_000_000 });
  assert.ok(!created.error, created.error);
  h.state = created.state;
  h.ctx = ctx;
  h.act = (type, payload, from, host = false) => {
    const r = rt.applyAction(engine, h.state, { type, payload, from, host, system: false }, ctx());
    if (r.state) h.state = r.state;
    return r;
  };
  h.tv = () => rt.tvViewOf(engine, h.state, ctx());
  h.view = (id) => rt.playerViewOf(engine, h.state, id, ctx());
  h.answer = (hasIds) => {
    for (const p of players) { const r = h.act('vote', { promptId: h.state.promptId, has: hasIds.includes(p.id) }, p.id); assert.ok(!r.error, r.error); }
  };
  h.next = () => { const r = h.act('next', null, 'p0', true); assert.ok(!r.error, r.error); };
  return h;
}

test('content carries a pool of Deadly dare prompts, each a prompt with a dare', () => {
  assert.ok(Array.isArray(g.content.deadly) && g.content.deadly.length >= 20, 'at least 20 dare prompts');
  for (const d of g.content.deadly) {
    assert.equal(typeof d.prompt, 'string');
    assert.equal(typeof d.dare, 'string');
    assert.ok(!/never have i ever/i.test(d.prompt), 'prompt finishes the sentence, no prefix');
    assert.ok(!d.dare.includes(String.fromCharCode(0x2014)), 'no em dashes');
  }
});

test('Standard and Drinking never draw a dare round', () => {
  for (const variant of ['standard', 'drinking']) {
    const h = game({ variant });
    for (let i = 0; i < 6; i++) {
      assert.equal(h.tv().dareRound ?? false, false, `${variant} round ${i + 1}`);
      h.answer(['p0']);
      assert.equal(h.tv().result.dare ?? null, null);
      h.next();
    }
  }
});

test('Deadly: round one is never a dare round, a later round can be, never two in a row', () => {
  const h = game({ rng: () => 0.0 }); // the dare roll always lands
  assert.equal(h.tv().dareRound, false, 'the first prompt is a plain one');
  h.answer(['p0', 'p1']);
  h.next();
  assert.equal(h.tv().dareRound, true, 'round two rolls into a dare round');
  assert.ok(g.content.deadly.some((d) => d.prompt === h.tv().prompt), 'the prompt comes from the dare pool');
  h.answer(['p0', 'p1']);
  h.next();
  assert.equal(h.tv().dareRound, false, 'no dare round straight after one');
});

test('Deadly: a dare round hands the dare to one of the people who has, and nobody else', () => {
  const h = game({ rng: () => 0.0 });
  h.answer(['p0']); h.next();
  h.answer(['p1', 'p2']);
  const d = h.tv().result.dare;
  assert.ok(d && ['p1', 'p2'].includes(d.targetId), 'the dare lands on someone who has');
  assert.equal(d.status, 'open');
  assert.equal(d.text, g.content.deadly.find((x) => x.prompt === h.tv().prompt).dare);
});

test('Deadly: nobody has done it, no dare', () => {
  const h = game({ rng: () => 0.0 });
  h.answer(['p0']); h.next();
  h.answer([]);
  assert.equal(h.tv().result.dare ?? null, null);
});

test('doing the dare scores a point and counts as brave; the target or the host can mark it', () => {
  const h = game({ rng: () => 0.0 });
  h.answer(['p0']); h.next();
  h.answer(['p1']);
  const before = h.tv().scores.find((r) => r.id === 'p1').score;
  assert.ok(h.act('dare', 'did', 'p2').error, 'a bystander cannot mark it');
  assert.ok(!h.act('dare', 'did', 'p1').error);
  assert.equal(h.tv().scores.find((r) => r.id === 'p1').score, before + 1);
  assert.equal(h.tv().result.dare.status, 'done');
  assert.ok(h.act('dare', 'skip', 'p1').error, 'already marked');
});

test('skipping the dare costs 2 sips and scores nothing', () => {
  const h = game({ rng: () => 0.0 });
  h.answer(['p0']); h.next();
  h.answer(['p1']);
  const before = h.tv().scores.find((r) => r.id === 'p1').score;
  assert.ok(!h.act('dare', 'skip', null, true).error, 'the host can mark it');
  assert.equal(h.tv().scores.find((r) => r.id === 'p1').score, before);
  const r = h.tv().result;
  assert.equal(r.dare.status, 'skipped');
  assert.ok(r.drinks.some((d) => d.playerId === 'p1' && d.unit === 'sip' && d.n === 2 && /dare/.test(d.why)));
});

test('the host bar leads with the dare while it is open, then with Next prompt', () => {
  const h = game({ rng: () => 0.0 });
  h.answer(['p0']); h.next();
  h.answer(['p1']);
  const open = rt.hostActionsOf(engine, h.state, h.ctx());
  assert.deepEqual(open.filter((a) => a.type === 'dare').map((a) => a.payload).sort(), ['did', 'skip']);
  assert.equal(open.filter((a) => a.tone === 'primary').length, 1);
  h.act('dare', 'did', 'p1');
  const done = rt.hostActionsOf(engine, h.state, h.ctx());
  assert.ok(!done.some((a) => a.type === 'dare'));
});

test('one phone: the host marks the dare, and a dare round also works with one "has"', () => {
  const h = game({ mode: 'pass', rng: () => 0.0 });
  h.act('reveal', null, null, true); h.next();
  h.act('markPass', { promptId: h.state.promptId, playerId: 'p2' }, null, true);
  h.act('reveal', null, null, true);
  assert.equal(h.tv().result.dare.targetId, 'p2');
  assert.ok(!h.act('dare', 'did', null, true).error);
});

test('the reveal carries the scores from before the round, so gains can count up', () => {
  const h = game({ variant: 'standard' });
  h.answer(['p0']); h.next();
  h.answer(['p0', 'p1']);
  const prev = h.tv().prevScores;
  assert.deepEqual(prev, { p0: 1, p1: 0, p2: 0 });
});

test('the final board names the people who share the lead', () => {
  const h = game({ variant: 'standard' });
  h.state.options.rounds = 1;
  h.answer(['p0', 'p1']);
  h.next();
  assert.equal(h.tv().phase, 'final');
  assert.deepEqual(h.tv().final.winners.sort(), ['p0', 'p1']);
});
