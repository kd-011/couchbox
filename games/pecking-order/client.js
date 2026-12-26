// Pecking Order views. The line-up is the whole game: one list of cards that
// every phone drags and the TV mirrors. See games/tune-in/client.js for the
// pattern this follows: a persisted DOM node (data-keep) repainted from
// mount(), driven by a hidden data-act proxy button, so a mid-drag gesture
// survives a re-render pushed by somebody else's move.

const STEP_MIN = 250;
const STEP_MAX = 750;
const LEAD = 500;

const tagOf = (c) => (c.tag ? ` ${c.tag}` : '');

// How long each card takes to turn over: the whole reveal fits inside the
// shared reveal's four-second cover however many cards there are.
const stepFor = (n) => Math.max(STEP_MIN, Math.min(STEP_MAX, Math.floor(3500 / Math.max(1, n))));

function lives(view, ui, result) {
  const { html } = ui;
  const pips = [];
  // The k-th wrong card, lowest number first, takes the next pip off the end.
  const drain = new Map();
  if (result) {
    const step = stepFor(result.cards.length);
    let k = 0;
    for (const c of result.cards) {
      if (c.ok) continue;
      const pip = result.before - 1 - k;
      if (pip >= result.lives) drain.set(pip, LEAD + c.rank * step);
      k += 1;
    }
  }
  const have = result ? result.before : view.lives;
  for (let i = 0; i < view.maxLives; i++) {
    const delay = drain.get(i);
    pips.push(html`<i class="po-pip ${i < (result ? result.lives : view.lives) ? 'on' : delay !== undefined ? 'drain' : i < have ? 'on' : ''}" ${delay !== undefined ? html`style="--d:${delay}ms"` : ''}></i>`);
  }
  return html`<div class="po-lives" role="img" aria-label="${ui.plural(result ? result.lives : view.lives, 'life')} left">${pips}</div>`;
}

function topbar(view, ui, result) {
  const { html } = ui;
  return html`<div class="po-top"><span class="po-round">Round ${view.round} of ${view.rounds}</span>${lives(view, ui, result)}</div>`;
}

function theme(view, ui) {
  const { html } = ui;
  return html`<h2 class="po-topic">${view.theme.topic}</h2>`;
}

function scale(view, ui) {
  const { html } = ui;
  return html`<div class="po-scale"><span>${view.theme.low}</span><i aria-hidden="true"></i><span>${view.theme.high}</span></div>`;
}

function tile(view, ui, c, opts = {}) {
  const { html } = ui;
  const mineN = opts.mine ? opts.mine.get(c.id) : undefined;
  const r = opts.result;
  const cls = ['po-tile', mineN !== undefined ? 'mine' : '', r ? (c.ok ? 'ok' : 'bad') : ''].filter(Boolean).join(' ');
  return html`<li class="${cls}" data-id="${c.id}"${opts.drag ? html` tabindex="0"` : ''}${r ? html` style="--d:${LEAD + c.rank * opts.step}ms"` : ''}>
    ${opts.drag ? html`<span class="po-grip" aria-label="Drag ${ui.name(c.owner)}${tagOf(c)} to move" title="Drag to move"><i></i><i></i><i></i></span>` : ''}
    <span class="po-who">${ui.avatar(c.owner, opts.size || 36)}<b>${ui.name(c.owner)}${tagOf(c)}</b></span>
    ${c.clue ? html`<span class="po-clue">${c.clue}</span>` : ''}
    ${mineN !== undefined && !r ? html`<span class="po-mine-n" aria-label="Your number">${mineN}</span>` : ''}
    ${r ? html`<span class="po-num">${c.n}</span>` : ''}
  </li>`;
}

function orderedCards(view) {
  const byId = new Map(view.cards.map((c) => [c.id, c]));
  return view.placed.map((id) => byId.get(id)).filter(Boolean);
}

function mineMap(view) {
  return new Map((view.mine || []).map((m) => [m.id, m.n]));
}

// The tiles inside the list. Also what mount() repaints a kept list with.
function tiles(view, ui, drag) {
  const mine = mineMap(view);
  return orderedCards(view).map((c) => tile(view, ui, c, { drag, mine }));
}

function line(view, ui, inner) {
  const { html } = ui;
  return html`<div class="po-line"><span class="po-end po-end-low">${view.theme.low}</span>${inner}<span class="po-end po-end-high">${view.theme.high}</span></div>`;
}

function canDragHere(view, ui) {
  if (view.phase !== 'order') return false;
  if (view.mode === 'pass') return ui.surface === 'shared';
  return ui.surface === 'player' && !!view.me;
}

function liveList(view, ui) {
  const { html } = ui;
  return line(view, ui, html`<ol class="po-list po-live" data-keep="po-order" aria-label="The flock in order, lowest to highest">${tiles(view, ui, true)}</ol>
    <button type="button" class="po-proxy" data-act="move" hidden aria-hidden="true" tabindex="-1"></button>`);
}

function staticList(view, ui) {
  const { html } = ui;
  return line(view, ui, html`<ol class="po-list" aria-label="The flock in order, lowest to highest">${tiles(view, ui, false)}</ol>`);
}

const topIds = (view) => {
  const top = view.scores.length ? view.scores[0].score : 0;
  return top ? view.scores.filter((x) => x.score === top).map((x) => x.id) : [];
};

function headline(view) {
  const r = view.result;
  if (view.over && r.outcome === 'won') return { text: 'The flock made it', kind: 'good' };
  if (r.outcome === 'lost') return { text: 'Plucked', kind: 'bad' };
  if (r.perfect) return { text: 'Perfect flock', kind: 'good' };
  return { text: `${r.lost} out of place`, kind: 'bad' };
}

function resultBlock(view, ui) {
  const { html } = ui;
  const r = view.result;
  const step = stepFor(r.cards.length);
  const cards = [...r.cards].sort((a, b) => a.placed - b.placed);
  const total = LEAD + r.cards.length * step;
  const key = `po-${view.round}-${r.cards.map((c) => c.n).join('.')}`;
  const h = headline(view);
  const winners = view.over && r.outcome === 'won' ? topIds(view) : [];
  return html`<div class="po-result">
    ${topbar(view, ui, r)}
    ${theme(view, ui)}
    ${line(view, ui, html`<ol class="po-list po-reveal" aria-label="The flock in order, lowest to highest">${cards.map((c) => tile(view, ui, c, { result: true, step }))}</ol>`)}
    ${ui.reveal(html`<div class="po-verdict">
      <h2 class="po-band ${h.kind}" ${r.perfect && !view.over ? html`data-fx="confetti" data-fx-key="po-perfect-${key}"` : ''}>${h.text}</h2>
    </div>`, { key, hold: Math.min(4000, total) })}
    <div class="po-after" style="--t:${Math.min(4000, total) + 400}ms">
      ${ui.drinks(r.drinks)}
      ${winners.length ? ui.winner(winners, { title: 'Top bird', sub: ui.plural(view.scores[0].score, 'card'), key: `po-over-${view.round}-${view.scores.map((x) => `${x.id}.${x.score}`).join('-')}` }) : ''}
      ${ui.scores(view.scores, { limit: 8, prev: view.prevScores })}
    </div>
  </div>`;
}

function clueForm(view, ui) {
  const { html } = ui;
  const done = view.ready.includes(view.me);
  const cards = view.mine || [];
  return html`<form class="po-clue-form" data-act="ready">
    ${cards.map((c) => html`<div class="po-mine">
      <span class="po-mine-tag">${cards.length > 1 ? `Card ${c.tag}` : 'Your number'}</span>
      <strong class="po-mine-big">${c.n}</strong>
      <input class="input" type="text" name="${c.id}" value="${c.clue || ''}" placeholder="Type a clue, or say it out loud" maxlength="40" autocomplete="off" aria-label="Clue for ${c.n}" data-draft="po-${view.round}-${c.id}">
    </div>`)}
    <button class="btn btn-primary btn-xl" type="submit">${done ? 'Update my clue' : view.mode === 'pass' ? 'Got it, hide my number' : 'Ready'}</button>
  </form>`;
}

export function player(view, ui) {
  const { html } = ui;
  if (!view.me) return html`<div class="state-card"><h2>Watching this round</h2><p>You'll be dealt in next round.</p></div>`;
  if (view.phase === 'result') return html`<div class="tv-stage">${resultBlock(view, ui)}</div>`;
  if (view.phase === 'clue') {
    const pending = view.players.filter((id) => !view.ready.includes(id));
    return html`<div class="tv-stage">
      ${topbar(view, ui)}
      ${theme(view, ui)}
      ${scale(view, ui)}
      ${clueForm(view, ui)}
      ${view.mode === 'room' && view.ready.includes(view.me) && pending.length ? html`<p class="tv-sub">Still looking: ${pending.map((id) => ui.name(id)).join(', ')}</p>` : ''}
    </div>`;
  }
  return html`<div class="tv-stage">
    ${topbar(view, ui)}
    ${theme(view, ui)}
    ${liveList(view, ui)}
    ${!ui.isHost ? html`<button type="button" class="btn btn-primary btn-xl" data-act="lock" data-confirm="Lock in this order? No changes after.">Lock it in</button>` : ''}
    ${ui.deadlyNote('The card that costs the last life sends its pair for a shot')}
  </div>`;
}

export function tv(view, ui) {
  const { html } = ui;
  const shared = ui.surface === 'shared';
  const side = ui.surface === 'tv' && view.scores.some((x) => x.score) ? html`<aside class="tv-side">${ui.scores(view.scores, { limit: 8, prev: view.phase === 'result' ? view.prevScores : null })}</aside>` : '';

  if (view.phase === 'result') return html`<div class="tv-stage">${resultBlock(view, ui)}</div>${side}`;

  if (view.phase === 'clue') {
    return html`<div class="tv-stage">
      ${topbar(view, ui)}
      ${theme(view, ui)}
      ${scale(view, ui)}
      <h3 class="po-cue">${shared ? 'Pass the phone round' : 'Look at your phone, then give a clue'}</h3>
      ${ui.roster(view.players, { mark: view.ready })}
    </div>${side}`;
  }

  return html`<div class="tv-stage">
    ${topbar(view, ui)}
    ${theme(view, ui)}
    ${shared ? liveList(view, ui) : staticList(view, ui)}
    ${ui.deadlyNote('The card that costs the last life sends its pair for a shot')}
  </div>${side}`;
}

/* the drag: local-first feedback, proxy data-act */

function fireProxy(el, payload) {
  const btn = el.querySelector('.po-proxy[data-act="move"]');
  if (!btn || btn.classList.contains('busy')) return;
  btn.dataset.payload = JSON.stringify(payload);
  btn.click();
}

function move(el, list, tile, to) {
  const tiles = [...list.children];
  const from = tiles.indexOf(tile);
  if (from === -1 || to === from || to < 0 || to >= tiles.length) return false;
  list.dataset.sig = '';
  list.insertBefore(tile, to > from ? tiles[to].nextSibling : tiles[to]);
  fireProxy(el, { id: tile.dataset.id, to });
  return true;
}

export function mount(el, view, ui) {
  const list = el.querySelector('.po-live');
  if (!list) return;
  const drag = canDragHere(view, ui);

  // Repaint from the authoritative order unless a local drag is mid-flight.
  const sig = JSON.stringify([view.placed, view.cards.map((c) => c.clue), (view.mine || []).map((m) => m.n), drag]);
  if (list.dataset.dragging !== '1' && list.dataset.sig !== sig) {
    const active = document.activeElement;
    const keep = active && list.contains(active) && active.dataset ? active.dataset.id : null;
    list.innerHTML = String(ui.html`${tiles(view, ui, drag)}`);
    list.dataset.sig = sig;
    if (keep) { const t = list.querySelector(`.po-tile[data-id="${CSS.escape(keep)}"]`); if (t) t.focus({ preventScroll: true }); }
  }
  if (!drag || list.dataset.wired) return;
  list.dataset.wired = '1';

  // Arrow keys on a focused card move it one place.
  list.addEventListener('keydown', (e) => {
    const tile = e.target.closest && e.target.closest('.po-tile');
    const dir = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key];
    if (!tile || dir === undefined) return;
    e.preventDefault();
    const at = [...list.children].indexOf(tile);
    if (move(el, list, tile, at + dir)) tile.focus({ preventScroll: true });
  });

  let g = null;
  list.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest && e.target.closest('.po-grip');
    if (!grip || (e.button !== undefined && e.button !== 0)) return;
    const tile = grip.closest('.po-tile');
    const rects = [...list.children].map((t) => t.getBoundingClientRect());
    const at = [...list.children].indexOf(tile);
    e.preventDefault();
    try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    list.dataset.dragging = '1';
    tile.classList.add('lifted');
    g = { grip, tile, rects, at, y0: e.clientY, to: at };
  });
  list.addEventListener('pointermove', (e) => {
    if (!g) return;
    e.preventDefault();
    const dy = e.clientY - g.y0;
    const mid = g.rects[g.at].top + g.rects[g.at].height / 2 + dy;
    let to = 0;
    g.rects.forEach((r, i) => { if (i !== g.at && r.top + r.height / 2 < mid) to += 1; });
    g.to = to;
    g.tile.style.transform = `translateY(${dy}px)`;
    const h = g.rects[g.at].height + 8;
    [...list.children].forEach((t, i) => {
      if (i === g.at) return;
      const shift = i < g.at && i >= to ? h : i > g.at && i <= to ? -h : 0;
      t.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  });
  const end = (e) => {
    if (!g) return;
    e.preventDefault();
    const { tile, to } = g;
    g = null;
    for (const t of list.children) t.style.transform = '';
    tile.classList.remove('lifted');
    delete list.dataset.dragging;
    move(el, list, tile, to);
  };
  list.addEventListener('pointerup', end);
  list.addEventListener('pointercancel', end);
}

/* the "what do I do right now" strip */

function waitingFor(ids, ui) {
  if (!ids.length) return 'Waiting for the others';
  if (ids.length > 3) return `Waiting for ${ids.length} more players`;
  const names = ids.map((id) => ui.name(id));
  return `Waiting for ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`}`;
}

export function now(view, ui) {
  if (view.phase === 'result') {
    if (ui.isHost) return { text: view.over ? 'Game over. Tap Standings when ready' : "Tap Next round when you're ready", tone: 'act' };
    return { text: view.over ? 'Game over. The host shows the standings' : 'Round over. The host starts the next one', tone: 'wait' };
  }
  if (ui.surface === 'shared') {
    if (view.phase === 'clue') return { text: 'Pass the phone round', tone: 'act' };
    return { text: 'Drag into order, then tap Lock it in', tone: 'act' };
  }
  if (!view.me) return { text: "Watching. You're dealt in next round", tone: 'watch' };
  if (view.phase === 'clue') {
    if (view.mode === 'pass') return { text: 'Look, give a clue, then hand it on', tone: 'act' };
    if (!view.ready.includes(view.me)) return { text: 'Give a clue that fits your number', tone: 'act' };
    return { text: waitingFor(view.players.filter((id) => !view.ready.includes(id)), ui), tone: 'wait' };
  }
  return { text: 'Drag into order, then lock it in', tone: 'act' };
}
