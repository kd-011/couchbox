// Journey: the shell, open site to a game on the TV. Counts the host phone's taps (pointerdown), because the
// redesign's target is a budget: three taps for a first-time host, two for one who hosted last time. The TV
// itself is a remote and a four-letter code, which is typing, not tapping.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, BASE, TV } from './lib.mjs';

const { browser, page, errors } = await launch();
after(() => browser.close());

const countTaps = (p) => p.addInitScript(() => {
  window.__taps = 0;
  addEventListener('pointerdown', () => { window.__taps++; }, true);
});
const taps = (p) => p.evaluate(() => window.__taps);

// Two friends join by link, the TV opens by typing the code at /tv. Returns the TV page.
async function seatFriendsAndTv(code) {
  for (const name of ['Ben', 'Cy']) {
    const f = await page();
    await f.goto(`${BASE}/r/${code}`);
    await f.locator('#join-name').fill(name);
    await f.locator('#join-go').click();
    await f.locator('.lobby').waitFor();
  }
  const tv = await page(TV, 'tv');
  await tv.goto(`${BASE}/tv`);
  await tv.locator('#tv-code').pressSequentially(code);
  await tv.locator('.tv-lobby').waitFor();
  return tv;
}

test('a first-time host gets a game onto the TV in three taps', async () => {
  const host = await page();
  await countTaps(host);
  await host.goto(`${BASE}/`);
  await host.locator('a.deck[data-game="imposter"]').click(); // 1
  await host.locator('#host-name').waitFor();
  assert.equal(await host.evaluate(() => document.activeElement && document.activeElement.id), 'host-name', 'the name field is already focused, so typing needs no tap');
  await host.keyboard.type('Ana');
  await host.locator('#go-room').click(); // 2
  await host.locator('.lobby').waitFor();
  const code = host.url().split('/r/')[1];

  const tvLine = host.locator('.lobby-tv');
  assert.ok(await tvLine.isVisible(), 'the lobby itself says where the TV goes, no sheet to open');
  const said = await tvLine.innerText();
  assert.ok(said.includes('/tv'), `the TV address is on the lobby (${said})`);
  assert.ok(said.replace(/\s/g, '').includes(code), 'the room code is in the TV line');

  const tv = await seatFriendsAndTv(code);
  await host.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length === 3);
  await host.getByRole('button', { name: /start imposter/i }).click(); // 3
  await tv.locator('.tv-lobby').waitFor({ state: 'detached' });
  assert.ok((await taps(host)) <= 3, `host taps from open site to the TV in play: ${await taps(host)}`);
  assert.deepEqual(errors, []);
});

test('a returning host starts the same game again in two taps', async () => {
  const host = await page();
  await host.addInitScript(() => {
    if (localStorage.getItem('games.name')) return;
    localStorage.setItem('games.name', 'Ana');
    localStorage.setItem('games.last', 'imposter');
    localStorage.setItem('games.last.name', 'Imposter');
    localStorage.setItem('games.lastMode', 'room');
  });
  await countTaps(host);
  await host.goto(`${BASE}/`);
  await host.locator('[data-again="imposter"]').click(); // 1
  await host.locator('.lobby').waitFor();
  const code = host.url().split('/r/')[1];
  const tv = await seatFriendsAndTv(code);
  await host.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length === 3);
  await host.getByRole('button', { name: /start imposter/i }).click(); // 2
  await tv.locator('.tv-lobby').waitFor({ state: 'detached' });
  assert.ok((await taps(host)) <= 2, `host taps for a returning host: ${await taps(host)}`);
  assert.deepEqual(errors, []);
});

test('the lobby says readiness once', async () => {
  const host = await page();
  await host.addInitScript(() => localStorage.setItem('games.name', 'Ana'));
  await host.goto(`${BASE}/#/new/imposter`);
  await host.locator('#go-room').click();
  await host.locator('.lobby').waitFor();
  const code = host.url().split('/r/')[1];
  const f = await page();
  await f.goto(`${BASE}/r/${code}`);
  await f.locator('#join-name').fill('Ben');
  await f.locator('#join-go').click();
  await f.locator('.lobby').waitFor();
  await f.locator('#lb-ready').click();
  await host.waitForFunction(() => document.querySelectorAll('.seat.ready').length === 1);
  const lobbyText = await host.locator('.lobby').innerText();
  assert.ok(!/\d+ of \d+ ready/.test(lobbyText), `the lobby has no "N of M ready" count next to the banner: ${lobbyText}`);
  assert.deepEqual(errors, []);
});

test('Party Night opens the game picker in one tap', async () => {
  const p = await page();
  await p.goto(`${BASE}/`);
  await p.locator('a.deck').first().waitFor();
  await p.locator('#night').click();
  await p.locator('.sheet-wrap.open .pick-games').waitFor({ timeout: 3000 });
  await p.locator('.sheet-wrap.open .pick-games [data-value="imposter"]').click();
  await p.waitForURL(/#\/new\/imposter$/);
  assert.deepEqual(errors, []);
});
