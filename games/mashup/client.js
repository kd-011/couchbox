// Mashup views. See docs/GAME-MODULES.md for the contract.
// Phone: write the parts, build a billboard from your hand, vote the duel.
// TV: the two billboards, the bracket, who has voted (never for whom).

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
  if (view.phase === 'crown') {
    return ui.isHost ? { text: 'Tap Final scores when you are ready', tone: 'act' } : { text: 'Meet the champion', tone: 'watch' };
  }
  if (view.phase === 'result') {
    return ui.isHost ? { text: 'Tap the button for the next one', tone: 'act' } : { text: 'See who made what. Host moves on', tone: 'watch' };
  }
  if (ui.surface === 'shared') {
    if (view.phase === 'write') return { text: 'Pass the phone so everyone writes', tone: 'act' };
    if (view.phase === 'build') return { text: 'Pass the phone so everyone builds', tone: 'act' };
    return { text: 'Count hands, then tap the winner', tone: 'act' };
  }
  if (!view.me) return { text: 'You are in from the next game', tone: 'watch' };
  const others = (list) => view.players.filter((id) => id !== view.me && !list.includes(id));
  if (view.phase === 'write') {
    if (!view.myWrite) return { text: 'Write your slogans and things', tone: 'act' };
    const left = others(view.written);
    return left.length ? { text: waitLine(view, ui, left, 'write', 'writers'), tone: 'wait' } : { text: 'All in. Building opens now', tone: 'wait' };
  }
  if (view.phase === 'build') {
    if (!view.myBuild) return { text: 'Pick one slogan and one thing', tone: 'act' };
    const left = others(view.built);
    return left.length ? { text: waitLine(view, ui, left, 'build', 'builders'), tone: 'wait' } : { text: 'All in. The duels start now', tone: 'wait' };
  }
  if (view.phase === 'duel') {
    if (view.mine) return { text: 'Your billboard is up. No voting on it', tone: 'watch' };
    if (!view.myVote) return { text: 'Tap the billboard you like more', tone: 'act' };
    return { text: 'Vote in. Waiting for the rest', tone: 'wait' };
  }
  return null;
}

/* pieces */

function board(b, view, ui, cls = '') {
  const { html } = ui;
  return html`<div class="mu-board ${cls}">
    <span class="mu-kind">${view.kind}</span>
    <strong class="mu-thing">${b.thing}</strong>
    <p class="mu-line">${'“'}${b.line}${'”'}</p>
  </div>`;
}

function who(view, ui, id) {
  const { html } = ui;
  return id ? html`<span class="mu-who">${ui.avatar(id, 24)}<b>${nm(view, ui, id)}</b></span>` : html`<span class="mu-who"><b>The house</b></span>`;
}

function credits(b, view, ui) {
  const { html } = ui;
  return html`<ul class="mu-credit">
    <li><small>Built by</small>${who(view, ui, b.by)}</li>
    <li><small>Slogan</small>${who(view, ui, b.lineBy)}</li>
    <li><small>Thing</small>${who(view, ui, b.thingBy)}</li>
  </ul>`;
}

function duelLabel(d) {
  return d.final ? 'The final' : `Duel ${d.no} of ${d.total}`;
}

function pips(n, of, ui) {
  const { html } = ui;
  return html`<p class="mu-pips" role="img" aria-label="${n} of ${of} votes in">${Array.from({ length: of }, (_, i) => html`<i class="${i < n ? 'in' : ''}"></i>`)}<span>${n} of ${of}</span></p>`;
}

function bracket(view, ui) {
  const { html } = ui;
  if (!view.tree) return '';
  return html`<ol class="mu-tree" aria-label="Bracket">${view.tree.map((col) => html`<li class="mu-col"><ul>${col.map((s) => (s.bye
    ? html`<li class="mu-slot mu-bye"><span>${s.a || 'Bye'}</span></li>`
    : html`<li class="mu-slot ${s.live ? 'live' : ''}">
        <span class="${s.w === 'a' ? 'won' : s.w === 'b' ? 'out' : ''}">${s.a || '?'}</span>
        <span class="${s.w === 'b' ? 'won' : s.w === 'a' ? 'out' : ''}">${s.b || '?'}</span>
      </li>`))}</ul></li>`)}</ol>`;
}

function deadlyNote(view, ui) {
  return view.deadlyFinal ? ui.deadlyNote('Lose the final: the assembler takes a shot') : '';
}

/* write */

function field(view, ui, key, i, prompt, max) {
  const { html } = ui;
  return html`<label class="mu-field"><span>${prompt}</span>
    <input class="input" name="${key}${i}" maxlength="${max}" autocomplete="off" data-draft="mu-${view.gameKey}-${key}${i}" required></label>`;
}

function writeScreen(view, ui) {
  const { html } = ui;
  if (view.myWrite) {
    const w = view.myWrite;
    return html`<div class="tv-stage mu-stage">
      <h2 class="q">Locked in</h2>
      <ul class="mu-mine">${[...w.lines, ...w.things].map((t) => html`<li>${t}</li>`)}</ul>
      ${ui.roster(view.players, { mark: view.written })}
    </div>`;
  }
  return html`<div class="tv-stage mu-stage">
    <form class="mu-write" data-act="write">
      <h3 class="sec">Slogans</h3>
      ${view.prompts.lines.map((p, i) => field(view, ui, 'l', i, p, 80))}
      <h3 class="sec">Things</h3>
      ${view.prompts.things.map((p, i) => field(view, ui, 't', i, p, 48))}
      <button class="btn btn-primary btn-xl" type="submit">Lock them in</button>
    </form>
  </div>`;
}

function writeTv(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage mu-stage">
    <h2 class="q">Write your slogans and things</h2>
    <p class="tv-sub">${view.kind}</p>
    ${ui.countdown(view.timer, { ring: true })}
    ${ui.roster(view.players, { mark: view.written })}
  </div>`;
}

/* build */


function buildScreen(view, ui) {
  const { html } = ui;
  if (view.myBuild) {
    return html`<div class="tv-stage mu-stage">
      <h2 class="q">Your billboard</h2>
      ${board(view.myBuild, view, ui)}
      ${ui.roster(view.players, { mark: view.built })}
    </div>`;
  }
  const opts = (kind, list) => list.map((p) => html`<label class="mu-opt"><input type="radio" name="${kind}" value="${p.id}" required><span>${p.text}</span></label>`);
  return html`<div class="tv-stage mu-stage">
    <form class="mu-build" data-act="build">
      <h3 class="sec">Slogan</h3>
      <div class="mu-opts">${opts('line', view.hand.lines)}</div>
      <h3 class="sec">Thing</h3>
      <div class="mu-opts">${opts('thing', view.hand.things)}</div>
      <button class="btn btn-primary btn-xl" type="submit">Build it</button>
    </form>
  </div>`;
}

function buildTv(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage mu-stage">
    <h2 class="q">Build a billboard from your hand</h2>
    <p class="tv-sub">${view.kind}</p>
    ${ui.countdown(view.timer, { ring: true })}
    ${ui.roster(view.players, { mark: view.built })}
  </div>`;
}

/* duel */

function duelHead(view, ui) {
  const { html } = ui;
  const d = view.duel;
  return html`<p class="tv-sub">${duelLabel(d)}${d.rounds > 1 && !d.final ? ` · round ${d.round} of ${d.rounds}` : ''}</p>`;
}

function duelPlayer(view, ui) {
  const { html } = ui;
  const d = view.duel;
  const side = (s) => {
    const cls = `${view.mine === s ? 'mine' : ''} ${view.myVote === s ? 'on' : view.myVote ? 'off' : ''}`;
    if (!view.eligible) return html`<div class="mu-slab ${cls}">${board(d[s], view, ui)}${view.mine === s ? html`<span class="mu-yours">Yours</span>` : ''}</div>`;
    return html`<button class="mu-slab ${cls}" data-act="vote" data-arg="${s}" aria-pressed="${view.myVote === s}">${board(d[s], view, ui)}</button>`;
  };
  return html`<div class="tv-stage mu-stage">
    ${duelHead(view, ui)}
    ${side('a')}<span class="mu-vs" aria-hidden="true">vs</span>${side('b')}
    ${pips(d.voted.length, d.voters, ui)}
    ${deadlyNote(view, ui)}
  </div>`;
}

function duelTv(view, ui) {
  const { html } = ui;
  const d = view.duel;
  const shared = ui.surface === 'shared';
  const side = (s) => (shared
    ? html`<button class="mu-slab" data-act="pick" data-arg="${s}" data-confirm="This one wins?">${board(d[s], view, ui)}</button>`
    : html`<div class="mu-slab">${board(d[s], view, ui)}</div>`);
  return html`<div class="tv-stage mu-stage mu-duel">
    ${duelHead(view, ui)}
    <div class="mu-ring">${side('a')}<span class="mu-vs" aria-hidden="true">vs</span>${side('b')}</div>
    ${shared ? '' : html`${ui.countdown(view.timer, { ring: true })}${pips(d.voted.length, d.voters, ui)}`}
    ${deadlyNote(view, ui)}
    ${ui.surface === 'tv' ? bracket(view, ui) : ''}
  </div>`;
}

/* result, crown, final */

function chips(list, ui, key) {
  const { html } = ui;
  return html`<span class="mu-delta">${list.map((p) => ui.scoreDelta(p.n, { key: `${key}-${p.id}-${p.role}` }))}</span>`;
}

function prevScores(view, points) {
  const prev = Object.fromEntries(view.scores.map((r) => [r.id, r.score]));
  for (const p of points) prev[p.id] -= p.n;
  return prev;
}

function resultScreen(view, ui) {
  const { html } = ui;
  const r = view.result;
  const key = `mu-${view.gameKey}-${r.no}`;
  const side = (s) => html`<div class="mu-res ${r.winner === s ? 'win' : 'lose'}">
    ${board(r[s], view, ui)}
    <div class="mu-tally">${r.winner === s ? html`<span class="mu-crowned">${r.coin ? 'Coin flip' : r.table ? 'Table pick' : 'Wins'}</span>` : ''}
      <span class="mu-voters">${r.votes[s].map((id) => ui.avatar(id, 26))}<b>${ui.plural(r.votes[s].length, 'vote')}</b></span></div>
  </div>`;
  return html`<div class="tv-stage mu-stage mu-result">
    <p class="tv-sub">${r.final ? 'The final' : `Duel ${r.no} of ${r.total}`}</p>
    ${side('a')}<span class="mu-vs" aria-hidden="true">vs</span>${side('b')}
    ${ui.reveal(html`<div class="mu-credits">${credits(r[r.winner], view, ui)}${chips(r.points, ui, key)}</div>`, { key, hold: 1100 })}
    ${r.drinks.length ? ui.drinks(r.drinks) : ''}
    ${ui.scores(view.scores, { prev: prevScores(view, r.points) })}
    ${ui.surface === 'tv' ? bracket(view, ui) : ''}
  </div>`;
}

function crownScreen(view, ui) {
  const { html } = ui;
  const c = view.champion;
  const key = `mu-crown-${view.gameKey}`;
  return html`<div class="tv-stage mu-stage mu-crown" data-fx="confetti" data-fx-key="${key}">
    <p class="tv-sub">${ui.icon('crown', 18)} Champion</p>
    ${board(c, view, ui, 'champ')}
    <div class="mu-credits">${credits(c, view, ui)}${chips(view.crown.points, ui, key)}</div>
    ${view.crown.drinks.length ? ui.drinks(view.crown.drinks) : ''}
    ${ui.scores(view.scores, { prev: prevScores(view, view.crown.points) })}
  </div>`;
}

function finalScreen(view, ui) {
  const { html } = ui;
  const board_ = view.final.board;
  const best = board_.length ? board_[0].score : 0;
  const tops = board_.filter((r) => r.score === best).map((r) => r.id);
  return html`<div class="tv-stage mu-stage">
    ${ui.winner(tops, { sub: ui.plural(best, 'point'), key: `mu-final-${view.gameKey}` })}
    ${ui.scores(board_)}
  </div>`;
}

function watching(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage mu-stage"><div class="state-card">${ui.icon('users', 36)}<h2>You are in from the next game</h2></div></div>`;
}

export function player(view, ui) {
  if (view.phase === 'final') return finalScreen(view, ui);
  if (view.phase === 'crown') return crownScreen(view, ui);
  if (view.phase === 'result') return resultScreen(view, ui);
  if (!view.me) return view.phase === 'duel' ? duelPlayer({ ...view, eligible: false, mine: null }, ui) : watching(view, ui);
  if (view.phase === 'write') return writeScreen(view, ui);
  if (view.phase === 'build') return buildScreen(view, ui);
  return duelPlayer(view, ui);
}

export function tv(view, ui) {
  if (view.phase === 'final') return finalScreen(view, ui);
  if (view.phase === 'crown') return crownScreen(view, ui);
  if (view.phase === 'result') return resultScreen(view, ui);
  if (view.phase === 'write') return writeTv(view, ui);
  if (view.phase === 'build') return buildTv(view, ui);
  return duelTv(view, ui);
}
