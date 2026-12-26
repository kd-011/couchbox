// Pecking Order e2e driver, run by e2e/play.mjs. Plays one full round in each
// mode: look, clue, drag the line-up into order, lock, reveal. Lives are
// trimmed to the minimum in setup() so that a deliberately wrong line-up in
// Drinking and Deadly runs the flock out and the last-life shot has a target.

export async function setup({ page, h }) {
  for (let i = 0; i < 4; i++) await h.tap(page, 'button[data-key="lives"][data-step="-1"]');
}

// The card id and number on this page's own screen.
async function mine(page) {
  await page.locator('.po-mine-big').first().waitFor();
  return {
    id: await page.locator('.po-clue-form input[name]').first().getAttribute('name'),
    n: Number(await page.locator('.po-mine-big').first().innerText()),
  };
}

const order = (page) => page.locator('.po-tile').evaluateAll((els) => els.map((e) => e.dataset.id));

// Drag cards with the mouse until the line-up reads `target`, lowest first.
async function arrange(page, target) {
  for (let pass = 0; pass < 8; pass++) {
    const now = await order(page);
    const wrong = target.findIndex((id, i) => now[i] !== id);
    if (wrong === -1) return;
    const grip = await page.locator(`.po-tile[data-id="${target[wrong]}"] .po-grip`).boundingBox();
    const dest = await page.locator('.po-tile').nth(wrong).boundingBox();
    const x = grip.x + grip.width / 2;
    await page.mouse.move(x, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, dest.y + dest.height / 2 - 4, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(350);
  }
  throw new Error(`could not arrange the line-up into ${target}`);
}

// Standard: the right order. Drinking and Deadly: the exact opposite, so
// cards are out of place, drinks are poured and the last life is lost.
const targetFor = (cards, variant) => {
  const asc = [...cards].sort((a, b) => a.n - b.n).map((c) => c.id);
  return variant === 'standard' ? asc : asc.reverse();
};

async function checkResult(page, variant, h, label) {
  await page.locator('.po-band').first().waitFor({ timeout: 10_000 });
  await page.waitForTimeout(4800); // numbers turn over, then the cover lifts
  const nums = await page.locator('.po-num').allInnerTexts();
  if (nums.length !== 3 || nums.some((n) => !/^\d+$/.test(n))) throw new Error(`${label}: the reveal shows ${JSON.stringify(nums)}`);
  if (variant === 'standard') {
    if (!(await page.locator('.po-band.good').count())) throw new Error(`${label}: a perfect line-up is not celebrated`);
    if (await page.locator('.drink').count()) throw new Error(`${label}: Standard poured a drink`);
  } else {
    if (!(await page.locator('.po-band.bad').count())) throw new Error(`${label}: a wrong line-up reads as a win`);
    if (!(await page.locator('.po-tile.bad').count())) throw new Error(`${label}: no card is marked out of place`);
    if (!(await page.locator('.drink').count())) throw new Error(`${label}: no drink for the pair out of order`);
    if (variant === 'deadly' && !(await page.locator('.drink-shot').count())) throw new Error(`${label}: no shot for the last life`);
  }
  if (!(await page.locator('.scores').count())) throw new Error(`${label}: no scores`);
}

export async function pass({ page, variant, h }) {
  const cards = [];
  for (let i = 0; i < 3; i++) {
    await page.locator('.gate').waitFor();
    if (await page.locator('.po-mine-big').count()) throw new Error('a number is visible on the hand-over screen');
    if (i === 0) await h.shot(page, 'gate');
    await page.locator('#gate-go').click();
    cards.push(await mine(page));
    if (i === 0) {
      await h.shot(page, 'look');
      await page.fill('.po-clue-form input[name]', 'a soggy biscuit');
    }
    await page.locator('.po-clue-form button[type=submit]').click();
  }
  await page.locator('.po-live').waitFor();
  if (await page.locator('.po-mine-big, .po-mine-n, .po-num').count()) throw new Error('a number is visible on the shared line-up');
  if (!(await page.locator('.po-clue', { hasText: 'a soggy biscuit' }).count())) throw new Error('the typed clue is not on its card');
  if (variant === 'deadly' && !(await page.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed before the lock');
  await h.shot(page, 'order-start');
  await arrange(page, targetFor(cards, variant));
  await h.shot(page, 'order');
  await h.hostClick(page, 'Lock it in');
  if (variant === 'deadly') await h.expectMoment(page, /takes a shot/i, 'deadly-takeover');
  await checkResult(page, variant, h, 'pass');
  await h.shot(page, 'result');
  await page.reload(); // one-phone games survive a refresh
  await page.locator('.po-band').first().waitFor();
}

export async function room({ players, host, tv, variant, h }) {
  const cards = [];
  for (const p of players) cards.push(await mine(p));
  for (const p of players) {
    if ((await p.locator('.po-mine-big').count()) !== 1) throw new Error('a phone shows more than its own number');
  }
  if (await tv.locator('.po-mine-big, .po-mine-n, .po-num').count()) throw new Error('a number leaked to the TV');
  await h.shot(players[0], 'look');
  await h.shot(tv, 'tv-clue');

  await players[0].fill('.po-clue-form input[name]', 'a soggy biscuit');
  for (const p of players) await p.locator('.po-clue-form button[type=submit]').click();

  for (const p of [...players, tv]) await p.locator('.po-tile').first().waitFor();
  await tv.locator('.po-clue', { hasText: 'a soggy biscuit' }).waitFor();
  if (await tv.locator('.po-mine-n, .po-num').count()) throw new Error('a number leaked to the TV line-up');
  if (variant === 'deadly' && !(await players[1].locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed before the lock');
  await h.shot(players[1], 'order-start');
  await h.shot(tv, 'tv-order-start');

  const target = targetFor(cards, variant);
  await arrange(players[1], target);
  // The TV mirrors the drag.
  for (let i = 0; i < 40 && JSON.stringify(await order(tv)) !== JSON.stringify(target); i++) await tv.waitForTimeout(100);
  if (JSON.stringify(await order(tv)) !== JSON.stringify(target)) throw new Error('the TV does not mirror the line-up');
  await h.shot(players[1], 'order');
  await h.shot(tv, 'tv-order');

  const locker = players[1];
  if (await locker.locator('[data-act="lock"]').count()) {
    await locker.locator('[data-act="lock"]').click();
    await h.confirmSheet(locker);
  } else {
    await h.hostClick(locker, 'Lock it in');
  }
  for (const p of [...players, tv]) await p.locator('.po-band').first().waitFor({ timeout: 10_000 });
  if (variant === 'deadly') {
    await tv.locator('.moment.revealed').waitFor({ timeout: 8000 });
    h.log(`  TV takeover: ${(await tv.locator('.moment').innerText()).replace(/\s+/g, ' ')}`);
  }
  await checkResult(tv, variant, h, 'tv');
  await h.shot(host, 'result');
  await h.shot(tv, 'tv-result');
}
