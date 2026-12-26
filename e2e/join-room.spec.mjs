// Journey: join a friend's room. A second phone types the code on the home page (the fourth letter is
// enough), picks a name and is seated; the host's lobby and the TV screen both show them. A phone elsewhere
// says it cannot see the TV and plays a full round of three games with the shared screen in its own page.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, hostImposter, gotIt, BASE, TV } from './lib.mjs';

const { browser, page, errors } = await launch();
after(() => browser.close());

test('a friend joins by code and the host and the TV see them', async () => {
  const host = await page();
  const code = await hostImposter(host);

  const friend = await page();
  await friend.goto(`${BASE}/`);
  await friend.locator('#join-code').pressSequentially(code);
  await friend.locator('#join-name').waitFor({ timeout: 3000 });
  await friend.locator('#join-name').fill('Ben');
  await friend.locator('#join-go').click();
  await friend.locator('.lobby').waitFor();
  await friend.waitForURL(new RegExp(`/r/${code}$`));

  await host.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length === 2);
  assert.ok(await host.getByText('Ben').first().isVisible(), 'the host sees Ben seated');

  const tv = await page(TV, 'tv');
  await tv.goto(`${BASE}/tv/${code}`);
  await tv.locator('.tv-lobby').waitFor();
  assert.ok(await tv.getByText('Ben').first().isVisible(), 'the TV lobby shows Ben');
  assert.deepEqual(errors, []);
});

/* from somewhere else: no TV page at all */

async function hostGame(host, game, name = 'Ana') {
  await host.goto(`${BASE}/`);
  await host.locator(`a.deck[data-game="${game}"]`).click();
  await host.locator('#host-name').fill(name);
  await host.locator('#go-room').click();
  await host.locator('.lobby').waitFor();
  await host.waitForURL(/\/r\/[A-Z]{4}$/);
  return host.url().split('/r/')[1];
}

async function joinRoom(code, name, { remote = false } = {}) {
  const p = await page();
  await p.goto(`${BASE}/r/${code}`);
  await p.locator('#join-name').fill(name);
  if (remote) await p.locator('#join-remote').check();
  await p.locator('#join-go').click();
  await p.locator('.lobby').waitFor();
  return p;
}

// Everyone votes once on the card in front of them, then the round reaches its result on the shared screen too.
async function playRound(phones, remote, game) {
  for (const p of phones) await gotIt(p);
  // Before anyone votes the remote phone already has the shared screen, a tab away from its own controls.
  await remote.locator('.rm-tabs [data-pane="tv"]').click();
  await remote.locator('#rm-tv .tv-stage').first().waitFor();
  await remote.locator('.rm-tabs [data-pane="me"]').click();
  assert.equal(await phones[0].locator('#rm-tv').count(), 0, `${game}: a phone in the room has the TV, so no shared pane`);
  const before = await remote.locator('#rm-tv').innerHTML();
  for (const p of phones) {
    const vote = p.locator('#rm-main [data-act="vote"]').first();
    await vote.waitFor();
    await vote.click();
  }
  await remote.waitForFunction((was) => document.querySelector('#rm-tv').innerHTML !== was, before, { timeout: 8000 });
  await remote.locator('.rm-tabs [data-pane="tv"]').click();
  await remote.locator('#rm-tv .mt-reveal, #rm-tv .scores, #rm-tv .tv-result').first().waitFor({ timeout: 10_000 });
  await remote.locator('.rm-tabs [data-pane="me"]').click();
  await remote.locator('#rm-main .mt-reveal, #rm-main .scores').first().waitFor({ timeout: 10_000 });
}

for (const game of ['nhie', 'wyr', 'mlt']) {
  test(`${game}: a phone that cannot see the TV plays a full round from its own page`, async () => {
    const host = await page();
    const code = await hostGame(host, game);
    const ben = await joinRoom(code, 'Ben');
    const away = await joinRoom(code, 'Cy', { remote: true });
    await host.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length === 3);
    await host.getByRole('button', { name: /^start /i }).click();
    await playRound([host, ben, away], away, game);
    assert.deepEqual(errors, []);
  });
}

test('a game that needs the room says so in the lobby and will not start with a remote player', async () => {
  const host = await page();
  const code = await hostGame(host, 'paranoia');
  const ben = await joinRoom(code, 'Ben');
  await joinRoom(code, 'Cy', { remote: true });
  await host.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length === 3);
  const note = host.locator('.lobby-remote-note');
  await note.waitFor();
  assert.match(await note.innerText(), /Paranoia/);
  assert.match(await note.innerText(), /Cy/);
  assert.ok(await ben.locator('.lobby-remote-note').isVisible(), 'every phone in the lobby sees it, not just the host');
  // aria-disabled, not disabled: a tap is how the host learns why it will not start.
  await host.getByRole('button', { name: /everyone must be in the room/i }).click({ force: true });
  await host.locator('.toast.error, .toast').first().waitFor();
  assert.equal(await host.locator('.lobby').count(), 1, 'still in the lobby');
});

test('the room menu flips the flag on a running game', async () => {
  const host = await page();
  const code = await hostGame(host, 'nhie');
  const ben = await joinRoom(code, 'Ben');
  await host.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length === 2);
  await host.getByRole('button', { name: /^start /i }).click();
  await gotIt(ben);
  await ben.locator('#rm-main [data-act="vote"]').first().waitFor();
  assert.equal(await ben.locator('#rm-tv').count(), 0);
  await ben.locator('#rm-menu').click();
  await ben.getByRole('button', { name: /can't see the tv/i }).click();
  await ben.locator('.rm-tabs [data-pane="tv"]').click();
  await ben.locator('#rm-tv .tv-stage').first().waitFor();
});

test('the host shares the join link from the lobby, with the share sheet when there is one and copy when there is not', async () => {
  const host = await page();
  await host.addInitScript(() => { window.__shared = []; });
  const code = await hostGame(host, 'nhie');
  await host.locator('#lb-share').click();
  const sheet = host.locator('.sheet-wrap.open.sheet-share');
  await sheet.waitFor();
  assert.equal(await sheet.locator('[data-value="share"]').count(), 0, 'no share sheet in this browser, so copy leads');
  await sheet.locator('[data-value="copy"]').click();
  await host.locator('.toast', { hasText: 'Link copied' }).waitFor();

  await host.evaluate(() => { navigator.share = (d) => { window.__shared.push(d); return Promise.resolve(); }; });
  await host.locator('#lb-share').click();
  await sheet.locator('[data-value="share"]').click();
  await host.waitForFunction(() => window.__shared.length === 1);
  const shared = await host.evaluate(() => window.__shared[0]);
  assert.equal(shared.url, `${BASE}/r/${code}`);
  assert.deepEqual(errors, []);
});
