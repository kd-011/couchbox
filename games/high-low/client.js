// High Low views. See docs/GAME-MODULES.md for the contract.
// Phone: the table card, one call, your streak and pot, the cards left.
// TV: the table, the counting grid, who has called (never what), then the flip.

const SUIT = { S: '♠', H: '♥', D: '♦', C: '♣' };
const RANK = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const rank = (c) => parseInt(c, 10);
const rankLabel = (r) => RANK[r] || String(r);
const isRed = (c) => c.endsWith('H') || c.endsWith('D');

const PROMPT = { hl: 'Higher or lower?', color: 'Red or black?', io: 'Inside or outside?' };
const PICKS = {
  hl: [['higher', 'Higher', 'up'], ['lower', 'Lower', 'down']],
  color: [['red', 'Red', 'red'], ['black', 'Black', 'black']],
  io: [['inside', 'Inside', 'in'], ['outside', 'Outside', 'out']],
};
const CALL_TEXT = { higher: 'Higher', lower: 'Lower', red: 'Red', black: 'Black', inside: 'Inside', outside: 'Outside', cash: 'Cashed out' };

function nameList(ids, ui) {
  const n = ids.map((id) => ui.name(id));
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

function waitLine(ids, ui, prefix = '') {
  const named = `${prefix}Waiting for ${nameList(ids, ui)} to call`;
  return ids.length <= 3 && named.length <= 48 ? named : `${prefix}Waiting for ${ids.length} more calls`;
}

function callText(call) {
  if (!call) return 'Sat out';
  const m = /^r(\d+)$/.exec(call);
  return m ? `Exact ${rankLabel(+m[1])}` : CALL_TEXT[call] || call;
}

function roundLabel(view) {
  return view.round >= view.flips ? `Last card · ${view.round} of ${view.flips}` : `Card ${view.round} of ${view.flips}`;
}

export function now(view, ui) {
  if (view.phase === 'final') {
    return ui.isHost ? { text: 'Game over. Tap Play again for another', tone: 'act' } : { text: 'Game over. Check the final scores', tone: 'watch' };
  }
  if (view.phase === 'reveal') {
    const last = view.round >= view.flips;
    if (ui.isHost) return { text: last ? 'Tap See the results when ready' : 'Tap Next card when ready', tone: 'act' };
    return { text: last ? 'Last card. Host shows the results' : 'Host deals the next card', tone: 'watch' };
  }
  if (ui.surface === 'shared') {
    return view.called.length < view.players.length
      ? { text: 'Pass the phone for each call', tone: 'act' }
      : { text: 'Everyone has called. Tap Flip the card', tone: 'act' };
  }
  if (!view.me) return { text: 'You are in from the next card', tone: 'watch' };
  if (!view.myCall) return { text: `${PROMPT[view.kind].replace('?', '')}. Call it`, tone: 'act' };
  const others = view.players.filter((id) => id !== view.me && !view.called.includes(id));
  if (!others.length) return { text: 'Everyone has called. Flipping', tone: 'wait' };
  return { text: waitLine(others, ui, 'Locked in. '), tone: 'wait' };
}

function face(code, cls = '') {
  const r = rank(code);
  return { r: rankLabel(r), s: SUIT[code.slice(-1)], red: isRed(code), cls };
}

function card(code, ui, cls = '') {
  const f = face(code, cls);
  return ui.html`<div class="hl-card ${f.red ? 'red' : ''} ${cls}" role="img" aria-label="${f.r} of ${f.s}"><span class="hl-r">${f.r}</span><span class="hl-s">${f.s}</span></div>`;
}

// The table: the newest card, or the two that make the gate for inside/outside.
function table(view, ui, tableCards = view.table, kind = view.kind) {
  const { html } = ui;
  if (kind === 'io') {
    return html`<div class="hl-table hl-gate">${card(tableCards[0], ui)}<span class="hl-and">and</span>${card(tableCards[1], ui)}</div>`;
  }
  return html`<div class="hl-table">${card(tableCards[0], ui, 'hl-prev')}${card(tableCards[1], ui, 'hl-now')}</div>`;
}

// 2 to A, four pips each: a lit pip is a card still in the shoe.
function counting(view, ui) {
  const { html } = ui;
  const gone = {};
  for (const c of view.seen) gone[rank(c)] = (gone[rank(c)] || 0) + 1;
  const ranks = Array.from({ length: 13 }, (_, i) => 14 - i);
  const reds = view.seen.filter(isRed).length;
  return html`<div class="hl-count" role="img" aria-label="${view.left} cards left in the shoe">
    <ol class="hl-grid">${ranks.map((r) => html`<li class="${(gone[r] || 0) >= 4 ? 'dry' : ''}"><b>${rankLabel(r)}</b><span class="hl-pips">${[0, 1, 2, 3].map((i) => html`<i class="${i < 4 - (gone[r] || 0) ? 'lit' : ''}"></i>`)}</span></li>`)}</ol>
    <p class="hl-left"><span>${view.left} left</span>${view.kind === 'color' ? html`<span class="hl-rb"><i class="red"></i>${26 - reds}<i class="black"></i>${26 - (view.seen.length - reds)}</span>` : ''}</p>
  </div>`;
}

function seats(view, ui) {
  const { html } = ui;
  return html`<ul class="hl-seats">${view.players.map((id) => html`<li class="${view.called.includes(id) ? 'in' : ''} ${view.shotAt && view.streaks[id] >= view.shotAt ? 'hot' : ''}">
    ${ui.avatar(id, 36)}<span class="hl-nm">${ui.name(id)}</span>
    <span class="hl-pot">${view.streaks[id] ? html`<b>${view.pots[id]}</b><small>streak ${view.streaks[id]}</small>` : html`<small>no streak</small>`}</span>
    ${view.called.includes(id) ? html`<span class="hl-tick">${ui.icon('check', 16)}</span>` : ''}
  </li>`)}</ul>`;
}

function picks(view, ui) {
  const { html } = ui;
  return html`<div class="hl-picks ${view.myCall ? 'hl-picked' : ''}">${PICKS[view.kind].map(([v, label, glyph]) => html`
    <button class="hl-pick ${view.myCall === v ? 'on' : ''}" data-act="call" data-arg="${v}" aria-pressed="${view.myCall === v}"><i class="hl-glyph ${glyph}"></i><span>${label}</span></button>`)}</div>`;
}

function exact(view, ui) {
  const { html } = ui;
  if (!view.jackpot) return '';
  return html`<h3 class="sec">Exact rank, +10</h3><div class="hl-ranks">${Array.from({ length: 13 }, (_, i) => 14 - i).map((r) => html`<button class="hl-rk ${view.myCall === `r${r}` ? 'on' : ''}" data-act="call" data-arg="r${r}" aria-pressed="${view.myCall === `r${r}`}">${rankLabel(r)}</button>`)}</div>`;
}

function mine(view, ui) {
  const { html } = ui;
  return html`<div class="hl-mine ${view.shotAt && view.streak >= view.shotAt ? 'hot' : ''}">
    <span><b>${view.streak}</b><small>streak</small></span><span><b>${view.pot}</b><small>pot</small></span>
    ${view.canCash ? html`<button class="btn btn-amber hl-cash ${view.myCall === 'cash' ? 'on' : ''}" data-act="call" data-arg="cash" aria-pressed="${view.myCall === 'cash'}">Cash out ${view.pot}</button>` : ''}
  </div>`;
}

function deadlyNote(view, ui) {
  return view.shotAt ? ui.deadlyNote(`Bust a streak of ${view.shotAt} or more: take a shot`) : '';
}

function outcomeRow(id, o, view, ui) {
  const { html } = ui;
  const right = o.res === 'cash'
    ? ui.scoreDelta(o.banked, { key: `hl-${view.gameKey}-${view.round}-${id}` })
    : o.res === 'lose' ? html`<span class="hl-bust">Bust</span>`
      : o.res === 'idle' ? html`<small>sat out</small>`
        : html`<b>${o.pot}</b><small>pot</small>`;
  return html`<li class="hl-row hl-${o.res}">
    ${ui.avatar(id, 40)}
    <div class="hl-who"><b>${ui.name(id)}</b><span>${callText(o.call)}${o.jackpot ? ' · jackpot +10' : ''}</span></div>
    <div class="hl-out">${right}</div>
    ${o.forfeit ? html`<p class="hl-forfeit">Forfeit: ${o.forfeit}</p>` : ''}
  </li>`;
}

const ORDER = { win: 0, cash: 1, push: 2, idle: 3, lose: 4 };

function revealScreen(view, ui) {
  const { html } = ui;
  const r = view.reveal;
  const ids = view.players.filter((id) => r.outcomes[id]).sort((a, b) => ORDER[r.outcomes[a].res] - ORDER[r.outcomes[b].res]);
  return html`<div class="tv-stage hl-stage">
    <p class="tv-sub">${roundLabel(view)}${r.reshuffled ? ' · fresh shoe' : ''}</p>
    <div class="hl-flip">
      ${table(view, ui, r.gate)}
      <span class="hl-arrow" aria-hidden="true"></span>
      ${ui.reveal(card(r.card, ui, 'hl-landed'), { key: `hl-${view.gameKey}-${view.round}`, hold: 1100 })}
    </div>
    <ul class="hl-rows">${ids.map((id) => outcomeRow(id, r.outcomes[id], view, ui))}</ul>
    ${r.drinks.length ? ui.drinks(r.drinks) : ''}
    ${ui.scores(view.scores)}
    ${counting(view, ui)}
  </div>`;
}

function finalScreen(view, ui) {
  const { html } = ui;
  const board = view.final.board;
  const best = board.length ? board[0].score : 0;
  const tops = board.filter((r) => r.score === best).map((r) => r.id);
  return html`<div class="tv-stage hl-stage">
    ${ui.winner(tops, { sub: ui.plural(best, 'point'), key: `hl-final-${view.gameKey}` })}
    ${ui.scores(board)}
  </div>`;
}

function board(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage hl-stage">
    <p class="tv-sub">${roundLabel(view)}</p>
    <h2 class="q">${PROMPT[view.kind]}</h2>
    <div class="hl-felt">
      ${table(view, ui)}
      ${counting(view, ui)}
    </div>
    ${seats(view, ui)}
    ${deadlyNote(view, ui)}
  </div>`;
}

export function player(view, ui) {
  const { html } = ui;
  if (view.phase === 'reveal') return revealScreen(view, ui);
  if (view.phase === 'final') return finalScreen(view, ui);
  if (!view.me) {
    return html`<div class="tv-stage hl-stage">
      <p class="tv-sub">${roundLabel(view)}</p>
      ${table(view, ui)}
      <div class="state-card">${ui.icon('users', 36)}<h2>You are in from the next card</h2></div>
    </div>`;
  }
  return html`<div class="tv-stage hl-stage">
    <p class="tv-sub">${roundLabel(view)}</p>
    ${table(view, ui)}
    <h2 class="q">${PROMPT[view.kind]}</h2>
    ${picks(view, ui)}
    ${mine(view, ui)}
    ${exact(view, ui)}
    ${deadlyNote(view, ui)}
    ${counting(view, ui)}
  </div>`;
}

export function tv(view, ui) {
  if (view.phase === 'reveal') return revealScreen(view, ui);
  if (view.phase === 'final') return finalScreen(view, ui);
  return board(view, ui);
}
