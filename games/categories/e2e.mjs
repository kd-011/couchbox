// Categories e2e driver, run by e2e/play.mjs. Plays three letters of four
// categories in both modes: roll, answer, judge (a match, a thrown out answer,
// an alliteration), score, standings, final. Players 0 and 1 always match,
// player 2 always writes a unique alliteration.

export async function setup({ page, h }) {
  for (let i = 0; i < 2; i++) await h.tap(page, 'button[data-key="rounds"][data-step="-1"]');
  for (let i = 0; i < 2; i++) await h.tap(page, 'button[data-key="categories"][data-step="-1"]');
}

const ROUNDS = 3;
const CATS = 4;

async function letterOf(page) {
  await page.locator('.ct-write').waitFor({ timeout: 10000 });
  return (await page.locator('.ct-bar .ct-letter').innerText()).trim();
}

async function fillWrite(page, who) {
  const L = await letterOf(page);
  const text = who === 2 ? `${L}ig ${L}ird` : `${L}ear`;
  const inputs = page.locator('.ct-write input');
  const n = await inputs.count();
  if (n !== CATS) throw new Error(`expected ${CATS} fields, got ${n}`);
  for (let i = 0; i < n; i++) await inputs.nth(i).fill(text);
  await page.locator('.ct-write button[type=submit]').click();
}

async function checkScored({ pages, variant, struck }) {
  for (const p of pages) {
    await p.locator('.ct-scored').waitFor({ timeout: 8000 });
    if (!(await p.locator('.ct-ans.unique').count())) throw new Error('no unique answer scored');
    if (!(await p.locator('.ct-ans.unique .ct-tag', { hasText: 'Alliteration' }).count())) throw new Error('the alliteration bonus is missing');
    if (struck && (await p.locator('.ct-ans.struck').count()) !== 1) throw new Error('the thrown out answer is not struck');
  }
  if (variant !== 'standard' && !(await pages[0].locator('.drink').count())) throw new Error('no drink prompts in the result');
}

async function deadlyCheck(pages) {
  for (const p of pages) if (!(await p.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed');
}

export async function pass({ page, variant, h }) {
  for (let r = 0; r < ROUNDS; r++) {
    await page.locator('.ct-roll').waitFor();
    if (r === 0) await h.shot(page, 'roll');
    if (variant === 'deadly') await deadlyCheck([page]);
    await h.hostClick(page, 'Start answering');
    for (let i = 0; i < 3; i++) {
      await page.locator('#gate-go').click();
      if (r === 0 && i === 0) await h.shot(page, 'write');
      await fillWrite(page, i);
    }
    await page.locator('.ct-judge').waitFor();
    for (let c = 0; c < CATS; c++) {
      await page.locator('.ct-judge').waitFor();
      if (!(await page.locator('.ct-link').count())) throw new Error('matching answers are not linked');
      const first = r === 0 && c === 0;
      if (first) {
        await h.shot(page, 'judge');
        await page.locator('button.ct-ans').first().click();
        await page.locator('button.ct-ans.out').waitFor();
        await page.reload(); // one-phone games survive a refresh
        await page.locator('button.ct-ans.out').waitFor();
      }
      await h.hostClick(page, 'Score it');
      await checkScored({ pages: [page], variant, struck: first });
      if (first) await h.shot(page, 'scored');
      await h.hostClick(page, c + 1 < CATS ? 'Next category' : 'Round scores');
    }
    await page.locator('.scores').waitFor();
    if (r === 0) await h.shot(page, 'standings');
    const last = r === ROUNDS - 1;
    if (last && variant === 'deadly') await deadlyCheck([page]);
    await h.hostClick(page, last ? 'Final scores' : 'Next letter');
  }
  if (variant === 'deadly') await h.expectMoment(page, /takes a shot/i, 'deadly-takeover');
  await page.locator('.mt-winner').first().waitFor({ timeout: 8000 });
  await h.shot(page, 'final');
}

export async function room({ players, host, tv, variant, h }) {
  for (let r = 0; r < ROUNDS; r++) {
    await tv.locator('.ct-roll').waitFor({ timeout: 10000 });
    if (r === 0) { await tv.waitForTimeout(1800); await h.shot(tv, 'tv-roll'); await h.shot(players[0], 'roll'); }
    for (const p of players) await p.locator('.ct-write').waitFor({ timeout: 10000 });
    if (await tv.locator('.ct-write').count()) throw new Error('the TV showed the answer form');
    if (r === 0) { await h.shot(tv, 'tv-write'); await h.shot(players[0], 'write'); }
    for (const [i, p] of players.entries()) await fillWrite(p, i);
    await tv.locator('.ct-judge').waitFor({ timeout: 8000 });
    for (let c = 0; c < CATS; c++) {
      for (const p of [...players, tv]) await p.locator('.ct-board').waitFor({ timeout: 8000 });
      const first = r === 0 && c === 0;
      if (first) {
        await tv.waitForTimeout(700);
        await h.shot(tv, 'tv-judge');
        // Players 1 and 2 both throw out player 0's answer: two of its two voters.
        for (const p of [players[1], players[2]]) {
          const cards = p.locator('button.ct-ans');
          if ((await cards.count()) !== 2) throw new Error('a player should be able to vote on the two answers that are not theirs');
          await cards.first().click();
          await p.locator('button.ct-ans.out').waitFor();
        }
        await h.shot(players[1], 'judge');
        if (await tv.locator('.ct-ans.out').count()) throw new Error('the TV showed a private vote');
        for (const p of players) await p.locator('[data-act="ready"]').click();
      } else {
        await h.hostClick(host, 'Score it');
      }
      for (const p of [...players, tv]) await p.locator('.ct-scored').waitFor({ timeout: 8000 });
      await checkScored({ pages: [players[0], tv], variant, struck: first });
      if (first) { await tv.waitForTimeout(900); await h.shot(tv, 'tv-scored'); await h.shot(players[0], 'scored'); }
      await h.hostClick(host, c + 1 < CATS ? 'Next category' : 'Round scores');
    }
    for (const p of [...players, tv]) await p.locator('.scores').waitFor({ timeout: 8000 });
    if (r === 0) { await tv.waitForTimeout(900); await h.shot(tv, 'tv-standings'); }
    const last = r === ROUNDS - 1;
    if (last && variant === 'deadly') await deadlyCheck([players[1], tv]);
    await h.hostClick(host, last ? 'Final scores' : 'Next letter');
  }
  if (variant === 'deadly') await h.expectMoment(players[0], /takes a shot/i, 'deadly-takeover');
  for (const p of [...players, tv]) await p.locator('.mt-winner').first().waitFor({ timeout: 8000 });
  await h.shot(players[0], 'final');
  await tv.waitForTimeout(4500);
  await h.shot(tv, 'tv-final');
}
