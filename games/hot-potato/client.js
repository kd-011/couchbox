// Hot Potato views. Pure functions of (view, ui) returning markup; buttons
// with data-act dispatch actions (see docs/GAME-MODULES.md).
// Phone: the category, the bomb, one thing to do. TV: the category, who holds
// it and how many passes, never the fuse. The holder's phone ticks faster
// with haptics and sound as the fuse runs down (mount, below).

const NOTE_LIVES = 'The blast that knocks you out takes a shot';
const NOTE_POINTS = 'Your third burn takes a shot';

function bomb(ui, heat = 0) {
  const { html } = ui;
  return html`<div class="hp-bomb h${heat}" data-heat="${heat}" role="img" aria-label="The bomb">
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle class="hp-body" cx="56" cy="72" r="40"/>
      <path class="hp-shine" d="M32 62a26 26 0 0 1 16-18"/>
      <rect class="hp-cap" x="47" y="22" width="18" height="14" rx="3.5"/>
      <path class="hp-fuse" d="M63 24c9-9 19-5 24-16"/>
      <path class="hp-spark" d="M89 0l3 6 6 3-6 3-3 6-3-6-6-3 6-3z"/>
    </svg>
  </div>`;
}

function pips(view, ui, id) {
  const { html } = ui;
  if (view.format !== 'lives') return html`<span class="hp-pts">${(view.scores.find((r) => r.id === id) || { score: 0 }).score}</span>`;
  const n = view.lives[id] || 0;
  return html`<span class="hp-pips" aria-label="${ui.plural(n, 'life')}">${Array.from({ length: view.maxLives }, (_, i) => html`<i class="${i < n ? 'on' : ''}"></i>`)}</span>`;
}

function seats(view, ui) {
  const { html } = ui;
  return html`<ul class="hp-seats">${view.players.map((id) => html`<li class="${id === view.holder && view.phase !== 'boom' ? 'has' : ''} ${view.alive.includes(id) ? '' : 'gone'}">${ui.avatar(id, 38)}<b>${ui.name(id)}</b>${pips(view, ui, id)}</li>`)}</ul>`;
}

function note(view, ui) {
  return view.shotLive ? ui.deadlyNote(view.format === 'lives' ? NOTE_LIVES : NOTE_POINTS) : '';
}

function ruled(view, ui) {
  const { html } = ui;
  const r = view.ruled;
  if (!r) return '';
  return html`<div class="hp-ruled ${r.outcome}">
    <p>${r.outcome === 'bad' ? html`A dud. Back to <b>${ui.name(r.accused)}</b>` : 'Fair answer. Play on'}</p>
    ${ui.drinks(r.drinks)}
  </div>`;
}

const passes = (n) => `${n} ${n === 1 ? 'pass' : 'passes'}`;

function chip(view, ui) {
  return view.passes ? ui.html`<span class="hp-chip">${passes(view.passes)}${view.from ? ui.html` from ${ui.name(view.from)}` : ''}</span>` : '';
}

function nextOf(view) {
  const a = view.alive;
  return a[(a.indexOf(view.holder) + 1) % a.length];
}

function passControls(view, ui) {
  const { html } = ui;
  if (view.passing === 'circle') {
    return html`<button class="btn btn-primary btn-xl" data-act="pass">Pass to ${ui.name(nextOf(view))}</button>`;
  }
  const targets = view.alive.filter((id) => id !== view.holder && (id !== view.from || view.alive.length <= 2));
  return html`<div class="pick-grid hp-targets">${targets.map((id) => html`<button class="pick" data-act="pass" data-arg="${id}">${ui.avatar(id, 44)}<span>${ui.name(id)}</span></button>`)}</div>`;
}

function challengeButton(view, ui) {
  return view.canChallenge ? ui.html`<button class="btn btn-secondary hp-challenge" data-act="challenge">Challenge ${ui.name(view.from)}</button>` : '';
}

function ready(view, ui) {
  const { html } = ui;
  return html`<div class="hp-stage">
    <p class="hp-kicker">${ui.name(view.holder)} starts</p>
    <h2 class="hp-cat">${view.category}</h2>
    ${ui.countIn({ key: `hp-go-${view.gameKey}-${view.round}` })}
  </div>`;
}

function vote(view, ui) {
  const { html } = ui;
  const v = view.vote;
  const shared = ui.surface === 'shared';
  const mine = view.canVote;
  return html`<div class="hp-stage">
    <p class="hp-kicker">${view.category}</p>
    <h2 class="hp-q">Was ${ui.name(v.accused)}'s answer a dud?</h2>
    ${shared ? '' : html`<div class="hp-clock">${ui.countdown(view.timer, { ring: true, size: ui.surface === 'tv' ? 120 : 84 })}</div>`}
    ${shared ? html`<div class="hp-verdict">
      <button class="btn btn-danger btn-xl" data-act="ruling" data-arg="bad">Dud, hand it back</button>
      <button class="btn btn-secondary btn-xl" data-act="ruling" data-arg="ok">Fine, play on</button>
    </div>` : ''}
    ${mine ? html`<div class="hp-verdict">
      <button class="btn btn-danger btn-xl" data-act="vote" data-arg="bad">Dud</button>
      <button class="btn btn-secondary btn-xl" data-act="vote" data-arg="ok">Fine</button>
    </div>` : ''}
    ${shared ? '' : html`<div class="hp-voted">${ui.roster(v.voted.filter((id) => id !== v.accused), { size: 32 })}</div>`}
  </div>`;
}

function hold(view, ui, isTv) {
  const { html } = ui;
  const holderNote = html`${chip(view, ui)}${ruled(view, ui)}${note(view, ui)}`;
  if (isTv) {
    const heat = typeof view.heat === 'number' ? view.heat : 0;
    return html`<div class="hp-stage hp-tv">
      <h2 class="hp-cat">${view.category}</h2>
      <div class="hp-pair">${bomb(ui, heat)}<div class="hp-who">${ui.avatar(view.holder, ui.surface === 'tv' ? 120 : 72)}<b>${ui.name(view.holder)}</b></div></div>
      ${holderNote}
      ${ui.interactive ? html`<div class="hp-controls">${passControls(view, ui)}${challengeButton(view, ui)}</div>` : ''}
      ${ui.interactive && view.passing === 'choose' ? '' : seats(view, ui)}
    </div>`;
  }
  if (view.isHolder) {
    return html`<div class="hp-stage">
      <h2 class="hp-cat">${view.category}</h2>
      ${bomb(ui, view.heat || 0)}
      ${holderNote}
      ${passControls(view, ui)}
    </div>`;
  }
  return html`<div class="hp-stage">
    <h2 class="hp-cat">${view.category}</h2>
    <div class="hp-pair">${bomb(ui, 0)}<div class="hp-who">${ui.avatar(view.holder, 64)}<b>${ui.name(view.holder)}</b></div></div>
    ${holderNote}
    ${challengeButton(view, ui)}
    ${seats(view, ui)}
  </div>`;
}

function boom(view, ui, isTv) {
  const { html } = ui;
  const r = view.result;
  if (r.void) return html`<div class="hp-stage"><h2 class="hp-q">The table got too small</h2></div>`;
  const size = isTv && ui.surface === 'tv' ? 140 : 96;
  const verdict = r.out ? 'Out' : view.format === 'lives' ? `${ui.plural(view.lives[r.holder], 'life')} left` : ui.plural(view.burns[r.holder], 'burn');
  return html`<div class="hp-stage hp-boom">
    <h2 class="hp-bang">Boom</h2>
    <div class="hp-hit">${ui.reveal(html`<div class="hp-who">${ui.avatar(r.holder, size)}<b>${ui.name(r.holder)}</b></div>`, { key: `hp-${view.gameKey}-${view.round}`, hold: 900 })}</div>
    <p class="hp-verdict-line ${r.out ? 'out' : ''}">${verdict}${r.passes ? ui.html` <span>${passes(r.passes)} in</span>` : ''}</p>
    ${ui.drinks(r.drinks)}
    ${seats(view, ui)}
  </div>`;
}

function finish(view, ui) {
  const { html } = ui;
  const w = view.winners || [];
  const top = view.scores.length ? view.scores[0].score : 0;
  return html`<div class="hp-stage">
    ${w.length ? ui.winner(w, { sub: view.format === 'lives' ? 'Last one standing' : ui.plural(top, 'point'), key: `hp-over-${view.gameKey}` }) : html`<h2 class="hp-q">Game over</h2>`}
    ${ui.scores(view.scores, { limit: 8 })}
  </div>`;
}

function nextButton(view, ui) {
  if (view.over || ui.isHost || view.result.holder !== view.me) return '';
  return ui.html`<button class="btn btn-primary btn-xl" data-act="next">Next bomb</button>`;
}

export function player(view, ui) {
  const { html } = ui;
  if (view.phase === 'boom') return html`${boom(view, ui, false)}${view.over ? finish(view, ui) : ''}${nextButton(view, ui)}`;
  if (view.phase === 'ready') return ready(view, ui);
  if (!view.me) return html`<div class="hp-stage"><h2 class="hp-q">You are in from the next bomb</h2>${seats(view, ui)}</div>`;
  if (view.phase === 'vote') return vote(view, ui);
  return hold(view, ui, false);
}

export function tv(view, ui) {
  const { html } = ui;
  if (view.phase === 'boom') return html`<div class="tv-stage">${boom(view, ui, true)}${view.over ? finish(view, ui) : ''}</div>`;
  if (view.phase === 'ready') return html`<div class="tv-stage">${ready(view, ui)}</div>`;
  if (view.phase === 'vote') return html`<div class="tv-stage">${vote(view, ui)}</div>`;
  return html`<div class="tv-stage">${hold(view, ui, true)}</div>`;
}

export function now(view, ui) {
  const shared = ui.surface === 'shared';
  const who = ui.name(view.holder);
  if (view.phase === 'boom') {
    if (view.over) return ui.isHost || shared ? { text: 'Game over. Play again or see the standings', tone: 'act' } : { text: 'Game over', tone: 'watch' };
    if (ui.isHost || shared || view.result.holder === view.me) return { text: 'Tap Next bomb when you are ready', tone: 'act' };
    return { text: 'Look at the TV. The next bomb is coming', tone: 'watch' };
  }
  if (view.phase === 'ready') return { text: `${who} starts. Category coming up`, tone: 'watch' };
  if (view.phase === 'vote') {
    if (shared) return { text: 'Ask the room: dud or fine?', tone: 'act' };
    if (view.canVote) return { text: `Was ${ui.name(view.vote.accused)}'s answer a dud?`, tone: 'act' };
    if (view.me && view.me === view.vote.accused) return { text: 'The room is judging your answer', tone: 'wait' };
    return { text: 'Voting on a challenge', tone: 'wait' };
  }
  if (shared) return { text: `${who}: say one, then pass`, tone: 'act' };
  if (!view.me) return { text: 'Watching. You are in from the next bomb', tone: 'watch' };
  if (view.isHolder) return { text: 'Say one, then pass it on', tone: 'act' };
  if (view.out) return { text: `${who} has the bomb. You judge the votes`, tone: 'watch' };
  if (view.canChallenge) return { text: `${who} has it. Challenge a dud answer`, tone: 'watch' };
  return { text: `${who} has the bomb`, tone: 'watch' };
}

/* The holder's phone ticks, faster as the heat climbs, with a buzz in the
   hand. The sound and the blast moment come from the platform's own modules,
   fetched on first use so this file stays importable anywhere. */

const RATE = [900, 600, 380, 230, 130];
const live = new WeakMap();
const fired = new Set();
let sfx = null;
let fx = null;
function load() {
  if (typeof document === 'undefined') return;
  import('/js/sfx.js').then((m) => { sfx = m; }).catch(() => {});
  import('/js/fx.js').then((m) => { fx = m; }).catch(() => {});
}
load();

function beat(heat, ui) {
  if (sfx) sfx.tick();
  ui.haptic(heat >= 3 ? 'danger' : 'tap');
}

function blast(view, ui) {
  const r = view.result;
  const key = `${view.gameKey}-${view.round}`;
  if (!r || r.void || fired.has(key)) return;
  fired.add(key);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (sfx) { sfx.land(); sfx.hit(); }
  if (!reduced && navigator.vibrate) { try { navigator.vibrate([160, 50, 240]); } catch { /* not allowed */ } }
  if (fx) {
    fx.takeover({
      ms: 2400,
      html: String(ui.html`<section class="hp-take"><span>Boom</span><b>${ui.name(r.holder)}</b></section>`),
    });
  }
}

export function mount(el, view, ui) {
  const st = live.get(el) || { heat: -1, timer: null, phase: null };
  live.set(el, st);
  const want = view.phase === 'hold' && typeof view.heat === 'number' && ui.surface !== 'tv' ? view.heat : -1;
  if (want !== st.heat) {
    clearInterval(st.timer);
    st.heat = want;
    if (want >= 0) {
      st.timer = setInterval(() => {
        if (!el.isConnected) { clearInterval(st.timer); return; }
        beat(want, ui);
      }, RATE[want]);
    }
  }
  // Only a bomb seen going off fires the moment: a fresh page load stays quiet.
  if (view.phase === 'boom' && st.phase && st.phase !== 'boom') blast(view, ui);
  else if (view.phase === 'boom') fired.add(`${view.gameKey}-${view.round}`);
  st.phase = view.phase;
}
