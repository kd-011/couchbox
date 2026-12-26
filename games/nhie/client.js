// Never Have I Ever views. See docs/GAME-MODULES.md for the contract.

// "Ben", "Ben and Cy", "Ben, Cy and Dee"; null past three names.
function nameList(ids, ui) {
  if (!ids.length || ids.length > 3) return null;
  const n = ids.map((id) => ui.name(id));
  const s = n.length === 1 ? n[0] : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
  return s.length > 30 ? null : s;
}

function roundLabel(view) {
  return `Round ${view.round} of ${view.rounds}`;
}

// Deadly telegraph for the prompt screen (3+ players, or it cannot happen).
function lonelyNote(view, ui) {
  const lonely = view.players.length >= 3 ? ui.deadlyNote('The only one who has takes a shot') : '';
  return view.dareRound ? ui.html`${ui.deadlyNote('Dare round: someone who has gets a dare')}${lonely}` : lonely;
}

// Two, one, then the cover lifts: the beat before the split is public. Everything inside is
// public by then, and scores and drinks sit under the cover too, because a +1 would give it away.
function drama(ui, key, body) {
  return ui.html`<div class="nhie-drama">${ui.reveal(body, { key, hold: 2000, label: ' ' })}<div class="nhie-drama-count" aria-hidden="true">${ui.countIn({ from: 2, go: ' ', key })}</div></div>`;
}

// The Deadly dare: read out to one person, who does it or pays 2 sips. Their own phone has the buttons;
// the host bar (and the shared screen's bar) has the same two.
function dareCard(view, ui) {
  const { html } = ui;
  const d = view.result.dare;
  if (!d) return '';
  const mine = view.me === d.targetId && !ui.isHost && ui.surface !== 'shared';
  return html`<div class="nhie-dare is-${d.status}">
    <span class="nhie-dare-for">${ui.avatar(d.targetId, 32)} Dare for ${ui.name(d.targetId)}</span>
    <p class="nhie-dare-text">${d.text}</p>
    ${d.status === 'open' && mine ? html`<div class="nhie-dare-pick">
      <button class="btn btn-secondary btn-xl" data-act="dare" data-arg="skip">Skip, drink 2</button>
      <button class="btn btn-good btn-xl" data-act="dare" data-arg="did">Did it</button>
    </div>` : ''}
    ${d.status === 'done' ? html`<span class="pill">${ui.icon('check', 16)} Done</span>` : d.status === 'skipped' ? html`<span class="pill pill-amber">Skipped</span>` : ''}
  </div>`;
}

function haveButtons(view, ui) {
  const { html } = ui;
  return html`<div class="pick-grid nhie-choices">
    <button class="pick ${view.myVote === true ? 'on' : ''}" data-act="vote" data-payload='${JSON.stringify({ promptId: view.promptId, has: true })}' aria-pressed="${view.myVote === true}">
      ${ui.icon('check', 24)}<span>I have</span>
    </button>
    <button class="pick ${view.myVote === false ? 'on' : ''}" data-act="vote" data-payload='${JSON.stringify({ promptId: view.promptId, has: false })}' aria-pressed="${view.myVote === false}">
      ${ui.icon('minus', 24)}<span>I haven’t</span>
    </button>
  </div>`;
}

function passChips(view, ui) {
  const { html } = ui;
  return html`<div class="pick-grid">
    ${view.players.map((id) => html`<button class="pick ${view.passHas.includes(id) ? 'on' : ''}" data-act="markPass" data-payload='${JSON.stringify({ promptId: view.promptId, playerId: id })}' aria-pressed="${view.passHas.includes(id)}">
      ${ui.avatar(id, 44)}<span>${ui.name(id)}</span>
    </button>`)}
  </div>`;
}

function roundResult(view, ui) {
  const { html } = ui;
  const r = view.result;
  const n = r.hasIds.length;
  const body = html`<div class="nhie-body">
    <p class="nhie-prompt-sm">Never have I ever ${view.prompt}</p>
    <div class="nhie-count ${n === 0 ? 'none' : ''}"><strong>${n === 0 ? 'Nobody' : n === view.players.length ? 'Everyone' : n}</strong><span>${n === 0 ? 'has done it' : n === view.players.length ? 'has done it' : `of ${view.players.length} have`}</span></div>
    ${ui.roster(view.players, { mark: r.hasIds, size: 40 })}
    ${r.lonely ? html`<p class="pill pill-deadly nhie-lonely">Lonely confession</p>` : ''}
    ${dareCard(view, ui)}
    ${ui.drinks(r.drinks)}
    ${view.scores && view.scores.some((r) => r.score > 0) ? html`<h3 class="sec">Confessions</h3>${ui.scores(view.scores, { prev: view.prevScores, limit: ui.surface === 'tv' ? 8 : 99 })}` : ''}
  </div>`;
  return html`<div class="nhie-reveal">${drama(ui, `nhie-${view.gameKey}-${view.promptId}`, body)}</div>`;
}

function finalScreen(view, ui) {
  const { html } = ui;
  const board = view.final.board;
  const top = board.length ? board[0] : null;
  const winners = view.final.winners || [];
  return html`<div class="nhie-final">
    ${winners.length
    ? ui.winner(winners, { title: 'Lived the wildest', sub: ui.plural(top.score, 'confession'), key: `nhie-${view.gameKey}` })
    : html`<h2 class="nhie-headline">Squeaky clean, the lot of you</h2>`}
    ${ui.scores(board)}
    ${ui.drinks(view.final.drinks)}
  </div>`;
}

export function player(view, ui) {
  const { html } = ui;
  if (view.phase === 'final') return finalScreen(view, ui);
  if (!view.me) {
    if (view.phase === 'reveal' && view.result) return html`${roundResult(view, ui)}<p class="waiting-line">${ui.icon('users', 18)} You’re in from the next round</p>`;
    return html`<div class="state-card">${ui.icon('eyeOff', 36)}<h2>Watching this one</h2><p>You’re in from the next round.</p></div>`;
  }
  if (view.phase === 'reveal') return roundResult(view, ui);
  // phase === 'prompt', room mode only (pass mode has no private screen)
  return html`<div class="tv-stage nhie-stage">
    <p class="tv-sub">${roundLabel(view)}</p>
    <h2 class="q nhie-prompt"><span class="nhie-kicker">Never have I ever</span> ${view.prompt}</h2>
    ${haveButtons(view, ui)}
    ${lonelyNote(view, ui)}
    <p class="waiting-line">${view.myVote !== null && view.myVote !== undefined ? html`${ui.icon('check', 18)} Answer in. ` : ''}${view.answered.length} of ${view.players.length} answered</p>
  </div>`;
}

export function tv(view, ui) {
  const { html } = ui;
  // The TV hides an all-zero board, so the heading goes with it.
  const scores = view.scores && ui.surface === 'tv' && view.scores.some((r) => r.score > 0) ? html`<aside class="tv-side"><h3 class="sec">Confessions</h3>${ui.scores(view.scores, { limit: 8 })}</aside>` : '';
  switch (view.phase) {
    case 'prompt':
      if (ui.surface === 'shared') {
        return html`<div class="tv-stage nhie-stage">
          <p class="tv-sub">${roundLabel(view)}</p>
          <h2 class="q nhie-prompt"><span class="nhie-kicker">Never have I ever</span> ${view.prompt}</h2>
          ${passChips(view, ui)}
          <p class="waiting-line">${view.passHas.length ? `${view.passHas.length} marked. Tap Reveal when done` : 'Nobody marked yet. Tap Reveal if nobody has'}</p>
          ${lonelyNote(view, ui)}
        </div>`;
      }
      return html`<div class="tv-stage nhie-stage">
        <p class="tv-sub">${roundLabel(view)}</p>
        <h2 class="q nhie-prompt"><span class="nhie-kicker">Never have I ever</span> ${view.prompt}</h2>
        <p class="lead-line big">Answer on your phone</p>
        ${ui.roster(view.players, { mark: view.answered })}
        ${lonelyNote(view, ui)}
      </div>${scores}`;
    case 'reveal':
      return html`<div class="tv-stage">${roundResult(view, ui)}</div>`;
    case 'final':
      return html`<div class="tv-stage">${finalScreen(view, ui)}</div>`;
    default:
      return '';
  }
}

// The one-line "what do I do now" strip under the top bar on phones.
export function now(view, ui) {
  const shared = ui.surface === 'shared';
  const host = shared || ui.isHost;
  const last = view.round >= view.rounds;
  if (view.phase === 'final') {
    return host ? { text: 'Game over. Play again or see the standings', tone: 'act' } : { text: 'Game over. Host picks what\'s next', tone: 'watch' };
  }
  const dare = view.phase === 'reveal' && view.result ? view.result.dare : null;
  if (dare && dare.status === 'open') {
    if (view.me === dare.targetId && !shared) return { text: 'Do the dare, or skip it and drink 2', tone: 'act' };
    if (host) return { text: `Tap Did the dare or Skipped it for ${ui.name(dare.targetId)}`, tone: 'act' };
    return { text: `Watch ${ui.name(dare.targetId)} take the dare`, tone: 'watch' };
  }
  if (view.phase === 'reveal') {
    if (host) return { text: last ? 'Tap See the results when you\'re ready' : 'Tap Next prompt when you\'re ready', tone: 'act' };
    if (!view.me) return { text: 'You\'re in from the next round', tone: 'wait' };
    return { text: last ? 'That was the last one. Results next' : 'See who has. Host reads the next one', tone: 'watch' };
  }
  // prompt
  if (shared) return { text: 'Read it out. Tap everyone who has done it', tone: 'act' };
  if (!view.me) return { text: 'You\'re in from the next round', tone: 'wait' };
  if (view.myVote === null || view.myVote === undefined) return { text: 'Tap I have or I haven\'t. Nobody sees it', tone: 'act' };
  const left = view.players.filter((id) => !view.answered.includes(id));
  if (!left.length) return { text: 'Answer in. Revealing now', tone: 'wait' };
  const names = nameList(left, ui);
  return { text: names ? `Answer in. Waiting for ${names}` : `Answer in. Waiting for ${left.length} more`, tone: 'wait' };
}
