// Journey: the crew across two nights. Three phones play a Party Night to the awards, the TV and the phones
// show the night going into the crew record, and the crew screen has it. A second night in a new room: the same
// phones are recognised and join in one tap, and the leaderboard carries over.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, gotIt, BASE, TV } from './lib.mjs';

const { browser, page, errors } = await launch();
const T = Math.random().toString(36).slice(2, 6); // names are unique in the crew; a rerun on the same preview must not collide
// The crew starts with the first phone on a fresh preview (e2e/preview.mjs), so this spec runs first and alone on it.
const shared = {};
const N = (n) => `${n}${T}`;
after(() => browser.close());

async function hostWyr(host, name) {
  await host.goto(`${BASE}/`);
  await host.locator('a.deck[data-game="wyr"]').click();
  const typed = host.locator('#host-name');
  if (await typed.count()) await typed.fill(name);
  await host.locator('#go-room').click();
  await host.locator('.lobby').waitFor();
  await host.waitForURL(/\/r\/[A-Z]{4}$/);
  return host.url().split('/r/')[1];
}

// Everyone votes (the how-to sheet shows once per phone); Ana and Ben pick A, Cy picks B, so Ana and Ben score and share first place.
async function playRound([ana, ben, cy], { howto = true } = {}) {
  await ana.getByRole('button', { name: /^start would you rather/i }).click();
  for (const p of [ana, ben, cy]) { if (howto) await gotIt(p); await p.locator('.wyr-opt').first().waitFor(); }
  await ana.locator('.wyr-opt').nth(0).click();
  await ben.locator('.wyr-opt').nth(0).click();
  await cy.locator('.wyr-opt').nth(1).click();
  for (const p of [ana, ben, cy]) await p.locator('.wyr-fork-reveal').waitFor();
}

async function toAwards(ana) {
  await ana.locator('#rm-menu').click();
  await ana.locator('.menu-item', { hasText: /standings/i }).click();
  await ana.locator('.sheet-wrap.open .sheet-actions [data-i="0"]').click();
  await ana.locator('.nt-standings').waitFor();
  await ana.locator('.hostbar .btn', { hasText: 'Awards' }).click();
  await ana.locator('.nt-recap').waitFor();
}

const points = (p, name) => p.locator(`.crew-card[data-name="${name}"] .crew-pts`);

test('a night goes into the crew record, and the next night starts from it in one tap', async () => {
  const ana = (shared.ana = await page());
  const ben = await page();
  const cy = await page();
  const tv = await page(TV, 'tv');

  const code = await hostWyr(ana, N('Ana'));
  for (const [p, name] of [[ben, N('Ben')], [cy, N('Cy')]]) {
    await p.goto(`${BASE}/r/${code}`);
    await p.locator('#join-name').fill(name);
    await p.locator('#join-go').click();
    await p.locator('.lobby').waitFor();
  }
  await tv.goto(`${BASE}/tv/${code}`);
  await tv.locator('.tv-lobby').waitFor();
  await ana.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length === 3);

  await playRound([ana, ben, cy]);
  await toAwards(ana);

  // The night is in the books: a moment on the phone and, once the ceremony has played, on the TV.
  await ana.locator('.nt-crew').waitFor();
  assert.ok((await ana.locator('.nt-crew').innerText()).includes('+3'), 'the phone shows what Ana added tonight');
  await tv.locator('.nt-crew').waitFor({ timeout: 45_000 });
  assert.ok((await tv.locator('.nt-crew').innerText()).includes(N('Ben')), 'the TV shows the crew');

  // The crew screen, from home.
  await ana.goto(`${BASE}/`);
  await ana.locator('a[href="#/crew"]').click();
  await ana.locator('.crew-card').first().waitFor();
  assert.equal((await points(ana, N('Ana')).innerText()).trim(), '3');
  assert.equal((await points(ana, N('Ben')).innerText()).trim(), '3');
  assert.equal((await points(ana, N('Cy')).innerText()).trim(), '1', 'third place earns a point');
  await ana.locator(`.crew-card[data-name="${N('Ana')}"] summary`).click();
  assert.ok((await ana.locator(`.crew-card[data-name="${N('Ana')}"] .crew-best`).innerText()).includes('Would You Rather'), 'a best per game');

  // Night two, a new room. Ben and Cy have never typed their names here: the phones are recognised.
  const code2 = await hostWyr(ana, 'ignored: the profile is remembered');
  for (const [p, name] of [[ben, N('Ben')], [cy, N('Cy')]]) {
    await p.goto(`${BASE}/r/${code2}`);
    assert.equal(await p.locator('#join-name').count(), 0, `${name}'s phone does not ask for a name`);
    assert.ok((await p.locator('#join-go').innerText()).includes(`Join as ${name}`));
    await p.locator('#join-go').click();
    await p.locator('.lobby').waitFor();
  }
  await ana.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length === 3);
  await playRound([ana, ben, cy], { howto: false }); // each phone saw the how-to sheet on night one
  await toAwards(ana);
  await ana.locator('.nt-crew').waitFor();

  await ana.goto(`${BASE}/#/crew`);
  await ana.locator('.crew-card').first().waitFor();
  assert.equal((await points(ana, N('Ana')).innerText()).trim(), '6', 'the leaderboard carried over');
  assert.equal((await points(ana, N('Ben')).innerText()).trim(), '6');
  assert.equal((await points(ana, N('Cy')).innerText()).trim(), '2');
  for (const n of ['Ana', 'Ben', 'Cy']) assert.equal(await ana.locator(`.crew-card[data-name="${N(n)}"]`).count(), 1, `one card for ${n}: no duplicate profile from the second night`);
  assert.deepEqual(errors, []);
});

test('a phone that has never been at the crew\'s table sees no crew, and one that deletes its record is gone from the board', async () => {
  // Ana is in the crew from the first test, so Eli and Fay sit at a crew member's table and join it.
  const ana = shared.ana;
  const ben = await page();
  const cy = await page();
  const code = await hostWyr(ana, N('Ana'));
  for (const [p, name] of [[ben, N('Eli')], [cy, N('Fay')]]) {
    await p.goto(`${BASE}/r/${code}`);
    await p.locator('#join-name').fill(name);
    await p.locator('#join-go').click();
    await p.locator('.lobby').waitFor();
  }
  // Hosting a room of their own does not make a stranger crew: they see nobody.
  const stranger = await page();
  await hostWyr(stranger, N('Mal'));
  await stranger.goto(`${BASE}/#/crew`);
  await stranger.locator('.crew-empty').waitFor();
  assert.equal(await stranger.locator('.crew-card').count(), 0, 'a phone with no profile sees nobody');

  await ben.goto(`${BASE}/#/crew`);
  await ben.locator(`.crew-card[data-name="${N('Eli')}"]`).waitFor();
  await ben.locator(`.crew-card[data-name="${N('Eli')}"] summary`).click();
  await ben.locator('#crew-delete').click();
  await ben.locator('.sheet-wrap.open .sheet-actions [data-i="0"]').click();
  await ben.locator('.crew-empty').waitFor();

  await cy.goto(`${BASE}/#/crew`);
  await cy.locator(`.crew-card[data-name="${N('Fay')}"]`).waitFor();
  assert.equal(await cy.locator(`.crew-card[data-name="${N('Eli')}"]`).count(), 0, 'Eli is gone from everyone\'s board');
  assert.deepEqual(errors, []);
});
