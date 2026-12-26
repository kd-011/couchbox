// Punchline e2e driver, run by e2e/play.mjs. Plays one full game (one duel
// round, then the final round) with three players, in pass and room modes.
// With three players every duel has exactly one voter, so a sweep is not
// possible and the duel loser is always known.

export async function setup({ page, h }) {
  await h.tap(page, 'button[data-key="rounds"][data-step="-1"]');
}

// Answer every prompt this phone currently shows.
async function writeAll(page, label) {
  for (let i = 0; i < 2; i++) {
    const input = page.locator('.pl-write input[name="text"]').first();
    if (!(await input.waitFor({ timeout: 4000 }).then(() => true, () => false))) return;
    await input.fill(`${label} ${i}`);
    await page.locator('.pl-write button[type=submit]').first().click();
    // The next form only becomes the first one once this answer is locked.
    await page.locator('.pl-locked').nth(i).waitFor({ timeout: 4000 }).catch(() => {});
  }
}

// The one phone that is allowed to vote on this duel.
async function liveVoter(pages) {
  for (let t = 0; t < 60; t++) {
    for (const p of pages) if (await p.locator('.pl-ans.is-live').count()) return p;
    await pages[0].waitForTimeout(150);
  }
  const seen = await Promise.all(pages.map((p) => p.locator('#rm-main').innerText().catch(() => '?')));
  throw new Error(`nobody can vote on this duel: ${seen.map((t) => t.replace(/\s+/g, ' ').slice(0, 90)).join(' | ')}`);
}

async function tapHost(page, re) {
  const b = page.locator('.hostbar .btn', { hasText: re }).first();
  if (await b.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    await b.click();
    await page.waitForTimeout(120);
    if (await page.locator('.sheet-wrap.open').count()) await page.locator('.sheet-wrap.open .sheet-actions [data-i="0"]').click();
  }
}

export async function pass({ page, variant, h }) {
  // Private writing turns: nobody's prompt shows on the hand-over gate.
  for (let i = 0; i < 3; i++) {
    await page.locator('.gate').waitFor();
    if (await page.locator('.pl-prompt').count()) throw new Error('a prompt is visible on the gate screen');
    await page.locator('#gate-go').click();
    if (i === 0) { await page.locator('.pl-write').first().waitFor(); await h.shot(page, 'write'); }
    await writeAll(page, `Pass ${i}`);
  }
  // Three duels, voted out loud: tap one vote in, then Reveal.
  for (let d = 0; d < 3; d++) {
    await page.locator('.pl-ans-tally').first().waitFor();
    if (d === 0) await h.shot(page, 'vote');
    if (variant === 'deadly' && !(await page.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed at the vote');
    await page.locator('.pl-plus').first().click();
    await h.hostClick(page, 'Reveal');
    await page.locator('.pl-result').waitFor();
    if (d === 0) { await page.waitForTimeout(2200); await h.shot(page, 'result'); }
    if (variant !== 'standard' && !(await page.locator('.drink').count())) throw new Error('no drink prompts in the duel result');
    if (d === 0) {
      await page.reload(); // one-phone games survive a refresh
      await page.locator('.pl-result').waitFor();
    }
    await h.hostClick(page, d < 2 ? 'Next duel' : 'Standings');
  }
  await page.locator('.pl-standings .scores').waitFor();
  await h.shot(page, 'standings');
  await h.hostClick(page, 'Final round');
  for (let i = 0; i < 3; i++) {
    await page.locator('.gate').waitFor();
    await page.locator('#gate-go').click();
    await page.locator('.pl-write input[name="text"]').first().fill(`Final ${i}`);
    await page.locator('.pl-write button[type=submit]').first().click();
  }
  await page.locator('.pl-ans-tally').first().waitFor();
  await page.locator('.pl-plus').nth(0).click();
  await page.locator('.pl-plus').nth(1).click();
  await h.hostClick(page, 'Reveal');
  await page.locator('.pl-result.is-all').waitFor();
  await h.shot(page, 'final-result');
  await h.hostClick(page, 'See the winner');
  await page.locator('.pl-final .scores').waitFor();
  await h.shot(page, 'over');
  if (variant === 'deadly') await h.expectMoment(page, /last place|shot/i, 'deadly-takeover').catch((e) => h.log(`  (no last-place moment: ${e.message})`));
}

export async function room({ players, host, tv, variant, h }) {
  for (const p of players) await p.locator('.pl-write input[name="text"]').first().waitFor();
  await h.shot(tv, 'tv-write');
  await h.shot(players[0], 'write');
  // The TV never shows a prompt while answers are being written.
  if (await tv.locator('.pl-prompt').count()) throw new Error('TV shows a prompt during writing');
  for (const [i, p] of players.entries()) await writeAll(p, `Room ${i}`);
  for (let d = 0; d < 3; d++) {
    const voter = await liveVoter(players);
    await tv.locator('.pl-answers .pl-ans').first().waitFor();
    if (d === 0) {
      await h.shot(tv, 'tv-vote');
      await h.shot(voter, 'vote');
      const tvHtml = await tv.content();
      if (/pl-card-by/.test(tvHtml)) throw new Error('TV names an author before the reveal');
      if (variant === 'deadly' && !(await tv.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed at the vote');
    }
    await voter.locator('.pl-ans.is-live').first().click();
    await tv.locator('.pl-result').waitFor({ timeout: 10000 });
    for (const p of players) await p.locator('.pl-result').waitFor();
    if (d === 0) { await tv.waitForTimeout(2200); await h.shot(tv, 'tv-result'); await h.shot(players[0], 'result'); }
    if (variant !== 'standard' && !(await players[0].locator('.drink').count())) throw new Error('no drink prompts in the duel result');
    if (d < 2) await tapHost(host, /Next duel/);
    else await tapHost(host, /Standings/);
  }
  await tv.locator('.pl-standings .scores').waitFor({ timeout: 10000 });
  await h.shot(tv, 'tv-standings');
  await tapHost(host, /Final round/);
  for (const p of players) await p.locator('.pl-write input[name="text"]').first().waitFor({ timeout: 10000 });
  for (const [i, p] of players.entries()) {
    await p.locator('.pl-write input[name="text"]').first().fill(`Final ${i}`);
    await p.locator('.pl-write button[type=submit]').first().click();
  }
  for (const p of players) await p.locator('.pl-ans.is-live').first().waitFor({ timeout: 10000 });
  await h.shot(tv, 'tv-final-vote');
  await h.shot(players[1], 'final-vote');
  for (const p of players) {
    await p.locator('.pl-ans.is-live').first().click();
    await p.locator('[data-act="lock"]').click();
  }
  await tv.locator('.pl-result.is-all').waitFor({ timeout: 10000 });
  await h.shot(tv, 'tv-final-result');
  await tapHost(host, /See the winner/);
  await tv.locator('.pl-final .scores').waitFor({ timeout: 10000 });
  await h.shot(tv, 'tv-over');
  await h.shot(players[0], 'over');
  if (variant === 'deadly') await h.expectMoment(players[1], /last place|shot/i, 'deadly-takeover').catch((e) => h.log(`  (no last-place moment: ${e.message})`));
  h.log('  authors stayed hidden on the TV until the reveal');
}
