// Hot Potato e2e driver, run by e2e/play.mjs. One life and a short fuse, so the
// first blast is a knockout (the Deadly shot) within about twenty seconds. The
// round: a pass, a challenge the room upholds (the bomb comes back), the
// holder's phone heating up while the TV stays cold, then the blast.
export async function setup({ page, h }) {
  await h.tap(page, 'button[data-key="fuse"][data-val="short"]');
  for (let i = 0; i < 2; i++) await h.tap(page, 'button[data-key="lives"][data-step="-1"]');
}

const BLAST_MS = 45_000;
const has = async (p, sel) => (await p.locator(sel).count()) > 0;

async function checkBlast(pages, variant, h, label) {
  for (const p of pages) await p.locator('.hp-bang').waitFor({ timeout: BLAST_MS });
  const drinks = await pages[0].locator('.drink').count();
  if (variant === 'standard' && drinks) throw new Error(`${label}: Standard poured a drink`);
  if (variant !== 'standard' && !drinks) throw new Error(`${label}: no drink prompt on the blast`);
  if (!(await has(pages[0], '.hp-verdict-line.out'))) throw new Error(`${label}: one life left, so the blast should knock them out`);
}

export async function pass({ page, variant, h }) {
  await page.locator('.hp-cat').waitFor();
  await h.shot(page, 'ready');
  await page.locator('.pick[data-act="pass"]').first().waitFor({ timeout: 8000 });
  if (variant === 'deadly' && !(await has(page, '.deadly-note'))) throw new Error('Deadly last life not telegraphed');
  await h.shot(page, 'hold');
  await page.locator('.pick[data-act="pass"]').first().click();
  await page.locator('[data-act="challenge"]').waitFor();
  await page.locator('[data-act="challenge"]').click();
  await page.locator('[data-act="ruling"]').first().waitFor();
  await h.shot(page, 'vote');
  await page.locator('[data-act="ruling"][data-arg="bad"]').click();
  await page.locator('.hp-ruled.bad').waitFor();
  if (await has(page, '[data-act="challenge"]')) throw new Error('a pass can be challenged only once');
  await page.locator('.hp-bomb:not(.h0)').first().waitFor({ timeout: 25_000 });
  await h.shot(page, 'hot');
  await checkBlast([page], variant, h, 'pass');
  await page.waitForTimeout(2600);
  await h.shot(page, 'boom');
  if (variant === 'deadly') await h.expectMoment(page, /takes a shot/i, 'deadly-takeover');
  await page.reload();
  await page.locator('.hp-bang').waitFor();
  await page.locator('.hostbar .btn', { hasText: 'Next bomb' }).waitFor();
}

export async function room({ players, host, tv, variant, h }) {
  const holderOf = async () => {
    for (let i = 0; i < 60; i++) {
      for (const p of players) if (await has(p, '.hp-stage .pick[data-act="pass"]')) return p;
      await host.waitForTimeout(150);
    }
    throw new Error('nobody is holding the bomb');
  };
  const first = await holderOf();
  if (await has(tv, '.pick, [data-act="pass"]')) throw new Error('the TV has pass buttons');
  for (const p of players) {
    if (p !== first && (await has(p, '.hp-bomb:not(.h0)'))) throw new Error('a phone that is not holding feels the heat');
  }
  await h.shot(tv, 'tv-hold');
  await h.shot(first, 'holder');
  const blasted = tv.locator('.hp-take').waitFor({ state: 'attached', timeout: BLAST_MS }).then(() => true, () => false);
  await first.locator('.pick[data-act="pass"]').first().click();
  const caller = await (async () => {
    for (let i = 0; i < 40; i++) {
      for (const p of players) if (await has(p, '[data-act="challenge"]')) return p;
      await host.waitForTimeout(150);
    }
    throw new Error('nobody can challenge after a pass');
  })();
  await h.shot(caller, 'watcher');
  await caller.locator('[data-act="challenge"]').click();
  await tv.locator('.hp-q').waitFor();
  await h.shot(tv, 'tv-vote');
  for (const p of players) {
    if (await has(p, '[data-act="vote"][data-arg="bad"]')) {
      await h.shot(p, 'vote');
      await p.locator('[data-act="vote"][data-arg="bad"]').click();
    }
  }
  await tv.locator('.hp-ruled.bad').waitFor();
  const back = await holderOf();
  if (back !== first) throw new Error('the upheld challenge did not hand the bomb back');
  // Heat is for the holder's hand only: the TV stays on the cold bomb.
  await back.locator('.hp-bomb:not(.h0)').first().waitFor({ timeout: 25_000 });
  if (await has(tv, '.hp-bomb:not(.h0)')) throw new Error('the TV bomb heated up, so it gives the fuse away');
  await h.shot(back, 'hot');
  await checkBlast([tv, ...players], variant, h, 'room');
  if (!(await blasted)) throw new Error('no blast moment on the TV');
  await tv.waitForTimeout(2600);
  await h.shot(tv, 'tv-boom');
  if (variant === 'deadly') await h.expectMoment(tv, /takes a shot/i, 'deadly-takeover');
  for (const p of players) if (await has(p, '.hp-bomb:not(.h0)')) throw new Error('heat after the blast');
}
