// Hum It views. See docs/GAME-MODULES.md for the contract.
// A unit is a team (a room split into teams, or one phone with four or more)
// or one player (free for all). Team ids are synthetic, so ui.name() and
// ui.avatar() cannot resolve them: unitName/unitAvatar read the view's units.

const NOTE = 'A turn with no song across and the hummer takes a shot';

const unitOf = (view, id) => (view.units || []).find((u) => u.id === id) || null;
const teamOfPlayer = (view, id) => (view.units || []).find((u) => u.memberIds.includes(id)) || null;
const unitName = (view, ui, id) => (view.teamsOn ? (unitOf(view, id) || { name: 'Someone' }).name : ui.name(id));

function unitAvatar(view, ui, id, size = 40) {
  if (!view.teamsOn) return ui.avatar(id, size);
  const u = unitOf(view, id);
  if (!u) return ui.avatar(null, size);
  // "Team Blue" -> "TB".
  const initials = u.name.replace(/^Team\s+/i, 'T').slice(0, 2).toUpperCase();
  return ui.html`<span class="av" style="--c:${u.color};--s:${size}px" aria-hidden="true">${initials}</span>`;
}

function teamPill(view, ui, id) {
  const u = view.teamsOn ? unitOf(view, id) : null;
  return u ? ui.html`<span class="hm-team" style="--c:${u.color}">${u.name}</span>` : '';
}

const turnLabel = (view) => `Turn ${view.turnNo} of ${view.turnsTotal}`;

function board(view, ui, { prev = false } = {}) {
  const { html } = ui;
  if (!view.teamsOn) return ui.scores(view.scores, { limit: 8, prev: prev ? view.prev : null });
  if (ui.surface === 'tv' && view.table.every((r) => !r.score)) return '';
  const top = view.table[0].score;
  return html`<ol class="scores hm-table">${view.table.map((r) => {
    const before = prev && Number.isFinite(view.prev[r.id]) ? view.prev[r.id] : r.score;
    const gain = r.score - before;
    return html`<li class="${r.score === top && top > 0 ? 'lead' : ''}">
      <span class="rank">${1 + view.table.filter((x) => x.score > r.score).length}</span>${unitAvatar(view, ui, r.id, 32)}<span class="nm">${unitName(view, ui, r.id)}</span>${gain ? ui.scoreDelta(gain, { key: `hm-${r.id}-${before}-${r.score}` }) : html`<span></span>`}<span class="pts">${r.score}</span></li>`;
  })}</ol>`;
}

const HOW = { got: 'Got it', skip: 'Skipped', steal: 'Stolen', miss: 'Nobody got it' };

function songs(view, ui) {
  const { html } = ui;
  const r = view.recap;
  const rows = r.played.map((p) => html`<li class="hm-song-row ${p.how}">
    <span class="hm-mark">${p.how === 'got' || p.how === 'steal' ? ui.icon('check', 18) : ''}</span>
    <div><b>${p.title}</b><span>${p.artist}</span></div>
    <em>${p.how === 'steal' ? `Stolen by ${unitName(view, ui, p.by)}` : p.how === 'got' && p.by ? `Called by ${ui.name(p.by)}` : HOW[p.how]}</em>
  </li>`);
  return html`<ul class="hm-songs">${rows}</ul>`;
}

function recap(view, ui) {
  const { html } = ui;
  const r = view.recap;
  const n = r.played.filter((p) => p.how === 'got').length;
  const next = view.upNext;
  const nextTeam = view.teamsOn && next ? teamOfPlayer(view, next) : null;
  return html`<div class="hm-stage hm-recap">
    <div class="hm-score ${n ? '' : 'zero'}"><strong>${n}</strong><span>${ui.avatar(view.hummer, 28)} ${ui.name(view.hummer)} ${n === 1 ? 'got one' : `got ${n}`}${view.teamsOn ? html` for ${teamPill(view, ui, view.hummerUnit)}` : ''}</span></div>
    ${ui.reveal(songs(view, ui), { key: `hm-songs-${view.turnNo}`, hold: 1100, label: ' ' })}
    ${ui.drinks(r.drinks)}
    <p class="lead-line">${next ? html`${ui.avatar(next, 28)} <span>Up next: <b>${ui.name(next)}</b>${nextTeam ? html` ${teamPill(view, ui, nextTeam.id)}` : ''}</span>` : 'That was the last turn'}</p>
    ${ui.surface === 'tv' ? '' : html`<h3 class="sec">Scores</h3>${board(view, ui, { prev: true })}`}
  </div>`;
}

function final(view, ui) {
  const { html } = ui;
  const best = view.table.length ? view.table[0].score : 0;
  const tops = view.table.filter((r) => r.score === best);
  const everyone = tops.length === view.table.length;
  const ids = tops.flatMap((r) => (view.teamsOn ? unitOf(view, r.id).memberIds : [r.id]));
  const title = view.teamsOn && tops.length === 1 ? `${unitOf(view, tops[0].id).name} wins` : 'Winners';
  return html`<div class="hm-stage hm-final">
    ${best > 0 && !everyone ? ui.winner(ids, { title, sub: ui.plural(best, 'point'), key: 'hm-over' }) : html`<h2 class="q">${best > 0 ? 'Dead heat' : 'Game over'}</h2>`}
    ${board(view, ui)}
    ${ui.drinks(view.final.drinks)}
  </div>`;
}

function teams(view, ui) {
  const { html } = ui;
  return html`<div class="hm-stage">
    <h2 class="q">Two teams</h2>
    <div class="hm-teams">${view.units.map((u) => html`<section class="hm-teamcard" style="--c:${u.color}">
      <h3>${u.name}</h3>
      <ul class="hm-members">${u.memberIds.map((id) => html`<li>${ui.avatar(id, 34)}<span>${ui.name(id)}</span></li>`)}</ul>
    </section>`)}</div>
  </div>`;
}

function gotList(view, ui) {
  const { html } = ui;
  const list = (view.gotList || []).slice(-4).reverse();
  if (!list.length && !view.skips) return '';
  return html`<ul class="hm-gotlist">${list.map((s) => html`<li>${ui.icon('check', 18)}<b>${s.title}</b><span>${s.artist}</span></li>`)}</ul>`;
}

// Everyone who is not holding the song: the TV, a teammate, a rival, a spectator.
function watch(view, ui) {
  const { html } = ui;
  const big = ui.surface === 'tv';
  const h = view.hummer;
  const who = html`${ui.avatar(h, big ? 112 : 72)}`;
  const line = view.teamsOn
    ? html`<b>${ui.name(h)}</b> hums for ${teamPill(view, ui, view.hummerUnit)}`
    : html`<b>${ui.name(h)}</b> is humming`;
  if (view.phase === 'ready') {
    return html`<div class="hm-stage">
      <p class="tv-sub">${turnLabel(view)}</p>
      ${who}
      <h2 class="hm-you">${line}</h2>
      ${ui.deadlyNote(NOTE)}
    </div>`;
  }
  if (view.phase === 'count') {
    return html`<div class="hm-stage">
      ${who}
      <h2 class="hm-you">${line}</h2>
      ${ui.countIn({ from: 3, go: ' ', key: `hm-${view.turnNo}` })}
    </div>`;
  }
  if (view.phase === 'steal') {
    const names = view.stealers.map((id) => unitName(view, ui, id));
    const who2 = view.teamsOn ? (names.length === 1 ? names[0] : 'The other teams') : 'Everyone else';
    const verb = view.teamsOn && names.length > 1 ? 'get' : 'gets';
    return html`<div class="hm-stage hm-steal-stage">
      <p class="tv-sub">One guess</p>
      <h2 class="hm-steal-word">Steal</h2>
      ${ui.countdown(view.timer, { ring: true, size: big ? 260 : 160 })}
      <p class="lead-line big">${view.teamsOn && view.stealers.length === 1 ? unitAvatar(view, ui, view.stealers[0], 44) : ''} <span><b>${who2}</b> ${verb} one guess</span></p>
    </div>`;
  }
  return html`<div class="hm-stage">
    ${ui.countdown(view.timer, { ring: true, size: big ? 380 : 220 })}
    <div class="lead-line big">${ui.avatar(h, 44)} <span>${line}</span></div>
    <div class="hm-tally"><span class="got"><b>${view.got}</b> got</span>${view.skips ? html`<span><b>${view.skips}</b> skipped</span>` : ''}</div>
    ${gotList(view, ui)}
    ${view.got ? '' : ui.deadlyNote(`Nothing yet: ${ui.name(h)} is on for a shot`)}
  </div>`;
}

// The hummer's own screens. The song is only ever in this view.
function hum(view, ui) {
  const { html } = ui;
  const team = teamPill(view, ui, view.hummerUnit);
  if (view.phase === 'ready') {
    return html`<div class="hm-stage">
      <p class="tv-sub">${turnLabel(view)}</p>
      ${ui.avatar(view.me, 96)}
      <h2 class="hm-you">Your turn</h2>
      ${team}
      ${ui.deadlyNote(NOTE)}
      <button class="btn btn-primary btn-xl" data-act="start">Start</button>
    </div>`;
  }
  if (view.phase === 'count') {
    return html`<div class="hm-stage">
      <h2 class="hm-you">Get ready</h2>
      ${ui.countIn({ from: 3, go: ' ', key: `hm-${view.turnNo}` })}
    </div>`;
  }
  const song = html`<div class="hm-word" data-song="${view.song.id}">
    <h2 class="hm-title">${view.song.title}</h2>
    <p class="hm-artist">${view.song.artist}</p>
  </div>`;
  if (view.phase === 'steal') {
    const rivals = view.stealers.map((id) => html`<button class="btn hm-thief" style="--c:${view.teamsOn ? unitOf(view, id).color : 'var(--surface-2)'}" data-act="steal" data-payload='${JSON.stringify({ by: id })}'>${unitAvatar(view, ui, id, 32)}<span>${unitName(view, ui, id)}</span></button>`);
    return html`<div class="hm-play">
      <div class="hm-top"><span>Time is up</span>${ui.countdown(view.timer)}</div>
      ${song}
      <div class="hm-thieves ${view.teamsOn ? '' : 'grid'}">${rivals}</div>
      <button class="btn btn-ghost hm-nobody" data-act="noSteal">Nobody stole it</button>
    </div>`;
  }
  const others = view.players.filter((id) => id !== view.me);
  return html`<div class="hm-play">
    <div class="hm-top"><span class="hm-tally"><span class="got"><b>${view.got}</b> got</span></span>${ui.countdown(view.timer)}</div>
    ${song}
    ${view.teamsOn
    ? html`<div class="hm-actions">
        <button class="btn hm-skip" data-act="skip" data-payload='${JSON.stringify({ id: view.song.id })}'>Skip</button>
        <button class="btn hm-got" data-act="got" data-payload='${JSON.stringify({ id: view.song.id })}'>Got it</button>
      </div>`
    : html`<div class="hm-actions hm-ffa">
        <div class="hm-callers">${others.map((id) => html`<button class="btn hm-caller" data-act="got" data-payload='${JSON.stringify({ id: view.song.id, by: id })}'>${ui.avatar(id, 32)}<span>${ui.name(id)}</span></button>`)}</div>
        <button class="btn hm-skip" data-act="skip" data-payload='${JSON.stringify({ id: view.song.id })}'>Skip</button>
      </div>`}
  </div>`;
}

export function player(view, ui) {
  const { html } = ui;
  if (view.phase === 'final') return final(view, ui);
  if (view.phase === 'turnEnd') return recap(view, ui);
  if (view.phase === 'teams') return teams(view, ui);
  if (!view.me) {
    return html`<div class="state-card">${ui.avatar(view.hummer, 56)}<h2>${ui.name(view.hummer)} is humming</h2><p>You are in from the next turn.</p></div>`;
  }
  return view.isHummer ? hum(view, ui) : watch(view, ui);
}

export function tv(view, ui) {
  const { html } = ui;
  const side = ui.surface === 'tv' ? html`<aside class="tv-side">${board(view, ui)}</aside>` : '';
  if (view.phase === 'final') return html`<div class="tv-stage">${final(view, ui)}</div>`;
  if (view.phase === 'turnEnd') return html`<div class="tv-stage">${recap(view, ui)}</div>${side}`;
  if (view.phase === 'teams') return html`<div class="tv-stage">${teams(view, ui)}</div>`;
  return html`<div class="tv-stage">${watch(view, ui)}</div>${side}`;
}

// The one-line "what do I do now" strip under the top bar on phones.
export function now(view, ui) {
  const shared = ui.surface === 'shared';
  const h = ui.name(view.hummer);
  if (view.phase === 'final') {
    return shared || ui.isHost
      ? { text: 'Game over. Play again or see the standings', tone: 'act' }
      : { text: 'Game over. Host picks what is next', tone: 'watch' };
  }
  if (view.phase === 'teams') return { text: 'Shuffle the teams, then start', tone: 'act' };
  if (view.phase === 'turnEnd') {
    if (shared || ui.isHost) return { text: view.upNext ? 'Tap Next player when you are ready' : 'Tap See the results', tone: 'act' };
    if (view.upNext && view.upNext === view.me) return { text: 'You are up next to hum', tone: 'wait' };
    return { text: view.upNext ? `Turn over. ${ui.name(view.upNext)} hums next` : 'Turn over. Results are next', tone: 'watch' };
  }
  if (shared) return { text: `Pass the phone to ${h}`, tone: 'act' };
  if (!view.me) return { text: `Watching: ${h} is humming`, tone: 'watch' };
  if (view.isHummer) {
    if (view.phase === 'ready') return { text: 'Tap Start when your team is ready', tone: 'act' };
    if (view.phase === 'count') return { text: 'Get ready to hum', tone: 'act' };
    if (view.phase === 'steal') return { text: 'Who stole it? Or nobody', tone: 'act' };
    return view.teamsOn
      ? { text: 'Hum, whistle or la-la. No words', tone: 'act' }
      : { text: 'Hum it. Tap who called it', tone: 'act' };
  }
  const mine = view.teamsOn ? teamOfPlayer(view, view.me) : null;
  const sameSide = mine && mine.id === view.hummerUnit;
  if (view.phase === 'ready') return { text: `Waiting for ${h} to start`, tone: 'wait' };
  if (view.phase === 'count') return { text: `${h} is about to hum`, tone: 'watch' };
  if (view.phase === 'steal') {
    return !view.teamsOn || view.stealers.includes(mine && mine.id)
      ? { text: 'Steal: your team gets one guess, out loud', tone: 'watch' }
      : { text: 'The other team gets one guess', tone: 'watch' };
  }
  if (!view.teamsOn || sameSide) return { text: `Shout your guesses at ${h}`, tone: 'watch' };
  return { text: `Quiet. ${h} is humming for the other team`, tone: 'watch' };
}

// A full-screen flash on every Got it and Skip tap, so the hummer feels it without looking.
let flashUi = null;
export function mount(el, view, ui) {
  flashUi = ui;
  if (el.dataset.hmFlash) return;
  el.dataset.hmFlash = '1';
  el.addEventListener('click', (e) => {
    // Only our own buttons: the surface element outlives this game in a Party Night.
    const b = e.target.closest && e.target.closest('.hm-actions [data-act="got"], .hm-actions [data-act="skip"]');
    if (!b || b.disabled || !flashUi || !flashUi.flash) return;
    if (b.dataset.act === 'got') flashUi.flash('Got it', 'good');
    else flashUi.flash('Skip', 'bad');
  });
}
