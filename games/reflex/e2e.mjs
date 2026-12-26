// Reflex e2e driver, run by e2e/play.mjs. Duel types are random, so the driver
// reads the pad's class and plays whichever duel it is: tap on green, find the
// odd letter, tap as the count lands, hold to the target. One duel goes wrong on
// purpose (an early tap, when the duel has a wait) to check the foul path.
const GO = '.rf-pad[class*="go-"]';

export async function setup({ page, mode, h }) {
  // One mouse cannot hold two pads, so on one phone the hold duel is left out.
  if (mode === 'pass') await h.tap(page, '.chip[data-key="types"][data-val="hold"]');
}

// Read what each pad is showing, then fire every reaction together: the first
// good time closes the window after a short grace, so reactions must land close.
async function play(page, pads, { delay = 250, hold = true } = {}) {
  const acts = [];
  for (const [i, pad] of pads.entries()) {
    const cls = (await pad.getAttribute('class')) || '';
    if (cls.includes('go-odd')) {
      const texts = await pad.locator('.rf-cell').allInnerTexts();
      const odd = texts.findIndex((t) => texts.filter((x) => x === t).length === 1);
      if (odd < 0) throw new Error(`no odd cell in ${texts.join('')}`);
      acts.push(() => pad.locator('.rf-cell').nth(odd).click());
    } else if (cls.includes('go-count')) {
      const n = (await pad.locator('.rf-rule').innerText()).match(/\d+/)[0];
      acts.push(async () => {
        // The number is on screen for 400ms: wait for "at least n", not for n itself.
        await page.waitForFunction((target) => [...document.querySelectorAll('.rf-count')].some((c) => Number(c.textContent) >= target), Number(n), { timeout: 8000 });
        await pad.click();
      });
    } else if (cls.includes('go-hold')) {
      if (!hold && i > 0) continue;
      const secs = Number((await pad.locator('.rf-rule').innerText()).match(/[\d.]+/)[0]);
      acts.push(async () => {
        const box = await pad.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(secs * 1000);
        await page.mouse.up();
      });
    } else {
      acts.push(() => pad.click());
    }
  }
  await page.waitForTimeout(delay);
  await Promise.all(acts.map((f) => f()));
}

async function checkResult(page, variant, h, label, { foul = false } = {}) {
  await page.locator('.rf-result').first().waitFor({ timeout: 30_000 });
  const times = await page.locator('.rf-time').allInnerTexts();
  if (times.length < 2) throw new Error(`${label}: wanted two readouts, got ${times.length}`);
  if (foul && !times.some((t) => /foul/i.test(t))) throw new Error(`${label}: no foul on the result (${times})`);
  if (!foul && times.every((t) => /foul|no tap/i.test(t))) throw new Error(`${label}: nobody has a time (${times})`);
  if (!(await page.locator('.scores').count())) throw new Error(`${label}: no scores`);
  const drinks = await page.locator('.drink').count();
  if (variant === 'standard' && drinks) throw new Error(`${label}: drinks in Standard`);
  if (variant !== 'standard' && !drinks) throw new Error(`${label}: no drink prompt in ${variant}`);
  h.log(`  ${label}: ${times.join(' | ')}`);
}

async function firstSignal(page) {
  await page.locator(`.rf-pad.wait, ${GO}`).first().waitFor({ timeout: 20_000 });
  return (await page.locator('.rf-pad.wait').count()) > 0 ? 'wait' : 'go';
}

export async function pass({ page, variant, h }) {
  await page.locator('.rf-split').waitFor();
  const pads = page.locator('.rf-split .rf-pad');
  if ((await pads.count()) !== 2) throw new Error('the split screen needs two pads');
  await h.shot(page, 'ready');

  // Duel 1: the top player taps in the wait, if this duel has one.
  if ((await firstSignal(page)) === 'wait') {
    await h.shot(page, 'wait');
    await pads.nth(0).click();
    await checkResult(page, variant, h, 'duel 1 (foul)', { foul: true });
  } else {
    await page.locator(GO).first().waitFor();
    await play(page, [pads.nth(1), pads.nth(0)], { hold: false });
    await checkResult(page, variant, h, 'duel 1');
  }
  await page.waitForTimeout(1800);
  await h.shot(page, 'result');
  await page.reload();
  await page.locator('.rf-result').first().waitFor();

  // Duel 2: both play it straight.
  await h.hostClick(page, 'Next duel');
  await page.locator(GO).first().waitFor({ timeout: 25_000 });
  await h.shot(page, 'go');
  await play(page, [pads.nth(1), pads.nth(0)], { delay: 300, hold: false });
  await checkResult(page, variant, h, 'duel 2');
}

const hasPad = async (p) => (await p.locator('.rf-pad').count()) > 0;

async function duelists(players) {
  for (let i = 0; i < 60; i++) {
    const on = [];
    for (const p of players) if (await hasPad(p)) on.push(p);
    if (on.length === 2) return on;
    await players[0].waitForTimeout(150);
  }
  throw new Error('no two phones got a pad');
}

export async function room({ players, host, tv, variant, h }) {
  for (let n = 1; n <= 2; n++) {
    // Backing: the one player not in the duel gets two buttons, the TV gets a roster.
    let backer = null;
    for (let i = 0; i < 60 && !backer; i++) {
      for (const p of players) if (await p.locator('.rf-pickbtn').count()) backer = p;
      if (!backer) await host.waitForTimeout(150);
    }
    if (!backer) throw new Error(`duel ${n}: nobody was offered a side to back`);
    await tv.locator('.rf-tv .tv-big', { hasText: /back a side/i }).waitFor();
    if (n === 1) { await h.shot(tv, 'tv-back'); await h.shot(backer, 'back'); }
    if (variant === 'deadly' && n === 2 && !(await tv.locator('.deadly-note').count())) throw new Error('the final is not telegraphed as Deadly');
    await backer.locator('.rf-pickbtn').first().click(); // the last backer starts the duel

    const duel = await duelists(players);
    for (const p of players) {
      if (!duel.includes(p) && p !== backer) throw new Error('a third phone got a pad');
    }
    if (await backer.locator('.rf-pad').count()) throw new Error('the backer was given a pad');
    if (n === 1) await h.shot(tv, 'tv-ready');

    // Wait until the pads are live or a wait is up.
    await duel[0].locator(`.rf-pad.wait, ${GO}`).first().waitFor({ timeout: 25_000 });
    const waiting = (await duel[0].locator('.rf-pad.wait').count()) > 0;
    if (n === 2 && waiting) {
      await h.shot(tv, 'tv-wait');
      await duel[0].locator('.rf-pad').click();
      for (const p of [...players, tv]) await checkResult(p, variant, h, `duel ${n} (foul) ${p === tv ? 'tv' : ''}`, { foul: true });
      await h.shot(tv, 'tv-foul');
      break;
    }
    await Promise.all(duel.map((p) => p.locator(GO).first().waitFor({ timeout: 25_000 })));
    // The room never sees the odd cell: the TV grid is blank, the backer has no grid.
    if (await tv.locator('.rf-grid').count()) {
      const texts = (await tv.locator('.rf-grid .rf-cell').allInnerTexts()).join('').trim();
      if (texts) throw new Error(`the TV shows the odd-one-out grid: ${texts}`);
    }
    if (await backer.locator('.rf-cell').count()) throw new Error('the backer sees the grid');
    if (n === 1) { await h.shot(tv, 'tv-go'); await h.shot(duel[0], 'go'); }
    await Promise.all([play(duel[0], [duel[0].locator('.rf-pad')], { delay: 300 }), play(duel[1], [duel[1].locator('.rf-pad')], { delay: 180 })]);
    for (const p of [...players, tv]) await checkResult(p, variant, h, `duel ${n} ${p === tv ? 'tv' : ''}`);
    await tv.waitForTimeout(1800);
    if (n === 1) { await h.shot(tv, 'tv-result'); await h.shot(duel[0], 'result'); }
    if (n === 1) await h.hostClick(host, 'Next duel');
  }
}
