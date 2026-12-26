// Dealer e2e driver, run by e2e/play.mjs. The first call is always Ace and the
// second the nearest open rank, so a round is almost always a miss: that is
// the path with drinks, the streak and a score to check. A lucky hit is
// handled the same way (the result screen still has to show).
const cardUp = '.dl-card:not(.dl-back)';
const ROOM_CARDS = 8; // far enough for the board to turn tense (6 or fewer left)
const TOTAL = 13; // one suit: the whole game is 13 cards, so the end and the tension are reachable

export async function setup({ page, h }) {
  for (let i = 0; i < 3; i++) await h.tap(page, 'button[data-key="suits"][data-step="-1"]');
}

async function call(page) {
  await page.locator('.dl-rank:not([disabled])').first().waitFor();
  await page.locator('.dl-rank:not([disabled])').first().click();
  await page.locator('.dl-result, .dl-hint').first().waitFor();
  if (await page.locator('.dl-picker').count()) {
    await page.locator('.dl-rank:not([disabled])').first().click();
  }
  await page.locator('.dl-result').first().waitFor();
}

async function checkResult(page, variant, h, label) {
  const cls = (await page.locator('.dl-headline').first().getAttribute('class')) || '';
  const kind = ['first', 'second', 'miss'].find((k) => cls.includes(k));
  if (!kind) throw new Error(`${label}: no result headline`);
  h.log(`  ${label}: ${kind}`);
  if (variant !== 'standard') {
    const drinks = await page.locator('.drink').count();
    if (kind === 'second' && drinks) throw new Error(`${label}: a second-call hit should be free`);
    if (kind !== 'second' && !drinks) throw new Error(`${label}: no drink prompt on a ${kind}`);
  }
  if (!(await page.locator('.scores').count())) throw new Error(`${label}: no scores`);
  return kind;
}

// One phone, the whole deck: dealer peek, guesser call, result, next card,
// then the tense last cards, the last card and the game over.
export async function pass({ page, variant, h }) {
  for (let n = 1; n <= TOTAL; n++) {
    await page.locator('.gate').waitFor();
    if (n === 1) await h.shot(page, 'gate');
    if (await page.locator(cardUp).count()) throw new Error('the card is visible on the hand-over screen');
    await page.locator('#gate-go').click();
    await page.locator(cardUp).waitFor();
    if (n === 1) await h.shot(page, 'dealer-peek');
    await page.locator('[data-act="seen"]').click();
    await page.locator('.gate').waitFor();
    if (await page.locator(cardUp).count()) throw new Error('the card is visible on the guesser hand-over screen');
    await page.locator('#gate-go').click();
    await page.locator('.dl-picker').waitFor();
    if (await page.locator(cardUp).count()) throw new Error('the guesser can see the card');
    if (n === 1 && variant === 'deadly' && !(await page.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed before the call');
    const left = TOTAL - n;
    const tense = await page.locator('.dl-boardwrap.tense, .dl-boardwrap.last').count();
    if ((left <= 6) !== (tense > 0)) throw new Error(`card ${n}: ${left} left but the board is ${tense ? '' : 'not '}tense`);
    if ((left === 0) !== ((await page.locator('.dl-boardwrap.last').count()) > 0)) throw new Error(`card ${n}: last-card flag wrong`);
    if (n === 1 || n === 8 || n === TOTAL) await h.shot(page, `call-${n}`);
    await call(page);
    const kind = await checkResult(page, variant, h, `card ${n}`);
    if (variant === 'deadly' && kind === 'first') await h.expectMoment(page, /takes a shot/i, 'deadly-takeover');
    if (n === 1) {
      await page.waitForTimeout(2200); // let the reveal settle for the picture
      await h.shot(page, 'result');
      await page.reload(); // one-phone games survive a refresh
      await page.locator('.dl-result').waitFor();
    }
    if (n < TOTAL) await h.hostClick(page, 'Next card');
  }
  await page.locator('.mt-winner, .dl-q').first().waitFor();
  await h.shot(page, 'over');
  await page.locator('.hostbar .btn', { hasText: 'Shuffle and play on' }).waitFor();
}

export async function room({ players, host, tv, variant, h }) {
  for (let r = 1; r <= ROOM_CARDS; r++) {
    // Find the dealer (holds a face-up card) and the guesser (has the picker).
    let dealer = null;
    let guesser = null;
    for (let i = 0; i < 30 && !(dealer && guesser); i++) {
      for (const p of players) {
        if (await p.locator('.dl-picker').count()) guesser = p;
        else if (await p.locator(cardUp).count()) dealer = p;
      }
      if (!(dealer && guesser)) await host.waitForTimeout(150);
    }
    if (!dealer || !guesser) throw new Error(`card ${r}: no dealer or no guesser on screen`);
    for (const p of players) {
      if (p !== dealer && (await p.locator(cardUp).count())) throw new Error(`card ${r}: the card leaked to a phone that is not the dealer's`);
    }
    if (await tv.locator(cardUp).count()) throw new Error(`card ${r}: the card leaked to the TV`);
    if (r === 1) {
      await h.shot(tv, 'tv-call');
      await h.shot(dealer, 'dealer');
      await h.shot(guesser, 'guesser');
      if (variant === 'deadly' && !(await guesser.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed before the call');
    }
    await call(guesser);
    for (const p of [...players, tv]) await p.locator('.dl-result').waitFor();
    const kind = await checkResult(tv, variant, h, `card ${r}`);
    if (!(await tv.locator(cardUp).count())) throw new Error(`card ${r}: the TV does not show the card in the result`);
    const left = (await tv.locator('.dl-left').first().innerText()).trim();
    if (!left.startsWith(`${TOTAL - r} `)) throw new Error(`card ${r}: board says "${left}", wanted ${TOTAL - r} left`);
    if (r === 1 || r === ROOM_CARDS) await tv.waitForTimeout(2200); // let the reveal settle for the picture
    if (r === 1) { await h.shot(tv, 'tv-result'); await h.shot(guesser, 'result'); }
    if (r === ROOM_CARDS) {
      await h.shot(tv, 'tv-tense');
      if (!(await tv.locator('.dl-boardwrap.tense').count())) throw new Error(`card ${r}: the board is not tense with ${TOTAL - r} left`);
    }
    if (variant === 'deadly' && kind === 'first') await h.expectMoment(tv, /takes a shot/i, 'deadly-takeover');
    // Stop on a result: the harness's host-failover check needs "Next card" on offer.
    if (r === ROOM_CARDS) break;
    await h.hostClick(host, 'Next card');
    await Promise.all(players.map((p) => p.locator('.dl-stage').first().waitFor()));
  }
}
