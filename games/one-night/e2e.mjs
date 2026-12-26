// One Night e2e driver, run by e2e/play.mjs. Plays one full one-round game
// with three players: look, night, day, vote, the replay, the verdict, the
// final scores. Roles are random, so the driver answers whatever a screen asks.

// One round, the shortest night step, and a one-minute argument.
export async function setup({ page, h }) {
  await h.tap(page, 'button[data-key="rounds"][data-step="-1"]');
  await h.tap(page, 'button[data-key="rounds"][data-step="-1"]');
  await h.tap(page, 'button[data-key="stepSeconds"][data-step="-1"]');
  await h.tap(page, 'button[data-key="stepSeconds"][data-step="-1"]');
}

const NIGHT_LIMIT_MS = 150_000;

// Do whatever this phone's night screen asks. True when it acted.
async function nightMove(p) {
  if (await p.locator('.on-swap').count()) {
    const boxes = p.locator('.on-swap input[type=checkbox]');
    await boxes.nth(0).check({ force: true });
    await boxes.nth(1).check({ force: true });
    await p.locator('.on-swap [type=submit]').click();
    return true;
  }
  const pick = p.locator('.pick[data-act="night"]').first();
  if (await pick.count()) { await pick.click(); return true; }
  const btn = p.locator('button[data-act="night"]').first();
  if (await btn.count()) { await btn.click(); return true; }
  return false;
}

export async function pass({ page, variant, h }) {
  // Looking: a private turn for each player, the card never on the gate itself.
  for (let i = 0; i < 3; i++) {
    await page.locator('.gate').waitFor();
    if (await page.locator('.on-role').count()) throw new Error('a role card is visible on the gate screen');
    await page.locator('#gate-go').click();
    await page.locator('.on-role-name').waitFor();
    if (i === 0) await h.shot(page, 'look');
    await page.locator('[data-act="look"]').click();
  }
  // The night: everyone gets a private turn, powers or not.
  for (let i = 0; i < 3; i++) {
    await page.locator('.gate').waitFor();
    await page.locator('#gate-go').click();
    await page.locator('.on-night').waitFor();
    if (i === 0) await h.shot(page, 'night');
    if (!(await nightMove(page))) throw new Error('the private night turn offers nothing to tap');
  }
  // Dawn: a private look at what the night showed.
  for (let i = 0; i < 3; i++) {
    await page.locator('.gate').waitFor();
    await page.locator('#gate-go').click();
    await page.locator('[data-act="dawnSeen"]').waitFor();
    if (i === 0) await h.shot(page, 'dawn');
    await page.locator('[data-act="dawnSeen"]').click();
  }
  await page.locator('.cd-ring').waitFor();
  await h.shot(page, 'day');
  await h.hostClick(page, 'Vote now');
  for (let i = 0; i < 3; i++) {
    await page.locator('.gate').waitFor();
    await page.locator('#gate-go').click();
    await page.locator('.pick[data-act="vote"]').first().waitFor();
    if (i === 0) await h.shot(page, 'vote');
    if (variant === 'deadly' && !(await page.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed at the vote');
    await page.locator('.pick[data-act="vote"]').first().click();
    await h.confirmSheet(page);
  }
  await page.locator('.on-replay').waitFor();
  for (let i = 0; i < 20 && !(await page.locator('.on-headline').count()); i++) {
    if (i === 1) await h.shot(page, 'replay');
    await h.hostClick(page, 'Next');
    await page.waitForTimeout(150);
  }
  if (variant === 'deadly') await h.expectMoment(page, /takes? a shot/i, 'deadly-takeover');
  await page.locator('.on-headline').waitFor();
  await h.shot(page, 'result');
  if (variant !== 'standard' && !(await page.locator('.drink').count())) throw new Error('no drink prompts in the result');
  if (!(await page.locator('.scores').count())) throw new Error('no scores in the result');
  await h.hostClick(page, 'Final scores');
  await page.locator('.mt-winner').first().waitFor();
  await h.shot(page, 'final');
}

export async function room({ players, host, tv, variant, h }) {
  for (const p of players) await p.locator('.on-role-name').waitFor();
  if ((await tv.content()).includes('on-role-name')) throw new Error('the TV shows a role card');
  await h.shot(players[0], 'look');
  await h.shot(tv, 'tv-look');
  for (const p of players) await p.locator('[data-act="look"]').click();

  // The night: each step has its own timer, so poll every phone until the day.
  const t0 = Date.now();
  let shot = 0;
  while (!(await tv.locator('.cd-ring').count()) || !(await tv.getByText('Who ended up where?').count())) {
    if (Date.now() - t0 > NIGHT_LIMIT_MS) throw new Error('the night never ended');
    if ((await tv.content()).includes('on-role-name')) throw new Error('the TV shows a role card at night');
    for (const p of players) if (await nightMove(p).catch(() => false)) h.log('  a role acted');
    if (shot++ === 2) { await h.shot(tv, 'tv-night'); await h.shot(players[1], 'night'); }
    await tv.waitForTimeout(500);
  }
  await h.shot(tv, 'tv-day');
  await h.shot(players[0], 'day');
  await h.hostClick(host, 'Vote now');
  for (const p of players) await p.locator('.pick[data-act="vote"]').first().waitFor();
  await h.shot(players[0], 'vote');
  await h.shot(tv, 'tv-vote');
  if (variant === 'deadly') {
    for (const p of [players[1], tv]) if (!(await p.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed at the vote');
  }
  for (const p of players) {
    await p.locator('.pick[data-act="vote"]').first().click();
    await h.confirmSheet(p);
  }
  await tv.locator('.on-replay').waitFor();
  await h.shot(tv, 'tv-replay');
  // Votes are secret until the replay reaches them.
  for (let i = 0; i < 20 && !(await tv.locator('.on-headline').count()); i++) {
    await h.hostClick(host, 'Next');
    await tv.waitForTimeout(150);
  }
  if (variant === 'deadly') await h.expectMoment(players[1], /takes? a shot/i, 'deadly-takeover');
  for (const p of [...players, tv]) await p.locator('.on-headline').waitFor({ timeout: 8000 });
  await h.shot(tv, 'tv-result');
  await h.shot(players[1], 'result');
  if (variant !== 'standard' && !(await players[0].locator('.drink').count())) throw new Error('no drink prompts in the result');
  if (!(await players[0].locator('.scores').count())) throw new Error('no scores in the result');
  await h.hostClick(host, 'Final scores');
  for (const p of [...players, tv]) await p.locator('.mt-winner').first().waitFor({ timeout: 8000 });
  await h.shot(tv, 'tv-final');
}
