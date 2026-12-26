// Kings Cup views. Pure functions of (view, ui) returning markup; buttons with
// data-act dispatch actions (see docs/GAME-MODULES.md). One table() serves the
// TV, the shared one-phone screen and every phone; what differs is who may tap.

const SUIT = { S: '♠︎', H: '♥︎', D: '♦︎', C: '♣︎' };
const NO_DRINK_CHAIN = 'Everyone holds a silly pose from the drawer on. Nobody relaxes before the player ahead of them.';

function nameList(ids, ui) {
  if (!ids.length || ids.length > 3) return null;
  const n = ids.map((id) => ui.name(id));
  const s = n.length === 1 ? n[0] : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
  return s.length > 30 ? null : s;
}

function ruleText(card, ui) {
  return card.kind === 'waterfall' && !ui.drinking ? NO_DRINK_CHAIN : card.text;
}

// Who may tap for the drawer: the drawer on their own phone, the host on the shared screen.
const drives = (view, ui) => ui.surface === 'shared' || (ui.surface === 'player' && view.me && view.me === view.card.by);

function cardFace(view, ui) {
  const { html } = ui;
  const c = view.card;
  return html`<div class="kc-card ${c.suit === 'H' || c.suit === 'D' ? 'red' : ''}">
    <span class="kc-rank">${c.rank}<i>${SUIT[c.suit]}</i></span>
    <div class="kc-face"><h2>${c.title}</h2><p>${ruleText(c, ui)}</p></div>
  </div>`;
}

function deckPile(view, ui) {
  const { html } = ui;
  return html`<div class="kc-pile" aria-label="${view.left} cards left"><span></span><span></span><span></span><b>${view.left}</b></div>`;
}

function kings(view, ui) {
  const { html } = ui;
  return html`<div class="kc-kings ${view.lastKing ? 'hot' : ''}" aria-label="${view.cup} of 4 kings poured">${[0, 1, 2, 3].map((i) => html`<span class="${i < view.cup ? 'on' : ''}">${ui.icon('crown', 18)}</span>`)}</div>`;
}

/* the rail: pinned rules, mates, the cup */

function ruleRow(view, ui, r) {
  const { html } = ui;
  const mine = ui.surface === 'shared' || view.me === r.owner;
  const text = r.kind === 'master' ? `${ui.name(r.owner)} is Question Master: answer their question and you pay up` : r.text;
  const others = view.players.filter((id) => id !== r.owner);
  return html`<li class="kc-rule ${r.kind}">
    <div class="kc-rule-head">${ui.avatar(r.owner, 28)}<span>${text}</span></div>
    ${mine ? html`<details class="kc-catch"><summary>Caught someone</summary>
      <div class="kc-catch-grid">${others.map((id) => html`<button class="chip" data-act="caught" data-payload='${JSON.stringify({ rule: r.id, player: id })}' data-confirm="Caught ${ui.name(id)}?">${ui.name(id)}</button>`)}</div>
    </details>` : ''}
  </li>`;
}

function rail(view, ui) {
  const { html } = ui;
  return html`<section class="kc-rail">
    ${kings(view, ui)}
    ${ui.deadlyNote('The fourth king takes a shot')}
    ${view.rules.length ? html`<ul class="kc-rules">${view.rules.map((r) => ruleRow(view, ui, r))}</ul>` : ''}
    ${view.mates.length ? html`<div class="kc-mates">${view.mates.map(([a, b]) => html`<span class="kc-mate">${ui.avatar(a, 28)}${ui.icon('plus', 14)}${ui.avatar(b, 28)}</span>`)}</div>` : ''}
  </section>`;
}

/* controls */

function pickGrid(view, ui, act, ids, label) {
  const { html } = ui;
  return html`<div class="pick-grid">${ids.map((id) => html`<button class="pick" data-act="${act}" data-arg="${id}" data-confirm="${label ? `${label} ${ui.name(id)}?` : ''}">${ui.avatar(id, 44)}<span>${ui.name(id)}</span></button>`)}</div>`;
}

function chain(view, ui) {
  const { html } = ui;
  const p = view.play;
  return html`<ol class="kc-chain">${p.order.map((id, i) => {
    const done = p.stopped.includes(id);
    const may = !done && (i === 0 || p.stopped.includes(p.order[i - 1]));
    return html`<li class="${done ? 'done' : may ? 'may' : ''}">${ui.avatar(id, 36)}<span>${ui.name(id)}</span>${done ? ui.icon('check', 16) : ''}</li>`;
  })}</ol>`;
}

function waterfall(view, ui) {
  const { html } = ui;
  const p = view.play;
  let action = '';
  if (ui.surface === 'shared') {
    const next = p.order.find((id) => !p.stopped.includes(id));
    action = next ? html`<button class="btn btn-primary btn-xl" data-act="stop" data-arg="${next}">${ui.name(next)} stopped</button>` : '';
  } else if (view.me) {
    const i = p.order.indexOf(view.me);
    if (p.stopped.includes(view.me)) action = html`<p class="waiting-line">${ui.icon('check', 18)} You stopped</p>`;
    else if (i === 0 || p.stopped.includes(p.order[i - 1])) action = html`<button class="btn btn-primary btn-xl" data-act="stop">I stopped</button>`;
    else action = html`<button class="btn btn-secondary btn-xl" disabled>Wait for ${ui.name(p.order[i - 1])} to stop</button>`;
  }
  return html`<div class="kc-body">${chain(view, ui)}${action}${view.timer ? html`<p class="waiting-line kc-clock">${ui.countdown(view.timer)}</p>` : ''}</div>`;
}

function race(view, ui) {
  const { html } = ui;
  const p = view.play;
  const note = view.shotLive ? ui.deadlyNote('The slowest phone takes a shot') : '';
  if (p.step === 'judge') {
    return html`<div class="kc-body">
      ${ui.countIn({ key: `race-${view.drawn}` })}
      <h2 class="q kc-action">${p.action}</h2>
      <h3 class="sec">Who was slowest?</h3>
      ${pickGrid(view, ui, 'callSlowest', view.players, 'Slowest was')}
      <button class="btn btn-secondary" data-act="callSlowest" data-payload="null">Nobody, it was a tie</button>
      ${note}
    </div>`;
  }
  const go = p.step === 'go';
  if (ui.surface === 'tv') {
    return html`<div class="kc-body">
      <h2 class="kc-pad ${go ? 'go' : 'wait'} static">${go ? p.action : 'Get ready'}</h2>
      ${go ? ui.roster(view.players, { mark: p.taps }) : ''}
      ${note}
    </div>`;
  }
  if (!view.me) return html`<div class="kc-body"><h2 class="kc-pad ${go ? 'go' : 'wait'} static">${go ? p.action : 'Get ready'}</h2></div>`;
  if (p.mine === 'early') return html`<div class="kc-body"><h2 class="kc-pad bad static">Jumped the gun</h2>${note}</div>`;
  if (p.mine === 'tapped') return html`<div class="kc-body"><h2 class="kc-pad done static">${ui.icon('check', 40)} In ${p.taps.indexOf(view.me) + 1}${p.taps.indexOf(view.me) === 0 ? 'st' : p.taps.indexOf(view.me) === 1 ? 'nd' : p.taps.indexOf(view.me) === 2 ? 'rd' : 'th'}</h2>${ui.roster(view.players, { mark: p.taps })}${note}</div>`;
  return html`<div class="kc-body">
    <button class="kc-pad ${go ? 'go' : 'wait'}" data-act="tap">${go ? p.action : 'Wait for it'}</button>
    ${note}
  </div>`;
}

function point(view, ui) {
  const { html } = ui;
  const p = view.play;
  const head = html`<h2 class="q kc-prompt">${p.prompt}</h2>`;
  if (ui.surface === 'shared') return html`<div class="kc-body">${head}${pickGrid(view, ui, 'accuse', view.players, 'Everyone points at')}<button class="btn btn-secondary" data-act="accuse" data-payload="null">Nobody stood out</button></div>`;
  if (ui.surface === 'tv' || !view.me) return html`<div class="kc-body">${head}<p class="tv-sub">Point on your phone</p>${ui.roster(view.players, { mark: p.voted })}${view.timer ? html`<p class="waiting-line kc-clock">${ui.countdown(view.timer)}</p>` : ''}</div>`;
  return html`<div class="kc-body">${head}
    <div class="pick-grid">${view.players.filter((id) => id !== view.me).map((id) => html`<button class="pick ${p.mine === id ? 'on' : ''}" data-act="vote" data-arg="${id}" aria-pressed="${p.mine === id}">${ui.avatar(id, 44)}<span>${ui.name(id)}</span></button>`)}</div>
    <p class="waiting-line">${p.mine ? html`${ui.icon('check', 18)} Pointing at ${ui.name(p.mine)}. ` : ''}${p.voted.length} of ${view.players.length} in</p>
    ${view.timer ? html`<p class="waiting-line kc-clock">${ui.countdown(view.timer)}</p>` : ''}
  </div>`;
}

function trait(view, ui) {
  const { html } = ui;
  const p = view.play;
  const head = html`<h2 class="q kc-prompt">${p.prompt}</h2>`;
  if (ui.surface === 'shared') {
    return html`<div class="kc-body">${head}<div class="pick-grid">${view.players.map((id) => html`<button class="pick ${p.hits.includes(id) ? 'on' : ''}" data-act="toggle" data-arg="${id}" aria-pressed="${p.hits.includes(id)}">${ui.avatar(id, 44)}<span>${ui.name(id)}</span></button>`)}</div></div>`;
  }
  if (ui.surface === 'tv' || !view.me) return html`<div class="kc-body">${head}<p class="tv-sub">Answer on your phone</p>${ui.roster(view.players, { mark: p.answered })}${view.timer ? html`<p class="waiting-line kc-clock">${ui.countdown(view.timer)}</p>` : ''}</div>`;
  return html`<div class="kc-body">${head}
    <div class="pick-grid kc-yesno">
      <button class="pick ${p.mine === true ? 'on' : ''}" data-act="answer" data-payload="true" aria-pressed="${p.mine === true}">${ui.icon('check', 24)}<span>That's me</span></button>
      <button class="pick ${p.mine === false ? 'on' : ''}" data-act="answer" data-payload="false" aria-pressed="${p.mine === false}">${ui.icon('minus', 24)}<span>Not me</span></button>
    </div>
    <p class="waiting-line">${p.mine !== null ? html`${ui.icon('check', 18)} Answer in. ` : ''}${p.answered.length} of ${view.players.length} answered</p>
    ${view.timer ? html`<p class="waiting-line kc-clock">${ui.countdown(view.timer)}</p>` : ''}
  </div>`;
}

function turns(view, ui) {
  const { html } = ui;
  const p = view.play;
  const mine = ui.surface === 'player' && view.me === p.at;
  const label = p.mode === 'rhyme' ? 'Rhymes with' : 'Name one';
  const buttons = ui.surface === 'shared'
    ? html`<button class="btn btn-primary btn-xl" data-act="said">${ui.name(p.at)} said one</button><button class="btn btn-danger" data-act="bust" data-confirm="${ui.name(p.at)} is out?">Bust ${ui.name(p.at)}</button>`
    : mine
      ? html`<button class="btn btn-primary btn-xl" data-act="said">Said one</button>`
      : view.me ? html`<button class="btn btn-ghost" data-act="bust" data-confirm="Call ${ui.name(p.at)} out?">Bust ${ui.name(p.at)}</button>` : '';
  return html`<div class="kc-body">
    <p class="tv-sub">${label}</p>
    <h2 class="q kc-subject">${p.subject}</h2>
    <div class="kc-speaker">${ui.avatar(p.at, 72)}<strong>${mine ? 'Your turn' : `${ui.name(p.at)}'s turn`}</strong>${view.timer ? ui.countdown(view.timer, { ring: true, size: 72 }) : ''}</div>
    ${buttons}
    <p class="waiting-line">Lap ${Math.min(3, Math.floor(p.count / p.order.length) + 1)} of 3</p>
  </div>`;
}

function ruleMaker(view, ui) {
  const { html } = ui;
  if (drives(view, ui)) {
    return html`<div class="kc-body"><form class="kc-form" data-act="makeRule">
      <label class="sec" for="kc-rule">Your rule</label>
      <input id="kc-rule" name="text" maxlength="80" autocomplete="off" required data-draft="kc-rule-${view.drawn}" placeholder="No pointing">
      <button class="btn btn-primary btn-xl" type="submit">Pin it</button>
    </form></div>`;
  }
  return html`<div class="kc-body"><p class="lead-line big">${ui.name(view.card.by)} is writing a rule</p></div>`;
}

function picker(view, ui, mate) {
  const { html } = ui;
  if (drives(view, ui)) return html`<div class="kc-body"><h3 class="sec">${mate ? 'Pick your mate' : 'Who pays up?'}</h3>${pickGrid(view, ui, 'choose', view.players.filter((id) => id !== view.card.by))}</div>`;
  return html`<div class="kc-body"><p class="lead-line big">${ui.name(view.card.by)} is picking</p></div>`;
}

function pourer(view, ui) {
  const { html } = ui;
  return html`<div class="kc-body">
    <div class="kc-cup" style="--fill:${(view.cup + 1) / 4}">${ui.icon('glass', 56)}</div>
    ${drives(view, ui) ? html`<button class="btn btn-primary btn-xl" data-act="pour">${view.cup === 3 ? 'Drink the cup' : 'Pour'}</button>` : html`<p class="lead-line big">${ui.name(view.card.by)} pours</p>`}
  </div>`;
}

function playBody(view, ui) {
  switch (view.play && view.play.kind) {
    case 'waterfall': return waterfall(view, ui);
    case 'pick': return picker(view, ui, false);
    case 'mate': return picker(view, ui, true);
    case 'race': return race(view, ui);
    case 'point': return point(view, ui);
    case 'trait': return trait(view, ui);
    case 'turns': return turns(view, ui);
    case 'rule': return ruleMaker(view, ui);
    case 'pour': return pourer(view, ui);
    default: return '';
  }
}

/* result and finale */

function detail(view, ui) {
  const { html } = ui;
  const d = view.result.detail;
  if (!d) return '';
  if (d.votes && Object.keys(d.votes).length) {
    return html`<ul class="kc-votes">${Object.entries(d.votes).map(([v, t]) => html`<li>${ui.avatar(v, 24)}<span>${ui.name(v)}</span>${ui.icon('back', 14)}<span class="${(d.winners || []).includes(t) ? 'hit' : ''}">${ui.name(t)}</span></li>`)}</ul>`;
  }
  if (d.hits && d.hits.length) return ui.roster(d.hits, { mark: d.hits, size: 36 });
  if (d.taps && d.taps.length) return html`<ol class="kc-order">${d.taps.map((id) => html`<li>${ui.avatar(id, 28)}<span>${ui.name(id)}</span></li>`)}</ol>`;
  return '';
}

function drawButton(view, ui) {
  const { html } = ui;
  const mine = ui.surface === 'shared' || view.me === view.drawer;
  return mine
    ? html`<button class="btn btn-primary btn-xl kc-draw" data-act="draw">${ui.surface === 'shared' ? `${ui.name(view.drawer)} draws` : 'Draw a card'}</button>`
    : html`<p class="lead-line big">${ui.name(view.drawer)} draws next</p>`;
}

function result(view, ui) {
  const { html } = ui;
  const r = view.result;
  return html`<div class="kc-body kc-result">
    <p class="kc-mini">${view.card.rank}${SUIT[view.card.suit]} ${view.card.title}</p>
    <h2 class="kc-headline">${r.headline}</h2>
    ${detail(view, ui)}
    ${ui.drinks(r.drinks)}
    ${ui.surface === 'tv' ? '' : ui.scores(view.scores, { limit: 3, prev: r.prev })}
    ${view.phase === 'result' ? drawButton(view, ui) : ''}
  </div>`;
}

function finalScreen(view, ui) {
  const { html } = ui;
  const f = view.final;
  const top = f.board.length ? f.board[0].score : 0;
  const winners = top > 0 ? f.board.filter((r) => r.score === top).map((r) => r.id) : [];
  return html`<div class="kc-body kc-final">
    <div class="kc-fl">
      ${ui.reveal(html`<div class="kc-finale"><div class="kc-cup full">${ui.icon('glass', 72)}</div><h2 class="kc-headline">${ui.name(f.drawer)} drinks the cup</h2></div>`, { key: 'cup', hold: 1400 })}
      ${ui.drinks(f.drinks)}
    </div>
    <div class="kc-fr">
      ${winners.length ? ui.winner(winners, { title: 'Sharpest of the night', sub: ui.plural(top, 'point'), key: 'over' }) : ''}
      ${ui.scores(f.board, { prev: f.prev, limit: ui.surface === 'tv' ? 6 : undefined })}
    </div>
  </div>`;
}

/* surfaces */

function table(view, ui) {
  const { html } = ui;
  if (view.phase === 'final') return finalScreen(view, ui);
  if (view.phase === 'draw') {
    return html`<div class="kc-body">${deckPile(view, ui)}${drawButton(view, ui)}</div>`;
  }
  if (view.phase === 'result') return result(view, ui);
  const card = ui.surface === 'player' ? cardFace(view, ui) : ui.reveal(cardFace(view, ui), { key: `card-${view.drawn}`, hold: 900 });
  return html`<div class="kc-body kc-play">${card}${playBody(view, ui)}</div>`;
}

export function player(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage kc-stage">
    ${table(view, ui)}
    ${view.phase === 'final' ? '' : rail(view, ui)}
    ${ui.surface !== 'player' || view.me || view.phase === 'final' ? '' : html`<p class="waiting-line">${ui.icon('users', 18)} You are in from the next card</p>`}
  </div>`;
}

export function tv(view, ui) {
  const { html } = ui;
  if (ui.surface === 'shared') return player(view, ui);
  return html`<div class="tv-stage kc-stage">${table(view, ui)}</div>${view.phase === 'final' ? '' : html`<aside class="tv-side">${rail(view, ui)}${view.scores.some((r) => r.score > 0) ? ui.scores(view.scores, { limit: 5 }) : ''}</aside>`}`;
}

// The one-line "what do I do now" strip under the top bar on phones.
export function now(view, ui) {
  const shared = ui.surface === 'shared';
  const host = shared || ui.isHost;
  const p = view.play;
  if (view.phase === 'final') return host ? { text: 'Cup drunk. Play again or see the standings', tone: 'act' } : { text: 'Cup drunk. Host picks what is next', tone: 'watch' };
  if (view.phase === 'draw' || view.phase === 'result') {
    if (shared) return { text: `Pass the phone to ${ui.name(view.drawer)} and tap draw`, tone: 'act' };
    if (view.me === view.drawer) return { text: 'Your draw: tap the button', tone: 'act' };
    return { text: `${ui.name(view.drawer)} draws next`, tone: 'watch' };
  }
  const by = view.card.by;
  const mine = shared || view.me === by;
  switch (p.kind) {
    case 'waterfall': {
      if (shared) return { text: 'Tap each player as they stop', tone: 'act' };
      if (!view.me) return { text: 'Watch the chain', tone: 'watch' };
      const i = p.order.indexOf(view.me);
      if (p.stopped.includes(view.me)) return { text: 'You stopped. Wait for the rest', tone: 'wait' };
      return i === 0 || p.stopped.includes(p.order[i - 1]) ? { text: 'Drink, then tap when you stop', tone: 'act' } : { text: `Keep going until ${ui.name(p.order[i - 1])} stops`, tone: 'wait' };
    }
    case 'pick': return mine ? { text: 'Pick who pays up', tone: 'act' } : { text: `${ui.name(by)} is picking`, tone: 'watch' };
    case 'mate': return mine ? { text: 'Pick your mate', tone: 'act' } : { text: `${ui.name(by)} is picking a mate`, tone: 'watch' };
    case 'race':
      if (p.step === 'judge') return { text: 'Everyone go, then tap the slowest', tone: 'act' };
      if (!view.me) return { text: 'Watch the race', tone: 'watch' };
      if (p.mine) return { text: 'You are in. Wait for the rest', tone: 'wait' };
      return p.step === 'go' ? { text: 'Tap now', tone: 'act' } : { text: 'Wait for green. Early taps pay up', tone: 'wait' };
    case 'point':
      if (shared) return { text: 'Everyone point, then tap who got most', tone: 'act' };
      if (!view.me) return { text: 'Watch the votes', tone: 'watch' };
      if (!p.mine) return { text: 'Point at someone', tone: 'act' };
      return { text: `Pointing in. Waiting for ${nameList(view.players.filter((id) => !p.voted.includes(id)), ui) || 'the rest'}`, tone: 'wait' };
    case 'trait':
      if (shared) return { text: 'Tap everyone it is true for, then Done', tone: 'act' };
      if (!view.me) return { text: 'Watch the answers', tone: 'watch' };
      return p.mine === null ? { text: 'Tap That is me or Not me. Nobody sees', tone: 'act' } : { text: 'Answer in. Waiting for the rest', tone: 'wait' };
    case 'turns':
      if (shared) return { text: `${ui.name(p.at)} is on. Tap Said one or Bust`, tone: 'act' };
      if (view.me === p.at) return { text: 'Your turn: say one, then tap', tone: 'act' };
      return { text: `${ui.name(p.at)} is on. Bust them if they stall`, tone: 'watch' };
    case 'rule': return mine ? { text: 'Write a rule and pin it', tone: 'act' } : { text: `${ui.name(by)} is writing a rule`, tone: 'watch' };
    case 'pour': return mine ? { text: 'Tap to pour into the cup', tone: 'act' } : { text: `${ui.name(by)} pours`, tone: 'watch' };
    default: return null;
  }
}
