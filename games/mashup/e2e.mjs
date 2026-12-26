// Mashup e2e driver, run by e2e/play.mjs. Plays a whole game of three players
// (three billboards, two duels) in both modes: write, build, duel, result,
// crown, final. The votes decide who wins, so nothing here depends on a side.

async function fillWrite(page, tag) {
  const inputs = page.locator('.mu-write input');
  await inputs.first().waitFor();
  const n = await inputs.count();
  for (let i = 0; i < n; i++) await inputs.nth(i).fill(`${tag} part ${i}`);
  await page.locator('.mu-write button[type=submit]').click();
}

async function buildFirst(page) {
  await page.locator('.mu-build .mu-opt').first().waitFor();
  await page.locator('.mu-build [name="line"]').first().locator('xpath=..').click();
  await page.locator('.mu-build [name="thing"]').first().locator('xpath=..').click();
  await page.locator('.mu-build button[type=submit]').click();
}

async function checkResult({ pages, variant, final }) {
  for (const p of pages) {
    await p.locator('.mu-result').waitFor({ timeout: 8000 });
    if ((await p.locator('.mu-res.win').count()) !== 1) throw new Error('a duel result needs exactly one winner');
    if (!(await p.locator('.mu-credit').count())) throw new Error('no credit for the assembler and writers');
    if (!(await p.locator('.scores').count())) throw new Error('no scores in the result');
  }
  const p = pages[0];
  if (variant !== 'standard' && !(await p.locator('.drink').count())) throw new Error('no drink prompts in the result');
  if (variant === 'deadly' && final && !(await p.locator('.drink-shot').count())) throw new Error('no shot for the loser of the final');
}

export async function pass({ page, variant, h }) {
  // Three private turns to write, three to build, each ending in the form's own submit.
  for (let i = 0; i < 3; i++) {
    await page.locator('#gate-go').click();
    await fillWrite(page, `Pass${i}`);
  }
  for (let i = 0; i < 3; i++) {
    await page.locator('#gate-go').click();
    if (i === 0) await h.shot(page, 'build');
    await buildFirst(page);
  }
  // The shared screen runs the duel: both billboards, tap one, confirm.
  await page.locator('.mu-ring').waitFor();
  if (variant === 'deadly' && !(await page.locator('.deadly-note', { hasText: 'final' }).count())) throw new Error('Deadly rule not telegraphed at the first duel');
  await h.shot(page, 'duel');
  await page.locator('.mu-slab[data-act="pick"]').first().click();
  await h.confirmSheet(page);
  await checkResult({ pages: [page], variant, final: false });
  await h.shot(page, 'result');
  await page.reload(); // one-phone games survive a refresh
  await page.locator('.mu-result').waitFor();
  await h.hostClick(page, 'Next round');
  // Three billboards: the bye plays the winner in the final.
  await page.locator('.mu-ring').waitFor();
  if (variant === 'deadly' && !(await page.locator('.deadly-note', { hasText: 'final' }).count())) throw new Error('Deadly rule not telegraphed at the final');
  await page.locator('.mu-slab[data-act="pick"]').last().click();
  await h.confirmSheet(page);
  if (variant === 'deadly') await h.expectMoment(page, /takes a shot/i, 'deadly-takeover');
  await checkResult({ pages: [page], variant, final: true });
  await h.hostClick(page, 'Crown the champion');
  await page.locator('.mu-board.champ').waitFor();
  await h.shot(page, 'crown');
  await h.hostClick(page, 'Final scores');
  await page.locator('.mt-winner').first().waitFor({ timeout: 8000 });
  await h.shot(page, 'final');
}

export async function room({ players, host, tv, variant, h }) {
  for (const p of players) await p.locator('.mu-write input').first().waitFor();
  await tv.locator('.countdown, .roster').first().waitFor();
  await h.shot(tv, 'tv-write');
  await h.shot(players[0], 'write');
  for (const [i, p] of players.entries()) await fillWrite(p, `Room${i}`);
  // Round two: a hand of other people's parts, and none of them are yours.
  for (const p of players) await p.locator('.mu-build .mu-opt').first().waitFor();
  const own = await players[0].locator('.mu-build .mu-opt').allInnerTexts();
  if (own.some((t) => t.startsWith('Room0 '))) throw new Error('a player was dealt their own part');
  if (await tv.locator('.mu-opt').count()) throw new Error('the TV showed a hand');
  await h.shot(players[0], 'build');
  await h.shot(tv, 'tv-build');
  for (const p of players) await buildFirst(p);
  // Duel one: the two assemblers cannot vote, the third player can.
  await tv.locator('.mu-ring').waitFor();
  await h.shot(tv, 'tv-duel');
  if (await tv.locator('.mu-credit').count()) throw new Error('the TV credited a billboard before its duel closed');
  let voter = null;
  for (const p of players) if (await p.locator('.mu-slab[data-act="vote"]').count()) voter = p;
  if (!voter) throw new Error('nobody could vote');
  await h.shot(voter, 'duel');
  await voter.locator('.mu-slab[data-act="vote"]').first().click();
  for (const p of [...players, tv]) await p.locator('.mu-result').waitFor({ timeout: 8000 });
  await checkResult({ pages: [players[0], tv], variant, final: false });
  await h.shot(players[0], 'result');
  await tv.waitForTimeout(1600);
  await h.shot(tv, 'tv-result');
  await h.hostClick(host, 'Next round');
  // The final: the bye billboard against the winner.
  await tv.locator('.mu-ring').waitFor();
  if (variant === 'deadly') {
    for (const p of [players[1], tv]) if (!(await p.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed at the final');
  }
  voter = null;
  for (const p of players) if (await p.locator('.mu-slab[data-act="vote"]').count()) voter = p;
  if (!voter) throw new Error('nobody could vote the final');
  await voter.locator('.mu-slab[data-act="vote"]').last().click();
  for (const p of [...players, tv]) await p.locator('.mu-result').waitFor({ timeout: 8000 });
  if (variant === 'deadly') await h.expectMoment(players[0], /takes a shot/i, 'deadly-takeover');
  await checkResult({ pages: [players[0], tv], variant, final: true });
  await h.hostClick(host, 'Crown the champion');
  for (const p of [...players, tv]) await p.locator('.mu-board.champ').waitFor();
  await h.shot(players[0], 'crown');
  await tv.waitForTimeout(600);
  await h.shot(tv, 'tv-crown');
  await h.hostClick(host, 'Final scores');
  for (const p of [...players, tv]) await p.locator('.mt-winner').first().waitFor({ timeout: 8000 });
  await h.shot(players[0], 'final');
  await tv.waitForTimeout(4500);
  await h.shot(tv, 'tv-final');
}
