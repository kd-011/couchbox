// Kings Cup e2e driver, run by e2e/play.mjs. Plays a whole round, card by
// card, to the fourth king and the finale. The deck is shuffled, so the
// driver answers whatever rule turns up instead of scripting ranks.

// The smallest deck (16 cards) so the fourth king lands quickly.
export async function setup({ page, h }) {
  for (let i = 0; i < 4; i++) await h.tap(page, 'button[data-key="cards"][data-step="-1"]');
}

const quiet = () => {};
const HARD_LIMIT_MS = 240_000;

// One move for one screen, if it has one. Returns true when it clicked.
async function move(p, { first = false } = {}) {
  const has = async (sel) => (await p.locator(sel).count()) > 0;
  const click = async (sel, opts = {}) => { await p.locator(sel).first().click({ timeout: 8000, ...opts }).catch(quiet); return true; };
  if (await has('[data-act="draw"]')) return click('[data-act="draw"]');
  if (await has('[data-act="stop"]:not([disabled])')) return click('[data-act="stop"]:not([disabled])');
  if (await has('button.kc-pad.go')) return click('button.kc-pad.go');
  if (await has('[data-act="said"]')) return click('[data-act="said"]');
  if (await has('[data-act="pour"]')) return click('[data-act="pour"]');
  if (await has('form[data-act="makeRule"]')) {
    await p.locator('form[data-act="makeRule"] input[name="text"]').fill('No pointing').catch(quiet);
    return click('form[data-act="makeRule"] [type="submit"]');
  }
  if (await has('.pick[data-act="choose"]')) return click('.pick[data-act="choose"]');
  if (await has('.pick[data-act="vote"]') && !(await has('.pick.on'))) return click('.pick[data-act="vote"]');
  if (await has('.kc-yesno .pick') && !(await has('.kc-yesno .pick.on'))) return click('.kc-yesno .pick');
  return false;
}

// One phone: the shared screen answers for the whole table.
async function sharedMove(page, h) {
  const has = async (sel) => (await page.locator(sel).count()) > 0;
  if (await has('.kc-final')) return false;
  if (await has('.kc-draw')) return page.locator('.kc-draw').click({ timeout: 8000 }).then(() => true).catch(() => false);
  if (await has('[data-act="stop"]')) return page.locator('[data-act="stop"]').first().click({ timeout: 8000 }).then(() => true).catch(() => false);
  if (await has('[data-act="said"]')) return page.locator('[data-act="said"]').click({ timeout: 8000 }).then(() => true).catch(() => false);
  if (await has('[data-act="pour"]')) return page.locator('[data-act="pour"]').click({ timeout: 8000 }).then(() => true).catch(() => false);
  if (await has('form[data-act="makeRule"]')) {
    await page.locator('form[data-act="makeRule"] input[name="text"]').fill('No pointing');
    return page.locator('form[data-act="makeRule"] [type="submit"]').click({ timeout: 8000 }).then(() => true).catch(() => false);
  }
  for (const act of ['choose', 'callSlowest', 'accuse']) {
    if (await has(`.pick[data-act="${act}"]`)) {
      await page.locator(`.pick[data-act="${act}"]`).first().click({ timeout: 8000 });
      if (act !== 'choose') await page.locator('.sheet-wrap.open').waitFor({ timeout: 3000 });
      if (await page.locator('.sheet-wrap.open').count()) await h.confirmSheet(page);
      return true;
    }
  }
  if (await has('.pick[data-act="toggle"]')) {
    await page.locator('.pick[data-act="toggle"]').first().click({ timeout: 8000 });
    await h.hostClick(page, 'Done');
    return true;
  }
  return false;
}

async function expectFinale(pages, variant, h, tv) {
  for (const p of pages) await p.locator('.kc-final').waitFor({ timeout: 15_000 });
  if (!(await pages[0].locator('.kc-final .drink').count())) throw new Error('no drink or forfeit in the finale');
  if (variant === 'standard' && !(await pages[0].locator('.kc-final .drink-forfeit').count())) throw new Error('Classic finale should be a forfeit');
  if (variant === 'deadly') {
    if (!(await pages[0].locator('.kc-final .drink-shot').count())) throw new Error('no shot in the Deadly finale');
    await h.expectMoment(tv || pages[0], /the cup/i, 'deadly-takeover', 12_000);
  }
  if (!(await pages[0].locator('.kc-final .scores').count())) throw new Error('no standings in the finale');
}

export async function pass({ page, variant, h }) {
  await page.locator('.kc-draw').waitFor();
  if (variant === 'deadly' && !(await page.locator('.deadly-note').count())) throw new Error('Deadly fourth king not telegraphed');
  await h.shot(page, 'deck');
  const end = Date.now() + HARD_LIMIT_MS;
  const seen = new Set();
  while (!(await page.locator('.kc-final').count())) {
    if (Date.now() > end) throw new Error('never reached the fourth king');
    const title = (await page.locator('.kc-face h2').first().textContent({ timeout: 200 }).catch(() => '')) || '';
    if (title && !seen.has(title) && seen.size < 4) { seen.add(title); await h.shot(page, `card-${seen.size}`); }
    let moved = false;
    try { moved = await sharedMove(page, h); } catch (err) { h.log(`  shared move failed: ${err.message}`); await page.screenshot({ path: '/tmp/games-e2e/kc-stuck.png' }); throw err; }
    if (!moved) await page.waitForTimeout(200);
  }
  await expectFinale([page], variant, h, null);
  await h.shot(page, 'final');
}

export async function room({ players, tv, variant, h }) {
  for (const p of players) await p.locator('.kc-stage').waitFor();
  await tv.locator('.kc-pile').waitFor();
  await h.shot(tv, 'tv-deck');
  await h.shot(players[0], 'deck');
  if (variant === 'deadly' && !(await tv.locator('.deadly-note').count())) throw new Error('Deadly fourth king not telegraphed on the TV');
  const end = Date.now() + HARD_LIMIT_MS;
  const seen = new Set();
  let checkedSecret = false;
  while (!(await tv.locator('.kc-final').count())) {
    if (Date.now() > end) throw new Error('never reached the fourth king');
    const title = (await tv.locator('.kc-face h2').first().textContent({ timeout: 200 }).catch(() => '')) || '';
    if (title && !seen.has(title) && seen.size < 5) {
      seen.add(title);
      await h.shot(tv, `tv-card-${seen.size}`);
      await h.shot(players[1], `card-${seen.size}`);
    }
    let did = false;
    for (const [i, p] of players.entries()) {
      const voting = !checkedSecret && i === 0 && (await p.locator('.pick[data-act="vote"]').count()) > 0 && !(await p.locator('.pick.on').count());
      if (await move(p)) {
        did = true;
        // A pointing vote stays private: nobody else's screen shows whom it was for.
        if (voting) {
          await players[1].waitForTimeout(300);
          if (await players[1].locator('.pick.on').count()) throw new Error('another player can see a vote that is not theirs');
          checkedSecret = true;
        }
      }
    }
    if (!did) await tv.waitForTimeout(200);
  }
  await expectFinale(players, variant, h, tv);
  await h.shot(tv, 'tv-final');
  // The game-over takeover lifts after a few seconds: the finale underneath must be on screen, not scrolled off.
  await tv.locator('.kc-finale').waitFor({ timeout: 10_000 });
  await tv.waitForTimeout(4500);
  await h.shot(tv, 'tv-finale-after');
  await h.shot(players[0], 'final');
}
