// High Low e2e driver, run by e2e/play.mjs. Plays one card to the reveal and
// on to the next in both modes. The deck is random, so the busts are not
// scripted: the drink and forfeit checks run only when someone did bust.
// Deadly is telegraphed on the table; a streak of 5 cannot be reached in one card.

// Five cards is the shortest game, so the room run can play through to the winner.
export async function setup({ page, h }) {
  for (let i = 0; i < 3; i++) await h.tap(page, 'button[data-key="flips"][data-step="-1"]');
}

async function checkReveal({ pages, variant }) {
  for (const p of pages) {
    await p.locator('.hl-rows').waitFor();
    if (!(await p.locator('.hl-row').count())) throw new Error('reveal has no player rows');
    if (!(await p.locator('.hl-count').count())) throw new Error('no counting grid on the reveal');
  }
  const p = pages[0];
  const busts = await p.locator('.hl-row.hl-lose').count();
  if (variant !== 'standard' && busts && !(await p.locator('.drink').count())) throw new Error('a bust drew no drink prompt');
}

export async function pass({ page, variant, h }) {
  for (let i = 0; i < 3; i++) {
    await page.locator('#gate-go').click();
    await page.locator('.hl-pick').first().waitFor();
    if (i === 0) {
      await h.shot(page, 'call');
      if (variant === 'deadly' && !(await page.locator('.deadly-note', { hasText: 'streak of 5' }).count())) throw new Error('Deadly rule not telegraphed at the call');
    }
    await page.locator('.hl-pick').nth(i % 2).click();
  }
  // Everyone has called: the shared screen shows the table, never a call.
  await page.locator('.hl-felt').waitFor();
  if (await page.locator('.hl-row').count()) throw new Error('the shared screen showed a result before the flip');
  await h.shot(page, 'table');
  await h.hostClick(page, 'Flip the card');
  await checkReveal({ pages: [page], variant });
  await h.shot(page, 'reveal');
  await page.reload(); // one-phone games survive a refresh
  await page.locator('.hl-rows').waitFor();
  await h.hostClick(page, 'Next card');
  await page.locator('#gate-go').waitFor();
}

export async function room({ players, host, tv, variant, h }) {
  for (const p of players) await p.locator('.hl-pick').first().waitFor();
  await tv.locator('.hl-felt').waitFor();
  await h.shot(tv, 'tv-table');
  await h.shot(players[0], 'call');
  if (variant === 'deadly') {
    for (const p of [players[0], tv]) {
      if (!(await p.locator('.deadly-note', { hasText: 'streak of 5' }).count())) throw new Error('Deadly rule not telegraphed at the call');
    }
  }

  // Mid-round: Ana has called. Nobody's page may show a call that is not their own.
  await players[0].locator('.hl-pick').nth(0).click();
  await players[1].waitForTimeout(300);
  if (await players[1].locator('.hl-pick.on').count()) throw new Error('another player can see a call that is not theirs');
  if (await tv.locator('.hl-pick').count()) throw new Error('the TV rendered a call control');
  if (await tv.locator('.hl-row').count()) throw new Error('the TV showed a result before the flip');
  await tv.locator('.hl-seats li.in').waitFor({ timeout: 5000 });

  await players[1].locator('.hl-pick').nth(1).click();
  await players[2].locator('.hl-pick').nth(0).click(); // the last call flips the card
  for (const p of [...players, tv]) await p.locator('.hl-rows').waitFor();
  await tv.locator('.mt-reveal.lifted, .mt-reveal').first().waitFor().catch(() => {});
  await h.shot(players[0], 'reveal');
  await h.shot(tv, 'tv-reveal');
  await checkReveal({ pages: [players[0], tv], variant });

  for (let card = 2; card <= 5; card++) {
    await h.hostClick(host, 'Next card');
    for (const p of players) await p.locator('.hl-pick').first().waitFor();
    await tv.locator('.hl-felt').waitFor();
    if (card === 3) await h.shot(tv, 'tv-count');
    for (const [i, p] of players.entries()) await p.locator('.hl-pick').nth(i % 2).click();
    for (const p of [...players, tv]) await p.locator('.hl-rows').waitFor();
  }
  await h.hostClick(host, 'See the results');
  for (const p of [...players, tv]) await p.locator('.mt-winner').first().waitFor({ timeout: 8000 });
  await h.shot(players[0], 'final');
  await tv.waitForTimeout(4500);
  await h.shot(tv, 'tv-final');
  if (!(await players[0].locator('.scores').count())) throw new Error('no final scores');
}
