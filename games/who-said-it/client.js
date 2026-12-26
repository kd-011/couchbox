// Who Said It views. Pure functions of (view, ui) returning markup; buttons
// and forms with data-act dispatch actions (see docs/GAME-MODULES.md).

const RULES = { open: 'An open book takes a shot', tie: 'A tie for best spins the Shot Roulette' };

// "Ben", "Ben and Cy", "Ana, Ben and Cy".
function nameList(ids, ui) {
  const n = ids.map((id) => ui.name(id));
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

function note(view, ui) {
  return view.rule ? ui.deadlyNote(RULES[view.rule]) : '';
}

function clock(view, ui, ring) {
  return view.timer ? ui.countdown(view.timer, ring ? { ring: true } : undefined) : '';
}

// The prompt as the hero card, in the game colour.
// `lead` makes it the screen's headline (writing and voting), else it is the
// dim line above an answer card.
function prompt(view, ui, lead = false) {
  return ui.html`<p class="ws-prompt ${lead ? 'is-lead' : ''}">${view.prompt}</p>`;
}

// One anonymous answer, big. A lowered card until its author is known.
function card(text, ui, extra = '') {
  return ui.html`<blockquote class="ws-card ${extra}"><span>${text}</span></blockquote>`;
}

export function now(view, ui) {
  if (view.phase === 'final') {
    return ui.isHost || ui.surface === 'shared' ? { text: 'Game over. Tap Play again for another', tone: 'act' } : { text: 'Game over. Check the final scores', tone: 'watch' };
  }
  if (view.phase === 'reveal' || view.phase === 'tally') {
    if (ui.isHost || ui.surface === 'shared') {
      const more = view.phase === 'reveal' && !view.result.last;
      return { text: more ? 'Tap Next answer when you are ready' : view.round >= view.roundsTotal ? 'Tap See the results when you are ready' : 'Tap Next round when you are ready', tone: 'act' };
    }
    return { text: view.phase === 'reveal' ? 'Look at the TV. Who guessed right?' : 'Votes are in. Look at the TV', tone: 'watch' };
  }
  if (ui.surface === 'shared') {
    return { text: view.phase === 'write' ? 'Pass the phone so everyone answers' : view.phase === 'vote' ? 'Pass the phone so everyone votes' : 'Pass the phone so everyone guesses', tone: 'act' };
  }
  if (!view.me) return { text: 'You are in from the next round', tone: 'wait' };
  if (view.phase === 'write') {
    if (view.myAnswer === null) return { text: 'Answer about yourself, in secret', tone: 'act' };
    const left = view.players.filter((id) => !view.written.includes(id));
    return { text: left.length ? `Locked in. Waiting for ${left.length} more` : 'All in. Here we go', tone: 'wait' };
  }
  if (view.phase === 'guess') {
    if (view.mine) return { text: 'That one is yours. Keep a straight face', tone: 'watch' };
    if (!view.answer) return { text: 'All your guesses are in', tone: 'wait' };
    if (!view.myGuess) return { text: 'Who wrote this? Tap a player', tone: 'act' };
    return { text: view.guessed < view.guessers ? 'Guess in. Waiting for the others' : 'All guesses in. Revealing now', tone: 'wait' };
  }
  if (view.phase === 'vote') {
    if (!view.myVote) return { text: 'Tap the answer you like best', tone: 'act' };
    const left = view.players.filter((id) => !view.voted.includes(id));
    return { text: left.length ? `Vote in. Waiting for ${left.length === 1 ? nameList(left, ui) : `${left.length} more`}` : 'All votes in. Counting', tone: 'wait' };
  }
  return null;
}

function writeScreen(view, ui) {
  const { html } = ui;
  const mine = view.myAnswer !== null && view.myAnswer !== undefined;
  return html`<div class="tv-stage ws-stage">
    ${prompt(view, ui, true)}
    ${mine
      ? html`<div class="ws-locked"><span class="ws-locked-tag">${ui.icon('check', 14)} Locked in</span><strong>${view.myAnswer}</strong></div>
        <p class="waiting-line">${view.written.length} of ${view.players.length} answered ${clock(view, ui)}</p>`
      : html`<form class="ws-write" data-act="write">
          <input class="input input-xl" name="text" maxlength="80" autocomplete="off" placeholder="Your answer, in secret" data-draft="ws-${view.me}-${view.gameKey}-${view.round}" required>
          <button class="btn btn-primary btn-xl" type="submit">Lock it in</button>
        </form>
        ${view.timer ? html`<p class="waiting-line">${clock(view, ui)}</p>` : ''}`}
    ${note(view, ui)}
  </div>`;
}

function guessScreen(view, ui) {
  const { html } = ui;
  const a = view.answer;
  if (view.mine) {
    return html`<div class="tv-stage ws-stage">
      ${prompt(view, ui)}${card(a.text, ui, 'is-mine')}
      <p class="ws-yours">${ui.icon('eyeOff', 18)} That one is yours</p>
      <p class="waiting-line">${view.guessed} of ${view.guessers} guessed ${clock(view, ui)}</p>
    </div>`;
  }
  if (!a) return html`<div class="state-card">${ui.icon('check', 36)}<h2>Your guesses are in</h2></div>`;
  return html`<div class="tv-stage ws-stage">
    ${prompt(view, ui)}${card(a.text, ui)}
    <div class="pick-grid ws-picks">
      ${view.picks.map((id) => html`<button class="pick ${view.myGuess === id ? 'on' : ''}" data-act="guess" data-payload="${JSON.stringify({ a: a.id, who: id })}" aria-pressed="${view.myGuess === id}">
        ${ui.avatar(id, 44)}<span>${ui.name(id)}</span></button>`)}
    </div>
    <p class="waiting-line">Answer ${a.index + 1} of ${a.total}${view.mode === 'room' ? html` · ${view.guessed} of ${view.guessers} guessed ${clock(view, ui)}` : ''}</p>
    ${note(view, ui)}
  </div>`;
}

function voteScreen(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage ws-stage">
    ${prompt(view, ui, true)}
    <div class="pick-grid ws-vote-grid">
      ${view.options.map((o) => (o.id === view.mineOption
        ? html`<div class="pick ws-own" aria-disabled="true"><span>${o.text}</span><span class="ws-own-tag">Yours</span></div>`
        : html`<button class="pick ${view.myVote === o.id ? 'on' : ''}" data-act="vote" data-arg="${o.id}" aria-pressed="${view.myVote === o.id}"><span>${o.text}</span></button>`))}
    </div>
    <p class="waiting-line">${view.voted.length} of ${view.players.length} voted ${clock(view, ui)}</p>
    ${note(view, ui)}
  </div>`;
}

function verdict(r, ui) {
  const { html } = ui;
  if (!r.fooled && !r.openBook) return '';
  const label = r.mystery ? 'Total mystery' : r.fooled ? 'Fooled the room' : 'An open book';
  const gain = r.mystery ? 2 : r.fooled ? 1 : 0;
  return html`<p class="ws-verdict ${r.openBook ? 'is-open' : ''}">${label}${gain ? html` <b>+${gain}</b>` : ''}</p>`;
}

function revealScreen(view, ui) {
  const { html } = ui;
  const r = view.result;
  const key = `ws-${view.gameKey}-${view.round}-${r.answerId}`;
  const guesses = Object.entries(r.guesses);
  return html`<div class="ws-result">
    ${prompt(view, ui)}${card(r.text, ui)}
    ${ui.reveal(html`<div class="ws-author">${ui.avatar(r.authorId, ui.surface === 'tv' ? 120 : 84)}<h2 class="ws-headline">${ui.name(r.authorId)} wrote it</h2></div>`, { key, hold: 1200 })}
    ${verdict(r, ui)}
    ${guesses.length
      ? html`<ul class="ws-guesses">${guesses.map(([g, who]) => html`<li class="${who === r.authorId ? 'hit' : 'miss'}">
          ${ui.avatar(g, 28)}<span class="ws-g">${ui.name(g)}</span>${ui.icon(who === r.authorId ? 'check' : 'close', 16)}<span class="ws-w">${ui.name(who)}</span></li>`)}</ul>`
      : html`<p class="waiting-line">Nobody guessed in time</p>`}
    ${ui.drinks(r.drinks)}
    ${ui.scores(view.scores, { limit: ui.surface === 'tv' ? 6 : 4, prev: view.prevScores })}
  </div>`;
}

function tallyScreen(view, ui) {
  const { html } = ui;
  const r = view.result;
  if (r.empty) return html`<div class="state-card">${ui.icon('users', 36)}<h2>Not enough answers</h2><p>This round is skipped.</p></div>`;
  const key = `ws-${view.gameKey}-${view.round}-tally`;
  const top = r.options.length ? r.options[0].voters.length : 0;
  return html`<div class="ws-result">
    ${r.winners.length
      ? ui.reveal(html`<h2 class="ws-headline">${nameListOf(r.winners, ui)} ${r.winners.length > 1 ? 'tie' : 'wins'} the round</h2>`, { key, hold: 1100 })
      : html`<h2 class="ws-headline">Nobody voted</h2>`}
    <ol class="ws-rank">${r.options.map((o, i) => html`<li class="${top > 0 && o.voters.length === top ? 'top' : ''}" style="--i:${Math.min(i, 9)}">
      <span class="ws-rank-text">${o.text}</span>
      <span class="ws-rank-meta"><span class="ws-by">${ui.avatar(o.authorId, 26)}<b>${ui.name(o.authorId)}</b></span>
        <span class="ws-voters">${o.voters.map((v) => ui.avatar(v, 22))}</span>
        ${o.voters.length ? html`<b class="ws-pts">+${o.voters.length}</b>` : ''}</span></li>`)}</ol>
    ${ui.drinks(r.drinks)}
    ${ui.scores(view.scores, { limit: ui.surface === 'tv' ? 6 : 4, prev: view.prevScores })}
  </div>`;
}

function nameListOf(ids, ui) {
  return nameList(ids, ui);
}

function finalScreen(view, ui) {
  const { html } = ui;
  const board = (view.final && view.final.board) || view.scores;
  const best = board.length ? board[0].score : 0;
  const tops = best > 0 ? board.filter((r) => r.score === best).map((r) => r.id) : [];
  return html`<div class="ws-result ws-final">
    ${tops.length ? ui.winner(tops, { sub: ui.plural(best, 'point'), key: `ws-over-${view.gameKey}` }) : html`<h2 class="ws-headline">Game over</h2>`}
    ${ui.drinks(view.final && view.final.drinks)}
    ${ui.scores(board, { limit: ui.surface === 'tv' ? 8 : undefined })}
  </div>`;
}

function watching(view, ui) {
  const { html } = ui;
  return html`<div class="state-card">${ui.icon('users', 36)}<h2>You are in from the next round</h2><p>Round ${view.round} is under way. Hang tight.</p></div>`;
}

export function player(view, ui) {
  if (!view.me) {
    if (view.phase === 'reveal') return revealScreen(view, ui);
    if (view.phase === 'tally') return tallyScreen(view, ui);
    if (view.phase === 'final') return finalScreen(view, ui);
    return watching(view, ui);
  }
  switch (view.phase) {
    case 'write': return writeScreen(view, ui);
    case 'guess': return guessScreen(view, ui);
    case 'vote': return voteScreen(view, ui);
    case 'reveal': return revealScreen(view, ui);
    case 'tally': return tallyScreen(view, ui);
    case 'final': return finalScreen(view, ui);
    default: return '';
  }
}

export function tv(view, ui) {
  const { html } = ui;
  switch (view.phase) {
    case 'write':
      return html`<div class="tv-stage ws-stage">
        ${prompt(view, ui, true)}
        <p class="tv-sub">${view.kind === 'vote' ? 'Answer about yourself. Everyone votes for a favourite' : 'Answer about yourself. Then guess who wrote what'}</p>
        ${ui.roster(view.players, { mark: view.written })}
        ${clock(view, ui, true)}
        ${note(view, ui)}
      </div>`;
    case 'guess':
      if (!view.answer) return html`<div class="tv-stage ws-stage">${prompt(view, ui)}<p class="tv-sub">Pass the phone for your guesses</p></div>`;
      return html`<div class="tv-stage ws-stage">
        ${prompt(view, ui)}
        ${card(view.answer.text, ui, 'is-tv')}
        <p class="tv-sub">Answer ${view.answer.index + 1} of ${view.answer.total}. Who wrote it? ${view.guessed} of ${view.guessers} guessed</p>
        ${clock(view, ui, true)}
        ${note(view, ui)}
      </div>`;
    case 'vote':
      if (ui.surface === 'shared') return html`<div class="tv-stage ws-stage">${prompt(view, ui)}<p class="tv-sub">Pass the phone so everyone votes</p></div>`;
      return html`<div class="tv-stage ws-stage">
        ${prompt(view, ui, true)}
        <ol class="ws-tv-options">${view.options.map((o) => html`<li>${o.text}</li>`)}</ol>
        <p class="tv-sub">Vote on your phone ${clock(view, ui)}</p>
        ${ui.roster(view.players, { mark: view.voted })}
        ${note(view, ui)}
      </div>`;
    case 'reveal':
      return html`<div class="tv-stage tv-result">${revealScreen(view, ui)}</div>`;
    case 'tally':
      return html`<div class="tv-stage tv-result">${tallyScreen(view, ui)}</div>`;
    case 'final':
      return html`<div class="tv-stage">${finalScreen(view, ui)}</div>`;
    default:
      return '';
  }
}
