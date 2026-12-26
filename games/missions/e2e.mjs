// Missions e2e driver, run by e2e/play.mjs. The harness seats 3 players and
// Missions needs 5, so setup() adds two more (two names in pass and play, two extra
// phones in a room) and turns the Scout and Hunter on.
//
// Pass and play plays the crew's win: teams of crew only, one rejected team
// first, then the hunter's last guess. A room plays the saboteurs' win: a
// saboteur on every team failing every mission, one rejected team first, and in
// Deadly the wheel on the third sunk mission.
const NAMES = ['Ana', 'Ben', 'Cy', 'Dee', 'Eve'];
const extra = [];
const extraErrors = [];

async function acceptAge(p) {
  try {
    await p.locator('.sheet-age').waitFor({ timeout: 1500 });
    await p.locator('.sheet-age .sheet-actions [data-i="0"]').click();
    await p.locator('.sheet-wrap').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  } catch { /* Standard has no 18+ gate */ }
}

// The extra phones are mine, not the harness's: tap away the same overlays it
// taps away on its own (how-to sheet, install offer, Deadly takeover).
function watch(p) {
  p.addLocatorHandler(p.locator('.sheet-wrap.open.sheet-howto'), async (w) => {
    await w.locator('.sheet-actions [data-i="0"]').click().catch(() => {});
    await w.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
  }, { noWaitAfter: true });
  p.addLocatorHandler(p.locator('.sheet-wrap.open.sheet-install'), async (w) => {
    await w.locator('.sheet-actions [data-i="1"]').click().catch(() => {});
    await w.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
  }, { noWaitAfter: true });
  p.addLocatorHandler(p.locator('.moment .mo-done'), async (btn) => {
    await p.waitForTimeout(400);
    await btn.click({ force: true }).catch(() => {});
    await p.locator('.moment').first().waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
  }, { noWaitAfter: true });
}

export async function setup({ page, mode, h }) {
  if (mode === 'pass') {
    await page.locator('#names input[data-i="3"]').fill(NAMES[3]);
    await page.locator('#names input[data-i="4"]').fill(NAMES[4]);
  } else {
    extra.length = 0;
    const code = page.url().split('/r/')[1];
    const origin = new URL(page.url()).origin;
    const browser = page.context().browser();
    for (const name of NAMES.slice(3)) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
      const p = await ctx.newPage();
      p.on('pageerror', (e) => extraErrors.push(`${name}: ${e.message}`));
      watch(p);
      await p.goto(`${origin}/r/${code}`);
      await p.locator('#join-name').fill(name);
      await p.locator('#join-go').click();
      await p.locator('.lobby').waitFor();
      await acceptAge(p);
      extra.push(p);
    }
    await page.waitForFunction(() => document.querySelectorAll('.seat:not(.seat-empty)').length >= 5);
  }
  await page.locator('button[data-key="extras"][data-val="both"]').click();
  if (h) h.log('  five players, Scout and Hunter on');
}

const primary = async (page, h) => {
  const b = page.locator('.hostbar .btn-primary').first();
  await b.waitFor({ timeout: 8000 });
  await b.click();
  await page.waitForTimeout(150);
  if (await page.locator('.sheet-wrap.open').count()) await h.confirmSheet(page);
};

export async function pass({ page, variant, h }) {
  const bad = new Set();
  for (let i = 0; i < 5; i++) {
    await page.locator('.gate-title').waitFor();
    const name = (await page.locator('.gate-title').innerText()).replace('Pass to', '').trim();
    await page.locator('#gate-go').click();
    await page.locator('.mi-role').waitFor();
    if (await page.locator('.mi-role.bad').count()) bad.add(name);
    if (i === 0) await h.shot(page, 'role');
    await page.locator('button[data-act="seen"]').click();
  }
  if (bad.size !== 2) throw new Error(`expected 2 saboteurs among 5, saw ${[...bad].join(',') || 'none'}`);
  if ((await page.content()).includes('mi-role')) throw new Error('the shared screen shows a role card');
  const crew = NAMES.filter((n) => !bad.has(n));

  let proposals = 0;
  let shots = 0;
  for (let guard = 0; guard < 80; guard++) {
    if (await page.locator('.mi-final-roles').count()) break;
    if (await page.locator('#gate-go').count()) {
      await page.locator('#gate-go').click();
      const calls = page.locator('.mi-call').first();
      const hunt = page.locator('.pick[data-act="hunt"]').first();
      await calls.or(hunt).waitFor({ timeout: 8000 }).catch(async (e) => { await h.shot(page, 'stuck'); throw e; });
      if (await hunt.count()) {
        await h.shot(page, 'hunt');
        await hunt.click();
        await h.confirmSheet(page);
      } else if ((await calls.getAttribute('data-act')) === 'vote') {
        await page.locator(`.mi-call[data-arg="${proposals === 1 ? 'reject' : 'approve'}"]`).click();
      } else {
        // Crew only on every team, so nobody here can fail.
        await page.locator('.mi-call[data-arg="success"]').click();
      }
      await page.waitForTimeout(200);
      continue;
    }
    if (await page.locator('.pick[data-act="pick"]').count()) {
      await h.shot(page, proposals ? 'team' : 'team-first');
      for (const n of crew) {
        if (!(await page.locator('button[data-act="propose"][disabled]').count())) break;
        await page.locator('.pick[data-act="pick"]', { hasText: n }).click();
      }
      await page.locator('button[data-act="propose"]:not([disabled])').click();
      proposals += 1;
      await page.waitForTimeout(200);
      continue;
    }
    if (await page.locator('.hostbar .btn-primary').count()) {
      if (await page.locator('.mi-splits').count()) {
        if (proposals === 1) await h.shot(page, 'rejected');
        if (!(await page.locator('.mi-hist .mi-row').count())) throw new Error('no history after a vote');
      }
      if (await page.locator('.mi-card').count()) {
        await h.shot(page, 'mission');
        if (await page.locator('.mi-card.fail').count()) throw new Error('crew-only team produced a fail');
        shots += 1;
      }
      await primary(page, h);
      continue;
    }
    await page.waitForTimeout(150);
  }
  await page.locator('.mi-final-roles').waitFor();
  await h.shot(page, 'final');
  if (!shots) throw new Error('no mission result was ever shown');
  if (!(await page.locator('.mi-hist .mi-row.rej').count())) throw new Error('the rejected team is missing from the history');
  if (!(await page.locator('.scores').count())) throw new Error('no scores at the end');
  if (variant !== 'standard' && !(await page.locator('.drink').count())) throw new Error('no drink prompts at the end');
}

async function leaderOf(phones) {
  for (let i = 0; i < 60; i++) {
    for (const p of phones) if (await p.locator('.pick[data-act="pick"]').count()) return p;
    await phones[0].waitForTimeout(150);
  }
  throw new Error('nobody got the team picker');
}

async function sendTeam(leader, names) {
  for (const n of names) await leader.locator('.pick[data-act="pick"]', { hasText: n }).click();
  await leader.locator('button[data-act="propose"]:not([disabled])').click();
}

export async function room({ players, host, tv, variant, h }) {
  const phones = [...players, ...extra];
  await Promise.all(phones.map((p) => p.locator('.mi-role').waitFor()));
  const roles = await Promise.all(phones.map(async (p) => ({
    bad: (await p.locator('.mi-role.bad').count()) > 0,
    scout: (await p.locator('.mi-role.scout').count()) > 0,
  })));
  const bad = NAMES.filter((_, i) => roles[i].bad);
  const crew = NAMES.filter((_, i) => !roles[i].bad);
  if (bad.length !== 2 || roles.filter((r) => r.scout).length !== 1) throw new Error(`bad role split: ${JSON.stringify(roles)}`);
  if ((await tv.content()).includes('mi-role')) throw new Error('the TV shows a role card');
  for (const [i, p] of phones.entries()) {
    if (!roles[i].bad && !roles[i].scout && (await p.locator('.mi-role-known').count())) throw new Error('a plain crew phone knows other players');
  }
  await h.shot(phones[bad.length ? NAMES.indexOf(bad[0]) : 0], 'role');
  await h.shot(tv, 'tv-roles');
  h.log(`  saboteurs: ${bad.join(', ')}; the TV and the crew show nothing`);
  for (const p of phones) await p.locator('button[data-act="seen"]').click();

  // One rejected team first.
  let leader = await leaderOf(phones);
  await tv.locator('.mi-slots').waitFor();
  await sendTeam(leader, crew.slice(0, 2));
  for (const p of phones.slice(0, 4)) await p.locator('.mi-call[data-arg="reject"]').click();
  await tv.waitForTimeout(400);
  if (await tv.locator('.mi-splits').count()) throw new Error('the TV showed the votes before the last one');
  await h.shot(tv, 'tv-voting');
  await phones[4].locator('.mi-call[data-arg="reject"]').click();
  await tv.locator('.mi-splits').waitFor();
  await h.shot(tv, 'tv-rejected');
  await h.shot(phones[0], 'rejected');
  if (!(await tv.locator('.mi-rej').count())) throw new Error('the rejection count is not on the TV');
  await h.hostClick(host, 'Next leader');

  const sizes = [2, 3, 2];
  for (let m = 0; m < 3; m++) {
    leader = await leaderOf(phones);
    if (m === 0) await h.shot(leader, 'pick');
    const team = [bad[0], ...[...bad.slice(1), ...crew].slice(0, sizes[m] - 1)];
    await sendTeam(leader, team);
    for (const p of phones) await p.locator('.mi-call[data-arg="approve"]').click();
    await tv.locator('.mi-splits').waitFor();
    if (m === 0) await h.shot(tv, 'tv-approved');
    await h.hostClick(host, 'Send the team');
    for (const n of team) {
      const p = phones[NAMES.indexOf(n)];
      await p.locator('.mi-call').first().waitFor();
      if (m === 0 && n === team[0]) await h.shot(p, 'play');
      await p.locator(`.mi-call[data-arg="${n === bad[0] ? 'fail' : 'success'}"]`).click();
    }
    await tv.locator('.mi-card').first().waitFor();
    if ((await tv.locator('.mi-card.fail').count()) !== 1) throw new Error('expected exactly one fail card');
    if (/Ana|Ben|Cy|Dee|Eve/.test(await tv.locator('.mi-cards').innerText())) throw new Error('the cards name a player');
    if (m === 2 && variant === 'deadly') await h.expectMoment(players[1], /takes? a shot/i, 'deadly-takeover');
    await tv.waitForTimeout(2200);
    await h.shot(tv, `tv-mission-${m + 1}`);
    if (variant !== 'standard' && !(await phones[1].locator('.drink').count())) throw new Error('a sunk mission drew no drinks');
    const tvH = await tv.evaluate(() => [document.documentElement.scrollHeight, innerHeight]);
    if (tvH[0] > tvH[1] + 2) throw new Error(`TV runs off the screen at mission ${m + 1}: ${tvH[0]}px`);
    if (m < 2) await h.hostClick(host, 'Next mission');
  }
  await h.hostClick(host, 'Reveal the ending');
  for (const p of [...phones, tv]) await p.locator('.mi-final-roles').waitFor({ timeout: 8000 });
  await h.shot(phones[0], 'final');
  await h.shot(tv, 'tv-final');
  if (!(await phones[0].locator('.scores').count())) throw new Error('no scores at the end');
  if (variant !== 'standard' && !(await phones[0].locator('.drink').count())) throw new Error('no drink prompts at the end');
  if (extraErrors.length) throw new Error(`console errors on extra phones: ${extraErrors.join('; ')}`);
  for (const p of extra) await p.context().close().catch(() => {});
  extra.length = 0;
}
