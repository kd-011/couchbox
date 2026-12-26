// Journey: everything that happens during play. The phone frame, the hand-over, the TV at 1920x1080, the
// shared moments (reveal, count-in, score change, winner) and the Party Night screens. Shell journeys live in
// shell.spec.mjs; this one starts where a game begins.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, hostImposter, gotIt, BASE, TV, PHONE } from './lib.mjs';

const { browser, page, errors } = await launch();
after(() => browser.close());

const TV1080 = { viewport: { width: 1920, height: 1080 } };

// Smallest text on screen, in px: what a TV has to clear to be read from the sofa.
const smallestText = (p, root = 'body') => p.evaluate((sel) => {
  let min = Infinity;
  let who = '';
  for (const el of document.querySelector(sel).querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0 || el.closest('[hidden], .visually-hidden, .tv-remote, .tv-tools, .av')) continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    if (!own) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const px = parseFloat(cs.fontSize);
    if (px < min) { min = px; who = `${el.tagName.toLowerCase()}.${el.className}: ${el.textContent.trim().slice(0, 30)}`; }
  }
  return { min, who };
}, root);

// Three phones in an Imposter room, started, plus a TV. Returns { host, phones, tv, code }.
async function playingRoom(tvOpts = TV1080) {
  const host = await page();
  const code = await hostImposter(host);
  const phones = [host];
  for (const name of ['Ben', 'Cy']) {
    const p = await page();
    await p.goto(`${BASE}/r/${code}`);
    await p.locator('#join-name').fill(name);
    await p.locator('#join-go').click();
    await p.locator('.lobby').waitFor();
    phones.push(p);
  }
  const tv = await page(tvOpts, 'tv');
  await tv.goto(`${BASE}/tv/${code}`);
  await tv.locator('.tv-lobby').waitFor();
  await host.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length === 3);
  await host.getByRole('button', { name: /start imposter/i }).click();
  for (const p of phones) await gotIt(p);
  await tv.locator('#tv-surface').waitFor();
  return { host, phones, tv, code };
}

test('the kit hands every game a reveal, a count-in, a score change and a winner', async () => {
  const p = await page(TV1080, 'kit');
  await p.goto(`${BASE}/`);
  const out = await p.evaluate(async () => {
    const { makeApi } = await import('/js/surface.js');
    const players = [{ id: 'a', name: 'Ana', color: '#ff6b6b', avatar: '🦊' }, { id: 'b', name: 'Ben', color: '#4dabf7', avatar: '🦝' }];
    const api = makeApi({ surface: 'tv', me: null, players, mode: 'room', variant: 'standard' });
    const kinds = Object.fromEntries(['reveal', 'countIn', 'scoreDelta', 'winner'].map((k) => [k, typeof api[k]]));
    if (Object.values(kinds).some((t) => t !== 'function')) return { kinds };
    const host = document.createElement('div');
    host.className = 'tv';
    host.innerHTML = `<main class="tv-main"><div class="tv-surface surface">${[
      api.reveal(api.name('b'), { key: 'k-reveal', hold: 300 }),
      api.countIn({ key: 'k-count' }),
      api.scoreDelta(2),
      api.winner(['a'], { sub: '8 points', key: 'k-win' }),
    ].map(String).join('')}</div></main>`;
    document.body.append(host);
    return {
      kinds,
      reveal: !!host.querySelector('.mt-reveal[data-fx="reveal"]'),
      body: host.querySelector('.mt-reveal-body')?.textContent.trim(),
      count: [...host.querySelectorAll('.mt-countin b')].map((b) => b.textContent.trim()),
      delta: host.querySelector('.mt-delta')?.textContent.trim(),
      winner: host.querySelector('.mt-winner')?.textContent.replace(/\s+/g, ' '),
      winnerFace: !!host.querySelector('.mt-winner .av'),
    };
  });
  assert.deepEqual(out.kinds, { reveal: 'function', countIn: 'function', scoreDelta: 'function', winner: 'function' });
  assert.ok(out.reveal, 'reveal wraps its content in .mt-reveal');
  assert.equal(out.body, 'Ben');
  assert.deepEqual(out.count, ['3', '2', '1', 'Go']);
  assert.equal(out.delta, '+2');
  assert.match(out.winner, /Ana/);
  assert.match(out.winner, /8 points/);
  assert.ok(out.winnerFace, 'the winner wears their face');

  // The reveal holds its cover, then lets go.
  // Opacity as the eye sees it: every ancestor's multiplied in (a wrapper another rule hides hides the lot).
  const state = async () => p.evaluate(() => {
    const seen = (el) => { let o = 1; for (let e = el; e; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o; };
    return { cover: seen(document.querySelector('.mt-reveal-cover')), body: seen(document.querySelector('.mt-reveal-body')) };
  });
  await p.evaluate(() => { document.querySelector('.tv').remove(); });
  await p.evaluate(async () => {
    const { makeApi } = await import('/js/surface.js');
    const api = makeApi({ surface: 'tv', me: null, players: [{ id: 'b', name: 'Ben', color: '#4dabf7' }], mode: 'room', variant: 'standard' });
    const host = document.createElement('div');
    host.innerHTML = String(api.reveal('Ben', { key: 'k2', hold: 300 }));
    document.body.append(host);
  });
  const early = await state();
  assert.ok(early.cover > 0.5 && early.body < 0.5, `covered at the start (${JSON.stringify(early)})`);
  await p.waitForTimeout(1800);
  const late = await state();
  assert.ok(late.cover < 0.1 && late.body > 0.9, `revealed after the hold (${JSON.stringify(late)})`);
  assert.deepEqual(errors, []);
});

test('reduced motion: no confetti, and a reveal shows its answer at once', async () => {
  const ctx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const p = await ctx.newPage();
  await p.goto(`${BASE}/`);
  const out = await p.evaluate(async () => {
    const fx = await import('/js/fx.js');
    const { makeApi } = await import('/js/surface.js');
    fx.confetti({ count: 40 });
    const api = makeApi({ surface: 'player', me: null, players: [], mode: 'room', variant: 'standard' });
    const host = document.createElement('div');
    host.innerHTML = String(api.reveal('Ben', { key: 'k-rm', hold: 2000 }));
    document.body.append(host);
    await new Promise((r) => setTimeout(r, 60));
    return {
      canvas: !!document.querySelector('canvas.fx-canvas'),
      body: +getComputedStyle(host.querySelector('.mt-reveal-body')).opacity,
      cover: +getComputedStyle(host.querySelector('.mt-reveal-cover')).opacity,
    };
  });
  assert.equal(out.canvas, false, 'no confetti canvas');
  assert.ok(out.body > 0.9 && out.cover < 0.1, `answer shown at once (${JSON.stringify(out)})`);
  await ctx.close();
});

test('the phone frame has a sound switch that survives a reload', async () => {
  const { host } = await playingRoom();
  const toggle = host.locator('.playbar [data-sound-toggle]');
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true', 'sound starts on');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.equal(await host.evaluate(() => localStorage.getItem('games.sound')), '0');
  await host.reload();
  await host.locator('.playbar [data-sound-toggle]').waitFor();
  assert.equal(await host.locator('.playbar [data-sound-toggle]').getAttribute('aria-pressed'), 'false', 'still muted after a reload');
  assert.deepEqual(errors, []);
});

test('the TV in play reads from across a room at 1920x1080', async () => {
  const { tv } = await playingRoom();
  await tv.locator('.tv-bar').waitFor();
  await tv.locator('.tv-foot').waitFor();
  await tv.waitForTimeout(900);
  const { min, who } = await smallestText(tv);
  assert.ok(min >= 22, `smallest TV text is ${min.toFixed(1)}px (${who}), under the 22px floor`);
  const over = await tv.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  assert.ok(over <= 1, `the TV never scrolls (${over}px over)`);
  assert.deepEqual(errors, []);
});

test('the pass-and-play hand-over floods the screen in the player colour', async () => {
  const p = await page();
  await p.goto(`${BASE}/`);
  await p.locator('a.deck[data-game="imposter"]').click();
  await p.locator('#go-pass').click();
  await p.locator('#pass-form').waitFor();
  const names = p.locator('#names input');
  for (const [i, n] of ['Ana', 'Ben', 'Cy'].entries()) await names.nth(i).fill(n);
  await p.locator('#start').click();
  await p.locator('.gate').waitFor();
  await gotIt(p);
  const r = await p.evaluate(() => {
    const gate = document.querySelector('.gate');
    const probe = document.createElement('i');
    probe.style.background = getComputedStyle(gate).getPropertyValue('--c');
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return {
      colour,
      button: getComputedStyle(document.querySelector('#gate-go')).backgroundColor,
      title: document.querySelector('.gate-title').textContent.trim(),
    };
  });
  assert.equal(r.button, r.colour, 'the one button wears the colour of the player it is for');
  assert.match(r.title, /Ana/);
  assert.deepEqual(errors, []);
});

test('Party Night standings and awards fit and read on the TV', async () => {
  const p = await page(TV1080, 'night');
  await p.goto(`${BASE}/tv`);
  const shape = await p.evaluate(async () => {
    const nightui = await import('/js/nightui.js');
    const { newNight, archiveGame } = await import('/games/_kit/night.js');
    const players = [['a', 'Ana', '#ff6b6b'], ['b', 'Ben', '#4dabf7'], ['c', 'Cy', '#ffd43b'], ['d', 'Dee', '#69db7c']].map(([id, name, color]) => ({ id, name, color, avatar: '🦊' }));
    let night = newNight(1);
    const board = (s) => players.map((q, i) => ({ id: q.id, score: s[i] })).sort((x, y) => y.score - x.score);
    night = archiveGame(night, { gameId: 'imposter', name: 'Imposter', state: { $over: { board: board([5, 3, 2, 0]) }, $stats: { a: { quiz: 4, liar: 1 } } }, now: 2 });
    night = archiveGame(night, { gameId: 'wyr', name: 'Would You Rather', state: { $over: { board: board([1, 6, 2, 2]) }, $stats: { b: { quiz: 2, liar: 3 } } }, now: 3 });
    const d = { night, players, drink: null, metaOf: () => null };
    document.body.classList.add('tv-mode');
    const mount = (markup) => {
      document.querySelector('.tv')?.remove();
      const el = document.createElement('div');
      el.className = 'tv';
      el.innerHTML = `<main class="tv-main"><div class="tv-night">${markup}</div></main>`;
      document.getElementById('app').append(el);
      return el;
    };
    mount(String(nightui.standingsHTML(d, { big: true, still: true })));
    const standings = {
      rows: document.querySelectorAll('.nt-board li').length,
      counted: [...document.querySelectorAll('.nt-pts')].every((e) => e.hasAttribute('data-count-from')),
      over: document.documentElement.scrollHeight - innerHeight,
    };
    return { standings };
  });
  assert.equal(shape.standings.rows, 4);
  assert.ok(shape.standings.counted, 'every total counts up from where it was');
  assert.ok(shape.standings.over <= 1, `standings fit the screen (${shape.standings.over}px over)`);
  const s1 = await smallestText(p, '.tv-night');
  assert.ok(s1.min >= 22, `smallest standings text is ${s1.min.toFixed(1)}px (${s1.who})`);

  await p.evaluate(async () => {
    const nightui = await import('/js/nightui.js');
    const { newNight, archiveGame } = await import('/games/_kit/night.js');
    const players = [['a', 'Ana', '#ff6b6b'], ['b', 'Ben', '#4dabf7'], ['c', 'Cy', '#ffd43b'], ['d', 'Dee', '#69db7c']].map(([id, name, color]) => ({ id, name, color, avatar: '🦊' }));
    let night = newNight(1);
    const board = (s) => players.map((q, i) => ({ id: q.id, score: s[i] })).sort((x, y) => y.score - x.score);
    night = archiveGame(night, { gameId: 'imposter', name: 'Imposter', state: { $over: { board: board([5, 3, 2, 0]) }, $stats: { a: { quiz: 4, liar: 1 } } }, now: 2 });
    night = archiveGame(night, { gameId: 'wyr', name: 'Would You Rather', state: { $over: { board: board([1, 6, 2, 2]) }, $stats: { b: { quiz: 2, liar: 3 } } }, now: 3 });
    document.querySelector('.tv-night').innerHTML = String(nightui.recapHTML({ night, players, drink: null, metaOf: () => null }, { big: true, still: true }));
  });
  assert.ok((await p.locator('.aw').count()) >= 2, 'the awards are on screen');
  assert.equal(await p.locator('.aw-champ').count(), 1, 'one champion');
  const over = await p.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  assert.ok(over <= 1, `awards fit the screen (${over}px over)`);
  const s2 = await smallestText(p, '.tv-night');
  assert.ok(s2.min >= 22, `smallest awards text is ${s2.min.toFixed(1)}px (${s2.who})`);
  assert.deepEqual(errors, []);
});

/* long names and small screens: the TV cannot scroll, and a 320px phone is still a phone */

const TV4K = { viewport: { width: 2560, height: 1440 }, reducedMotion: 'reduce' };
const NAMES = ['Maximiliana Ottoline', 'Bartholomew Cornelius', 'Wolfgang Amadeus Jnr'];

test('Dealer with 20-character names fits a 2560x1440 TV without scrolling', async () => {
  const host = await page();
  await host.goto(`${BASE}/`);
  await host.locator('a.deck[data-game="dealer"]').click();
  await host.locator('#host-name').fill(NAMES[0]);
  await host.locator('#go-room').click();
  await host.locator('.lobby').waitFor();
  await host.waitForURL(/\/r\/[A-Z]{4}$/);
  const code = host.url().split('/r/')[1];
  const tv = await page(TV4K, 'tv');
  await tv.goto(`${BASE}/tv/${code}`);
  await tv.locator('.tv-lobby').waitFor();
  for (const name of NAMES.slice(1)) {
    const p = await page();
    await p.goto(`${BASE}/r/${code}`);
    await p.locator('#join-name').fill(name);
    await p.locator('#join-go').click();
    await p.locator('.lobby').waitFor();
  }
  await host.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length === 3);
  await host.getByRole('button', { name: /^start dealer/i }).click();
  await tv.locator('.dl-tv .tv-big', { hasText: 'is calling' }).waitFor();
  await tv.waitForTimeout(1200);
  const { scroll, view } = await tv.evaluate(() => ({ scroll: document.documentElement.scrollHeight, view: innerHeight }));
  assert.ok(scroll <= view + 2, `the TV page is ${scroll}px tall on a ${view}px screen`);
  const bar = await tv.evaluate(() => {
    const el = document.querySelector('.foot-players, .tv-foot');
    return el ? Math.round(el.getBoundingClientRect().bottom) : null;
  });
  if (bar !== null) assert.ok(bar <= 1440, `the player bar ends at ${bar}px, below a 1440px screen`);
  assert.deepEqual(errors, []);
});

const TINY = { viewport: { width: 320, height: 568 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, reducedMotion: 'reduce' };

test('High Low\'s flip fits a 320px phone', async () => {
  const host = await page(TINY, 'tiny-host');
  await host.goto(`${BASE}/`);
  await host.locator('a.deck[data-game="high-low"]').click();
  await host.locator('#host-name').fill('Ana');
  await host.locator('#go-room').click();
  await host.locator('.lobby').waitFor();
  await host.waitForURL(/\/r\/[A-Z]{4}$/);
  const code = host.url().split('/r/')[1];
  const phones = [host];
  for (const name of ['Ben', 'Cy']) {
    const p = await page(TINY, `tiny-${name}`);
    await p.goto(`${BASE}/r/${code}`);
    await p.locator('#join-name').fill(name);
    await p.locator('#join-go').click();
    await p.locator('.lobby').waitFor();
    phones.push(p);
  }
  await host.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length === 3);
  await host.getByRole('button', { name: /^start high low/i }).click();
  for (const p of phones) { await gotIt(p); await p.locator('.hl-pick').first().waitFor(); }
  for (const p of phones) await p.locator('.hl-pick').first().click();
  await host.locator('.hl-flip').waitFor();
  await host.waitForTimeout(800);
  const right = await host.evaluate(() => Math.round(Math.max(...[...document.querySelectorAll('.hl-flip > *, .hl-flip .hl-card')].map((el) => el.getBoundingClientRect().right))));
  assert.ok(right <= 320, `the flip reaches ${right}px on a 320px screen`);
  assert.deepEqual(errors, []);
});

test('Sketchy with 20-character names fits a 2560x1440 TV without scrolling while someone draws', async () => {
  const host = await page();
  await host.goto(`${BASE}/`);
  await host.locator('a.deck[data-game="sketchy"]').click();
  await host.locator('#host-name').fill(NAMES[0]);
  await host.locator('#go-room').click();
  await host.locator('.lobby').waitFor();
  await host.waitForURL(/\/r\/[A-Z]{4}$/);
  const code = host.url().split('/r/')[1];
  const tv = await page(TV4K, 'tv');
  await tv.goto(`${BASE}/tv/${code}`);
  await tv.locator('.tv-lobby').waitFor();
  const phones = [host];
  for (const name of NAMES.slice(1)) {
    const p = await page();
    await p.goto(`${BASE}/r/${code}`);
    await p.locator('#join-name').fill(name);
    await p.locator('#join-go').click();
    await p.locator('.lobby').waitFor();
    phones.push(p);
  }
  await host.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length === 3);
  await host.getByRole('button', { name: /^start sketchy/i }).click();
  for (const p of phones) await gotIt(p);
  let drawer = null;
  for (const p of phones) { await p.locator('.skt-stage').first().waitFor(); if (await p.locator('[data-act="start"]').count()) drawer = p; }
  await drawer.locator('[data-act="start"]').click();
  await tv.locator('.skt-board').waitFor();
  await tv.locator('.mt-countin').waitFor({ state: 'detached', timeout: 10_000 });
  await tv.waitForTimeout(800);
  const { scroll, view } = await tv.evaluate(() => ({ scroll: document.documentElement.scrollHeight, view: innerHeight }));
  assert.ok(scroll <= view + 2, `the TV page is ${scroll}px tall on a ${view}px screen`);
  assert.deepEqual(errors, []);
});
