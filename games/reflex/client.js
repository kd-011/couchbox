// Reflex views. Pure functions of (view, ui) returning markup, plus a mount()
// that does the one thing a view cannot: time a tap. Each phone measures its own
// reaction from the frame it drew the signal and reports the number; mount()
// reaches the server through the hidden .rf-proxy buttons (the data-act wiring
// is the only way for a mount hook to send an action).
//
// While a duel is live the markup must not change under a thumb: it never
// draws what the other player did, so a rebuild cannot cancel a press.

const NAME = { tap: 'Tap', odd: 'Odd one out', decoy: 'Decoy', count: 'Count', hold: 'Hold' };
const WHY = { early: 'Jumped the gun', decoy: 'Tapped the decoy', wrong: 'Wrong one' };
const LIVE = ['ready', 'wait', 'decoy', 'go'];
const NOTE = (view) => (view.format === 'hill' ? 'Dethrone a king on a streak and they take a shot' : 'Lose the final and you take a shot');

const secs = (ms) => `${(ms / 1000).toFixed(ms % 1000 ? 1 : 0)} s`;

function rule(view) {
  const t = view.duel.type;
  if (t === 'tap') return 'Tap when the pad turns green';
  if (t === 'odd') return 'Tap the odd one out';
  if (t === 'decoy') return 'Tap on green. Never on red';
  if (t === 'count') return `Tap when the count hits ${view.target.n}`;
  return `Press, hold, let go at ${secs(view.target.ms)}`;
}

function pips(view, i, ui) {
  const m = view.match;
  if (m.need < 2) return '';
  return ui.html`<span class="rf-pips" aria-label="${m.wins[i]} of ${m.need}">${Array.from({ length: m.need }, (_, k) => ui.html`<i class="${k < m.wins[i] ? 'on' : ''}"></i>`)}</span>`;
}

function readout(row, view, ui) {
  if (!row) return '';
  if (row.status === 'foul') return ui.html`<span class="rf-time bad">Foul</span><span class="rf-why">${WHY[row.why] || WHY.early}</span>`;
  if (row.status === 'dnf') return ui.html`<span class="rf-time bad">No tap</span>`;
  const t = view.duel.type;
  if (t === 'hold') return ui.html`<span class="rf-time">${(row.ms / 1000).toFixed(3)} s</span><span class="rf-why">off by ${row.score} ms</span>`;
  if (t === 'count') return ui.html`<span class="rf-time">${row.ms} ms</span><span class="rf-why">off by ${row.score} ms</span>`;
  return ui.html`<span class="rf-time">${row.ms} ms</span>`;
}

// One duelist: face, name, match pips, and in a result their time.
function side(view, ui, id, i, o = {}) {
  const { html } = ui;
  const row = o.rows ? o.rows.find((r) => r.id === id) : null;
  const cls = ['rf-side', o.winner === id ? 'win' : o.winner ? 'lose' : '', row && row.status === 'foul' ? 'foul' : ''].filter(Boolean).join(' ');
  const backers = o.backers ? o.backers[id] || [] : [];
  return html`<div class="${cls}">
    <span class="rf-face">${ui.avatar(id, o.size || 64)}${view.king === id ? html`<i class="rf-crown">${ui.icon('crown', 22)}</i>` : ''}</span>
    <b class="rf-nm">${ui.name(id)}</b>
    ${pips(view, i, ui)}
    ${row ? html`<span class="rf-read">${readout(row, view, ui)}</span>` : ''}
    ${backers.length ? html`<span class="rf-backers" aria-label="Backed by">${backers.map((b) => ui.avatar(b, 24))}</span>` : ''}
  </div>`;
}

function versus(view, ui, o = {}) {
  const { html } = ui;
  const m = view.match;
  return html`<div class="rf-vs">${side(view, ui, m.a, 0, o)}<span class="rf-x">vs</span>${side(view, ui, m.b, 1, o)}</div>`;
}

function heading(view, ui) {
  const { html } = ui;
  return html`<p class="rf-round"><b>${view.roundName}</b><span>${NAME[view.duel.type]}</span></p>`;
}

// --- the pads ---

function cells(view, ui, blank) {
  const { html } = ui;
  const list = blank ? Array.from({ length: 12 }, () => '') : view.cells;
  return html`<div class="rf-grid ${blank ? 'blank' : ''}">${list.map((c, i) => html`<span class="rf-cell" data-i="${i}">${c}</span>`)}</div>`;
}

function counter(view, ui) {
  return ui.html`<div class="rf-count" data-n="${view.target.n}" data-step="${view.target.step}" aria-live="off">1</div>`;
}

// What fills a pad in each phase. The TV builds its own blank grid in arena():
// the room must never see the answer.
function padBody(view, ui) {
  const { html } = ui;
  const t = view.duel.type;
  if (view.phase === 'ready') {
    return html`<div class="rf-msg"><p class="rf-rule">${rule(view)}</p></div>`;
  }
  if (view.phase === 'wait') return html`<div class="rf-msg"><span class="rf-word">Wait</span></div>`;
  if (view.phase === 'decoy') return html`<div class="rf-msg"><span class="rf-word">Not yet</span></div>`;
  if (t === 'odd') return cells(view, ui, false);
  if (t === 'count') return html`<div class="rf-msg">${counter(view, ui)}<p class="rf-rule">Tap at ${view.target.n}</p></div>`;
  if (t === 'hold') return html`<div class="rf-msg"><span class="rf-word">Hold</span><p class="rf-rule">Let go at ${secs(view.target.ms)}</p><i class="rf-ring"></i></div>`;
  return html`<div class="rf-msg"><span class="rf-word">Tap</span></div>`;
}

function pad(view, ui, who, o = {}) {
  const { html } = ui;
  const locked = view.locked.includes(who);
  const state = view.phase === 'go' ? `go-${view.duel.type}` : view.phase;
  return html`<div class="rf-pad ${state} ${locked ? 'locked' : ''} ${o.flip ? 'flip' : ''}" data-who="${who}" data-phase="${view.phase}" role="button" aria-label="Reaction pad for ${ui.name(who)}">
    ${padBody(view, ui)}
    <span class="rf-lock">${ui.icon('check', 28)}Locked in</span>
    <button type="button" class="rf-proxy" data-act="tap" data-who="${who}" tabindex="-1" aria-hidden="true"></button>
  </div>`;
}

// One phone, two players: the top half is turned round for whoever sits opposite.
function split(view, ui) {
  const { html } = ui;
  const m = view.match;
  return html`<div class="rf-split">
    <section class="rf-half flip"><b class="rf-who">${ui.name(m.b)}</b>${pad(view, ui, m.b, { flip: true })}</section>
    <div class="rf-strip"><b>${NAME[view.duel.type]}</b>${view.phase === 'ready' ? ui.countIn({ key: `rf-${view.duel.no}`, go: view.duel.type === 'count' || view.duel.type === 'hold' ? 'Go' : 'Steady' }) : html`<span>${view.phase === 'go' ? '' : rule(view)}</span>`}</div>
    <section class="rf-half"><b class="rf-who">${ui.name(m.a)}</b>${pad(view, ui, m.a)}</section>
  </div>`;
}

// --- backing ---

function crowd(view) {
  return view.players.filter((id) => id !== view.match.a && id !== view.match.b);
}

function backing(view, ui) {
  const { html } = ui;
  const m = view.match;
  return html`<div class="rf-stage">
    ${heading(view, ui)}
    <h2 class="rf-q">Who wins?</h2>
    <div class="rf-picks">${[m.a, m.b].map((id) => html`<button type="button" class="pick rf-pickbtn ${view.backing === id ? 'on' : ''}" data-act="back" data-arg="${id}" aria-pressed="${view.backing === id}">${ui.avatar(id, 56)}<b>${ui.name(id)}</b></button>`)}</div>
    <p class="rf-time-left">${ui.countdown(view.timer)}</p>
    ${ui.deadlyNote(NOTE(view))}
  </div>`;
}

function watching(view, ui, line) {
  const { html } = ui;
  return html`<div class="rf-stage">
    ${heading(view, ui)}
    ${versus(view, ui, { size: 56 })}
    <h2 class="rf-q">${line}</h2>
    ${view.backing ? html`<p class="rf-backed">You backed ${ui.avatar(view.backing, 28)} <b>${ui.name(view.backing)}</b></p>` : ''}
    ${ui.deadlyNote(NOTE(view))}
  </div>`;
}

// --- the result ---

function headline(view, ui) {
  const r = view.result;
  const winner = r.winner ? ui.name(r.winner) : '';
  if (r.kind === 'redo') return 'No winner. Go again';
  if (r.kind === 'void') return 'The table is too small';
  if (r.kind === 'walkover') return `${winner} wins on a walkover`;
  if (r.kind === 'coin') return `${winner} wins the coin toss`;
  return `${winner} wins`;
}

function outcome(view, ui) {
  const { html } = ui;
  const r = view.result;
  if (r.kind === 'void' || r.kind === 'walkover') {
    return html`<div class="rf-stage rf-result"><h2 class="rf-q">${headline(view, ui)}</h2>${ui.drinks(r.drinks)}</div>`;
  }
  // The pips already show a match in progress; a note is for a match that just ended.
  const next = r.matchDone && !view.over
    ? view.format === 'hill'
      ? (r.crowned ? html`<p class="rf-note crown">${ui.icon('crown', 20)}<b>${ui.name(r.crowned)}</b> is the new king</p>` : '')
      : html`<p class="rf-note"><b>${ui.name(r.winner)}</b> advances</p>`
    : '';
  return html`<div class="rf-stage rf-result">
    ${heading(view, ui)}
    <h2 class="rf-q">${headline(view, ui)}</h2>
    ${ui.reveal(versus(view, ui, { rows: r.rows, winner: r.winner, backers: r.backers, size: 72 }), { key: `rf-${view.duel.no}`, hold: 1100 })}
    ${r.line ? html`<p class="rf-line">${r.line}</p>` : ''}
    ${next}
    ${ui.drinks(r.drinks)}
  </div>`;
}

function finish(view, ui) {
  const { html } = ui;
  const r = view.result;
  const top = view.scores.length ? view.scores[0].score : 0;
  const winners = r.champion ? [r.champion] : view.scores.filter((x) => x.score === top).map((x) => x.id);
  return html`<div class="rf-stage">
    ${ui.winner(winners, { sub: ui.plural(top, 'point'), key: 'rf-over' })}
  </div>`;
}

function result(view, ui, tv) {
  const { html } = ui;
  const board = tv ? '' : html`<h3 class="sec">Points</h3>${ui.scores(view.scores, { limit: 6, prev: view.prevScores })}`;
  return html`${outcome(view, ui)}${view.over ? finish(view, ui) : ''}${board}`;
}

// --- the bracket and the hill, on the TV between duels ---

function bracket(view, ui) {
  const { html } = ui;
  if (view.format === 'hill') {
    return html`<p class="rf-queue">${view.king ? html`<span>${ui.icon('crown', 18)}<b>${ui.name(view.king)}</b>${view.streak > 1 ? ` on ${view.streak}` : ''}</span>` : ''}${view.queue.length ? html`<span class="rf-next">Next up ${view.queue.slice(0, 3).map((id) => html`<b>${ui.name(id)}</b>`)}</span>` : ''}</p>`;
  }
  const cur = view.match;
  return html`<div class="rf-bracket" aria-label="Bracket">${view.bracket.rounds.map((r) => html`<ol>${r.pairs.map(([a, b], i) => html`<li class="${[a, b].includes(cur.a) && [a, b].includes(cur.b) ? 'now' : ''}">
    <span class="${r.results[i] === a ? 'w' : r.results[i] ? 'l' : ''}">${ui.name(a)}</span><span class="${r.results[i] === b ? 'w' : r.results[i] ? 'l' : ''}">${ui.name(b)}</span></li>`)}${r.byes.map((b) => html`<li class="bye"><span>${ui.name(b)}</span><span>bye</span></li>`)}</ol>`)}</div>`;
}

// --- the TV ---

function arena(view, ui) {
  const { html } = ui;
  const t = view.duel.type;
  const locked = (id) => view.locked.includes(id) ? html`<span class="rf-tick">${ui.icon('check', 22)}</span>` : '';
  if (view.phase === 'ready') {
    return html`<div class="rf-flood ready">${ui.countIn({ key: `rf-${view.duel.no}`, go: t === 'count' || t === 'hold' ? 'Go' : 'Steady' })}<p class="rf-rule">${rule(view)}</p></div>`;
  }
  const state = view.phase === 'go' ? `go go-${t}` : view.phase;
  const body = view.phase === 'go' && t === 'odd' ? cells(view, ui, true) : padBody(view, ui);
  return html`<div class="rf-flood ${state}">${body}<p class="rf-ticks">${locked(view.match.a)}${locked(view.match.b)}</p></div>`;
}

function tvLive(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage rf-tv">
    ${heading(view, ui)}
    ${versus(view, ui, { size: 96 })}
    ${arena(view, ui)}
    ${ui.deadlyNote(NOTE(view))}
  </div>`;
}

function tvBack(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage rf-tv">
    ${heading(view, ui)}
    ${versus(view, ui, { size: 120 })}
    <h2 class="tv-big">Back a side on your phone</h2>
    ${ui.roster(crowd(view), { mark: view.backed })}
    ${ui.countdown(view.timer, { ring: true, size: 120 })}
    ${ui.deadlyNote(NOTE(view))}
    ${bracket(view, ui)}
  </div>`;
}

export function tv(view, ui) {
  const { html } = ui;
  if (view.phase === 'result') {
    const side = ui.surface === 'tv' && view.scores.some((r) => r.score > 0) ? html`<aside class="tv-side"><h3 class="sec">Points</h3>${ui.scores(view.scores, { limit: 8, prev: view.prevScores })}</aside>` : '';
    return html`<div class="tv-stage rf-tv">${result(view, ui, ui.surface === 'tv')}${view.over || view.result.kind === 'void' ? '' : bracket(view, ui)}</div>${side}`;
  }
  if (ui.surface === 'shared' && LIVE.includes(view.phase)) return split(view, ui);
  if (view.phase === 'back') return tvBack(view, ui);
  return tvLive(view, ui);
}

// --- a phone ---

export function player(view, ui) {
  const { html } = ui;
  if (view.phase === 'result') return result(view, ui, false);
  const duelist = view.me && view.side;
  if (view.phase === 'back') {
    if (view.crowd) return backing(view, ui);
    return watching(view, ui, duelist ? 'The room is backing a side' : 'Backing is open');
  }
  if (duelist) {
    return html`<div class="rf-solo ${view.phase}">
      <p class="rf-round"><b>${NAME[view.duel.type]}</b><span>${view.roundName}</span></p>
      ${pad(view, ui, view.me)}
      ${view.phase === 'ready' ? ui.countIn({ key: `rf-${view.duel.no}`, go: view.duel.type === 'count' || view.duel.type === 'hold' ? 'Go' : 'Steady' }) : ''}
    </div>`;
  }
  return watching(view, ui, 'Look at the TV');
}

export function now(view, ui) {
  const shared = ui.surface === 'shared';
  if (view.phase === 'result') {
    if (view.over) return ui.isHost || shared ? { text: 'Set over. Standings, or play again', tone: 'act' } : { text: 'That was the last duel', tone: 'watch' };
    return ui.isHost || shared ? { text: 'Tap Next duel when you are ready', tone: 'act' } : { text: 'Look at the TV. The next duel is coming', tone: 'watch' };
  }
  if (shared) {
    if (view.phase === 'go') return { text: view.duel.type === 'odd' ? 'Find the odd one' : view.duel.type === 'hold' ? 'Hold, then let go' : 'Go', tone: 'act' };
    return { text: 'Thumbs on your halves', tone: 'watch' };
  }
  if (view.phase === 'back') {
    if (view.crowd) return view.backing ? { text: 'Backed. Change your mind or wait', tone: 'wait' } : { text: 'Back who you think wins', tone: 'act' };
    return { text: 'The room is backing a side', tone: 'watch' };
  }
  if (view.me && view.side) {
    if (view.phase === 'ready') return { text: 'Thumb on the pad', tone: 'watch' };
    if (view.phase === 'wait') return { text: 'Wait for green', tone: 'watch' };
    if (view.phase === 'decoy') return { text: 'Hold still', tone: 'watch' };
    return { text: view.duel.type === 'odd' ? 'Tap the odd one out' : view.duel.type === 'hold' ? 'Hold, then let go' : 'Go', tone: 'act' };
  }
  return { text: 'Look at the TV', tone: 'watch' };
}

// --- timing ---

const STATE = new WeakMap();

// Pointer events carry a high-resolution stamp on the same clock as performance.now();
// an engine that stamps in epoch milliseconds gets the handler's own time instead.
const stamp = (e) => (e.timeStamp < 1e11 ? e.timeStamp : performance.now());

function st(el) {
  let s = STATE.get(el);
  if (!s) { s = { key: null, t0: null, armed: false, sent: new Set(), press: new Map(), view: null, ui: null }; STATE.set(el, s); }
  return s;
}

function send(el, s, who, payload) {
  s.sent.add(who);
  const pad = el.querySelector(`.rf-pad[data-who="${CSS.escape(who)}"]`);
  if (pad) pad.classList.add('locked', 'hit');
  const proxy = el.querySelector(`.rf-proxy[data-who="${CSS.escape(who)}"]`);
  if (!proxy) return;
  proxy.dataset.payload = JSON.stringify(s.ui.mode === 'pass' ? { ...payload, as: who } : payload);
  proxy.click();
}

function wire(el, pad, s) {
  if (pad.dataset.wired) return;
  pad.dataset.wired = '1';
  const who = pad.dataset.who;
  pad.addEventListener('pointerdown', (e) => {
    const v = s.view;
    if (!v || !v.duel || s.sent.has(who)) return;
    e.preventDefault();
    if (v.phase === 'wait' || v.phase === 'decoy') return send(el, s, who, { foul: true, why: v.phase === 'decoy' ? 'decoy' : 'early' });
    if (v.phase !== 'go' || s.t0 === null) return;
    const type = v.duel.type;
    if (type === 'hold') {
      s.press.set(who, stamp(e));
      pad.classList.add('holding');
      try { pad.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer has nothing to capture */ }
      return;
    }
    const ms = Math.max(0, Math.round(stamp(e) - s.t0));
    if (type === 'odd') {
      const cell = e.target.closest ? e.target.closest('.rf-cell') : null;
      if (cell) send(el, s, who, { ms, pick: Number(cell.dataset.i) });
      return;
    }
    send(el, s, who, { ms });
  });
  const release = (e) => {
    if (!s.press.has(who) || s.sent.has(who)) return;
    const ms = Math.max(0, Math.round(stamp(e) - s.press.get(who)));
    s.press.delete(who);
    pad.classList.remove('holding');
    send(el, s, who, { ms });
  };
  pad.addEventListener('pointerup', release);
  pad.addEventListener('pointercancel', release);
  pad.addEventListener('contextmenu', (e) => e.preventDefault());
}

// The count runs on the screen's own clock from the frame the signal drew.
function runCounters(el, s) {
  for (const node of el.querySelectorAll('.rf-count')) {
    if (node.dataset.run) continue;
    node.dataset.run = '1';
    const step = Number(node.dataset.step);
    const last = Number(node.dataset.n) + 4;
    const began = performance.now();
    const tick = () => {
      if (!node.isConnected) return;
      const v = Math.min(last, 1 + Math.max(0, Math.floor((performance.now() - (s.t0 ?? began)) / step)));
      if (node.textContent !== String(v)) node.textContent = String(v);
      if (v < last) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}

export function mount(el, view, ui) {
  const s = st(el);
  s.view = view;
  s.ui = ui;
  const key = view.duel ? String(view.duel.no) : null;
  if (key !== s.key) { s.key = key; s.t0 = null; s.armed = false; s.sent = new Set(); s.press = new Map(); }
  if (view.phase === 'go' && !s.armed) {
    s.armed = true;
    // The reaction clock starts at the frame the signal was drawn, not when the view arrived.
    requestAnimationFrame(() => { s.t0 = performance.now(); });
  }
  runCounters(el, s);
  if (ui.surface === 'tv') return;
  for (const pad of el.querySelectorAll('.rf-pad')) wire(el, pad, s);
}
