// Who Said It e2e driver, run by e2e/play.mjs. Plays three rounds in pass and
// room modes on the default Mixed setting: a guess round everyone finds
// (an open book: a shot in Deadly), a guess round nobody finds (the author
// fools the room), then a vote round up to its tally.

const NAMES = ['Ana', 'Ben', 'Cy'];

async function tapGate(page) {
  await page.locator('.gate').waitFor();
  await page.locator('#gate-go').click();
}

async function expectScoresAndDrinks(page, variant) {
  if (!(await page.locator('.scores').count())) throw new Error('no scores in the result');
  if (variant !== 'standard' && !(await page.locator('.drink').count())) throw new Error('no drink prompts in the result');
}

/* One phone */

async function passWrite(page, round, h) {
  for (let i = 0; i < 3; i++) {
    await tapGate(page);
    const input = page.locator('.ws-write input');
    await input.waitFor();
    if (round === 1 && i === 0) await h.shot(page, 'write');
    await input.fill(`Pass r${round} ${i}`);
    await page.locator('.ws-write button[type=submit]').click();
  }
}

// Each player makes all their guesses in one private turn: right = pick the
// writer named in the answer's text, wrong = pick the third player.
async function passGuess(page, round, right, h) {
  for (let turn = 0; turn < 3; turn++) {
    await tapGate(page);
    for (let k = 0; k < 2; k++) {
      await page.locator('.ws-picks .pick').first().waitFor();
      const text = (await page.locator('.ws-card').first().innerText()).trim();
      const writer = Number(text.split(' ').pop());
      if (turn === 0 && k === 0 && round === 1) await h.shot(page, 'guess');
      const labels = await page.locator('.ws-picks .pick').allInnerTexts();
      const author = NAMES[writer];
      const wrong = NAMES.find((n) => n !== author && labels.some((l) => l.includes(n)));
      await page.locator('.ws-picks .pick', { hasText: right ? author : wrong }).first().click();
      await page.waitForTimeout(150);
    }
  }
}

export async function pass({ page, variant, h }) {
  await passWrite(page, 1, h);
  await passGuess(page, 1, true, h);
  if (variant === 'deadly') await h.expectMoment(page, /Open Book/i, 'deadly-takeover');
  await page.locator('.ws-result').waitFor();
  await h.shot(page, 'reveal');
  if (!(await page.locator('.ws-verdict.is-open').count())) throw new Error('an open book was not called');
  if (variant === 'deadly' && !(await page.locator('.drink-shot').count())) throw new Error('no shot in the Deadly result');
  await expectScoresAndDrinks(page, variant);
  await page.reload(); // one-phone games survive a refresh
  await page.locator('.ws-result').waitFor();
  await h.hostClick(page, 'Next answer');
  await page.locator('.ws-result').waitFor();
  await h.hostClick(page, 'Next answer');
  await page.locator('.ws-result').waitFor();
  await h.hostClick(page, 'Next round');

  // Round 2: nobody finds anyone.
  await passWrite(page, 2, h);
  await passGuess(page, 2, false, h);
  await page.locator('.ws-result').waitFor();
  if (!(await page.locator('.ws-verdict', { hasText: 'Total mystery' }).count())) throw new Error('a total mystery was not called');
  for (let i = 0; i < 2; i++) { await h.hostClick(page, 'Next answer'); await page.locator('.ws-result').waitFor(); }
  await h.hostClick(page, 'Next round');

  // Round 3: a vote round.
  await passWrite(page, 3, h);
  for (let i = 0; i < 3; i++) {
    await tapGate(page);
    await page.locator('.ws-vote-grid .pick[data-act="vote"]').first().waitFor();
    if (i === 0) await h.shot(page, 'vote');
    await page.locator('.ws-vote-grid .pick[data-act="vote"]').first().click();
  }
  await page.locator('.ws-rank').waitFor();
  await h.shot(page, 'tally');
  await expectScoresAndDrinks(page, variant);
  await h.hostClick(page, 'Next round');
  await page.locator('.gate').waitFor();
}

/* Own phones and the TV */

async function roomWrite(players, tv, round, h) {
  for (const p of players) await p.locator('.ws-write input').waitFor();
  if (round === 1) { await h.shot(tv, 'tv-write'); await h.shot(players[0], 'write'); }
  const tvHtml = await tv.content();
  if (/Room r\d \d/.test(tvHtml)) throw new Error('an answer shows on the TV while writing');
  for (const [i, p] of players.entries()) {
    await p.locator('.ws-write input').fill(`Room r${round} ${i}`);
    await p.locator('.ws-write button[type=submit]').click();
    // The last answer opens the next phase straight away.
    await Promise.race([p.locator('.ws-locked').waitFor(), p.locator('.ws-picks, .ws-yours, .ws-vote-grid').first().waitFor()]);
  }
}

async function roomGuessRound(players, host, tv, variant, round, right, h) {
  for (let i = 0; i < 3; i++) {
    await tv.locator('.ws-card.is-tv').waitFor();
    for (const p of players) await p.locator('.ws-picks, .ws-yours').first().waitFor();
    if (round === 1 && i === 0) { await h.shot(tv, 'tv-guess'); await h.shot(players[0], 'guess'); }
    const text = (await tv.locator('.ws-card.is-tv').innerText()).trim();
    const author = Number(text.split(' ').pop());
    for (const [k, p] of players.entries()) {
      const mine = (await p.locator('.ws-yours').count()) > 0;
      if (mine !== (k === author)) throw new Error(`${NAMES[k]} is ${mine ? '' : 'not '}told the answer is theirs`);
    }
    // The TV never names the author, and only the current answer is up.
    const tvHtml = await tv.content();
    if (/authorId/.test(tvHtml)) throw new Error('TV exposes the author while guessing');
    for (const j of [0, 1, 2]) if (j !== author && tvHtml.includes(`Room r${round} ${j}`)) throw new Error('TV shows an answer that is not up yet');
    for (const [k, p] of players.entries()) {
      if (k === author) continue;
      const wrong = NAMES.find((n, j) => j !== k && j !== author);
      await p.locator('.ws-picks .pick', { hasText: right ? NAMES[author] : wrong }).first().click();
    }
    if (variant === 'deadly' && right && i === 0) await h.expectMoment(tv, /Open Book/i, 'tv-deadly-takeover');
    for (const p of [...players, tv]) await p.locator('.ws-result').waitFor();
    // The reveal slab lifts after about a second and a half: shoot what is under it.
    await players[0].waitForTimeout(1400);
    await h.shot(players[0], `reveal-${round}-${i}`);
    if (i === 0) await h.shot(tv, `tv-reveal-${round}`);
    if (right && !(await players[0].locator('.ws-verdict.is-open').count())) throw new Error('an open book was not called');
    if (!right && !(await players[0].locator('.ws-verdict', { hasText: 'Total mystery' }).count())) throw new Error('a total mystery was not called');
    if (variant !== 'standard' && !(await players[0].locator('.drink').count())) throw new Error('no drink prompts in the reveal');
    await h.hostClick(host, i < 2 ? 'Next answer' : 'Next round');
  }
}

export async function room({ players, host, tv, variant, h }) {
  await roomWrite(players, tv, 1, h);
  if (variant === 'deadly') {
    // The author's own screen ("That one is yours") carries no note, so any other phone will do.
    const note = (p) => p.locator('.deadly-note', { hasText: 'open book' }).first().waitFor();
    await Promise.all([note(tv), Promise.any(players.map(note))]).catch(() => { throw new Error('Deadly rule not telegraphed at the guess'); });
  }
  await roomGuessRound(players, host, tv, variant, 1, true, h);
  await roomWrite(players, tv, 2, h);
  await roomGuessRound(players, host, tv, variant, 2, false, h);
  await roomWrite(players, tv, 3, h);
  for (const p of players) await p.locator('.ws-vote-grid .pick').first().waitFor();
  await tv.locator('.ws-tv-options li').first().waitFor();
  await h.shot(tv, 'tv-vote');
  await h.shot(players[0], 'vote');
  // Each player votes for someone else's answer; their own is not a button.
  for (const p of players) {
    if ((await p.locator('.ws-own').count()) !== 1) throw new Error('your own answer is not marked');
    await p.locator('.ws-vote-grid button.pick').first().click();
  }
  for (const p of [...players, tv]) await p.locator('.ws-rank').waitFor();
  await players[0].waitForTimeout(1400);
  await h.shot(players[0], 'tally');
  await h.shot(tv, 'tv-tally');
  if (!(await players[0].locator('.ws-rank .top').count())) throw new Error('no best answer marked');
  await expectScoresAndDrinks(players[0], variant);
}
