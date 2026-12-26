// The crew: this phone's device token, the one-tap "Join as ..." memory, and the crew screen (#/crew):
// the leaderboard, a card per player, rename, add another phone, claim, delete. The server side is
// lib/crew.mjs and the `crew` message in lib/rooms.mjs. No accounts: a phone is who its token says.
import * as ui from './ui.js';
import * as sfx from './sfx.js';
import { RoomSocket } from './net.js';
import { gameIndex } from './games.js';
import { COLORS, AVATARS } from '/games/_kit/palette.js';

const TOKEN_KEY = 'games.crew';
const ME_KEY = 'games.crew.me';
const OFF_KEY = 'games.crew.off';

// Minted here, never typed: 24 random bytes, url-safe. null when this phone opted out of being remembered.
export function crewToken({ mint = true } = {}) {
  if (localStorage.getItem(OFF_KEY) === '1') return null;
  let t = localStorage.getItem(TOKEN_KEY);
  if (!/^[A-Za-z0-9_-]{22,64}$/.test(t || '')) {
    if (!mint) return null;
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    t = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    localStorage.setItem(TOKEN_KEY, t);
  }
  return t;
}

// What this phone last knew about its profile, so the join screen can offer one tap before the network answers.
export function rememberedCrew() {
  if (!crewToken({ mint: false })) return null;
  try {
    const me = JSON.parse(localStorage.getItem(ME_KEY) || 'null');
    return me && typeof me.name === 'string' && me.name ? me : null;
  } catch { return null; }
}
export function rememberCrew(p) {
  if (p) localStorage.setItem(ME_KEY, JSON.stringify({ name: p.name, avatar: p.avatar, color: p.color }));
  else localStorage.removeItem(ME_KEY);
}

// One request, one answer, then the socket closes. Resolves { profile, crew, link? } or { error, code }.
function ask(msg) {
  return new Promise((resolve) => {
    let done = false;
    let sock = null;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (sock) sock.close();
      resolve(v);
    };
    const timer = setTimeout(() => finish({ error: 'No answer from the server. Check your connection and try again.' }), 12_000);
    sock = new RoomSocket({
      onMessage: (m) => { if (m.t === 'crew') finish(m); },
      onOpen: async () => {
        const r = await sock.request({ t: 'crew', ...msg }, { subscribe: true });
        if (r.error) finish({ error: r.error, code: r.code });
      },
    });
    sock.connect();
  });
}

const stat = (n, label) => ui.html`<div><b>${n}</b><span>${label}</span></div>`;

export function runCrew(root, { navigate }) {
  let gone = false;
  let metas = new Map();
  root.innerHTML = `<div class="screen crew">
    <header class="topbar">
      <a class="icon-btn" href="/" aria-label="Back to games" title="Back to games">${ui.icon('back')}</a>
      <div class="playbar-title"><span>Crew</span></div>
      ${ui.soundButton()}
    </header>
    <main id="crew-main"></main>
  </div>`;
  const main = root.querySelector('#crew-main');
  const open = new Set(); // cards left open across a redraw

  const loading = () => { main.innerHTML = '<div class="state-card"><span class="spinner"></span><p>Loading the crew...</p></div>'; };

  function failed(text, retry) {
    main.innerHTML = String(ui.html`<div class="state-card">${ui.icon('wifiOff', 36)}<h2>Couldn't reach the crew</h2>
      <p class="err-detail">${text}</p><button class="btn btn-primary" id="crew-retry">${ui.icon('refresh', 18)} Try again</button></div>`);
    main.querySelector('#crew-retry').addEventListener('click', retry);
  }

  function empty({ off = false } = {}) {
    main.innerHTML = String(ui.html`<div class="state-card crew-empty">${ui.icon('users', 40)}
      <h2>${off ? 'This phone is not remembered' : 'Nobody here yet'}</h2>
      <p>${off ? 'Your record is gone and this phone will not make a new one.' : 'Join a room and this phone joins the crew. Scores from every night add up here.'}</p>
      ${off ? ui.html`<button class="btn btn-primary" id="crew-on">Remember this phone</button>` : ''}
      <button class="btn btn-secondary" id="crew-claim">${ui.icon('phone', 18)} I am on another phone</button></div>`);
    main.querySelector('#crew-on')?.addEventListener('click', () => { localStorage.removeItem(OFF_KEY); ui.haptic('success'); load(); });
    main.querySelector('#crew-claim').addEventListener('click', claim);
  }

  function draw(res) {
    rememberCrew(res.profile);
    if (!res.profile) return empty();
    main.innerHTML = String(ui.html`<ol class="crew-list">${res.crew.map((p, i) => card(p, i))}</ol>
      <button type="button" class="btn btn-ghost crew-other" id="crew-claim">${ui.icon('phone', 18)} Use my record on this phone</button>`);
    main.querySelector('#crew-claim').addEventListener('click', claim);
    main.querySelectorAll('.crew-card').forEach((d) => d.addEventListener('toggle', () => { d.open ? open.add(d.dataset.name) : open.delete(d.dataset.name); }));
    main.querySelector('#crew-rename')?.addEventListener('click', () => rename(res.profile));
    main.querySelector('#crew-link')?.addEventListener('click', link);
    main.querySelector('#crew-delete')?.addEventListener('click', remove);
  }

  function card(p, i) {
    const best = Object.entries(p.perGame).filter(([, g]) => g.best > 0).sort((a, b) => b[1].best - a[1].best);
    const drinks = [p.sips ? ui.plural(p.sips, 'sip') : '', p.shots ? ui.plural(p.shots, 'shot') : ''].filter(Boolean).join(' · ');
    return ui.html`<li><details class="crew-card ${p.isMe ? 'me' : ''}" data-name="${p.name}" style="--i:${i};--c:${p.color || 'var(--amber)'}" ${open.has(p.name) ? 'open' : ''}>
      <summary>
        <span class="crew-rank">${p.rank}</span>
        ${ui.avatar(p, 40)}
        <span class="crew-name">${p.name}${p.isMe ? ui.html` <span class="pill">You</span>` : ''}</span>
        <b class="crew-pts">${p.points}</b>
      </summary>
      <div class="crew-body">
        <div class="crew-stats">${stat(p.games, 'played')}${stat(p.wins, 'won')}${stat(p.championships, 'nights won')}</div>
        ${drinks ? ui.html`<p class="crew-drinks">${ui.icon('glass', 16)} ${drinks}</p>` : ''}
        ${best.length ? ui.html`<ul class="crew-best">${best.map(([id, g]) => ui.html`<li><span>${(metas.get(id) || { name: id }).name}</span><b>${g.best}</b></li>`)}</ul>` : ''}
        ${p.isMe ? ui.html`<div class="crew-actions">
          <button type="button" class="btn btn-secondary" id="crew-rename">${ui.icon('edit', 18)} Name and face</button>
          <button type="button" class="btn btn-secondary" id="crew-link">${ui.icon('phone', 18)} Add another phone</button>
          <button type="button" class="btn btn-danger" id="crew-delete">Delete my record</button>
        </div>` : ''}
      </div>
    </details></li>`;
  }

  async function load() {
    if (gone) return;
    const token = crewToken({ mint: false });
    if (!token) return empty({ off: localStorage.getItem(OFF_KEY) === '1' });
    loading();
    const res = await ask({ op: 'me', token });
    if (gone) return;
    if (res.code === 'nocrew') { rememberCrew(null); return empty(); }
    if (res.error) return failed(res.error, load);
    draw(res);
  }

  async function rename(p) {
    const r = await ui.sheet({
      title: 'Name and face',
      body: ui.html`<form id="me-form" class="me-form" novalidate>
        <label class="field-label" for="me-name">Name</label>
        <input id="me-name" class="input" maxlength="20" value="${p.name}" autocomplete="nickname">
        <p class="field-error" id="me-err" role="alert"></p>
        <p class="field-label">Face</p>
        <div class="faces">${AVATARS.map((f) => ui.html`<button type="button" class="face-pick ${f === p.avatar ? 'on' : ''}" data-face="${f}" aria-label="Face ${f}" aria-pressed="${f === p.avatar}">${f}</button>`)}</div>
        <p class="field-label">Colour</p>
        <div class="swatches">${COLORS.map((c) => ui.html`<button type="button" class="swatch ${c === p.color ? 'on' : ''}" style="--c:${c}" data-color="${c}" aria-label="Colour ${c}" aria-pressed="${c === p.color}"></button>`)}</div>
      </form>`,
      actions: [{ label: 'Save', tone: 'primary', value: 'save' }, { label: 'Cancel', value: null }],
      onOpen(wrap) {
        for (const sel of ['.swatch', '.face-pick']) {
          wrap.querySelectorAll(sel).forEach((b) => b.addEventListener('click', () => {
            wrap.querySelectorAll(sel).forEach((s) => { s.classList.toggle('on', s === b); s.setAttribute('aria-pressed', String(s === b)); });
            ui.haptic('tap');
            if (sel === '.face-pick') sfx.pop();
          }));
        }
        wrap.querySelector('#me-form').addEventListener('submit', (e) => { e.preventDefault(); wrap.querySelector('[data-i="0"]').click(); });
      },
      collect: (wrap) => ({
        name: wrap.querySelector('#me-name').value.trim(),
        color: wrap.querySelector('.swatch.on')?.dataset.color,
        avatar: wrap.querySelector('.face-pick.on')?.dataset.face,
      }),
    });
    if (!r || r.value !== 'save' || !r.data.name) return;
    const res = await ask({ op: 'edit', token: crewToken(), ...r.data });
    if (res.error) { ui.toast(res.error, 'error'); ui.haptic('warn'); return; }
    localStorage.setItem('games.name', res.profile.name);
    if (res.profile.avatar) localStorage.setItem('games.face', res.profile.avatar);
    ui.haptic('success');
    draw(res);
  }

  async function link() {
    const res = await ask({ op: 'link', token: crewToken() });
    if (res.error) { ui.toast(res.error, 'error'); return; }
    await ui.sheet({
      title: 'Add another phone',
      body: ui.html`<p class="sheet-text">On the other phone, open Crew and tap "Use my record on this phone", then type this.</p>
        <div class="code-tiles sm crew-code" aria-label="Code ${res.link.code}">${[...res.link.code].map((ch, i) => ui.html`<span style="--i:${i}">${ch}</span>`)}</div>
        <p class="sheet-text">Works once, for 5 minutes.</p>`,
      actions: [{ label: 'Done', tone: 'primary', value: null }],
    });
  }

  async function claim() {
    const r = await ui.sheet({
      title: 'Use my record on this phone',
      body: ui.html`<form id="claim-form" novalidate>
        <label class="field-label" for="claim-code">Code from your other phone</label>
        <input id="claim-code" class="input input-xl" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go">
        <p class="field-error" id="claim-err" role="alert"></p>
      </form>`,
      actions: [{ label: 'Use it', tone: 'primary', value: 'go' }, { label: 'Cancel', value: null }],
      onOpen(wrap, done) {
        const input = wrap.querySelector('#claim-code');
        const err = wrap.querySelector('#claim-err');
        const go = wrap.querySelector('[data-i="0"]');
        // The sheet only closes on success: a wrong code stays on screen with the server's words.
        go.addEventListener('click', async (e) => {
          e.stopImmediatePropagation();
          const code = input.value.trim();
          if (code.length !== 6) { err.textContent = 'The code is 6 letters.'; input.setAttribute('aria-invalid', 'true'); return; }
          go.classList.add('busy');
          const res = await ask({ op: 'claim', token: crewToken(), code });
          go.classList.remove('busy');
          if (res.error) { err.textContent = res.error; input.setAttribute('aria-invalid', 'true'); ui.haptic('warn'); return; }
          claimed = res;
          done('go');
        }, true);
        wrap.querySelector('#claim-form').addEventListener('submit', (e) => { e.preventDefault(); go.click(); });
        input.addEventListener('input', () => { err.textContent = ''; input.removeAttribute('aria-invalid'); });
      },
    });
    if (r === 'go' && claimed) {
      const res = claimed;
      claimed = null;
      localStorage.setItem('games.name', res.profile.name);
      if (res.profile.avatar) localStorage.setItem('games.face', res.profile.avatar);
      ui.toast(`This phone is ${res.profile.name} now`, 'info');
      ui.haptic('success');
      draw(res);
    }
  }
  let claimed = null;

  async function remove() {
    if (!(await ui.confirm('Your games, wins and points are deleted from this box, for good. You can start again any time.', { title: 'Delete my record?', ok: 'Delete my record', danger: true }))) return;
    const res = await ask({ op: 'delete', token: crewToken() });
    if (res.error) { ui.toast(res.error, 'error'); return; }
    // Deleted means this phone stops being remembered until it is asked to be again.
    localStorage.removeItem(TOKEN_KEY);
    localStorage.setItem(OFF_KEY, '1');
    rememberCrew(null);
    ui.toast('Your record is deleted', 'info');
    empty({ off: true });
  }

  gameIndex().then((list) => { metas = new Map(list.map((g) => [g.id, g])); }).catch(() => {}).finally(load);
  void navigate;
  return () => { gone = true; };
}
