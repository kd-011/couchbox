// Forbidden views. Pure functions of (view, ui) returning markup; buttons with
// data-act dispatch actions (see docs/GAME-MODULES.md). The live card only
// ever arrives in the giver's view, the buzzing team's views and the shared
// phone, so every screen here can render it freely when it is present.

const DEADLY_NOTE = 'Buzzed three times in one turn? Shot.';
const BUZZ_SHOT_AT = 3;

const byId = (view) => Object.fromEntries(view.contestants.map((c) => [c.id, c]));

function teamBadge(c, ui, size = 32) {
  const initials = (c.name || '?').replace(/^Team\s+/i, 'T').slice(0, 2).toUpperCase();
  return ui.html`<span class="av" style="--c:${c.color};--s:${size}px" aria-hidden="true">${initials}</span>`;
}

function teamStrip(view, ui) {
  const { html } = ui;
  const score = Object.fromEntries(view.teamScores.map((r) => [r.id, r.score]));
  const live = [view.active];
  return html`<div class="fb-teams">${view.contestants.map((c) => html`
    <div class="fb-team ${live.includes(c.id) ? 'active' : ''}" style="--c:${c.color}">
      ${teamBadge(c, ui, 34)}
      <strong class="fb-team-name">${c.name}</strong>
      <span class="fb-team-score" aria-label="${score[c.id] || 0} points">${score[c.id] || 0}</span>
    </div>`)}</div>`;
}

function teamScores(view, ui) {
  const { html } = ui;
  const map = byId(view);
  const board = view.teamScores;
  const top = board.length ? board[0].score : 0;
  return html`<ol class="scores">${board.map((r) => html`<li class="${r.score === top && top > 0 ? 'lead' : ''}">
    <span class="rank">${1 + board.filter((x) => x.score > r.score).length}</span>
    ${teamBadge(map[r.id], ui, 32)}<span class="nm">${map[r.id].name}</span><span class="pts">${r.score}</span></li>`)}</ol>`;
}

function counters(view, ui) {
  const { html } = ui;
  const shotAt = ui.deadly ? html`<span class="fb-of">/${BUZZ_SHOT_AT}</span>` : '';
  return html`<div class="fb-counts">
    <span class="fb-count good"><b>${view.got}</b> got</span>
    <span class="fb-count bad"><b>${view.buzzes}</b>${shotAt} buzzed</span>
  </div>`;
}

/* ready */

function ready(view, ui) {
  const { html } = ui;
  const team = byId(view)[view.active];
  const mineUp = view.me && view.me === view.giver;
  const shared = ui.surface === 'shared';
  const tv = ui.surface === 'tv';
  const style = `--c:${team.color}`;
  if (mineUp) {
    return html`<div class="fb-stage" style="${style}">
      <h2 class="fb-you">Your turn</h2>
      <p class="fb-team-line">${team.name}</p>
      ${ui.deadlyNote(DEADLY_NOTE)}
      ${ui.isHost ? '' : html`<button class="btn btn-primary btn-xl" data-act="start">Start</button>`}
    </div>`;
  }
  const guessing = view.me && (view.myTeam === view.active || view.me === view.lent);
  return html`<div class="fb-stage" style="${style}">
    <div class="fb-up">${ui.avatar(view.giver, tv ? 140 : 96)}</div>
    <h2 class="${tv ? 'tv-big' : 'fb-you'}">${shared ? `Pass to ${ui.name(view.giver)}` : `${ui.name(view.giver)} is up`}</h2>
    <p class="fb-team-line">${team.name}</p>
    ${shared && view.watcher ? html`<p class="lead-line">${ui.name(view.watcher)} watches and buzzes</p>` : ''}
    ${view.me ? html`<p class="lead-line">${guessing ? 'Get ready to guess' : 'Get ready to buzz'}</p>` : ''}
    ${ui.deadlyNote(DEADLY_NOTE)}
  </div>`;
}

/* the live card */

function card(view, ui, mode) {
  const { html } = ui;
  const c = view.card;
  const buzzing = mode === 'buzz';
  const payload = (word) => JSON.stringify({ n: c.n, word });
  const word = (w, i, extra = '') => (buzzing
    ? html`<li style="--i:${i}"><button class="fb-word ${extra}" data-act="buzz" data-payload="${payload(w)}">${w}</button></li>`
    : html`<li style="--i:${i}"><span class="fb-word ${extra}">${w}</span></li>`);
  return html`<div class="fb-card fb-pull-${c.n % 2}">
    ${buzzing
      ? html`<button class="fb-target" data-act="buzz" data-payload="${payload(c.word)}">${c.word}</button>`
      : html`<div class="fb-target">${c.word}</div>`}
    <ul class="fb-words">${c.taboo.map((w, i) => word(w, i))}</ul>
  </div>`;
}

function skipLabel(view) {
  if (view.skipRule === 'penalty') return 'Skip -1';
  return view.skipsLeft === null ? 'Skip' : `Skip ${view.skipsLeft}`;
}

function giverPanel(view, ui, shared) {
  const { html } = ui;
  const n = view.card.n;
  const canSkip = view.skipRule !== 'none' && view.skipsLeft !== 0;
  return html`<div class="fb-turn">
    <div class="fb-top">${ui.countdown(view.timer)}${counters(view, ui)}</div>
    ${card(view, ui, shared ? 'buzz' : 'read')}
    <div class="fb-actions">
      ${view.skipRule === 'none' ? '' : html`<button class="btn btn-secondary btn-xl" data-act="skip" data-payload="${JSON.stringify({ n })}" ${canSkip ? '' : 'disabled'}>${skipLabel(view)}</button>`}
      <button class="btn btn-primary btn-xl" data-act="gotIt" data-payload="${JSON.stringify({ n })}">Got it</button>
    </div>
    ${ui.deadlyNote(DEADLY_NOTE)}
  </div>`;
}

function buzzerPanel(view, ui) {
  const { html } = ui;
  return html`<div class="fb-turn">
    <div class="fb-top">${ui.countdown(view.timer)}${counters(view, ui)}</div>
    ${card(view, ui, 'buzz')}
  </div>`;
}

// Everyone who is not holding the card: the clock and who is up, never a word.
function watching(view, ui) {
  const { html } = ui;
  const tv = ui.surface === 'tv';
  const team = byId(view)[view.active];
  const guessing = view.me && (view.myTeam === view.active || view.me === view.lent);
  return html`<div class="fb-stage" style="--c:${team.color}">
    ${ui.countdown(view.timer, { ring: true, size: tv ? 300 : 190 })}
    <div class="fb-who">${ui.avatar(view.giver, tv ? 72 : 56)}<h2 class="${tv ? 'tv-big' : 'fb-you'}">${ui.name(view.giver)}</h2></div>
    <p class="fb-team-line">${team.name}</p>
    ${counters(view, ui)}
    ${guessing ? html`<p class="lead-line">Guess out loud</p>` : ''}
    ${ui.deadlyNote(DEADLY_NOTE)}
  </div>`;
}

/* the recap: every card after the buzzer */

const OUTCOME = {
  got: { icon: 'check', label: 'Got it' },
  buzz: { icon: 'close', label: 'Buzzed' },
  skip: { icon: 'refresh', label: 'Skipped' },
  timeup: { icon: 'pause', label: 'Time up' },
};

function recap(view, ui) {
  const { html } = ui;
  const r = view.lastTurn;
  const team = byId(view)[r.team];
  const nextTeam = view.next ? byId(view)[view.next.team] : null;
  const head = r.reason === 'left' ? `${ui.name(r.giver)} left the turn` : r.reason === 'ended' ? 'Turn ended early' : "Time's up";
  return html`<div class="fb-recap" style="--c:${team.color}">
    <p class="fb-team-line">${team.name} · ${ui.name(r.giver)}</p>
    <h2 class="fb-net ${r.net > 0 ? 'good' : r.net < 0 ? 'bad' : ''}">${r.net > 0 ? `+${r.net}` : r.net}</h2>
    <p class="lead-line">${head}</p>
    <ul class="fb-log">${r.cards.map((c, i) => html`<li class="fb-log-${c.outcome}" style="--i:${i}">
      <span class="fb-log-ic">${ui.icon(OUTCOME[c.outcome].icon, 18)}</span>
      <span class="fb-log-word">${c.word}</span>
      ${c.outcome === 'buzz' ? html`<span class="fb-log-said">said ${c.said}</span>` : html`<span class="fb-log-said">${OUTCOME[c.outcome].label}</span>`}
    </li>`)}</ul>
    ${ui.drinks(r.drinks)}
    ${nextTeam ? html`<p class="lead-line fb-next">Next: ${ui.name(view.next.giver)} for ${nextTeam.name}</p>` : html`<p class="lead-line fb-next">That was the last turn</p>`}
  </div>`;
}

/* the end */

function finalCard(view, ui) {
  const { html } = ui;
  const map = byId(view);
  const winners = view.final.winners.map((id) => map[id]);
  const top = view.final.board[0].score;
  const tie = winners.length > 1;
  const faces = tie ? [] : winners[0].memberIds;
  return html`<div class="fb-final">
    ${top > 0 && faces.length
      ? ui.winner(faces, { title: `${winners[0].name} wins`, sub: ui.plural(top, 'point'), key: `fb-over-${view.final.board.map((r) => `${r.id}.${r.score}`).join('-')}` })
      : html`<h2 class="fb-win">${tie ? 'A tie' : 'Nobody scored'}</h2>`}
    ${teamScores(view, ui)}
  </div>`;
}

/* surfaces */

export function player(view, ui) {
  const { html } = ui;
  if (!view.me) {
    return html`<div class="state-card">${ui.icon('eye', 36)}<h2>You are watching</h2><p>You are in from the next game.</p></div>`;
  }
  if (view.phase === 'final') return finalCard(view, ui);
  const head = teamStrip(view, ui);
  switch (view.phase) {
    case 'ready': return html`${head}${ready(view, ui)}`;
    case 'turnEnd': return html`${head}${recap(view, ui)}`;
    default:
      if (view.card && view.role === 'giver') return html`${head}${giverPanel(view, ui, false)}`;
      if (view.card) return html`${head}${buzzerPanel(view, ui)}`;
      return html`${head}${watching(view, ui)}`;
  }
}

export function tv(view, ui) {
  const { html } = ui;
  const tvSurface = ui.surface === 'tv';
  const head = teamStrip(view, ui);
  if (view.phase === 'final') return html`<div class="tv-stage">${finalCard(view, ui)}</div>`;
  if (view.phase === 'ready') return html`<div class="tv-stage">${head}${ready(view, ui)}</div>`;
  if (view.phase === 'turnEnd') return html`<div class="tv-stage">${head}${recap(view, ui)}</div>`;
  // On the shared phone the card is in the view and the table reads it; on a
  // room TV it never is, so the stage falls through to the clock.
  if (!tvSurface && view.card) return html`<div class="tv-stage">${head}${giverPanel(view, ui, true)}</div>`;
  return html`<div class="tv-stage">${head}${watching(view, ui)}</div>`;
}

// The one-line "what do I do right now" strip under the top bar on phones.
// Never quotes a word: only the card screens show those.
export function now(view, ui) {
  const shared = ui.surface === 'shared';
  const giver = ui.name(view.giver);
  if (view.phase === 'final') {
    return ui.isHost
      ? { text: 'Game over. Tap Standings or Play again', tone: 'act' }
      : { text: 'Game over. The host picks what is next', tone: 'wait' };
  }
  if (view.phase === 'turnEnd') {
    if (ui.isHost) return { text: view.next ? 'Tap Next turn when you are ready' : 'Tap See the results', tone: 'act' };
    if (view.next && view.next.giver === view.me) return { text: 'You are up next. Get ready', tone: 'wait' };
    return { text: 'Turn over. The host starts the next one', tone: 'wait' };
  }
  if (shared) {
    if (view.phase === 'ready') return { text: `Pass to ${giver}, then tap Start`, tone: 'act' };
    return { text: 'Read the card. The watcher taps what they hear', tone: 'act' };
  }
  if (!view.me) return { text: 'Watching. You join the next game', tone: 'watch' };
  if (view.phase === 'ready') {
    if (view.me === view.giver) return { text: 'Your turn. Tap Start when you are ready', tone: 'act' };
    return { text: `${giver} is up. ${view.myTeam === view.active || view.me === view.lent ? 'Get ready to guess' : 'Get ready to buzz'}`, tone: 'wait' };
  }
  if (view.role === 'giver') return { text: 'Describe it. Tap Got it when they say it', tone: 'act' };
  if (view.role === 'buzzer') return { text: 'Tap every forbidden word you hear', tone: 'act' };
  return { text: `Shout your guesses at ${giver}`, tone: 'watch' };
}
