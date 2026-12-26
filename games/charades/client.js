// Charades views. See docs/GAME-MODULES.md for the contract.
import { elevation, calibrate, newTilt, step } from './tilt.js';

const NOTE = 'Nothing right on your turn is a shot';
const NOTE_END = 'Last place at the end takes a shot';
const STYLE = {
  act: ['Act it out', 'No talking'],
  describe: ['Describe it', 'Anything but the word'],
  sounds: ['Sounds only', 'Noises, no words'],
};
const styleOf = (view) => STYLE[view.style] || STYLE.act;

function turnLabel(view) {
  const rot = view.rotations > 1 ? ` · lap ${view.rotation} of ${view.rotations}` : '';
  return `Turn ${view.turnNo} of ${view.turnsTotal}${rot}`;
}

// Everyone else's score stands; the guesser's counts up from before this turn.
const prevScores = (view) => Object.fromEntries(view.scores.map((x) => [x.id, x.id === view.guesser ? x.score - view.gotCount : x.score]));

function recap(view, ui) {
  const { html } = ui;
  const r = view.recap;
  const g = view.guesser;
  const prev = prevScores(view);
  const turn = html`<div class="cha-score ${view.gotCount ? '' : 'zero'}"><strong>${view.gotCount}</strong><span>${ui.avatar(g, 28)} ${ui.name(g)} got ${view.gotCount === 1 ? 'one' : view.gotCount}</span></div>
    <div class="cha-words">
      ${r.got.map((w) => html`<span class="w got">${ui.icon('check', 14)} ${w}</span>`)}
      ${r.skipped.map((w) => html`<span class="w skipped">${w}</span>`)}
      ${r.lastWord && !r.got.includes(r.lastWord) && !r.skipped.includes(r.lastWord) ? html`<span class="w missed">${r.lastWord}</span>` : ''}
    </div>`;
  return html`<div class="cha-recap">
    ${ui.reveal(turn, { key: `cha-turn-${view.rotation}-${view.turnNo}-${g}`, hold: 1200, label: 'Time' })}
    ${ui.drinks(r.drinks)}
    <p class="lead-line">${view.upNext ? html`${ui.avatar(view.upNext, 28)} <span>Up next: <b>${ui.name(view.upNext)}</b></span>` : 'That was the last turn. Results next'}</p>
    ${ui.surface !== 'tv' ? html`<h3 class="sec">Scores</h3>${ui.scores(view.scores, { limit: 8, prev })}` : ''}
  </div>`;
}

function final(view, ui) {
  const { html } = ui;
  const board = view.final.board;
  const best = board.length ? board[0].score : 0;
  const tops = board.filter((r) => r.score === best);
  const dead = tops.length === board.length && board.length > 1;
  return html`<div class="cha-final">
    ${best > 0
    ? ui.winner(tops.map((r) => r.id), { title: dead ? 'Dead heat' : tops.length > 1 ? 'Tied at the top' : 'Winner', sub: ui.plural(best, 'point'), key: `cha-over-${board.map((r) => `${r.id}${r.score}`).join('-')}` })
    : html`<div class="winner"><h2>Game over</h2></div>`}
    ${ui.scores(view.final.board)}
    ${ui.drinks(view.final.drinks)}
  </div>`;
}

// The forehead card: the whole screen, landscape (CSS turns it when the
// phone is held portrait with rotation locked). The word in the middle, a
// big tap zone either side for when tilt is off or missing.
function forehead(view, ui) {
  const { html } = ui;
  const play = view.phase === 'play';
  return html`<div class="cha-stage" data-cha="${view.phase}">
    ${play ? html`<button class="cha-tap cha-skip" data-act="skip" data-payload="${view.wordId}"><span>Pass</span></button>` : html`<span class="cha-tap"></span>`}
    <div class="cha-card">
      <div class="cha-top"><span class="cha-got-n"><b>${view.gotCount}</b></span>${play && ui.surface === 'shared' ? html`<button class="cha-end" data-act="endTurn" data-confirm="End this turn now?">End</button>` : ''}${ui.countdown(view.timer)}</div>
      ${play
    ? html`<div class="cha-word" data-word="${view.wordId}">${view.word}</div>`
    : html`<div class="cha-get">${ui.countIn({ key: `cha-${view.rotation}-${view.turnNo}-${view.guesser}` })}<p class="cha-cal">Hold still</p></div>`}
      <div class="cha-style">${styleOf(view)[0]}</div>
    </div>
    ${play ? html`<button class="cha-tap cha-got" data-act="got" data-payload="${view.wordId}"><span>Got it</span></button>` : html`<span class="cha-tap"></span>`}
  </div>`;
}

function readyCard(view, ui, { shared = false, mine = false } = {}) {
  const { html } = ui;
  const g = view.guesser;
  const [label, line] = styleOf(view);
  return html`<div class="cha-ready">
    <p class="tv-sub">${turnLabel(view)}</p>
    ${ui.avatar(g, 96)}
    <h2 class="cha-you">${shared ? `Pass the phone to ${ui.name(g)}` : mine ? 'Your turn' : `${ui.name(g)} is up`}</h2>
    <p class="cha-way"><b>${label}</b><span>${line}</span></p>
    ${ui.deadlyNote(NOTE)}
    ${shared || mine ? html`<button class="btn btn-primary btn-xl cha-start" data-act="start">Start</button>` : ''}
  </div>`;
}

function helperPlay(view, ui) {
  const { html } = ui;
  const g = view.guesser;
  const [label, line] = styleOf(view);
  return html`<div class="cha-ready">
    ${ui.countdown(view.timer, { ring: true, size: 200 })}
    <h2 class="cha-you">${label}</h2>
    <p class="cha-way"><span>${line}</span></p>
    <div class="cha-tally"><span class="got"><b>${view.gotCount}</b> got</span>${view.skipCount ? html`<span><b>${view.skipCount}</b> passed</span>` : ''}</div>
    <p class="lead-line">${ui.avatar(g, 28)} <span>Read it off <b>${ui.name(g)}</b>'s forehead</span></p>
    ${view.gotCount ? ui.deadlyNote(NOTE_END) : ui.deadlyNote(`Nothing right and ${ui.name(g)} takes a shot`)}
  </div>`;
}

export function player(view, ui) {
  const { html } = ui;
  const g = view.guesser;
  if (view.phase === 'final') return final(view, ui);
  if (view.phase === 'turnEnd') return recap(view, ui);
  if (!view.me) {
    return html`<div class="state-card">${ui.avatar(g, 56)}<h2>${ui.name(g)} is up</h2><p>You are watching this one.</p></div>`;
  }
  const isG = view.role === 'guesser';
  if (view.phase === 'ready') return readyCard(view, ui, { mine: isG });
  if (isG) return forehead(view, ui);
  if (view.phase === 'getReady') {
    return html`<div class="cha-ready">${ui.avatar(g, 96)}<h2 class="cha-you">${ui.name(g)} is getting ready</h2>${ui.countIn({ key: `cha-h-${view.rotation}-${view.turnNo}` })}</div>`;
  }
  return helperPlay(view, ui);
}

export function tv(view, ui) {
  const { html } = ui;
  const g = view.guesser;
  const shared = ui.surface === 'shared';
  const side = ui.surface === 'tv' ? html`<aside class="tv-side">${ui.scores(view.scores, { limit: 8, prev: view.phase === 'turnEnd' ? prevScores(view) : null })}</aside>` : '';
  if (view.phase === 'final') return html`<div class="tv-stage">${final(view, ui)}</div>`;
  if (view.phase === 'turnEnd') return html`<div class="tv-stage">${recap(view, ui)}</div>${side}`;
  if (view.phase === 'ready') return html`<div class="tv-stage">${readyCard(view, ui, { shared })}</div>${side}`;
  if (shared) return forehead(view, ui);
  const [label, line] = styleOf(view);
  if (view.phase === 'getReady') {
    return html`<div class="tv-stage">
      ${ui.avatar(g, 120)}
      <h2 class="tv-big">${ui.name(g)}, phone on your forehead</h2>
      ${ui.countIn({ key: `cha-tv-${view.rotation}-${view.turnNo}` })}
    </div>${side}`;
  }
  return html`<div class="tv-stage">
    ${ui.countdown(view.timer, { ring: true, size: 380 })}
    <div class="lead-line big">${ui.avatar(g, 56)} <span><b>${ui.name(g)}</b> · ${view.gotCount} got${view.skipCount ? ` · ${view.skipCount} passed` : ''}</span></div>
    <p class="cha-way big"><b>${label}</b><span>${line}</span></p>
    ${view.gotCount ? ui.deadlyNote(NOTE_END) : ui.deadlyNote(`Nothing right and ${ui.name(g)} takes a shot`)}
  </div>${side}`;
}

// The one-line "what do I do now" strip under the top bar on phones.
export function now(view, ui) {
  const shared = ui.surface === 'shared';
  const g = view.guesser;
  const gName = ui.name(g);
  if (view.phase === 'final') {
    return shared || ui.isHost
      ? { text: 'Game over. Play again or see the standings', tone: 'act' }
      : { text: 'Game over. Host picks what\'s next', tone: 'watch' };
  }
  if (view.phase === 'turnEnd') {
    if (shared || ui.isHost) return { text: view.upNext ? 'Tap Next player when you\'re ready' : 'Tap See the results', tone: 'act' };
    if (view.upNext && view.upNext === view.me) return { text: 'You\'re up next', tone: 'wait' };
    return { text: view.upNext ? `Turn over. ${ui.name(view.upNext)} is up next` : 'Turn over. Results are next', tone: 'watch' };
  }
  if (shared) {
    if (view.phase === 'ready') return { text: `Pass to ${gName}, then tap Start`, tone: 'act' };
    return { text: 'Phone on the forehead. Nod down for right', tone: 'act' };
  }
  if (!view.me) return { text: `Watching: ${gName} is up`, tone: 'watch' };
  const isG = view.role === 'guesser';
  if (view.phase === 'ready') {
    if (isG) return { text: 'Your turn: tap Start', tone: 'act' };
    return { text: `Waiting for ${gName} to start`, tone: 'wait' };
  }
  if (isG) return { text: view.phase === 'getReady' ? 'Phone on your forehead. Hold still' : 'Nod down for right, up to pass', tone: 'act' };
  return { text: `${styleOf(view)[0]}: help ${gName} get it`, tone: 'act' };
}

/* tilt: the sensor side. The maths is in tilt.js; this only reads the
   sensor, keeps the calibration and presses the same big buttons a tap would. */

const motion = { listening: false, el: null, seen: 0, samples: [], tilt: null, lock: null, last: 0 };
const hasSensor = () => typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;

// iOS only lets a page read motion after a permission asked from a tap.
function askMotion() {
  const D = window.DeviceOrientationEvent;
  if (D && typeof D.requestPermission === 'function') D.requestPermission().catch(() => {});
}

function paint(stage) {
  const live = motion.seen > 2;
  stage.classList.toggle('tilt', live);
  const cal = stage.querySelector('.cha-cal');
  if (cal) cal.textContent = live ? 'Hold still' : 'Tap mode';
}

function onOrient(e) {
  const stage = motion.el && motion.el.querySelector('.cha-stage');
  if (!stage) return stopTilt();
  const elev = elevation(e.beta, e.gamma);
  if (elev === null) return;
  const t = performance.now();
  if (motion.seen++ === 2) paint(stage);
  if (!motion.tilt) {
    motion.samples.push([t, elev]);
    if (motion.samples.length > 120) motion.samples.shift();
    return;
  }
  const r = step(motion.tilt, elev, t);
  motion.tilt = r.state;
  if (r.event) {
    const b = stage.querySelector(r.event === 'got' ? '.cha-got' : '.cha-skip');
    if (b) b.click();
  }
}

function startTilt(el) {
  motion.el = el;
  if (motion.listening || !hasSensor()) return;
  motion.listening = true;
  window.addEventListener('deviceorientation', onOrient);
  if (navigator.wakeLock) navigator.wakeLock.request('screen').then((l) => { motion.lock = l; }).catch(() => {});
}

function stopTilt() {
  if (motion.listening) window.removeEventListener('deviceorientation', onOrient);
  if (motion.lock) motion.lock.release().catch(() => {});
  Object.assign(motion, { listening: false, el: null, seen: 0, samples: [], tilt: null, lock: null });
}

// A full-screen flash that gets out of the way fast: the next word is
// the point of the turn.
function flash(ui, word, kind) {
  const t = Date.now();
  if (t - motion.last < 400) return;
  motion.last = t;
  if (!ui || !ui.flash) return;
  ui.flash(word, kind);
  const f = document.body.lastElementChild;
  if (f && f.classList.contains('flash')) {
    f.style.animationDuration = '650ms';
    if (f.firstElementChild) f.firstElementChild.style.animationDuration = '650ms';
  }
}

let flashUi = null;
export function mount(el, view, ui) {
  flashUi = ui;
  if (!el.dataset.chaWired) {
    el.dataset.chaWired = '1';
    el.addEventListener('click', (e) => {
      // Only our own buttons: the surface element outlives this game in a Party Night.
      const b = e.target.closest && e.target.closest('.cha-stage .cha-tap[data-act]');
      if (b) { flash(flashUi, b.dataset.act === 'got' ? 'Got it' : 'Pass', b.dataset.act === 'got' ? 'good' : 'bad'); return; }
      if (e.target.closest && e.target.closest('.cha-start')) askMotion();
    });
  }
  const stage = el.querySelector('.cha-stage');
  if (!stage || ui.surface === 'tv') { stopTilt(); return; }
  startTilt(el);
  if (view.phase === 'play') {
    // The hold-still ended at Go: the last second and a half is the neutral.
    if (!motion.tilt) {
      const t = performance.now();
      const recent = motion.samples.filter(([at]) => t - at <= 1500).map(([, v]) => v);
      motion.tilt = newTilt(calibrate(recent).base);
    }
  } else {
    motion.tilt = null;
  }
  paint(stage);
}
