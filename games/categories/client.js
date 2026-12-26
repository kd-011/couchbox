// Categories views. See docs/GAME-MODULES.md for the contract.
// Phone: the letter, a field per category, then tap the answers that look dodgy.
// TV: the letter, the list, then each category with everyone's answers.

const nm = (view, ui, id) => (ui.player(id) ? ui.name(id) : (view.names && view.names[id]) || 'Someone');

function nameList(view, ui, ids) {
  const n = ids.map((id) => nm(view, ui, id));
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

function waitLine(view, ui, ids, verb, noun) {
  const named = `Waiting for ${nameList(view, ui, ids)} to ${verb}`;
  return ids.length <= 3 && named.length <= 48 ? named : `Waiting for ${ids.length} more ${noun}`;
}

export function now(view, ui) {
  if (view.phase === 'final') {
    return ui.isHost ? { text: 'Game over. Tap Play again for another', tone: 'act' } : { text: 'Game over. Check the final scores', tone: 'watch' };
  }
  if (view.phase === 'standings') {
    return ui.isHost ? { text: 'Tap the button when you are ready', tone: 'act' } : { text: 'Round scores. Host moves on', tone: 'watch' };
  }
  if (view.phase === 'scored') {
    return ui.isHost ? { text: 'Tap Next, or it moves on by itself', tone: 'act' } : { text: 'Look at the TV for the scores', tone: 'watch' };
  }
  if (view.phase === 'roll') {
    return ui.surface === 'shared' ? { text: 'Tap Start answering when ready', tone: 'act' } : { text: 'Look at the TV for the letter', tone: 'watch' };
  }
  if (ui.surface === 'shared') {
    if (view.phase === 'write') return { text: 'Pass the phone so everyone answers', tone: 'act' };
    return { text: 'Tap any dodgy answer, then Score it', tone: 'act' };
  }
  if (!view.me) return { text: 'You are in from the next game', tone: 'watch' };
  if (view.phase === 'write') {
    if (!view.mine) return { text: `Answer every category with ${view.letter}`, tone: 'act' };
    const left = view.players.filter((id) => id !== view.me && !view.written.includes(id));
    return left.length ? { text: waitLine(view, ui, left, 'answer', 'players'), tone: 'wait' } : { text: 'All in. Judging starts now', tone: 'wait' };
  }
  if (view.phase === 'judge') {
    if (!view.iReady) return { text: 'Tap dodgy answers, then Done', tone: 'act' };
    const left = view.players.filter((id) => id !== view.me && !view.judge.voted.includes(id));
    return left.length ? { text: waitLine(view, ui, left, 'finish', 'players'), tone: 'wait' } : { text: 'Scoring this one now', tone: 'wait' };
  }
  return null;
}

/* pieces */

function letter(view, ui, size = '') {
  const { html } = ui;
  return html`<div class="ct-letter ${size}" role="img" aria-label="Letter ${view.letter}">${view.letter}</div>`;
}

function head(view, ui, text) {
  const { html } = ui;
  const cat = view.judge || view.result;
  return html`<header class="ct-head">
    ${letter(view, ui, 'sm')}
    <div><p class="tv-sub">${cat ? `Category ${cat.i + 1} of ${cat.n}` : `Letter ${view.round} of ${view.rounds}`}</p>
    <h2 class="q">${text}</h2></div>
  </header>`;
}

function deadlyNote(view, ui) {
  return view.deadlyFinal ? ui.deadlyNote('Fewest points takes a shot') : '';
}

// Matching answers sit together, so a match reads as one linked pair.
function clusters(answers) {
  const out = [];
  const seen = new Set();
  for (const a of answers) {
    if (seen.has(a.id)) continue;
    const mates = a.group ? answers.filter((b) => b.group === a.group) : [a];
    mates.forEach((b) => seen.add(b.id));
    out.push(mates);
  }
  return out;
}

function tagFor(a, view, ui) {
  const { html } = ui;
  if (a.kind === 'unique') return html`<span class="ct-tags">${a.alliteration ? html`<span class="ct-tag">Alliteration</span>` : ''}${ui.scoreDelta(a.points, { key: `ct-${view.gameKey}-${view.round}-${view.result.i}-${a.id}` })}</span>`;
  if (a.kind === 'match') return html`<span class="ct-tag">Match</span>`;
  if (a.kind === 'struck') return html`<span class="ct-tag ct-bad">${ui.mode === 'room' ? `Out, ${a.rejects} of ${a.of}` : 'Out'}</span>`;
  if (a.kind === 'void') return html`<span class="ct-tag ct-bad">Wrong letter</span>`;
  return '';
}

// One answer. `tap` makes it a button that throws it out (or takes it back).
function answer(a, view, ui, { tap = false, on = false, mine = false } = {}) {
  const { html } = ui;
  const kind = a.kind || (a.void ? 'void' : '');
  const body = html`${ui.avatar(a.id, 34)}<span class="ct-text">${a.text}</span>
    ${view.result ? tagFor(a, view, ui) : a.void ? html`<span class="ct-tag ct-bad">Wrong letter</span>` : mine ? html`<span class="ct-tag">Yours</span>` : on ? html`<span class="ct-tag ct-bad">Out</span>` : ''}`;
  if (tap && !a.void) {
    return html`<button class="ct-ans ${on ? 'out' : ''} ${mine ? 'mine' : ''}" data-act="reject" data-payload="${JSON.stringify({ id: a.id, on: !on })}" aria-pressed="${on}">${body}</button>`;
  }
  return html`<div class="ct-ans ${kind} ${mine ? 'mine' : ''}">${body}</div>`;
}

function board(view, ui, answers, pick) {
  const { html } = ui;
  if (!answers.length) return html`<div class="state-card"><h2>Nobody answered this one</h2></div>`;
  return html`<div class="ct-board">${clusters(answers).map((g) => (g.length > 1
    ? html`<div class="ct-link">${g.map((a) => answer(a, view, ui, pick(a)))}</div>`
    : answer(g[0], view, ui, pick(g[0]))))}</div>`;
}

function pips(n, of, ui) {
  const { html } = ui;
  return html`<p class="ct-pips" role="img" aria-label="${n} of ${of} done">${Array.from({ length: of }, (_, i) => html`<i class="${i < n ? 'in' : ''}"></i>`)}<span>${n} of ${of} done</span></p>`;
}

/* roll */

function rollScreen(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage ct-stage ct-roll">
    <p class="tv-sub">Letter ${view.round} of ${view.rounds}</p>
    ${ui.reveal(letter(view, ui, 'big'), { key: `ct-roll-${view.gameKey}-${view.round}`, hold: 1500 })}
    ${deadlyNote(view, ui)}
  </div>`;
}

/* write */

function field(view, ui, c, i) {
  const { html } = ui;
  return html`<label class="ct-field"><span>${c}</span>
    <input class="input" name="a${i}" maxlength="40" autocomplete="off" autocapitalize="words" enterkeyhint="${i === view.cats.length - 1 ? 'done' : 'next'}" placeholder="${view.letter}..." data-draft="ct-${view.gameKey}-${view.round}-${i}"></label>`;
}

function writeScreen(view, ui) {
  const { html } = ui;
  if (view.mine) {
    return html`<div class="tv-stage ct-stage">
      <h2 class="q">Locked in</h2>
      <ul class="ct-mine">${view.cats.map((c, i) => html`<li><small>${c}</small><b>${view.mine[i] || 'No answer'}</b></li>`)}</ul>
      ${ui.roster(view.players, { mark: view.written })}
    </div>`;
  }
  return html`<div class="tv-stage ct-stage">
    <div class="ct-bar">${letter(view, ui, 'sm')}${view.timer ? ui.countdown(view.timer) : ''}</div>
    <form class="ct-write" data-act="answers">
      ${view.cats.map((c, i) => field(view, ui, c, i))}
      <button class="btn btn-primary btn-xl" type="submit">Lock them in</button>
    </form>
  </div>`;
}

function writeTv(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage ct-stage ct-writing">
    <div class="ct-top">${letter(view, ui, 'mid')}${ui.countdown(view.timer, { ring: true })}</div>
    <ol class="ct-cats">${view.cats.map((c) => html`<li>${c}</li>`)}</ol>
    ${ui.roster(view.players, { mark: view.written })}
  </div>`;
}

/* judge */

function judgePlayer(view, ui) {
  const { html } = ui;
  const j = view.judge;
  const pick = (a) => ({ tap: a.id !== view.me, on: view.myRejects.includes(a.id), mine: a.id === view.me });
  return html`<div class="tv-stage ct-stage">
    ${head(view, ui, j.text)}
    ${board(view, ui, j.answers, pick)}
    ${view.iReady ? ui.roster(view.players, { mark: j.voted }) : html`<button class="btn btn-primary btn-xl" data-act="ready">Done</button>`}
    ${deadlyNote(view, ui)}
  </div>`;
}

function judgeTv(view, ui) {
  const { html } = ui;
  const j = view.judge;
  const shared = ui.surface === 'shared';
  const pick = (a) => ({ tap: shared, on: shared && (j.table || []).includes(a.id) });
  return html`<div class="tv-stage ct-stage ct-judge">
    ${head(view, ui, j.text)}
    ${board(view, ui, j.answers, pick)}
    ${shared ? '' : html`<div class="ct-foot">${ui.countdown(view.timer, { ring: true, size: 120 })}${pips(j.voted.length, j.voters, ui)}</div>`}
    ${deadlyNote(view, ui)}
  </div>`;
}

/* scored, standings, final */

function scoredScreen(view, ui) {
  const { html } = ui;
  const r = view.result;
  return html`<div class="tv-stage ct-stage ct-scored">
    ${head(view, ui, r.text)}
    ${board(view, ui, r.answers, () => ({}))}
    ${r.drinks.length ? ui.drinks(r.drinks) : ''}
  </div>`;
}

function standingsScreen(view, ui) {
  const { html } = ui;
  const last = view.round >= view.rounds;
  return html`<div class="tv-stage ct-stage">
    <div class="ct-top">${letter(view, ui, 'mid')}<h2 class="q">${last ? 'That was the last letter' : `Letter ${view.round} of ${view.rounds} done`}</h2></div>
    ${ui.scores(view.scores, { prev: view.prevScores })}
    ${last ? deadlyNote(view, ui) : ''}
  </div>`;
}

function finalScreen(view, ui) {
  const { html } = ui;
  const board_ = view.final.board;
  const best = board_.length ? board_[0].score : 0;
  const tops = board_.filter((r) => r.score === best).map((r) => r.id);
  return html`<div class="tv-stage ct-stage">
    ${ui.winner(tops, { sub: ui.plural(best, 'point'), key: `ct-final-${view.gameKey}` })}
    ${ui.scores(board_)}
    ${view.final.drinks.length ? ui.drinks(view.final.drinks) : ''}
  </div>`;
}

function watching(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage ct-stage"><div class="state-card">${ui.icon('users', 36)}<h2>You are in from the next game</h2></div></div>`;
}

export function player(view, ui) {
  if (view.phase === 'final') return finalScreen(view, ui);
  if (view.phase === 'standings') return standingsScreen(view, ui);
  if (view.phase === 'scored') return scoredScreen(view, ui);
  if (view.phase === 'roll') return rollScreen(view, ui);
  if (view.phase === 'judge') return view.me ? judgePlayer(view, ui) : judgeTv(view, ui);
  if (!view.me) return watching(view, ui);
  return writeScreen(view, ui);
}

export function tv(view, ui) {
  if (view.phase === 'final') return finalScreen(view, ui);
  if (view.phase === 'standings') return standingsScreen(view, ui);
  if (view.phase === 'scored') return scoredScreen(view, ui);
  if (view.phase === 'roll') return rollScreen(view, ui);
  if (view.phase === 'judge') return judgeTv(view, ui);
  return writeTv(view, ui);
}

// A round that ends with a half-typed form would lose it, so in the last
// second the form sends what is in the boxes. The form itself is the
// contract: its drafts are already in the fields.
if (typeof document !== 'undefined') {
  setInterval(() => {
    const form = document.querySelector('form.ct-write');
    const cd = form && document.querySelector('.ct-bar .cd');
    if (!form || !cd || form.dataset.autosent) return;
    if (/^0:0[01]$/.test(cd.textContent.trim())) {
      form.dataset.autosent = '1';
      form.requestSubmit();
    }
  }, 250);
}
