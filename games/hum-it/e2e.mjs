// Hum It e2e driver, run by e2e/play.mjs. Plays every turn of a game.
//   one phone: four players, so the teams screen and the team buttons
//   a room:    three phones and a TV, so free for all (the hummer taps who called it)
// Shortest turns (15s, one lap) so it finishes quickly. The plan per turn:
//   turn 1: got, skip, got, then the steal goes to the other side
//   turn 2: skip only, so nothing got across (the blank-turn rule) and nobody steals
//   after:  one song got, nobody steals
export async function setup({ page, mode, h }) {
  for (let i = 0; i < 3; i++) await h.tap(page, 'button[data-key="seconds"][data-step="-1"]');
  await h.tap(page, 'button[data-key="turns"][data-step="-1"]');
  if (mode === 'pass') {
    await h.tap(page, '#add');
    await page.locator('#names input').nth(3).fill('Dee');
  }
}

const song = '.hm-word';
const title = '.hm-title';

async function mark(page, selector) {
  const before = (await page.locator(title).textContent()).trim();
  await page.locator(selector).first().click();
  await page.waitForFunction((b) => (document.querySelector('.hm-title') || {}).textContent?.trim() !== b, before);
  return before;
}

// The hummer's tap for this plan: a team phone has Got it, a free-for-all one has a caller per player.
async function got(page) {
  return mark(page, (await page.locator('.hm-got').count()) ? '.hm-got' : '.hm-caller');
}
const skip = (page) => mark(page, '.hm-skip');

async function playPlan(page, turn) {
  const titles = [];
  if (turn === 0) { titles.push(await got(page), await skip(page), await got(page)); }
  else if (turn === 1) titles.push(await skip(page));
  else titles.push(await got(page));
  return titles;
}

function checkRecap(text, titles, turn) {
  for (const t of titles) if (!text.includes(t)) throw new Error(`turn ${turn + 1}: the recap is missing "${t}"`);
}

async function checkFinal(page, variant, h, where) {
  await page.locator('.hm-final').waitFor();
  if (!(await page.locator('.hm-final .scores').count())) throw new Error(`${where}: no final scores`);
  const pts = (await page.locator('.hm-final .scores .pts').allInnerTexts()).map(Number);
  if (variant !== 'standard' && Math.min(...pts) < Math.max(...pts)) {
    if (!(await page.locator('.hm-final .drink').count())) throw new Error(`${where}: last place pours nothing`);
    if (variant === 'deadly' && !(await page.locator('.hm-final .drink-shot').count())) throw new Error(`${where}: no last-place shot`);
  }
}

export async function pass({ page, variant, h }) {
  const deadly = variant === 'deadly';
  await page.locator('.hm-teams').waitFor();
  if ((await page.locator('.hm-teamcard').count()) !== 2) throw new Error('want two teams');
  await h.shot(page, 'teams');
  await h.hostClick(page, 'Shuffle teams');
  await h.hostClick(page, 'Start the game');
  for (let turn = 0; turn < 4; turn++) {
    await page.locator('.gate').waitFor();
    if (turn === 0) await h.shot(page, 'gate');
    if (await page.locator(song).count()) throw new Error('a song is on the hand-over screen');
    await page.locator('#gate-go').click();
    await page.locator('[data-act="start"]').waitFor();
    if (await page.locator(song).count()) throw new Error('the song shows before the turn starts');
    if (deadly && turn === 0 && !(await page.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed before the turn');
    if (turn === 0) await h.shot(page, 'ready');
    await page.locator('[data-act="start"]').click();
    await page.locator(song).waitFor({ timeout: 8000 });
    if (turn === 0) await h.shot(page, 'hum');
    const titles = await playPlan(page, turn);
    // The runner puts the hand-over gate back up when the clock runs out.
    await page.locator('.gate').waitFor({ timeout: 40_000 });
    if (await page.locator(song).count()) throw new Error('the song is on the time-up hand-over screen');
    await page.locator('#gate-go').click();
    await page.locator('.hm-thieves').waitFor();
    const last = (await page.locator(title).textContent()).trim();
    if (turn === 0) await h.shot(page, 'steal');
    if (turn === 0) { await page.locator('.hm-thief').first().click(); titles.push(last); } else { await page.locator('.hm-nobody').click(); titles.push(last); }
    if (deadly && turn === 1) await h.expectMoment(page, /Hummed For Nothing/i, 'deadly-takeover');
    await page.locator('.hm-recap').waitFor();
    checkRecap(await page.locator('.hm-songs').innerText(), titles, turn);
    if (turn === 0) { await page.waitForTimeout(2200); await h.shot(page, 'recap'); }
    if (!(await page.locator('.hm-recap .scores').count())) throw new Error('no scores in the recap');
    if (variant !== 'standard' && turn === 1 && !(await page.locator('.hm-recap .drink').count())) throw new Error('a blank turn pours nothing');
    if (deadly && turn === 1 && !(await page.locator('.hm-recap .drink-shot').count())) throw new Error('no shot for a blank turn');
    await h.hostClick(page, turn === 3 ? 'See the results' : 'Next player');
  }
  if (deadly) await h.expectMoment(page, /Last Place|takes shots/i, 'deadly-last-place');
  await checkFinal(page, variant, h, 'pass');
  await h.shot(page, 'final');
}

export async function room({ players, host, tv, variant, h }) {
  const deadly = variant === 'deadly';
  for (let turn = 0; turn < 3; turn++) {
    let hummer = null;
    for (const p of players) {
      await p.locator('.hm-stage, .hm-recap').first().waitFor();
      if (await p.locator('[data-act="start"]').count()) hummer = p;
    }
    if (!hummer) throw new Error(`turn ${turn + 1}: no hummer has a Start button`);
    const rest = players.filter((p) => p !== hummer);
    if (turn === 0) {
      await h.shot(hummer, 'hummer-ready');
      await h.shot(tv, 'tv-ready');
      if (deadly && !(await tv.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed on the TV');
    }
    await hummer.locator('[data-act="start"]').click();
    for (const p of [...rest, tv]) await p.locator('.mt-countin').waitFor();
    if (turn === 0) await h.shot(tv, 'tv-count');
    await hummer.locator(song).waitFor({ timeout: 8000 });
    for (const p of [...rest, tv]) await p.locator(song).waitFor({ state: 'detached' });

    const titles = await playPlan(hummer, turn);
    for (const p of [...rest, tv]) {
      const html = await p.content();
      if (await p.locator(song).count()) throw new Error('the song plate reached a screen that is not the hummer\'s');
      // Skipped titles stay hidden until the recap; the live one is always hidden.
      const live = (await hummer.locator(title).textContent()).trim();
      if (html.includes(`>${live}<`)) throw new Error('the live song reached a screen that is not the hummer\'s');
      if (turn === 0 && html.includes(`>${titles[1]}<`)) throw new Error('a skipped song showed before the recap');
    }
    if (turn === 0) {
      await tv.locator('.hm-gotlist li').first().waitFor();
      if ((await tv.locator('.hm-gotlist li').count()) !== 2) throw new Error('the TV should list the two songs that were got');
      await h.shot(hummer, 'hum');
      await h.shot(rest[0], 'guesser');
      await h.shot(tv, 'tv-play');
    }

    await hummer.locator('.hm-thieves').waitFor({ timeout: 40_000 });
    const last = (await hummer.locator(title).textContent()).trim();
    for (const p of [...rest, tv]) await p.locator('.hm-steal-stage').waitFor();
    if (turn === 0) { await h.shot(tv, 'tv-steal'); await h.shot(hummer, 'steal'); }
    if (turn === 0) await hummer.locator('.hm-thief').first().click();
    else await hummer.locator('.hm-nobody').click();
    titles.push(last);
    if (deadly && turn === 1) {
      await tv.locator('.moment.revealed').waitFor({ timeout: 8000 });
      await h.shot(tv, 'tv-deadly-takeover');
      await h.expectMoment(hummer, /Hummed For Nothing/i, 'deadly-takeover');
    }
    for (const p of [...players, tv]) await p.locator('.hm-recap').waitFor();
    checkRecap(await tv.locator('.hm-songs').innerText(), titles, turn);
    if (turn === 0) {
      await tv.locator('.moment').waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {});
      await tv.waitForTimeout(2200);
      await h.shot(tv, 'tv-recap');
      await h.shot(hummer, 'recap');
    }
    if (variant !== 'standard' && turn === 1 && !(await host.locator('.hm-recap .drink').count())) throw new Error('a blank turn pours nothing');
    if (deadly && turn === 1 && !(await host.locator('.hm-recap .drink-shot').count())) throw new Error('no shot for a blank turn');
    await h.hostClick(host, turn === 2 ? 'See the results' : 'Next player');
  }
  for (const p of players) await p.locator('.hm-final').waitFor();
  await tv.locator('.hm-final').waitFor();
  if (deadly) await h.expectMoment(players[1], /Last Place/i, 'deadly-last-place');
  await tv.locator('.moment').waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {});
  await checkFinal(players[1], variant, h, 'room');
  await h.shot(players[1], 'final');
  await tv.waitForTimeout(2500);
  await h.shot(tv, 'tv-final');
  h.log('  nobody but the hummer ever saw a live song');
}
