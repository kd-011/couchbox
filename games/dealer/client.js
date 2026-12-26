// Dealer views. Pure functions of (view, ui) returning markup; buttons with
// data-act dispatch actions (see docs/GAME-MODULES.md).

const LABEL = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
// The text variation selector keeps the suits as type, never as emoji.
const SUIT = { s: '♠︎', h: '♥︎', c: '♣︎', d: '♦︎' };
const SUIT_NAME = { s: 'spades', h: 'hearts', c: 'clubs', d: 'diamonds' };
const RANKS = Array.from({ length: 13 }, (_, i) => i + 1);
const NOTE = 'Call it first time and the dealer takes a shot';

function face(card, ui) {
  const { html } = ui;
  const red = card.suit === 'h' || card.suit === 'd';
  return html`<div class="dl-card ${red ? 'red' : ''}" role="img" aria-label="${LABEL[card.rank]} of ${SUIT_NAME[card.suit]}"><b>${LABEL[card.rank]}</b><i>${SUIT[card.suit]}</i></div>`;
}

function back(ui) {
  return ui.html`<div class="dl-card dl-back" aria-hidden="true"></div>`;
}

// Every card turned over so far: one column per rank, a pip per copy that
// started in the deck, dimmed once it has been played.
function board(view, ui, mark = null) {
  const { html } = ui;
  const b = view.board;
  const gone = {};
  for (const c of b.played) gone[c.rank] = (gone[c.rank] || 0) + 1;
  const cls = view.lastCard ? 'last' : view.tense ? 'tense' : '';
  const label = view.lastCard ? 'Last card' : `${b.left} ${b.left === 1 ? 'card' : 'cards'} left`;
  return html`<div class="dl-boardwrap ${cls}">
    <div class="dl-board" role="img" aria-label="${label}">
      ${RANKS.map((r) => html`<div class="dl-col ${mark === r ? 'now' : ''}"><span>${LABEL[r]}</span>${Array.from({ length: b.suits }, (_, i) => html`<i class="${i < (gone[r] || 0) ? 'gone' : ''}"></i>`)}</div>`)}
    </div>
    <p class="dl-left">${label}</p>
  </div>`;
}

function streak(view, ui) {
  const { html } = ui;
  return html`<div class="dl-streak" aria-label="${ui.name(view.dealerId)} has beaten ${view.streak} of ${view.streakMax} in a row">
    ${ui.avatar(view.dealerId, 30)}<span class="dl-pips">${Array.from({ length: view.streakMax }, (_, i) => html`<i class="${i < view.streak ? 'on' : ''}"></i>`)}</span>
    <span class="dl-streak-n">${view.streak} of ${view.streakMax}</span>
  </div>`;
}

function calls(view, ui) {
  const { html } = ui;
  if (view.guess1 === null) return '';
  return html`<p class="dl-calls">${ui.name(view.guesserId)} called <b>${LABEL[view.guess1]}</b>${view.hint ? html`. Higher or lower? <b class="dl-hint ${view.hint}">${view.hint}</b>` : ''}</p>`;
}

function picker(view, ui) {
  const { html } = ui;
  const second = view.phase === 'call2';
  const open = (r) => !second || (view.hint === 'higher' ? r > view.guess1 : r < view.guess1);
  return html`<div class="dl-picker">
    ${RANKS.map((r) => html`<button type="button" class="pick dl-rank" data-act="call" data-payload="${r}" ${open(r) ? '' : 'disabled'} aria-label="${LABEL[r]}">${LABEL[r]}</button>`)}
  </div>`;
}

function guessScreen(view, ui) {
  const { html } = ui;
  const second = view.phase === 'call2';
  return html`<div class="dl-stage">
    ${second
    ? html`<h2 class="dl-q"><span class="dl-hint ${view.hint}">${view.hint}</span> than ${LABEL[view.guess1]}</h2>`
    : html`<h2 class="dl-q">Call the card</h2>`}
    ${picker(view, ui)}
    ${second ? '' : ui.deadlyNote(NOTE)}
    ${board(view, ui)}
  </div>`;
}

function outcome(view, ui) {
  const { html } = ui;
  const r = view.result;
  if (!r.card) return html`<div class="dl-stage"><h2 class="dl-q">The table is too small</h2></div>`;
  const headline = r.kind === 'first' ? 'First call' : r.kind === 'second' ? 'Second call' : `Out by ${r.miss}`;
  const nextDealer = view.players[(view.players.indexOf(view.dealerId) + 1) % view.players.length];
  return html`<div class="dl-stage dl-result">
    <div class="dl-reveal">${ui.reveal(face(r.card, ui), { key: `dl-${view.round}`, hold: 1000 })}</div>
    <h2 class="dl-headline ${r.kind}">${headline}</h2>
    ${r.quip ? html`<p class="dl-quip">${r.quip}</p>` : ''}
    <p class="dl-calls">${ui.name(view.guesserId)} called <b>${LABEL[r.guess1]}</b>${r.guess2 ? html` then <b>${LABEL[r.guess2]}</b>` : ''}</p>
    ${ui.drinks(r.drinks)}
    ${streak(view, ui)}
    ${r.passDeal ? html`<p class="dl-pass">${ui.avatar(nextDealer, 28)} <span>The deal passes to <b>${ui.name(nextDealer)}</b></span></p>` : ''}
    ${board(view, ui, r.card.rank)}
  </div>`;
}

function finish(view, ui) {
  const { html } = ui;
  const top = view.scores.length ? view.scores[0].score : 0;
  const winners = view.scores.filter((x) => x.score === top).map((x) => x.id);
  return html`<div class="dl-stage">
    ${top > 0 ? ui.winner(winners, { sub: ui.plural(top, 'point'), key: 'dl-over' }) : html`<h2 class="dl-q">Game over</h2>`}
    ${ui.scores(view.scores, { limit: 8 })}
  </div>`;
}

function result(view, ui) {
  const { html } = ui;
  return html`${outcome(view, ui)}${view.over ? finish(view, ui) : html`<h3 class="sec">Scores</h3>${ui.scores(view.scores, { limit: 8 })}`}`;
}

function nextButton(view, ui) {
  const { html } = ui;
  if (view.over || ui.isHost || !view.isDealer) return '';
  return html`<button class="btn btn-primary btn-xl" data-act="next">Next card</button>`;
}

function watching(view, ui, line) {
  const { html } = ui;
  return html`<div class="dl-stage">
    <div class="dl-pair">${ui.avatar(view.dealerId, 64)}${back(ui)}</div>
    <h2 class="dl-q">${line}</h2>
    ${calls(view, ui)}
    ${streak(view, ui)}
    ${board(view, ui)}
  </div>`;
}

export function player(view, ui) {
  const { html } = ui;
  if (view.phase === 'result') return html`${result(view, ui)}${nextButton(view, ui)}`;
  if (!view.me) {
    return html`<div class="dl-stage">
      <h2 class="dl-q">You are in from the next card</h2>
      ${streak(view, ui)}
      ${board(view, ui)}
    </div>`;
  }
  if (view.phase === 'peek') {
    if (view.isDealer) {
      return html`<div class="dl-stage">
        <p class="tv-sub">You are the dealer</p>
        ${face(view.card, ui)}
        <button class="btn btn-primary btn-xl" data-act="seen">Hide the card</button>
      </div>`;
    }
    return watching(view, ui, `${ui.name(view.dealerId)} is looking`);
  }
  if (view.isGuesser) return guessScreen(view, ui);
  if (view.isDealer) {
    return html`<div class="dl-stage">
      <p class="tv-sub">Your card. Say nothing</p>
      ${face(view.card, ui)}
      ${calls(view, ui)}
      ${streak(view, ui)}
    </div>`;
  }
  return watching(view, ui, `${ui.name(view.guesserId)} is calling ${ui.name(view.dealerId)}'s card`);
}

export function tv(view, ui) {
  const { html } = ui;
  const side = ui.surface === 'tv' && view.scores.some((r) => r.score > 0) ? html`<aside class="tv-side"><h3 class="sec">Points</h3>${ui.scores(view.scores, { limit: 8 })}</aside>` : '';
  if (view.phase === 'result') {
    // The shared phone has no side panel, so its scores go under the result.
    const inline = ui.surface === 'tv' || view.over ? '' : html`<h3 class="sec">Scores</h3>${ui.scores(view.scores, { limit: 8 })}`;
    return html`<div class="tv-stage dl-tv">${outcome(view, ui)}${view.over ? finish(view, ui) : inline}</div>${side}`;
  }
  const line = view.phase === 'peek'
    ? `${ui.name(view.dealerId)} is looking at the card`
    : `${ui.name(view.guesserId)} is calling ${ui.name(view.dealerId)}'s card`;
  return html`<div class="tv-stage dl-tv">
    <div class="dl-pair">${ui.avatar(view.dealerId, 96)}${back(ui)}${view.guesserId ? ui.avatar(view.guesserId, 96) : ''}</div>
    <h2 class="tv-big">${line}</h2>
    ${calls(view, ui)}
    ${streak(view, ui)}
    ${ui.deadlyNote(NOTE)}
    ${board(view, ui)}
  </div>${side}`;
}

export function now(view, ui) {
  const shared = ui.surface === 'shared';
  const dealer = ui.name(view.dealerId);
  const guesser = ui.name(view.guesserId);
  if (view.phase === 'result') {
    if (view.over) return ui.isHost || shared ? { text: 'Last card. Standings, or shuffle and play on', tone: 'act' } : { text: 'That was the last card', tone: 'watch' };
    if (ui.isHost || shared) return { text: 'Tap Next card when you are ready', tone: 'act' };
    if (view.isDealer) return { text: 'Tap Next card when you are ready', tone: 'act' };
    return { text: 'Look at the TV. The next card is coming', tone: 'watch' };
  }
  if (shared) {
    if (view.phase === 'peek') return { text: `${dealer}: look at the card, then hide it`, tone: 'act' };
    return { text: `${guesser}: call a rank`, tone: 'act' };
  }
  if (!view.me) return { text: 'Watching. You are in from the next card', tone: 'watch' };
  if (view.phase === 'peek') {
    return view.isDealer ? { text: 'Look at your card, then hide it', tone: 'act' } : { text: `Waiting for ${dealer} to look`, tone: 'wait' };
  }
  if (view.isGuesser) {
    return { text: view.phase === 'call2' ? `Go ${view.hint}. One call left` : `Call ${dealer}'s card`, tone: 'act' };
  }
  if (view.isDealer) return { text: `Hold your poker face while ${guesser} calls`, tone: 'watch' };
  return { text: `${guesser} is calling the card`, tone: 'watch' };
}
