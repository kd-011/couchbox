// Missions views. Pure functions of (view, ui) returning markup. The host bar
// (continue, count votes now, play again...) is rendered by the platform from
// hostActions(); this file only draws the stage. The TV carries the history of
// teams, votes and results, since that record is the whole game.

const ROLE = {
  crew: { name: 'Crew', line: 'Back every mission. Find the saboteurs.' },
  saboteur: { name: 'Saboteur', line: 'Get on teams and sink three missions.' },
  scout: { name: 'Scout', line: 'You know the saboteurs. Steer the crew without outing yourself.' },
  hunter: { name: 'Hunter', line: 'A saboteur. If the crew wins, name the scout to steal it.' },
};
const BAD = new Set(['saboteur', 'hunter']);
const REASON = {
  crew: 'Three missions passed',
  saboteurs: 'Three missions sunk',
  rejects: 'Five rejected teams in a row',
  hunt: 'The hunter found the scout',
  walkout: 'The other side walked away',
};
const reasonOf = (f) => (f.reason === 'missions' ? REASON[f.winner] : REASON[f.reason]);
const LAST_REJECT_NOTE = 'A fifth rejected team costs the leader a shot';
const DECISIVE_NOTE = 'If this mission fails, its team spins the wheel';

// "Ben", "Ben and Cy", "Ana, Ben and Cy".
function nameList(ids, ui) {
  const n = ids.map((id) => ui.name(id));
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

function waitingLine(left, ui, verb) {
  const named = `Waiting for ${nameList(left, ui)} to ${verb}`;
  return left.length <= 3 && named.length <= 48 ? named : `Waiting for ${left.length} more to ${verb}`;
}

// The one-line "what do I do now" strip. Every line is the same for the crew
// and the saboteurs: only a team (public) or the leader (public) changes it.
export function now(view, ui) {
  const host = ui.isHost;
  if (view.phase === 'final') {
    return host ? { text: 'Game over. Tap Play again for another', tone: 'act' } : { text: 'Game over. Every role is revealed', tone: 'watch' };
  }
  if (ui.surface === 'shared') {
    switch (view.phase) {
      case 'team': return { text: `Pick ${view.teamSize}, then tap Send team`, tone: 'act' };
      case 'voteResult': return { text: 'Talk it over, then tap the big button', tone: 'act' };
      case 'missionResult': return { text: 'Talk it over, then tap the big button', tone: 'act' };
      default: return null;
    }
  }
  if (!view.me) return { text: 'You are in from the next game', tone: 'watch' };
  switch (view.phase) {
    case 'roles': {
      if (!view.seen) return { text: 'Check your role, then tap Got it', tone: 'act' };
      const left = view.players.filter((id) => !view.seenBy.includes(id));
      return left.length ? { text: waitingLine(left, ui, 'look'), tone: 'wait' } : null;
    }
    case 'team':
      if (view.leader === view.me) return { text: `Pick ${view.teamSize} for mission ${view.mission + 1}`, tone: 'act' };
      return { text: `${ui.name(view.leader)} is picking the team`, tone: 'watch' };
    case 'vote': {
      if (!view.myVote) return { text: 'Approve or reject this team', tone: 'act' };
      const left = view.players.filter((id) => !view.voted.includes(id));
      return left.length ? { text: waitingLine(left, ui, 'vote'), tone: 'wait' } : null;
    }
    case 'voteResult':
      return host ? { text: 'Talk it over, then tap the big button', tone: 'act' } : { text: 'The votes are in. Talk it over', tone: 'watch' };
    case 'mission': {
      if (!view.team.includes(view.me)) return { text: `${nameList(view.team, ui)} are on the mission`, tone: 'watch' };
      if (view.myCard) {
        const left = view.team.filter((id) => !view.played.includes(id));
        return left.length ? { text: waitingLine(left, ui, 'play'), tone: 'wait' } : null;
      }
      return { text: 'Play pass or fail', tone: 'act' };
    }
    case 'missionResult':
      return host ? { text: 'Talk it over, then tap the big button', tone: 'act' } : { text: 'The mission is in. Talk it over', tone: 'watch' };
    case 'hunt':
      return { text: 'The saboteurs have one last guess', tone: 'watch' };
    default:
      return null;
  }
}

/* shared pieces */

function track(view, ui) {
  const { html } = ui;
  const discs = view.plan.teams.map((size, i) => {
    const r = view.results[i];
    const cur = !r && i === view.mission && view.phase !== 'final';
    const need = view.plan.fails[i];
    return html`<li class="mi-disc ${r || ''} ${cur ? 'cur' : ''}" aria-label="Mission ${i + 1}: ${r || `team of ${size}`}">
      <b>${r === 'success' ? ui.icon('check', 22) : r === 'fail' ? ui.icon('close', 22) : size}</b>
      <span>${need > 1 ? `${need} fails` : ''}</span>
    </li>`;
  });
  const rej = view.rejects > 0
    ? html`<p class="mi-rej" aria-label="Rejected teams in a row: ${view.rejects} of ${view.maxRejects}">
        <span class="mi-pips">${Array.from({ length: view.maxRejects }, (_, i) => html`<i class="${i < view.rejects ? 'on' : ''}"></i>`)}</span>
        <span>Rejected ${view.rejects} of ${view.maxRejects}</span>
      </p>`
    : '';
  return html`<div class="mi-track"><ol class="mi-discs">${discs}</ol>${rej}</div>`;
}

// Who you are, small, with who you know. Own screen only.
function chip(view, ui) {
  const { html } = ui;
  if (!view.myRole) return '';
  const known = view.mates || view.sees || [];
  return html`<p class="mi-chip ${BAD.has(view.myRole) ? 'bad' : view.myRole}">
    <b>${ROLE[view.myRole].name}</b>
    ${known.length ? html`<span class="mi-known">${known.map((id) => ui.avatar(id, 22))}</span>` : ''}
  </p>`;
}

function slots(view, ui) {
  const { html } = ui;
  return html`<ul class="mi-slots">${Array.from({ length: view.teamSize }, (_, i) => {
    const id = view.team[i];
    return id
      ? html`<li class="full">${ui.avatar(id, 52)}<span>${ui.name(id)}</span></li>`
      : html`<li class="empty"><i></i><span>&nbsp;</span></li>`;
  })}</ul>`;
}

function historyRow(e, view, ui) {
  const { html } = ui;
  const yes = Object.keys(e.votes).filter((id) => e.votes[id] === 'approve');
  const no = Object.keys(e.votes).filter((id) => e.votes[id] === 'reject');
  let out;
  let cls;
  if (!e.approved) { out = 'Rejected'; cls = 'rej'; }
  else if (!e.result) { out = 'On the mission'; cls = 'live'; }
  else if (e.result.success) { out = e.result.fails ? `Passed, ${ui.plural(e.result.fails, 'fail')}` : 'Passed'; cls = 'ok'; }
  else { out = `Sunk, ${ui.plural(e.result.fails, 'fail')}`; cls = 'bad'; }
  return html`<li class="mi-row ${cls}">
    <span class="mi-m"><span class="mi-w">Mission </span>${e.mission + 1}</span>
    <span class="mi-led">${ui.avatar(e.leader, 22)}<small>led</small></span>
    <b class="mi-out">${out}</b>
    <div class="mi-row-team">${e.team.map((id) => ui.avatar(id, 30))}</div>
    <div class="mi-row-votes"><span class="mi-yes">${ui.icon('check', 14)}${yes.map((id) => ui.avatar(id, 22))}</span><span class="mi-no">${ui.icon('close', 14)}${no.map((id) => ui.avatar(id, 22))}</span></div>
  </li>`;
}

// Every proposal, newest first. On the TV `reserve` is how many other rows
// share the column, so the one-line rows shrink to keep the whole record in view.
function history(view, ui, reserve = 0) {
  const { html } = ui;
  if (!view.log.length) return '';
  const rows = view.log.slice().reverse();
  // Faces on the widest row (leader, team, every vote) cap the TV face size.
  const seats = 1 + Math.max(...rows.map((e) => e.team.length)) + Math.max(...rows.map((e) => Object.keys(e.votes).length));
  return html`<section class="mi-hist"><h3 class="sec">History</h3><ol class="mi-rows" style="--n:${rows.length + reserve};--seats:${seats}">${rows.map((e) => historyRow(e, view, ui))}</ol></section>`;
}

function note(view, ui, phase) {
  const bits = [];
  if (view.deadly.lastReject && phase !== 'mission') bits.push(ui.deadlyNote(LAST_REJECT_NOTE));
  if (view.deadly.decisive && phase !== 'voteResult') bits.push(ui.deadlyNote(DECISIVE_NOTE));
  return ui.html`${bits}`;
}

function pickGrid(view, ui) {
  const { html } = ui;
  const left = view.teamSize - view.team.length;
  return html`<div class="pick-grid mi-picks">
    ${view.players.map((id) => html`<button class="pick ${view.team.includes(id) ? 'on' : ''}" data-act="pick" data-arg="${id}" aria-pressed="${view.team.includes(id)}">
      ${ui.avatar(id, 36)}<span>${ui.name(id)}</span>
    </button>`)}
  </div>
  <button class="btn btn-primary btn-xl" data-act="propose" ${left ? 'disabled' : ''}>${left ? `Pick ${left} more` : 'Send team'}</button>`;
}

function calls(ui, act, current, options) {
  const { html } = ui;
  return html`<div class="mi-calls ${current ? 'picked' : ''}">
    ${options.map(([value, label, icon]) => html`<button class="mi-call ${value} ${current === value ? 'on' : ''}" data-act="${act}" data-arg="${value}" aria-pressed="${current === value}">
      ${ui.icon(icon, 34)}<span>${label}</span>
    </button>`)}
  </div>`;
}

/* phone screens */

function roleScreen(view, ui) {
  const { html } = ui;
  const r = ROLE[view.myRole];
  const known = view.mates || view.sees || [];
  const label = view.mates ? 'Your fellow saboteurs' : 'The saboteurs are';
  return html`<div class="mi-stage">
    <div class="mi-role ${BAD.has(view.myRole) ? 'bad' : view.myRole}">
      <span class="mi-role-tag">You are the</span>
      <strong class="mi-role-name">${r.name}</strong>
      <span class="mi-role-line">${r.line}</span>
      ${known.length ? html`<div class="mi-role-known"><span>${label}</span><ul>${known.map((id) => html`<li>${ui.avatar(id, 30)}<b>${ui.name(id)}</b></li>`)}</ul></div>` : ''}
    </div>
    ${view.seen
      ? html`<p class="waiting-line">${ui.icon('check', 18)} Got it. The others are looking.</p>`
      : html`<button class="btn btn-primary btn-xl" data-act="seen">Got it, hide my role</button>`}
  </div>`;
}

function teamScreen(view, ui) {
  const { html } = ui;
  const lead = view.leader === view.me;
  return html`<div class="mi-stage">
    ${track(view, ui)}
    ${chip(view, ui)}
    <h2 class="q">${lead ? `Pick ${view.teamSize} for mission ${view.mission + 1}` : `${ui.name(view.leader)} picks the team`}</h2>
    ${lead ? pickGrid(view, ui) : slots(view, ui)}
    ${note(view, ui, 'team')}
    ${history(view, ui)}
  </div>`;
}

function voteScreen(view, ui) {
  const { html } = ui;
  return html`<div class="mi-stage">
    ${track(view, ui)}
    ${chip(view, ui)}
    <h2 class="q">${ui.name(view.leader)} sends</h2>
    ${slots(view, ui)}
    ${calls(ui, 'vote', view.myVote, [['approve', 'Approve', 'check'], ['reject', 'Reject', 'close']])}
    <p class="waiting-line">${view.myVote ? ui.icon('check', 16) : ''} ${view.voted.length} of ${view.players.length} voted</p>
    ${note(view, ui, 'vote')}
    ${history(view, ui)}
  </div>`;
}

function voteSplit(view, ui) {
  const { html } = ui;
  const v = view.voteResult.votes;
  const yes = Object.keys(v).filter((id) => v[id] === 'approve');
  const no = Object.keys(v).filter((id) => v[id] === 'reject');
  const col = (cls, title, list) => html`<div class="mi-split ${cls}"><h3>${title} <b>${list.length}</b></h3><ul>${list.length ? list.map((id) => html`<li>${ui.avatar(id, 34)}<span>${ui.name(id)}</span></li>`) : html`<li class="none">Nobody</li>`}</ul></div>`;
  return html`<div class="mi-splits">${col('yes', 'Approve', yes)}${col('no', 'Reject', no)}</div>`;
}

function voteResultBody(view, ui) {
  const { html } = ui;
  const r = view.voteResult;
  const head = r.approved ? 'Team approved' : view.winner ? 'Five rejected teams' : 'Team rejected';
  return html`
    ${ui.reveal(html`<h2 class="mi-verdict ${r.approved ? 'ok' : 'bad'}">${head}</h2>`, { key: `vr-${view.gameKey}-${view.log.length}`, hold: 900 })}
    ${voteSplit(view, ui)}
    ${view.winner ? html`<p class="mi-winner-teaser">The saboteurs win.</p>` : ''}
    ${ui.drinks(r.drinks)}`;
}

function voteResultScreen(view, ui) {
  const { html } = ui;
  return html`<div class="mi-stage">
    ${track(view, ui)}
    ${voteResultBody(view, ui)}
    ${history(view, ui)}
  </div>`;
}

function missionScreen(view, ui) {
  const { html } = ui;
  const on = view.team.includes(view.me);
  return html`<div class="mi-stage">
    ${track(view, ui)}
    ${chip(view, ui)}
    <h2 class="q">${on ? 'Play your card' : 'On the mission'}</h2>
    ${on
      ? html`${calls(ui, 'play', view.myCard, [['success', 'Pass', 'check'], ['fail', 'Fail', 'close']])}
          <p class="waiting-line">${view.myCard ? ui.icon('check', 16) : ''} ${view.played.length} of ${view.team.length} played</p>`
      : html`<ul class="mi-slots">${view.team.map((id) => html`<li class="full ${view.played.includes(id) ? 'done' : ''}">${ui.avatar(id, 52)}<span>${ui.name(id)}</span></li>`)}</ul>
          <p class="waiting-line">${view.played.length} of ${view.team.length} played</p>`}
    ${note(view, ui, 'mission')}
    ${history(view, ui)}
  </div>`;
}

function cardRow(res, view, ui) {
  const { html } = ui;
  return html`<ul class="mi-cards">${res.cards.map((c, i) => html`<li class="mi-card ${c}" style="--i:${i}">${ui.icon(c === 'fail' ? 'close' : 'check', 30)}<span>${c === 'fail' ? 'Fail' : 'Pass'}</span></li>`)}</ul>`;
}

function missionResultBody(view, ui) {
  const { html } = ui;
  const res = view.missionResult;
  const ok = res.success;
  const sub = res.needed > 1 ? `${ui.plural(res.fails, 'fail')}, ${res.needed} needed to sink it` : `${ui.plural(res.fails, 'fail')}`;
  const body = html`<h2 class="mi-verdict ${ok ? 'ok' : 'bad'}">${ok ? 'Mission passed' : 'Mission sunk'}</h2>${cardRow(res, view, ui)}<p class="mi-sub">${sub}</p>`;
  const decided = view.winner
    ? html`<p class="mi-winner-teaser">${view.winner === 'crew' ? 'The crew wins.' : 'The saboteurs win.'}</p>`
    : view.passed >= 3 ? html`<p class="mi-winner-teaser">Three missions passed. The saboteurs get one last guess.</p>` : '';
  return html`${ui.reveal(body, { key: `mr-${view.gameKey}-${view.mission}`, hold: 1100, label: 'Cards' })}${decided}${ui.drinks(res.drinks)}`;
}

function missionResultScreen(view, ui) {
  const { html } = ui;
  return html`<div class="mi-stage">
    ${track(view, ui)}
    ${missionResultBody(view, ui)}
    ${history(view, ui)}
  </div>`;
}

function huntScreen(view, ui) {
  const { html } = ui;
  if (view.targets) {
    return html`<div class="mi-stage">
      ${chip(view, ui)}
      <h2 class="q">Name the scout</h2>
      <div class="pick-grid mi-picks">
        ${view.targets.map((id) => html`<button class="pick" data-act="hunt" data-arg="${id}" data-confirm="Name ${ui.name(id)} as the scout?">${ui.avatar(id, 36)}<span>${ui.name(id)}</span></button>`)}
      </div>
    </div>`;
  }
  return html`<div class="mi-stage">
    ${track(view, ui)}
    ${chip(view, ui)}
    <h2 class="q">One last guess</h2>
    <p class="waiting-line">The crew has three. The saboteurs are talking it over.</p>
  </div>`;
}

function rolesList(view, ui) {
  const { html } = ui;
  const f = view.final;
  const rank = (r) => (r === 'hunter' ? 0 : r === 'saboteur' ? 1 : r === 'scout' ? 2 : 3);
  const rows = Object.entries(f.roles).sort((a, b) => rank(a[1]) - rank(b[1]));
  return html`<ul class="mi-final-roles">${rows.map(([id, role]) => html`<li class="${BAD.has(role) ? 'bad' : ''}">${ui.avatar(id, 32)}<span>${ui.name(id)}</span><b>${ROLE[role].name}</b></li>`)}</ul>`;
}

function huntLine(view, ui) {
  const h = view.final.hunt;
  if (!h || !h.guess) return '';
  return ui.html`<p class="mi-sub">${ui.name(h.hunter)} named ${ui.name(h.guess)}. ${h.hit ? 'That was the scout.' : `The scout was ${ui.name(h.scout)}.`}</p>`;
}

function finalHead(view, ui) {
  const { html } = ui;
  const f = view.final;
  const crew = f.winner === 'crew';
  const winners = Object.keys(f.roles).filter((id) => BAD.has(f.roles[id]) !== crew);
  const title = crew ? 'The crew wins' : 'The saboteurs win';
  if (winners.length <= 5) {
    return html`${ui.winner(winners, { title, sub: reasonOf(f), key: `mi-${view.gameKey}` })}`;
  }
  return html`<h2 class="mi-headline ok" data-fx="confetti" data-fx-key="mi-${ui.esc(view.gameKey)}">${title}</h2><p class="mi-sub">${reasonOf(f)}</p>`;
}

function finalScreen(view, ui) {
  const { html } = ui;
  if (!view.final) return '';
  return html`<div class="mi-stage mi-final">
    ${finalHead(view, ui)}
    ${huntLine(view, ui)}
    ${rolesList(view, ui)}
    ${ui.drinks(view.final.drinks)}
    ${view.scores ? html`<h3 class="sec">Scores</h3>${ui.scores(view.scores)}` : ''}
    ${history(view, ui)}
  </div>`;
}

export function player(view, ui) {
  const { html } = ui;
  if (!view.me) {
    return html`<div class="state-card">
      ${ui.icon('users', 36)}
      <h2>You are in from the next game</h2>
      <p>This one is already under way. Hang tight.</p>
    </div>`;
  }
  switch (view.phase) {
    case 'roles': return roleScreen(view, ui);
    case 'team': return teamScreen(view, ui);
    case 'vote': return voteScreen(view, ui);
    case 'voteResult': return voteResultScreen(view, ui);
    case 'mission': return missionScreen(view, ui);
    case 'missionResult': return missionResultScreen(view, ui);
    case 'hunt': return huntScreen(view, ui);
    case 'final': return finalScreen(view, ui);
    default: return '';
  }
}

/* TV and the shared one-phone screen */

// On a room TV the history is a side column (there is room); on the shared
// phone it sits underneath, same as a player's.
function side(view, ui) {
  const { html } = ui;
  if (ui.surface !== 'tv') return history(view, ui);
  return html`<aside class="tv-side mi-side">${history(view, ui)}</aside>`;
}

function tvRoles(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage mi-tv">
    <h2 class="tv-big">Check your role</h2>
    <p class="tv-sub">${view.saboteurCount} saboteurs among ${view.players.length}${view.scoutInPlay ? ', a scout who knows them' : ''}${view.hunterInPlay ? ' and a hunter' : ''}.</p>
    ${ui.roster(view.players, { mark: view.seenBy })}
  </div>`;
}

function tvTeam(view, ui) {
  const { html } = ui;
  if (ui.surface === 'shared') {
    return html`<div class="tv-stage mi-tv">
      ${track(view, ui)}
      <h2 class="q">${ui.name(view.leader)} leads. Pick ${view.teamSize}</h2>
      ${pickGrid(view, ui)}
      ${note(view, ui, 'team')}
    </div>${side(view, ui)}`;
  }
  return html`<div class="tv-stage mi-tv">
    ${track(view, ui)}
    <h2 class="tv-big">${ui.name(view.leader)} picks the team</h2>
    ${slots(view, ui)}
    ${note(view, ui, 'team')}
  </div>${side(view, ui)}`;
}

function tvVote(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage mi-tv">
    ${track(view, ui)}
    <h2 class="tv-big">${ui.name(view.leader)} sends</h2>
    ${slots(view, ui)}
    <p class="tv-sub">Vote approve or reject on your phone.</p>
    ${ui.roster(view.players, { mark: view.voted })}
    ${note(view, ui, 'vote')}
  </div>${side(view, ui)}`;
}

function tvMission(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage mi-tv">
    ${track(view, ui)}
    <h2 class="tv-big">On the mission</h2>
    <ul class="mi-slots">${view.team.map((id) => html`<li class="full ${view.played.includes(id) ? 'done' : ''}">${ui.avatar(id, 52)}<span>${ui.name(id)}</span></li>`)}</ul>
    <p class="tv-sub">${view.played.length} of ${view.team.length} played</p>
    ${note(view, ui, 'mission')}
  </div>${side(view, ui)}`;
}

function tvHunt(view, ui) {
  const { html } = ui;
  return html`<div class="tv-stage mi-tv">
    ${track(view, ui)}
    <h2 class="tv-big">The saboteurs get one last guess</h2>
    <p class="tv-sub">The crew has three missions. The hunter may name the scout and steal the win.</p>
  </div>${side(view, ui)}`;
}

function tvFinal(view, ui) {
  const { html } = ui;
  if (!view.final) return '';
  const onTv = ui.surface === 'tv';
  return html`<div class="tv-stage mi-tv mi-final">
    ${finalHead(view, ui)}
    ${huntLine(view, ui)}
    ${rolesList(view, ui)}
    ${ui.drinks(view.final.drinks)}
    ${onTv ? '' : html`${view.scores ? html`<h3 class="sec">Scores</h3>${ui.scores(view.scores)}` : ''}${history(view, ui)}`}
  </div>${onTv ? html`<aside class="tv-side mi-side">${ui.scores(view.scores, { limit: 3 })}${history(view, ui, 4)}</aside>` : ''}`;
}

export function tv(view, ui) {
  const { html } = ui;
  switch (view.phase) {
    case 'roles': return tvRoles(view, ui);
    case 'team': return tvTeam(view, ui);
    case 'vote': return tvVote(view, ui);
    case 'voteResult': return html`<div class="tv-stage mi-tv">${track(view, ui)}${voteResultBody(view, ui)}</div>${side(view, ui)}`;
    case 'mission': return tvMission(view, ui);
    case 'missionResult': return html`<div class="tv-stage mi-tv">${track(view, ui)}${missionResultBody(view, ui)}</div>${side(view, ui)}`;
    case 'hunt': return tvHunt(view, ui);
    case 'final': return tvFinal(view, ui);
    default: return '';
  }
}
