// Forbidden e2e driver, run by e2e/play.mjs. Shrinks the game to one turn per
// team at the shortest clock, then plays both turns: a buzz, a got it, an
// early end, the recap, the final. Deadly gets the three-buzz shot on the
// first turn. Room runs also check who can and cannot see the live card.

export async function setup({ page, h }) {
  for (let i = 0; i < 3; i++) await h.tap(page, 'button[data-key="rounds"][data-step="-1"]');
  for (let i = 0; i < 2; i++) await h.tap(page, 'button[data-key="seconds"][data-step="-1"]');
}

async function waitFor(fn, what, tries = 60) {
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timed out waiting for ${what}`);
}

// One buzz on whatever forbidden word is first on this page's card.
async function buzz(page) {
  const n = await page.locator('button.fb-word').count();
  if (!n) throw new Error('no buzz buttons on this page');
  await page.locator('button.fb-word').first().click();
  await page.waitForTimeout(250);
}

export async function pass({ page, variant, h }) {
  const deadly = variant === 'deadly';
  for (let step = 0; step < 2; step++) {
    await page.locator('.fb-stage .fb-you').waitFor();
    if (step === 0) await h.shot(page, 'ready-shared');
    await h.hostClick(page, 'Start');
    await page.locator('.fb-card').waitFor();
    if ((await page.locator('button.fb-word').count()) !== 5) throw new Error('the watcher needs five forbidden words to tap');
    if (step === 0) {
      await h.shot(page, 'turn-shared');
      if (deadly && !(await page.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed on the shared screen');
      const target = (await page.locator('.fb-target').first().textContent()).trim();
      await buzz(page);
      const next = (await page.locator('.fb-target').first().textContent()).trim();
      if (next === target) throw new Error('the card did not change after a buzz');
      if (deadly) {
        await buzz(page);
        await buzz(page);
        await h.expectMoment(page, /buzzed three times/i, 'deadly-takeover');
      }
    }
    await page.locator('[data-act="gotIt"]').click();
    await page.waitForTimeout(200);
    await h.hostClick(page, 'End turn');
    await page.locator('.fb-recap').waitFor();
    if (step === 0) {
      await h.shot(page, 'recap');
      if (!(await page.locator('.fb-log li').count())) throw new Error('recap lists no cards');
      if (!(await page.locator('.fb-log-buzz').count())) throw new Error('the buzz is not in the recap');
    }
    await h.hostClick(page, step === 0 ? 'Next turn' : 'See the results');
  }
  await page.locator('.fb-final').waitFor();
  if (!(await page.locator('.fb-final .scores li').count())) throw new Error('no team scores at the end');
  await h.shot(page, 'final');
}

export async function room({ players, host, tv, variant, h }) {
  const deadly = variant === 'deadly';
  for (let step = 0; step < 2; step++) {
    // The giver's own screen says "Your turn". Their Start is on the screen
    // for a guest and in the host bar for the host.
    const giver = await waitFor(async () => {
      for (const p of players) if (await p.locator('.fb-stage h2.fb-you', { hasText: 'Your turn' }).count()) return p;
      return null;
    }, 'the clue giver\'s screen');
    if (step === 0) {
      await h.shot(giver, 'ready');
      await h.shot(tv, 'tv-ready');
    }
    if (giver === host) await h.hostClick(host, 'Start');
    else await giver.locator('.fb-stage [data-act="start"]').click();
    await giver.locator('.fb-card').waitFor();
    // Who sees the card: the giver and the team buzzing. Never the TV, never
    // the giver's own guesser.
    await waitFor(async () => (await Promise.all(players.map((p) => p.locator('.fb-card').count()))).filter(Boolean).length >= 2, 'a buzzer to see the card');
    const buzzer = await waitFor(async () => {
      for (const p of players) if (p !== giver && (await p.locator('button.fb-word').count()) === 5) return p;
      return null;
    }, 'a phone with buzz buttons');
    for (const p of players) {
      if (p === giver || p === buzzer) continue;
      if (await p.locator('.fb-card').count()) throw new Error('a guesser can see the live card');
    }
    if (await tv.locator('.fb-card, .fb-words').count()) throw new Error('the TV shows the live card');
    if (step === 0) {
      await h.shot(giver, 'turn-giver');
      await h.shot(buzzer, 'turn-buzzer');
      await h.shot(tv, 'tv-turn');
      if (deadly) {
        for (const p of [giver, tv]) if (!(await p.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed');
      }
      const target = (await giver.locator('.fb-target').first().textContent()).trim();
      await buzz(buzzer);
      await waitFor(async () => (await giver.locator('.fb-target').first().textContent()).trim() !== target, 'the card to change after a buzz');
      if (deadly) {
        await buzz(buzzer);
        await buzz(buzzer);
        await h.expectMoment(giver, /buzzed three times/i, 'deadly-takeover');
      }
      await h.shot(giver, 'after-buzz');
    }
    await giver.locator('[data-act="gotIt"]').click();
    await giver.waitForTimeout(200);
    await h.hostClick(host, 'End turn');
    for (const p of [...players, tv]) await p.locator('.fb-recap').first().waitFor({ timeout: 10_000 });
    if (step === 0) {
      await h.shot(host, 'recap');
      await h.shot(tv, 'tv-recap');
      if (!(await tv.locator('.fb-log li').count())) throw new Error('the TV recap lists no cards');
    }
    await h.hostClick(host, step === 0 ? 'Next turn' : 'See the results');
  }
  for (const p of [...players, tv]) await p.locator('.fb-final').waitFor({ timeout: 10_000 });
  await h.shot(tv, 'final');
  await h.shot(host, 'final-phone');
  h.log('  only the giver and the buzzing team ever saw the card');
}
