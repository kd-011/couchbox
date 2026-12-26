// High Low rules: the table card, secret simultaneous calls, streaks and the
// pot, cashing out, and what a bust costs in each tier. Cards are strings,
// rank then suit ("9H", "14S" is the ace of spades), so a test can rig the
// table and the next flips by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../../lib/registry.mjs';
import * as rt from '../_kit/runtime.js';

const GAMES_DIR = fileURLToPath(new URL('../', import.meta.url));
const g = await loadGame(GAMES_DIR, 'high-low');
const engine = g.engine;

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function game({ n = 3, variant = 'standard', mode = 'room', options = {} } = {}) {
  const players = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli'].slice(0, n).map((name, i) => ({ id: `p${i}`, name, color: '#fff' }));
  const clock = { now: 1_700_000_000_000 };
  const rng = seeded(11);
  const ctx = () => ({ players, content: g.content, rng, now: clock.now });
  const created = rt.createGame(engine, { players, variant, mode, options: { rule: 'classic', ...options }, content: g.content, rng, now: clock.now });
  assert.ok(!created.error, created.error);
  const h = { state: created.state, players, clock, ctx };
  h.act = (type, payload, from, host = false, system = false) => {
    const r = rt.applyAction(engine, h.state, { type, payload, from, host, system }, ctx());
    if (r.state) h.state = r.state;
    return r;
  };
  h.view = (id) => rt.playerViewOf(engine, h.state, id, ctx());
  h.tv = () => rt.tvViewOf(engine, h.state, ctx());
  // Put these cards on the table (older, newest) and these next in the shoe.
  h.rig = (table, next) => {
    const rest = [...h.state.shoe, ...h.state.table].filter((c) => !table.includes(c) && !next.includes(c));
    h.state.table = table.slice();
    h.state.seen = table.slice();
    h.state.shoe = [...next, ...rest];
  };
  h.call = (id, c) => { const r = h.act('call', c, id); assert.ok(!r.error, r.error); };
  // Everyone calls, then the card lands (room mode resolves on the last call).
  h.round = (calls, next, table) => {
    if (table) h.rig(table, [next]);
    else h.state.shoe = [next, ...h.state.shoe.filter((c) => c !== next)];
    for (const [id, c] of Object.entries(calls)) h.call(id, c);
    if (h.state.phase === 'call') { const r = h.act('flip', null, 'p0', true); assert.ok(!r.error, r.error); }
    assert.equal(h.state.phase, 'reveal');
  };
  h.next = () => { const r = h.act('next', null, 'p0', true); assert.ok(!r.error, r.error); };
  h.out = (id) => h.state.result.outcomes[id];
  return h;
}

const ALL_WIN_HIGHER = (n = 3) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, 'higher']));

test('a card sits on the table and the shoe is a full deck', () => {
  const h = game();
  assert.equal(h.state.phase, 'call');
  const tv = h.tv();
  assert.equal(tv.table.length, 2, 'older and newest table card');
  assert.match(tv.table[1], /^\d{1,2}[SHDC]$/);
  assert.equal(tv.seen.length, 2);
  assert.equal(tv.left, 50);
  assert.equal(new Set([...h.state.shoe, ...h.state.table]).size, 52);
});

test('calls are secret: nobody sees another player\'s call before the flip, the TV sees only who has called', () => {
  const h = game();
  h.rig(['5S', '9H'], ['13H']);
  h.call('p0', 'higher');
  assert.equal(h.view('p0').myCall, 'higher');
  assert.equal(h.view('p1').myCall, null);
  assert.deepEqual(h.tv().called, ['p0']);
  for (const v of [h.view('p1'), h.view('p2'), h.tv()]) {
    assert.ok(!JSON.stringify(v).includes('higher'), 'no view may carry another player\'s call');
    assert.ok(!JSON.stringify(v).includes('13H'), 'the next card must not be in any view');
  }
  assert.equal(h.tv().reveal, null);
});

test('the flip lands once everyone has called, and only then does the TV show who called what', () => {
  const h = game();
  h.rig(['5S', '9H'], ['13H']);
  h.call('p0', 'higher');
  h.call('p1', 'lower');
  assert.equal(h.state.phase, 'call');
  h.call('p2', 'higher');
  assert.equal(h.state.phase, 'reveal');
  const r = h.tv().reveal;
  assert.equal(r.card, '13H');
  assert.deepEqual(r.gate, ['5S', '9H']);
  assert.equal(r.outcomes.p0.call, 'higher');
  assert.equal(r.outcomes.p0.res, 'win');
  assert.equal(r.outcomes.p1.call, 'lower');
  assert.equal(r.outcomes.p1.res, 'lose');
  assert.equal(r.outcomes.p2.res, 'win');
  assert.ok(h.tv().seen.includes('13H'), 'played cards are public once flipped');
});

test('a correct call builds a streak and the pot grows 1, 3, 6', () => {
  const h = game({ n: 2 });
  h.round({ p0: 'higher', p1: 'higher' }, '10H', ['5S', '9H']);
  assert.deepEqual([h.out('p0').streak, h.out('p0').pot], [1, 1]);
  h.next();
  h.round({ p0: 'higher', p1: 'lower' }, '12D');
  assert.deepEqual([h.out('p0').streak, h.out('p0').pot], [2, 3]);
  assert.deepEqual([h.out('p1').streak, h.out('p1').pot], [0, 0]);
  h.next();
  h.round({ p0: 'higher', p1: 'higher' }, '14C');
  assert.deepEqual([h.out('p0').streak, h.out('p0').pot], [3, 6]);
  assert.equal(h.state.scores.p0 || 0, 0, 'nothing is banked until you cash out');
});

test('cashing out banks the pot into the score and resets the streak', () => {
  const h = game({ n: 2 });
  h.round({ p0: 'higher', p1: 'higher' }, '10H', ['5S', '9H']);
  h.next();
  h.round({ p0: 'higher', p1: 'higher' }, '12D');
  h.next();
  assert.equal(h.view('p0').pot, 3);
  h.round({ p0: 'cash', p1: 'higher' }, '2C');
  assert.equal(h.out('p0').res, 'cash');
  assert.equal(h.out('p0').banked, 3);
  assert.equal(h.state.scores.p0, 3);
  assert.deepEqual([h.out('p0').streak, h.out('p0').pot], [0, 0]);
  assert.equal(h.out('p1').res, 'lose');
});

test('you cannot cash out an empty pot', () => {
  const h = game();
  const r = h.act('call', 'cash', 'p0');
  assert.ok(r.error);
  assert.equal(h.view('p0').canCash, false);
});

test('a wrong call loses the streak and the pot', () => {
  const h = game({ n: 2 });
  h.round({ p0: 'higher', p1: 'higher' }, '10H', ['5S', '9H']);
  h.next();
  h.round({ p0: 'lower', p1: 'higher' }, '12D');
  assert.equal(h.out('p0').res, 'lose');
  assert.equal(h.out('p0').lost, 1);
  assert.deepEqual([h.out('p0').streak, h.out('p0').pot], [0, 0]);
  assert.deepEqual([h.out('p1').streak, h.out('p1').pot], [2, 3]);
  assert.equal(h.state.scores.p0 || 0, 0);
});

test('the same rank is a push: the streak and pot stand', () => {
  const h = game({ n: 2 });
  h.round({ p0: 'higher', p1: 'higher' }, '10H', ['5S', '9H']);
  h.next();
  h.round({ p0: 'higher', p1: 'lower' }, '10S');
  assert.equal(h.out('p0').res, 'push');
  assert.equal(h.out('p1').res, 'push');
  assert.deepEqual([h.out('p0').streak, h.out('p0').pot], [1, 1]);
});

test('someone who did not call when the host flipped sits that card out', () => {
  const h = game();
  h.rig(['5S', '9H'], ['13H']);
  h.call('p0', 'higher');
  const r = h.act('flip', null, 'p0', true);
  assert.ok(!r.error);
  assert.equal(h.out('p1').res, 'idle');
  assert.equal(h.out('p0').res, 'win');
});

/* what a bust costs, by streak size */

function bust(variant, streak, extra = {}) {
  const h = game({ n: 2, variant, options: extra.options });
  h.state.streak.p0 = streak;
  h.state.pot.p0 = (streak * (streak + 1)) / 2;
  h.round({ p0: extra.call || 'lower', p1: 'higher' }, '12D', ['5S', '9H']);
  return h;
}
const drinksFor = (h, id) => h.state.result.drinks.filter((d) => d.playerId === id);

test('Standard: a bust costs a forfeit that grows with the streak, none for a small one', () => {
  for (const [streak, size] of [[0, null], [1, null], [2, 'small'], [3, 'medium'], [4, 'medium'], [5, 'big'], [8, 'big']]) {
    const h = bust('standard', streak);
    const f = h.out('p0').forfeit;
    if (!size) { assert.equal(f ?? null, null, `streak ${streak}: no forfeit`); continue; }
    assert.ok(g.content[size].includes(f), `streak ${streak}: a ${size} forfeit, got ${f}`);
  }
  const h = bust('standard', 4);
  assert.equal(h.state.result.drinks.length, 0, 'Standard never records a drink');
  assert.equal(h.state.$drink.tally.p0?.sips || 0, 0);
});

test('Drinking: a bust is sips equal to the streak, at least 1, at most 6', () => {
  for (const [streak, sips] of [[0, 1], [1, 1], [2, 2], [4, 4], [6, 6], [9, 6]]) {
    const h = bust('drinking', streak);
    const d = drinksFor(h, 'p0');
    assert.equal(d.length, 1, `streak ${streak}`);
    assert.equal(d[0].unit, 'sip');
    assert.equal(d[0].n, sips, `streak ${streak}`);
    assert.equal(h.out('p0').forfeit ?? null, null, 'forfeits are the Standard cost');
  }
});

test('Deadly: a bust on a streak of 5 or more is a shot, shorter ones are sips', () => {
  const big = bust('deadly', 5);
  assert.ok(drinksFor(big, 'p0').some((d) => d.unit === 'shot'));
  assert.ok(big.state.$drink.moment, 'the shot is a takeover');
  const small = bust('deadly', 4);
  assert.ok(drinksFor(small, 'p0').every((d) => d.unit === 'sip' && d.n === 4));
  const lower = game({ n: 2, variant: 'drinking' });
  lower.state.streak.p0 = 6;
  lower.round({ p0: 'lower', p1: 'higher' }, '12D', ['5S', '9H']);
  assert.ok(drinksFor(lower, 'p0').every((d) => d.unit !== 'shot'), 'Drinking never pours a shot');
});

test('Deadly telegraphs the rule on the table', () => {
  const h = game({ variant: 'deadly' });
  assert.equal(h.tv().shotAt, 5);
  assert.equal(game({ variant: 'standard' }).tv().shotAt, null);
});

test('Drinking: cashing out a streak of 3 or more gives sips out, a shorter one does not', () => {
  const h = game({ n: 2, variant: 'drinking' });
  h.state.streak.p0 = 4;
  h.state.pot.p0 = 10;
  h.round({ p0: 'cash', p1: 'higher' }, '12D', ['5S', '9H']);
  const give = drinksFor(h, 'p0').find((d) => d.unit === 'give');
  assert.ok(give && give.n === 3);
  assert.equal(h.out('p0').banked, 10);
  const small = game({ n: 2, variant: 'drinking' });
  small.state.streak.p0 = 2;
  small.state.pot.p0 = 3;
  small.round({ p0: 'cash', p1: 'higher' }, '12D', ['5S', '9H']);
  assert.ok(!drinksFor(small, 'p0').some((d) => d.unit === 'give'));
});

/* counting cards */

test('the played cards pile up on the TV, and the shoe left shrinks with them', () => {
  const h = game({ n: 2 });
  h.round({ p0: 'higher', p1: 'higher' }, '10H', ['5S', '9H']);
  h.next();
  h.round({ p0: 'higher', p1: 'higher' }, '12D');
  const tv = h.tv();
  assert.deepEqual(tv.seen, ['5S', '9H', '10H', '12D']);
  assert.equal(tv.left, 48);
});

test('an empty shoe reshuffles everything except the table, and says so', () => {
  const h = game({ n: 2 });
  h.rig(['5S', '9H'], []);
  h.state.shoe = [];
  h.state.seen = h.state.table.slice();
  h.call('p0', 'higher');
  h.call('p1', 'higher');
  assert.equal(h.state.phase, 'reveal');
  assert.equal(h.tv().reveal.reshuffled, true);
  const sorted = [...h.state.shoe, ...h.state.table, h.state.result.card];
  assert.equal(new Set(sorted).size, 52, 'no card lost or duplicated');
  assert.deepEqual(h.tv().seen.length, 3, 'the count starts again from what is on the table');
});

/* the variants */

test('colour rule: call red or black on the next card', () => {
  const h = game({ n: 2, options: { rule: 'colour' } });
  assert.equal(h.state.kind, 'color');
  h.round({ p0: 'red', p1: 'black' }, '3D', ['5S', '9H']);
  assert.equal(h.out('p0').res, 'win');
  assert.equal(h.out('p1').res, 'lose');
  assert.ok(h.act('call', 'higher', 'p0').error, 'higher/lower is not a call on this flip');
});

test('inside or outside the two table cards, and a card on the post is a push', () => {
  for (const [card, inside, outside] of [['7D', 'win', 'lose'], ['12C', 'lose', 'win'], ['4D', 'push', 'push'], ['10S', 'push', 'push'], ['2H', 'lose', 'win']]) {
    const h = game({ n: 2, options: { rule: 'inside' } });
    assert.equal(h.state.kind, 'io');
    h.round({ p0: 'inside', p1: 'outside' }, card, ['4S', '10H']);
    assert.equal(h.out('p0').res, inside, `${card} inside`);
    assert.equal(h.out('p1').res, outside, `${card} outside`);
  }
});

test('inside or outside uses the two newest cards after the table moves on', () => {
  const h = game({ n: 2, options: { rule: 'inside' } });
  h.round({ p0: 'inside', p1: 'inside' }, '7D', ['4S', '10H']);
  h.next();
  assert.deepEqual(h.state.table, ['10H', '7D']);
  h.round({ p0: 'inside', p1: 'outside' }, '8S');
  assert.equal(h.out('p0').res, 'win', '8 sits between 7 and 10');
});

test('mixed rule changes the kind of call from card to card', () => {
  const h = game({ n: 2, options: { rule: 'mixed' } });
  const kinds = new Set([h.state.kind]);
  for (let i = 0; i < 30; i++) {
    const c = { hl: 'higher', color: 'red', io: 'inside' }[h.state.kind];
    h.call('p0', c);
    h.call('p1', c);
    h.next();
    kinds.add(h.state.kind);
  }
  assert.ok(kinds.size >= 2, `only ${[...kinds]}`);
  for (const k of kinds) assert.ok(['hl', 'color', 'io'].includes(k));
});

test('jackpot off: an exact rank call is refused', () => {
  const h = game();
  assert.ok(h.act('call', 'r9', 'p0').error);
  assert.equal(h.view('p0').jackpot, false);
});

test('jackpot on: hit the exact rank and 10 goes straight to your score on top of the streak', () => {
  const h = game({ n: 2, options: { jackpot: true } });
  assert.equal(h.view('p0').jackpot, true);
  h.round({ p0: 'r12', p1: 'higher' }, '12D', ['5S', '9H']);
  assert.equal(h.out('p0').res, 'win');
  assert.equal(h.out('p0').jackpot, true);
  assert.equal(h.state.scores.p0, 10);
  assert.deepEqual([h.out('p0').streak, h.out('p0').pot], [1, 1]);
});

test('jackpot on: a miss busts like any wrong call, and always costs something', () => {
  const std = game({ n: 2, options: { jackpot: true } });
  std.round({ p0: 'r4', p1: 'higher' }, '12D', ['5S', '9H']);
  assert.equal(std.out('p0').res, 'lose');
  assert.ok(g.content.small.includes(std.out('p0').forfeit), 'a streak-zero exact miss is still a small forfeit');
  const dr = game({ n: 2, variant: 'drinking', options: { jackpot: true } });
  dr.round({ p0: 'r4', p1: 'higher' }, '12D', ['5S', '9H']);
  assert.equal(drinksFor(dr, 'p0')[0].n, 2);
  const live = game({ n: 2, options: { jackpot: true } });
  assert.ok(live.act('call', 'r1', 'p0').error, 'rank 1 is not a card');
  assert.ok(live.act('call', 'r15', 'p0').error, 'rank 15 is not a card');
});

test('Drinking: an exact hit gives 5 sips out', () => {
  const h = game({ n: 2, variant: 'drinking', options: { jackpot: true } });
  h.round({ p0: 'r12', p1: 'higher' }, '12D', ['5S', '9H']);
  const give = drinksFor(h, 'p0').find((d) => d.unit === 'give');
  assert.equal(give.n, 5);
});

/* validation */

test('calls are validated: phase, sender and payload', () => {
  const h = game();
  assert.ok(h.act('call', 'higher', 'stranger').error);
  assert.ok(h.act('call', 'sideways', 'p0').error);
  assert.ok(h.act('call', { x: 1 }, 'p0').error);
  assert.ok(h.act('call', null, 'p0').error);
  assert.ok(h.act('flip', null, 'p0', false).error, 'only the host flips');
  assert.ok(h.act('next', null, 'p0', true).error, 'no next card before the flip');
  h.round(ALL_WIN_HIGHER(), '14H', ['2S', '3H']);
  assert.ok(h.act('call', 'higher', 'p0').error, 'calls are shut once flipped');
  assert.ok(h.act('next', null, 'p0', false).error, 'only the host deals on');
});

test('a player can change their call until the card lands', () => {
  const h = game();
  h.call('p0', 'higher');
  h.call('p0', 'lower');
  assert.equal(h.view('p0').myCall, 'lower');
  assert.deepEqual(h.tv().called, ['p0']);
});

test('next deals on: the newest card becomes the table and calls reset', () => {
  const h = game({ n: 2 });
  h.round({ p0: 'higher', p1: 'higher' }, '10H', ['5S', '9H']);
  h.next();
  assert.equal(h.state.phase, 'call');
  assert.deepEqual(h.state.table, ['9H', '10H']);
  assert.equal(h.state.round, 2);
  assert.equal(h.view('p0').myCall, null);
  assert.deepEqual(h.tv().called, []);
});

/* the end of the game */

test('the last flip offers the results, banks every open pot and crowns the top score', () => {
  const h = game({ n: 2, options: { flips: 6 } });
  assert.equal(h.tv().flips, 6);
  for (let i = 0; i < 5; i++) {
    h.round({ p0: 'higher', p1: 'lower' }, i % 2 ? '2C' : '14C', i % 2 ? ['13S', '14D'] : ['2S', '3D']);
    h.next();
  }
  h.round({ p0: 'higher', p1: 'higher' }, '14H', ['2S', '3H']);
  assert.equal(rt.hostActionsOf(engine, h.state, h.ctx())[0].label, 'See the results');
  const open = h.state.pot.p0 + h.state.pot.p1;
  assert.ok(open > 0);
  const r = h.act('finish', null, 'p0', true);
  assert.ok(!r.error, r.error);
  assert.equal(h.state.phase, 'final');
  assert.equal(h.state.pot.p0 + h.state.pot.p1, 0);
  assert.ok(h.state.$over, 'gameOver was called');
  const board = h.tv().final.board;
  assert.equal(board[0].score >= board[1].score, true);
  assert.equal(board.reduce((n, r2) => n + r2.score, 0), h.state.$over.board.reduce((n, r2) => n + r2.score, 0));
  assert.ok(board[0].score > 0);
});

test('play again starts a fresh shoe with clean scores', () => {
  const h = game({ n: 2, options: { flips: 5 } });
  h.round({ p0: 'higher', p1: 'higher' }, '14H', ['2S', '3H']);
  h.act('finish', null, 'p0', true);
  assert.ok(h.act('playAgain', null, 'p0', false).error);
  const r = h.act('playAgain', null, 'p0', true);
  assert.ok(!r.error, r.error);
  assert.equal(h.state.phase, 'call');
  assert.equal(h.state.round, 1);
  assert.deepEqual(h.state.scores, {});
  assert.equal(h.tv().seen.length, 2);
});

test('award stats: riding a long streak is brave, banking one is chicken, an exact hit is a guess', () => {
  const h = game({ n: 2, options: { jackpot: true } });
  h.state.streak.p0 = 4;
  h.state.pot.p0 = 10;
  h.round({ p0: 'cash', p1: 'r12' }, '12D', ['5S', '9H']);
  assert.equal(h.state.$stats.p0.chicken, 1);
  assert.equal(h.state.$stats.p1.guesser, 1);
  h.next();
  h.state.streak.p1 = 4;
  h.round({ p0: 'higher', p1: 'higher' }, '14C');
  assert.equal(h.state.$stats.p1.brave, 1);
});

/* the room around the game */

test('a leaver who was the last one holding up the flip lets it land', () => {
  const h = game();
  h.rig(['5S', '9H'], ['13H']);
  h.call('p0', 'higher');
  h.call('p1', 'higher');
  h.state = rt.removePlayerFrom(engine, h.state, 'p2', h.ctx());
  assert.equal(h.state.phase, 'reveal');
  assert.deepEqual(h.state.players.map((p) => p.id), ['p0', 'p1']);
});

test('a late joiner watches this card and is dealt in on the next', () => {
  const h = game({ n: 2 });
  h.players.push({ id: 'late', name: 'Lou', color: '#fff' });
  h.state = rt.addPlayerTo(engine, h.state, h.players[2], h.ctx());
  assert.equal(h.state.players.length, 2);
  assert.equal(h.view('late').me, null);
  h.round({ p0: 'higher', p1: 'higher' }, '14H', ['2S', '3H']);
  h.next();
  assert.equal(h.state.players.length, 3);
  assert.equal(h.view('late').me, 'late');
  assert.equal(h.state.streak.late, 0);
});

/* one phone, handed around */

test('pass and play: the phone is handed to each player in turn, then the shared screen flips', () => {
  const h = game({ mode: 'pass' });
  h.rig(['5S', '9H'], ['13H']);
  const turn = () => rt.passTurnOf(engine, h.state, h.ctx());
  assert.equal(turn(), 'p0');
  h.act('call', 'higher', 'p0');
  assert.equal(turn(), 'p1');
  assert.equal(h.view('p1').myCall, null, 'the next player does not see the last call');
  h.act('call', 'lower', 'p1');
  assert.equal(turn(), 'p2');
  assert.equal(h.state.phase, 'call', 'nothing flips until the phone comes back to the table');
  h.act('call', 'higher', 'p2');
  assert.equal(turn(), null);
  assert.equal(h.state.phase, 'call');
  assert.deepEqual(rt.hostActionsOf(engine, h.state, h.ctx()).map((a) => a.label), ['Flip the card']);
  const r = h.act('flip', null, null, true);
  assert.ok(!r.error, r.error);
  assert.equal(h.out('p0').res, 'win');
  assert.equal(h.out('p1').res, 'lose');
  assert.equal(turn(), null);
});

test('pass and play: the shared screen never shows a call before the flip', () => {
  const h = game({ mode: 'pass' });
  h.rig(['5S', '9H'], ['13H']);
  h.act('call', 'higher', 'p0');
  assert.ok(!JSON.stringify(h.tv()).includes('higher'));
  assert.ok(!JSON.stringify(h.tv()).includes('13H'));
});

test('pass and play: same streak and pot rules', () => {
  const h = game({ mode: 'pass', n: 2 });
  h.round({ p0: 'higher', p1: 'higher' }, '10H', ['5S', '9H']);
  h.next();
  h.round({ p0: 'higher', p1: 'lower' }, '12D');
  assert.deepEqual([h.out('p0').streak, h.out('p0').pot], [2, 3]);
  h.next();
  assert.equal(rt.passTurnOf(engine, h.state, h.ctx()), 'p0');
  h.round({ p0: 'cash', p1: 'higher' }, '2C');
  assert.equal(h.state.scores.p0, 3);
});
