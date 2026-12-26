// One Night views. Pure functions of (view, ui) returning markup; buttons and
// forms with data-act dispatch actions (see docs/GAME-MODULES.md). The role
// book (names, lines, teams) is shared with the engine in roles.js.
import { ROLES } from './roles.js';

const DEADLY_NOTE = 'The player voted out takes a shot';

const roleName = (r) => (ROLES[r] ? ROLES[r].name : 'Unknown');
const team = (r) => (ROLES[r] ? ROLES[r].team : 'village');
const TEAM_TAG = { village: 'Village', wolves: 'Wolves', jester: 'Own side' };

// Line glyphs on a 24 grid, drawn for this game.
const GLYPH = {
  wolf: 'M4 4l4 4h8l4-4v9a8 8 0 0 1-16 0z',
  sidekick: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM5 20a7 7 0 0 1 14 0',
  twin: 'M8 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM16 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM3 20a5 5 0 0 1 10 0M11 20a5 5 0 0 1 10 0',
  oracle: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  pickpocket: 'M4 8h14l-3-3M20 16H6l3 3',
  prankster: 'M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4',
  sleepwalker: 'M20 14a8 8 0 1 1-10-10 6 6 0 0 0 10 10z',
  'night-owl': 'M8 8a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM16 8a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 15l-1.5 4h3z',
  jester: 'M3 18l2-10 5 5 2-7 2 7 5-5 2 10z',
  avenger: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
  villager: 'M4 11l8-7 8 7v9H4z',
};

function glyph(role, ui, size = 22) {
  return ui.raw(`<svg class="on-glyph" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${GLYPH[role] || GLYPH.villager}"/></svg>`);
}

function nameList(ids, ui) {
  const n = ids.map((id) => ui.name(id));
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

function waitLine(ids, ui, verb) {
  const named = `Waiting for ${nameList(ids, ui)} to ${verb}`;
  return ids.length <= 3 && named.length <= 48 ? named : `Waiting for ${ids.length} more to ${verb}`;
}

const confetti = (ui, key) => ui.raw(`data-fx="confetti" data-fx-key="${ui.esc(key)}"`);

export function now(view, ui) {
  const host = ui.isHost;
  if (view.phase === 'final') return host ? { text: 'Game over. Tap Play again for another', tone: 'act' } : { text: 'Game over. Check the final scores', tone: 'watch' };
  if (ui.surface === 'shared') {
    switch (view.phase) {
      case 'day': return { text: 'Argue it out. Tap Vote now when ready', tone: 'act' };
      case 'reveal': return { text: 'Read out each step, then tap Next', tone: 'act' };
      case 'result': return { text: 'Read out the result, then go on', tone: 'act' };
      default: return null;
    }
  }
  if (!view.me) return { text: 'You are in from the next round', tone: 'watch' };
  switch (view.phase) {
    case 'look':
      if (view.looked.includes(view.me)) return { text: waitLine(view.players.filter((id) => !view.looked.includes(id)), ui, 'look'), tone: 'wait' };
      return { text: 'Check your secret role', tone: 'act' };
    case 'night':
      if (view.act && view.act.active) return { text: view.act.kind === 'none' ? 'Nothing to do. Tap continue' : 'Your turn. Choose, or skip', tone: 'act' };
      return { text: 'Eyes closed. Wait for dawn', tone: 'wait' };
    case 'dawn': return { text: 'See what your night showed you', tone: 'act' };
    case 'day': return { text: host ? 'Argue it out. Tap Vote now when ready' : 'Argue it out. Who ended up where?', tone: 'watch' };
    case 'vote': {
      if (!view.myVote) return { text: 'Vote for who to send out', tone: 'act' };
      const left = view.players.filter((id) => !view.voted.includes(id));
      return { text: left.length ? waitLine(left, ui, 'vote') : 'All in. Counting now', tone: 'wait' };
    }
    case 'reveal': return { text: 'Watch the replay on the TV', tone: 'watch' };
    case 'result': return host ? { text: 'Tap to go on when ready', tone: 'act' } : { text: 'Look at the result', tone: 'watch' };
    default: return null;
  }
}

/* cards */

function roleCard(role, ui, { tag = 'You were dealt', size = 'big' } = {}) {
  const { html } = ui;
  const r = ROLES[role] || ROLES.villager;
  return html`<div class="on-role on-team-${r.team} on-${size}">
    <span class="on-disc">${glyph(role, ui, size === 'big' ? 34 : 22)}</span>
    <span class="on-role-tag">${tag}</span>
    <strong class="on-role-name">${r.name}</strong>
    <span class="on-role-team">${TEAM_TAG[r.team]}</span>
    <span class="on-role-line">${r.line}</span>
  </div>`;
}

function deckChips(view, ui) {
  const { html } = ui;
  const roles = Object.keys(view.deck).sort((a, b) => ROLES[a].order - ROLES[b].order || a.localeCompare(b));
  return html`<ul class="on-deck" aria-label="Roles in play">${roles.map((r) => html`<li class="on-chip on-team-${team(r)}">${glyph(r, ui, 16)}<span>${roleName(r)}${view.deck[r] > 1 ? html` <b>x${view.deck[r]}</b>` : ''}</span></li>`)}</ul>`;
}

function seenList(entries, ui, myRole) {
  const { html } = ui;
  const line = (e) => {
    switch (e.kind) {
      case 'wolves':
        if (e.ids.length) return html`${myRole === 'wolf' ? 'Your pack' : 'The wolves'}: <b>${nameList(e.ids, ui)}</b>`;
        return myRole === 'wolf' ? html`No other wolf among the players` : html`No wolf among the players`;
      case 'twins': return e.ids.length ? html`Your twin: <b>${nameList(e.ids, ui)}</b>` : html`Your twin is in the middle`;
      case 'peek': return html`${ui.name(e.target)} is the <b>${roleName(e.role)}</b>`;
      case 'peekMid': return html`${e.slots.map((s, i) => html`<span>Middle card ${s + 1}: <b>${roleName(e.roles[i])}</b></span>`)}`;
      case 'swapSaw': return html`You swapped with ${ui.name(e.target)}. You are now the <b>${roleName(e.role)}</b>`;
      case 'swapped': return html`You swapped ${ui.name(e.a)} and ${ui.name(e.b)}`;
      case 'swappedMid': return html`You swapped with middle card ${e.slot + 1}`;
      case 'owl': return html`The card in front of you is the <b>${roleName(e.role)}</b>`;
      default: return '';
    }
  };
  return html`<ul class="on-seen">${entries.map((e) => html`<li>${line(e)}</li>`)}</ul>`;
}

/* looking, night, dawn */

function lookScreen(view, ui) {
  const { html } = ui;
  const looked = view.looked.includes(view.me);
  return html`<div class="on-stage">
    ${roleCard(view.myRole, ui)}
    ${looked
    ? html`<p class="waiting-line">${ui.icon('check', 18)} Remember it. Waiting for the others</p>`
    : html`<button class="btn btn-primary btn-xl" data-act="look">${ui.mode === 'pass' ? 'Got it, hide my card' : 'Got it'}</button>`}
    ${deckChips(view, ui)}
  </div>`;
}

function seatGrid(ids, ui, act, extra = {}) {
  const { html } = ui;
  return html`<div class="pick-grid">${ids.map((id) => html`<button class="pick" data-act="${act}" data-payload="${JSON.stringify({ player: id })}">${ui.avatar(id, 44)}<span>${ui.name(id)}</span></button>`)}</div>`;
}

function abilityForm(view, ui) {
  const { html } = ui;
  const others = view.players.filter((id) => id !== view.me);
  switch (view.act.kind) {
    case 'oracle':
      return html`<h2 class="q">Look at a player</h2>${seatGrid(others, ui, 'night')}
        <h3 class="sec">Or two middle cards</h3>
        <div class="on-pairs">${[[0, 1], [0, 2], [1, 2]].map((p) => html`<button class="pick" data-act="night" data-payload="${JSON.stringify({ middle: p })}">${p[0] + 1} and ${p[1] + 1}</button>`)}</div>`;
    case 'pickpocket':
      return html`<h2 class="q">Whose card do you take?</h2>${seatGrid(others, ui, 'night')}`;
    case 'prankster':
      return html`<h2 class="q">Swap two players</h2>
        <form class="on-swap" data-act="night">
          <div class="pick-grid">${others.map((id) => html`<label class="pick on-tick"><input type="checkbox" name="pick:${id}" value="on">${ui.avatar(id, 44)}<span>${ui.name(id)}</span></label>`)}</div>
          <button class="btn btn-primary btn-xl" type="submit">Swap them</button>
        </form>`;
    case 'sleepwalker':
      return html`<h2 class="q">Swap with a middle card</h2>
        <div class="on-pairs">${[0, 1, 2].map((i) => html`<button class="pick" data-act="night" data-payload="${JSON.stringify({ middle: [i] })}">Card ${i + 1}</button>`)}</div>`;
    case 'wolf':
      return html`<h2 class="q">Peek at a middle card</h2>
        <div class="on-pairs">${[0, 1, 2].map((i) => html`<button class="pick" data-act="night" data-payload="${JSON.stringify({ middle: [i] })}">Card ${i + 1}</button>`)}</div>`;
    default:
      return '';
  }
}

function nightScreen(view, ui) {
  const { html } = ui;
  const step = view.step;
  const call = step ? ROLES[step.role].call : '';
  if (ui.mode === 'pass' || !step) {
    // One phone: a private turn for everyone, powers or not.
    if (!view.act || !view.act.active) return html`<div class="on-stage on-night"><h2 class="q">Eyes closed</h2></div>`;
    return html`<div class="on-stage on-night">
      ${roleCard(view.myRole, ui, { size: 'small' })}
      ${view.intro.length ? seenList(view.intro, ui, view.myRole) : ''}
      ${view.act.kind === 'none'
    ? html`<button class="btn btn-primary btn-xl" data-act="night" data-payload="${JSON.stringify({ skip: true })}">Continue, hide my card</button>`
    : html`${abilityForm(view, ui)}<button class="btn btn-ghost" data-act="night" data-payload="${JSON.stringify({ skip: true })}">Skip, do nothing</button>`}
    </div>`;
  }
  // Own phones: everyone sees the same call and clock, only the actor sees more.
  const head = html`<div class="on-call"><span class="on-call-line">${call}</span>${ui.countdown(view.timer, { ring: true, size: 56 })}</div>`;
  if (view.act && view.act.active) {
    return html`<div class="on-stage on-night">${head}${roleCard(view.myRole, ui, { size: 'small' })}${view.seen.length ? seenList(view.seen, ui, view.myRole) : ''}${abilityForm(view, ui)}</div>`;
  }
  return html`<div class="on-stage on-night">${head}
    ${view.seen.length ? seenList(view.seen, ui, view.myRole) : html`<h2 class="q">Eyes closed</h2>`}
    ${view.act && view.act.done ? html`<p class="waiting-line">${ui.icon('check', 18)} Done. Keep it to yourself</p>` : ''}</div>`;
}

function dawnScreen(view, ui) {
  const { html } = ui;
  return html`<div class="on-stage">
    ${roleCard(view.myRole, ui, { size: 'small', tag: 'You started as' })}
    ${view.seen.length ? seenList(view.seen, ui, view.myRole) : html`<p class="waiting-line">Nothing happened to you that you know of</p>`}
    <button class="btn btn-primary btn-xl" data-act="dawnSeen">Got it, hide my night</button>
  </div>`;
}

function dayScreen(view, ui) {
  const { html } = ui;
  const tv = ui.surface !== 'player';
  return html`<div class="on-stage">
    ${ui.countdown(view.timer, { ring: true, size: tv ? 220 : 160 })}
    <h2 class="q">Who ended up where?</h2>
    ${!tv && view.me ? html`${roleCard(view.myRole, ui, { size: 'small', tag: 'You started as' })}${view.seen.length ? seenList(view.seen, ui, view.myRole) : ''}` : ''}
    ${deckChips(view, ui)}
    ${ui.deadlyNote(DEADLY_NOTE)}
  </div>`;
}

function voteScreen(view, ui) {
  const { html } = ui;
  if (ui.surface !== 'player' || !view.me) {
    return html`<div class="on-stage">
      <h2 class="q">Vote, all at once</h2>
      ${ui.roster(view.players, { mark: view.voted })}
      ${ui.deadlyNote(DEADLY_NOTE)}
    </div>`;
  }
  if (view.myVote) {
    return html`<div class="on-stage"><p class="waiting-line">${ui.icon('check', 18)} Vote locked</p>${ui.roster(view.players, { mark: view.voted })}</div>`;
  }
  const others = view.players.filter((id) => id !== view.me);
  return html`<div class="on-stage">
    <h2 class="q">Who goes out?</h2>
    <div class="pick-grid">${others.map((id) => html`<button class="pick" data-act="vote" data-arg="${id}" data-confirm="Vote for ${ui.name(id)}?">${ui.avatar(id, 44)}<span>${ui.name(id)}</span></button>`)}</div>
    ${ui.deadlyNote(DEADLY_NOTE)}
  </div>`;
}

/* the reveal */

function spotName(s, ui) {
  return s.p ? ui.name(s.p) : `middle card ${s.m + 1}`;
}

function eventText(e, ui) {
  const who = `${roleName(e.role)} ${ui.name(e.actor)}`;
  if (e.kind === 'peek') return `${who} looked at ${ui.name(e.target.p)}`;
  if (e.kind === 'peekMid') return `${who} peeked at middle ${e.slots.length > 1 ? 'cards' : 'card'} ${e.slots.map((s) => s + 1).join(' and ')}`;
  if (e.role === 'prankster') return `${who} swapped ${spotName(e.a, ui)} and ${spotName(e.b, ui)}`;
  return `${who} swapped with ${spotName(e.b, ui)}`;
}

function miniCard(role, ui, { moved = false, out = false, label = '' } = {}) {
  const { html } = ui;
  return html`<span class="on-mini on-team-${team(role)} ${moved ? 'is-moved' : ''} ${out ? 'is-out' : ''}">${glyph(role, ui, 20)}<b>${roleName(role)}</b>${label ? html`<i>${label}</i>` : ''}</span>`;
}

function board(beat, view, ui, { moved = [], dead = [] } = {}) {
  const { html } = ui;
  const movedP = new Set(moved.filter((s) => s.p).map((s) => s.p));
  const movedM = new Set(moved.filter((s) => s.m !== undefined).map((s) => s.m));
  return html`<div class="on-board">
    <ul class="on-seats">${view.players.map((id) => html`<li class="on-seat">${ui.avatar(id, 30)}<span class="on-seat-name">${ui.name(id)}</span>${miniCard(beat.hands[id], ui, { moved: movedP.has(id), out: dead.includes(id) })}</li>`)}</ul>
    <ul class="on-mid">${beat.middle.map((r, i) => html`<li>${miniCard(r, ui, { moved: movedM.has(i), label: `Middle ${i + 1}` })}</li>`)}</ul>
  </div>`;
}

const HEADLINE = {
  village: 'The village wins',
  wolves: 'The wolves win',
  jester: 'The Jester wins',
  nobody: 'Nobody wins',
};

function votesRows(beat, view, ui) {
  const { html } = ui;
  const got = {};
  for (const t of Object.values(beat.votes)) got[t] = (got[t] || 0) + 1;
  return html`<ul class="on-votes">${view.players.map((id) => html`<li>${ui.avatar(id, 28)}<span>${ui.name(id)}</span>${beat.votes[id] ? html`${ui.icon('back', 14)}<span>${ui.name(beat.votes[id])}</span>` : html`<span class="on-dim">abstained</span>`}<b class="on-count">${got[id] || 0}</b></li>`)}</ul>`;
}

function verdictBlock(beat, view, ui) {
  const { html } = ui;
  const v = beat.verdict;
  const out = beat.dead.length ? `Out: ${nameList(beat.dead, ui)}` : 'Nobody was voted out';
  const sub = v.kind === 'nobody' ? 'There was no wolf, and someone paid for it' : out;
  return html`<div class="on-verdict">
    ${ui.reveal(html`<h2 class="tv-big on-headline on-win-${v.kind}">${HEADLINE[v.kind]}</h2>`, { key: `verdict-${view.gameKey}` })}
    <p class="tv-sub">${sub}</p>
    ${beat.chain.map((c) => html`<p class="on-chain">${roleName('avenger')} ${ui.name(c.avenger)} took ${ui.name(c.target)} down too</p>`)}
  </div>`;
}

function revealScreen(view, ui) {
  const { html } = ui;
  const beats = view.reveal.beats;
  const b = beats[beats.length - 1];
  if (b.kind === 'dealt') {
    return html`<div class="on-stage on-replay"><h2 class="q">The night began</h2>${board(b, view, ui)}</div>`;
  }
  if (b.kind === 'event') {
    return html`<div class="on-stage on-replay"><h2 class="q">${eventText(b.e, ui)}</h2>${board(b, view, ui, { moved: [b.e.a, b.e.b, b.e.target].filter(Boolean) })}</div>`;
  }
  if (b.kind === 'final') {
    return html`<div class="on-stage on-replay"><h2 class="q">By morning, the table was</h2>${board(b, view, ui)}</div>`;
  }
  if (b.kind === 'votes') {
    return html`<div class="on-stage on-replay"><h2 class="q">The votes</h2>${votesRows(b, view, ui)}</div>`;
  }
  return resultScreen(view, ui);
}

function resultScreen(view, ui) {
  const { html } = ui;
  const beats = view.reveal.beats;
  const b = beats[beats.length - 1];
  const finalBeat = beats.find((x) => x.kind === 'final');
  const winners = Object.keys(b.points);
  return html`<div class="on-stage on-replay" ${winners.length ? confetti(ui, `win-${view.gameKey}`) : ''}>
    ${verdictBlock(b, view, ui)}
    ${board({ hands: finalBeat.hands, middle: finalBeat.middle }, view, ui, { dead: b.dead })}
    ${ui.scores(view.scores, { prev: view.prevScores })}
    ${ui.drinks(view.result.drinks)}
  </div>`;
}

/* the end */

function finalScreen(view, ui) {
  const { html } = ui;
  const top = view.scores.length ? view.scores[0].score : 0;
  const champs = view.scores.filter((r) => r.score === top).map((r) => r.id);
  return html`<div class="on-stage">
    ${ui.winner(champs, { sub: ui.plural(top, 'point'), key: `over-${view.gameKey}` })}
    ${ui.scores(view.scores, { prev: view.prevScores })}
  </div>`;
}

/* tv */

function tvLook(view, ui) {
  const { html } = ui;
  return html`<div class="on-stage"><h2 class="q">Check your card</h2>${ui.roster(view.players, { mark: view.looked })}${deckChips(view, ui)}</div>`;
}

function tvNight(view, ui) {
  const { html } = ui;
  const step = view.step;
  if (!step) return html`<div class="on-stage on-night"><h2 class="tv-big">Night falls</h2></div>`;
  return html`<div class="on-stage on-night">
    <h2 class="tv-big on-call-big">${ROLES[step.role].call}</h2>
    ${ui.countdown(view.timer, { ring: true, size: 200 })}
    <ol class="on-pips" aria-label="Night steps">${view.steps.map((r, i) => html`<li class="${i < step.i ? 'done' : i === step.i ? 'now' : ''}">${glyph(r, ui, 18)}</li>`)}</ol>
  </div>`;
}

function show(view, ui) {
  switch (view.phase) {
    case 'look': return view.me && ui.surface === 'player' ? lookScreen(view, ui) : tvLook(view, ui);
    case 'night': return ui.surface === 'player' && view.me ? nightScreen(view, ui) : tvNight(view, ui);
    case 'dawn': return ui.surface === 'player' && view.me ? dawnScreen(view, ui) : tvLook(view, ui);
    case 'day': return dayScreen(view, ui);
    case 'vote': return voteScreen(view, ui);
    case 'reveal': return revealScreen(view, ui);
    case 'result': return resultScreen(view, ui);
    case 'final': return finalScreen(view, ui);
    default: return ui.html`<div class="state-card"><h2>One moment</h2></div>`;
  }
}

export function player(view, ui) {
  if (!view.me) {
    if (['reveal', 'result', 'final', 'day', 'vote'].includes(view.phase)) return show(view, ui);
    return ui.html`<div class="state-card"><h2>You are in from the next round</h2></div>`;
  }
  return show(view, ui);
}

export function tv(view, ui) {
  return show(view, ui);
}
