// Punchline views. Pure functions of (view, ui) returning markup; buttons and
// forms with data-act dispatch actions (see docs/GAME-MODULES.md).

const SWEEP_NOTE = 'Sweep a duel and the loser takes a shot';
const LAST_NOTE = 'Last place at the end takes a shot';
const LETTERS = 'ABCDEFGH';

function nameList(ids, ui) {
  const n = ids.map((id) => ui.name(id));
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

function waitLine(ids, ui, verb) {
  const named = `Waiting for ${nameList(ids, ui)} to ${verb}`;
  return ids.length <= 3 && named.length <= 48 ? named : `Waiting for ${ids.length} more to ${verb}`;
}

const confetti = (ui, key) => ui.raw(`data-fx="confetti" data-fx-key="${ui.esc(key)}"`);
const roundName = (view) => (view.lastRound ? 'Final round' : `Round ${view.round} of ${view.roundsTotal}`);

export function now(view, ui) {
  if (view.phase === 'over') {
    return ui.isHost ? { text: 'Game over. Tap Play again for another', tone: 'act' } : { text: 'Game over. Check the final scores', tone: 'watch' };
  }
  if (ui.surface === 'shared') {
    if (view.phase === 'write') return { text: 'Pass the phone so everyone answers', tone: 'act' };
    if (view.phase === 'vote') return { text: 'Vote out loud, tap each vote in', tone: 'act' };
    if (view.phase === 'reveal') return { text: 'Laugh, then tap the next duel', tone: 'act' };
    return { text: 'Read out the scores', tone: 'act' };
  }
  if (!view.me) return { text: 'You are in from the next round', tone: 'watch' };
  if (view.phase === 'write') {
    const left = (view.mine || []).filter((s) => s.answer === null).length;
    if (left === 2) return { text: 'Answer both prompts', tone: 'act' };
    if (left === 1) return { text: 'One more prompt to answer', tone: 'act' };
    const pending = view.pending.filter((id) => id !== view.me);
    return { text: pending.length ? waitLine(pending, ui, 'answer') : 'All in. Voting opens now', tone: 'wait' };
  }
  if (view.phase === 'vote') {
    if (!view.canVote) return { text: 'Your duel. Sit this one out', tone: 'watch' };
    if (view.kind === 'all') {
      if (view.locked) return { text: 'Votes locked. Waiting for the room', tone: 'wait' };
      return { text: `Pick up to ${view.maxPicks} favourites`, tone: 'act' };
    }
    if (view.myVote) {
      const pending = view.voters.filter((id) => !view.voted.includes(id));
      return { text: pending.length ? waitLine(pending, ui, 'vote') : 'All in. Revealing now', tone: 'wait' };
    }
    return { text: 'Tap the funnier answer', tone: 'act' };
  }
  return { text: 'Look at the TV', tone: 'watch' };
}

function prompt(text, ui) {
  return ui.html`<p class="pl-prompt">${text}</p>`;
}

/* writing */

function slotCard(slot, view, ui) {
  const { html } = ui;
  if (slot.answer !== null) {
    return html`<section class="pl-slot is-done">${prompt(slot.prompt, ui)}
      <div class="pl-locked">${ui.icon('check', 16)}<strong>${slot.answer}</strong></div></section>`;
  }
  return html`<section class="pl-slot">${prompt(slot.prompt, ui)}
    <form class="pl-write" data-act="write">
      <input type="hidden" name="match" value="${slot.id}">
      <input class="input input-xl" name="text" maxlength="80" autocomplete="off" placeholder="Your answer" data-draft="pl-${view.gameKey}-${view.round}-${slot.id}" required>
      <button class="btn btn-primary btn-xl" type="submit">Lock it in</button>
    </form></section>`;
}

function writeScreen(view, ui) {
  const { html } = ui;
  return html`<div class="pl-stage">
    ${ui.countdown(view.timer, { ring: true, size: 76 })}
    <p class="tv-sub">${roundName(view)}</p>
    ${view.mine.map((s) => slotCard(s, view, ui))}
  </div>`;
}

/* voting */

function answerRows(view, ui, { act } = {}) {
  const { html } = ui;
  return html`<div class="pl-answers pl-n${view.options.length}">${view.options.map((o, i) => {
    const letter = LETTERS[i] || '';
    const body = html`<b class="pl-letter">${letter}</b><span class="pl-text">${o.text}</span>`;
    if (o.mine) return html`<div class="pl-ans is-mine">${body}<span class="pl-tag">Yours</span></div>`;
    if (!act) return html`<div class="pl-ans">${body}</div>`;
    return html`<button class="pl-ans is-live ${act.on(o) ? 'on' : ''}" data-act="${act.type}" data-arg="${o.id}" aria-pressed="${act.on(o)}" ${act.disabled ? 'disabled' : ''}>${body}</button>`;
  })}</div>`;
}

function voteScreen(view, ui) {
  const { html } = ui;
  const final = view.kind === 'all';
  if (!view.canVote) {
    return html`<div class="pl-stage">
      <p class="tv-sub">${roundName(view)}</p>
      ${prompt(view.prompt, ui)}
      ${answerRows(view, ui)}
      ${ui.deadlyNote(SWEEP_NOTE)}
    </div>`;
  }
  if (!final) {
    return html`<div class="pl-stage">
      ${ui.countdown(view.timer, { ring: true, size: 64 })}
      ${prompt(view.prompt, ui)}
      ${answerRows(view, ui, { act: { type: 'vote', on: (o) => view.myVote === o.id, disabled: !!view.myVote } })}
      ${ui.deadlyNote(SWEEP_NOTE)}
    </div>`;
  }
  const n = view.myPicks.length;
  return html`<div class="pl-stage">
    ${ui.countdown(view.timer, { ring: true, size: 64 })}
    ${prompt(view.prompt, ui)}
    ${answerRows(view, ui, { act: { type: 'pick', on: (o) => view.myPicks.includes(o.id), disabled: view.locked } })}
    ${view.locked
      ? html`<div class="pl-locked">${ui.icon('check', 16)}<strong>Votes locked in</strong></div>`
      : html`<button class="btn btn-primary btn-xl" data-act="lock" ${n ? '' : 'disabled'}>${n ? `Lock in ${ui.plural(n, 'vote')}` : `Pick up to ${view.maxPicks}`}</button>`}
  </div>`;
}

// TV (and the shared phone). On the shared phone the host taps each spoken
// vote into the answer it went to, and can take one back.
function tvVote(view, ui) {
  const { html } = ui;
  const shared = ui.surface === 'shared';
  const final = view.kind === 'all';
  const answers = html`<div class="pl-answers pl-n${view.options.length}">${view.options.map((o, i) => {
    const body = html`<b class="pl-letter">${LETTERS[i] || ''}</b><span class="pl-text">${o.text}</span>`;
    if (!shared) return html`<div class="pl-ans">${body}</div>`;
    const n = view.tally[o.id] || 0;
    return html`<div class="pl-ans pl-ans-tally">${body}
      <span class="pl-tallybar"><button class="btn btn-secondary pl-minus" data-act="untally" data-arg="${o.id}" aria-label="Take a vote off" ${n ? '' : 'disabled'}>${ui.icon('minus', 18)}</button>
        <button class="btn btn-primary pl-plus" data-act="tally" data-arg="${o.id}" ${view.tallyTotal >= view.tallyCap ? 'disabled' : ''}>${ui.icon('plus', 18)} Vote<b>${n}</b></button></span></div>`;
  })}</div>`;
  const status = shared
    ? html`<p class="waiting-line">${view.tallyTotal} of ${view.tallyCap} ${final ? 'votes (up to ' + view.maxPicks + ' each)' : 'votes'}</p>`
    : html`${ui.roster(view.voters, { mark: view.voted, size: 30 })}`;
  return html`<div class="tv-stage pl-tv">
    <p class="tv-sub">${final ? 'Final round: favourites from everyone' : `${roundName(view)} · duel ${view.matchNo} of ${view.matchCount}`}</p>
    ${prompt(view.prompt, ui)}
    ${answers}
    ${shared ? '' : ui.countdown(view.timer, { ring: true, size: ui.surface === 'tv' ? 120 : 64 })}
    ${status}
    ${final ? '' : ui.deadlyNote(SWEEP_NOTE)}
  </div>`;
}

/* the reveal */

function revealCard(view, ui) {
  const { html } = ui;
  const r = view.result;
  const top = Math.max(...r.options.map((o) => o.votes));
  const cards = r.options.map((o, i) => {
    const win = r.winners.includes(o.authorId);
    const pts = r.points[o.authorId] || 0;
    return html`<article class="pl-card ${win ? 'is-win' : ''} ${o.standIn ? 'is-standin' : ''}" style="--d:${i * 0.12}s">
      <span class="pl-card-text">${o.text}</span>
      <span class="pl-card-by">${o.standIn ? html`<span>${ui.avatar(o.authorId, 28)}<b>${ui.name(o.authorId)}</b> left it blank</span>` : html`<span>${ui.avatar(o.authorId, 28)}<b>${ui.name(o.authorId)}</b></span>`}</span>
      <span class="pl-card-votes"><b class="pl-count">${o.votes}</b><span>${ui.plural(o.votes, 'vote').replace(/^\d+ /, '')}</span>${o.voterIds.length ? html`<span class="pl-voters">${o.voterIds.map((id) => ui.avatar(id, 24))}</span>` : ''}
        ${pts ? ui.scoreDelta(pts, { key: `${view.gameKey}-${view.round}-${r.matchNo}-${o.authorId}` }) : ''}</span>
    </article>`;
  });
  const key = `pl-${view.gameKey}-${view.round}-${r.matchNo}`;
  return html`<div class="pl-result pl-n${r.options.length} ${r.kind === 'all' ? 'is-all' : ''}">
    ${prompt(r.prompt, ui)}
    ${ui.reveal(html`<div class="pl-cards">${cards}</div>`, { key, hold: r.kind === 'all' ? 1400 : 1000, label: top ? '?' : '...' })}
    ${r.sweepBy ? html`<p class="pl-sweep" ${confetti(ui, `${key}-sweep`)}>Clean sweep: ${ui.name(r.sweepBy)}</p>` : ''}
    ${ui.drinks(r.drinks)}
  </div>`;
}

/* between rounds and the end */

function standings(view, ui) {
  const { html } = ui;
  return html`<div class="pl-stage pl-standings">
    <h2 class="q">${view.lastRound ? 'Final scores' : `After round ${view.round}`}</h2>
    ${ui.scores(view.scores, { prev: view.roundStart, always: true })}
    ${view.round >= view.roundsTotal ? ui.deadlyNote(LAST_NOTE) : ''}
  </div>`;
}

function finalCard(view, ui) {
  const { html } = ui;
  const board = view.ending.board;
  const best = board.length ? board[0].score : 0;
  const tops = board.filter((r) => r.score === best);
  return html`<div class="pl-final">
    ${best > 0 ? ui.winner(tops.map((r) => r.id), { sub: `${best} points`, key: `pl-over-${view.gameKey}` }) : html`<h2 class="q">Game over</h2>`}
    ${ui.scores(board, { always: true })}
    ${ui.drinks(view.ending.drinks)}
  </div>`;
}

/* surfaces */

function watching(view, ui) {
  const { html } = ui;
  if (view.phase === 'over') return finalCard(view, ui);
  if (view.phase === 'reveal') return revealCard(view, ui);
  if (view.phase === 'standings') return standings(view, ui);
  return html`<div class="state-card">${ui.icon('users', 36)}<h2>You are in from the next round</h2><p>${roundName(view)} is under way. Hang tight.</p></div>`;
}

export function player(view, ui) {
  if (view.phase === 'over') return finalCard(view, ui);
  if (!view.me) return watching(view, ui);
  switch (view.phase) {
    case 'write': return writeScreen(view, ui);
    case 'vote': return voteScreen(view, ui);
    case 'reveal': return revealCard(view, ui);
    case 'standings': return standings(view, ui);
    default: return '';
  }
}

export function tv(view, ui) {
  const { html } = ui;
  const side = ui.surface === 'tv' && (view.phase === 'vote' || view.phase === 'write') ? html`<aside class="tv-side">${ui.scores(view.scores, { limit: 8 })}</aside>` : '';
  switch (view.phase) {
    case 'write':
      return html`<div class="tv-stage pl-tv">
        <p class="tv-sub">${roundName(view)}</p>
        <h2 class="tv-big">${view.lastRound ? 'Everyone answers the same prompt' : 'Answer both prompts on your phone'}</h2>
        ${ui.countdown(view.timer, { ring: true, size: ui.surface === 'tv' ? 300 : 180 })}
        ${ui.roster(view.players, { mark: view.players.filter((id) => !view.pending.includes(id)), size: 34 })}
      </div>${side}`;
    case 'vote':
      return html`${tvVote(view, ui)}${side}`;
    case 'reveal':
      return html`<div class="tv-stage pl-tv">${revealCard(view, ui)}</div>`;
    case 'standings':
      return html`<div class="tv-stage pl-tv">${standings(view, ui)}</div>`;
    case 'over':
      return html`<div class="tv-stage pl-tv">${finalCard(view, ui)}</div>`;
    default:
      return '';
  }
}
