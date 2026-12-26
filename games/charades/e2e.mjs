// Charades e2e driver, run by e2e/play.mjs. Plays a full rotation of three
// turns. Marks words with the big tap zones (the fallback every phone has);
// the first Standard turn on one phone also nods the phone with synthetic
// deviceorientation events, so the tilt wiring is proven end to end.

// Shortest turns, so the round finishes quickly.
export async function setup({ page, h }) {
  for (let i = 0; i < 2; i++) await h.tap(page, 'button[data-key="seconds"][data-step="-1"]');
}

// Deadly: the first guesser passes everything (a shot for nothing right).
// Turn two gets one right (sips, never a shot); turn three gets three.
const planFor = (variant, turn) => (turn === 0 ? (variant === 'deadly' ? ['skip', 'skip'] : ['got', 'skip', 'got']) : turn === 1 ? ['got'] : ['got', 'got', 'got']);

// Hold the phone steady upright (elevation 0) for a while: the hold-still.
const hold = (page, ms) => page.evaluate(async (ms) => {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: 90, gamma: 0 }));
    await new Promise((r) => setTimeout(r, 60));
  }
}, ms);
// Nod the screen to the floor (-50) or up to the ceiling (+50), then come back.
const nod = (page, dir) => page.evaluate(async (dir) => {
  const beta = dir === 'down' ? 140 : 40;
  for (let i = 0; i < 4; i++) {
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta, gamma: 0 }));
    await new Promise((r) => setTimeout(r, 30));
  }
  await new Promise((r) => setTimeout(r, 1100));
  for (let i = 0; i < 4; i++) {
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: 90, gamma: 0 }));
    await new Promise((r) => setTimeout(r, 30));
  }
}, dir);

const word = async (page) => (await page.locator('.cha-word').textContent()).trim();
async function mark(page, k) {
  const before = await word(page);
  await page.locator(`.cha-stage [data-act="${k}"]`).click();
  await page.waitForFunction((b) => (document.querySelector('.cha-word')?.textContent || '').trim() !== b, before);
  return before;
}

export async function pass({ page, variant, h }) {
  const deadly = variant === 'deadly';
  const wordsSeen = [];
  for (let turn = 0; turn < 3; turn++) {
    await page.locator('.cha-start').waitFor();
    if (turn === 0) await h.shot(page, 'ready');
    if (deadly && turn === 0 && !(await page.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed before the turn');
    await page.locator('.cha-start').click();
    const tilting = !deadly && turn === 0 && variant === 'standard';
    // The three-second get-ready: nothing to mark yet, and no word on screen.
    await page.locator('.cha-stage[data-cha="getReady"]').waitFor();
    if (await page.locator('.cha-word').count()) throw new Error('a word showed during the get-ready');
    if (turn === 0) await h.shot(page, 'get-ready');
    if (tilting) await hold(page, 2800);
    await page.locator('.cha-stage[data-cha="play"]').waitFor({ timeout: 6000 });
    if (turn === 0) await h.shot(page, 'forehead');
    const box = await page.locator('.cha-word').boundingBox();
    if (!box || box.height < 120) throw new Error('the word is not large');
    if (tilting) {
      // One nod to the floor is one right answer, and a look up is one pass.
      const w1 = await word(page);
      await nod(page, 'down');
      if ((await word(page)) === w1) throw new Error('a nod to the floor did not mark the word');
      if ((await page.locator('.cha-got-n b').textContent()).trim() !== '1') throw new Error('the nod did not score');
      await page.waitForTimeout(300);
      const w2 = await word(page);
      await nod(page, 'up');
      if ((await word(page)) === w2) throw new Error('a look at the ceiling did not pass the word');
      if ((await page.locator('.cha-got-n b').textContent()).trim() !== '1') throw new Error('a pass must not score');
      wordsSeen.push(w1, w2);
    } else {
      for (const k of planFor(variant, turn)) wordsSeen.push(await mark(page, k));
    }
    await page.locator('.cha-end').click();
    await h.confirmSheet(page);
    if (deadly && turn === 0) await h.expectMoment(page, /Nothing Right/i, 'deadly-takeover');
    await page.locator('.cha-recap').waitFor();
    if (turn === 0) await h.shot(page, 'recap');
    const recap = await page.locator('.cha-words').innerText();
    if (!wordsSeen.some((w) => recap.includes(w))) throw new Error('the recap does not list the round\'s words');
    if (variant !== 'standard' && turn === 1 && !(await page.locator('.cha-recap .drink').count())) throw new Error('no sips for a turn with one right');
    if (deadly && turn === 0 && !(await page.locator('.cha-recap .drink-shot').count())) throw new Error('no shot for nothing right');
    if (!(await page.locator('.cha-recap .scores').count())) throw new Error('no scores in the recap');
    await h.hostClick(page, turn === 2 ? 'See the results' : 'Next player');
  }
  if (deadly) await h.expectMoment(page, /Last Place/i, 'deadly-last-place');
  await page.locator('.cha-final').waitFor();
  await h.shot(page, 'final');
  if (variant !== 'standard' && !(await page.locator('.cha-final .drink').count())) throw new Error('no final drinks');
  if (deadly && !(await page.locator('.cha-final .drink-shot').count())) throw new Error('no last-place shot at the end');
  if (!(await page.locator('.cha-final .scores').count())) throw new Error('no final scores');
}

export async function room({ players, host, tv, variant, h }) {
  const deadly = variant === 'deadly';
  for (let turn = 0; turn < 3; turn++) {
    let guesser = null;
    for (const p of players) {
      await p.locator('.cha-ready, .cha-recap').first().waitFor();
      if (await p.locator('.cha-start').count()) guesser = p;
    }
    if (!guesser) throw new Error('no guesser start button');
    for (const p of players) if (p !== guesser && (await p.locator('.cha-start').count())) throw new Error('a helper has a start button');
    if (turn === 0) await h.shot(guesser, 'guesser-ready');
    if (turn === 0) await h.shot(tv, 'tv-ready');
    await guesser.locator('.cha-start').click();
    const helpers = players.filter((p) => p !== guesser);
    await guesser.locator('.cha-stage[data-cha="getReady"]').waitFor();
    await helpers[0].locator('.mt-countin').waitFor();
    await guesser.locator('.cha-stage[data-cha="play"]').waitFor({ timeout: 6000 });
    await helpers[0].locator('.cd-ring').waitFor();
    await tv.locator('.cd-ring').waitFor();
    if (deadly && turn === 0) {
      for (const p of [helpers[0], tv]) if (!(await p.locator('.deadly-note').count())) throw new Error('Deadly rule not telegraphed during the turn');
    }
    const got = [];
    for (const k of planFor(variant, turn)) {
      const w = await word(guesser);
      for (const p of [...helpers, tv]) {
        if (await p.locator('.cha-word').count()) throw new Error('a helper or the TV has the word element');
        if ((await p.content()).includes(`>${w}<`)) throw new Error('a helper or the TV shows the live word');
      }
      await mark(guesser, k);
      if (k === 'got') got.push(w);
    }
    if (turn === 0) {
      await h.shot(guesser, 'forehead');
      await h.shot(helpers[0], 'helper');
      await h.shot(tv, 'tv-play');
    }
    if (guesser === host) {
      // The host's own phone is on their forehead and has no bar: the clock ends it.
      await guesser.locator('.cha-recap').waitFor({ timeout: 45_000 });
    } else {
      await h.hostClick(host, 'End turn');
    }
    if (deadly && turn === 0) {
      await tv.locator('.moment.revealed').waitFor({ timeout: 8000 });
      await h.shot(tv, 'tv-deadly-takeover');
      await h.expectMoment(guesser, /Nothing Right/i, 'deadly-takeover');
    }
    for (const p of [...players, tv]) await p.locator('.cha-recap').waitFor();
    if (turn === 0) {
      await tv.locator('.moment').waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
      await h.shot(host, 'recap');
      await h.shot(tv, 'tv-recap');
    }
    const tvWords = await tv.locator('.cha-words').innerText();
    for (const w of got) if (!tvWords.includes(w)) throw new Error('the TV recap does not list the right words');
    if (variant !== 'standard' && turn === 1 && !(await host.locator('.cha-recap .drink').count())) throw new Error('no sips for a turn with one right');
    await h.hostClick(host, turn === 2 ? 'See the results' : 'Next player');
  }
  for (const p of players) await p.locator('.cha-final').waitFor();
  await tv.locator('.cha-final').waitFor();
  if (deadly) {
    await tv.locator('.moment.revealed').waitFor({ timeout: 8000 });
    await h.expectMoment(players[1], /Last Place/i, 'deadly-last-place');
  }
  await h.shot(players[1], 'final');
  await tv.locator('.moment').waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
  await h.shot(tv, 'tv-final');
  if (variant !== 'standard' && !(await players[1].locator('.cha-final .drink').count())) throw new Error('no final drinks');
  h.log('  no helper and no TV ever saw a live word');
}
