// Showpiece effects shared by every screen: confetti bursts, the stage wipe
// between phases, the game-over takeover, and the effects a client.js asks for
// with data-fx (reveal, count-in, winner, score change, count-up: the shared
// moments in docs/GAME-MODULES.md). Movement is skipped under reduced motion;
// sound is stage-only so five phones never drumroll at once.
import * as sfx from './sfx.js';
import { haptic } from './ui.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const PARTY = ['#ffb347', '#ff6b6b', '#4dabf7', '#69db7c', '#ffd43b', '#b197fc', '#38d9a9'];

// One canvas, reused; it removes itself when the last piece lands.
let canvas = null;
let pieces = [];
let raf = 0;

function frame() {
  const ctx = canvas.getContext('2d');
  const dpr = canvas.dpr;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const h = canvas.height / dpr;
  pieces = pieces.filter((p) => p.y < h + 40 && p.life > 0);
  for (const p of pieces) {
    p.vx *= 0.985;
    p.vy = p.vy * 0.985 + 0.32;
    p.x += p.vx;
    p.y += p.vy;
    p.rot += p.vr;
    p.life -= 1;
    const flip = Math.abs(Math.cos(p.rot * 0.7));
    ctx.save();
    ctx.translate(p.x * dpr, p.y * dpr);
    ctx.rotate(p.rot);
    ctx.globalAlpha = Math.min(1, p.life / 40);
    ctx.fillStyle = p.c;
    if (p.round) {
      ctx.beginPath();
      ctx.ellipse(0, 0, p.s * dpr * 0.5, p.s * dpr * 0.5 * flip, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillRect(-p.s * dpr * 0.5, -p.s * dpr * 0.3 * flip, p.s * dpr, p.s * dpr * 0.6 * flip);
    }
    ctx.restore();
  }
  if (pieces.length) raf = requestAnimationFrame(frame);
  else { canvas.remove(); canvas = null; raf = 0; }
}

// confetti({ colors, count, origin: {x, y} in 0..1, spread })
export function confetti({ colors = PARTY, count = 140, origin = null, power = 1 } = {}) {
  if (reduced()) return;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.className = 'fx-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
  }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.dpr = dpr;
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  const bursts = origin ? [origin] : [{ x: 0.12, y: 0.95, dir: 1 }, { x: 0.88, y: 0.95, dir: -1 }];
  const tvScale = Math.max(1, innerWidth / 900);
  for (const b of bursts) {
    for (let i = 0; i < count / bursts.length; i++) {
      const dir = b.dir ?? (Math.random() < 0.5 ? -1 : 1);
      const ang = origin ? Math.random() * Math.PI * 2 : (-Math.PI / 2) + dir * (0.15 + Math.random() * 0.45);
      const v = (origin ? 4 + Math.random() * 9 : 13 + Math.random() * 11) * power * Math.sqrt(tvScale);
      pieces.push({
        x: b.x * innerWidth, y: b.y * innerHeight,
        vx: Math.cos(ang) * v, vy: Math.sin(ang) * v,
        rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.35,
        s: (7 + Math.random() * 7) * Math.sqrt(tvScale),
        c: colors[i % colors.length], round: Math.random() < 0.3,
        life: 180 + Math.random() * 90,
      });
    }
  }
  if (!raf) raf = requestAnimationFrame(frame);
}

// A coloured band sweeps across the stage between phases on the TV and the
// shared one-phone screen: the "next act" curtain.
export function wipe(color) {
  if (reduced()) return;
  const el = document.createElement('div');
  el.className = 'fx-wipe';
  el.setAttribute('aria-hidden', 'true');
  if (color) el.style.setProperty('--c', color);
  document.body.appendChild(el);
  el.addEventListener('animationend', () => el.remove(), { once: true });
  setTimeout(() => el.remove(), 1500);
}

// Confetti and a fanfare, once per four seconds however many places ask (the
// platform on game over, a game's own winner moment).
let lastCelebrate = 0;
export function celebrate({ colors, count = 140, origin = null } = {}) {
  const now = Date.now();
  if (now - lastCelebrate < 4000) return false;
  lastCelebrate = now;
  confetti({ colors, count, origin });
  sfx.fanfare();
  return true;
}

// Colour floods the stage with one big moment ("That's the game"), over
// whatever is on screen, until it times out or someone taps it. `html` is
// markup the caller built with ui.html.
export function takeover({ html, color = null, ink = null, ms = 3600 } = {}) {
  document.querySelector('.mt-takeover')?.remove();
  const el = document.createElement('div');
  el.className = 'mt-takeover';
  el.setAttribute('role', 'status');
  if (color) el.style.setProperty('--c', color);
  if (ink) el.style.setProperty('--ink', ink);
  el.innerHTML = html;
  document.body.appendChild(el);
  let timer = null;
  const close = () => {
    clearTimeout(timer);
    if (!el.isConnected || el.classList.contains('out')) return;
    el.classList.add('out');
    setTimeout(() => el.remove(), 400);
  };
  el.addEventListener('click', close);
  timer = setTimeout(close, ms);
  return close;
}

// Animate a number from `from` to its final text (the markup always carries
// the final value, so a screen that never fires this is still right).
export function countUp(el, from, to, ms = 900) {
  if (reduced() || from === to) { el.textContent = String(to); return; }
  const t0 = performance.now();
  el.textContent = String(from);
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    el.textContent = String(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
    if (k < 1 && el.isConnected) requestAnimationFrame(step);
    else el.textContent = String(to);
  };
  requestAnimationFrame(step);
}

const onStage = () => !!document.body.dataset.stage;

// Fire any effect a client.js asked for with data-fx (once per
// data-fx-key, so a re-render never repeats it).
const fired = new Set();
// silent: just remember the keys (a fresh page load is old news).
export function fromMarkup(root, colors, { silent = false } = {}) {
  for (const el of root.querySelectorAll('[data-fx]')) {
    const kind = el.dataset.fx;
    const key = el.dataset.fxKey || kind;
    if (fired.has(key)) continue;
    fired.add(key);
    if (silent) continue;
    if (kind === 'confetti' || kind === 'winner') {
      const r = el.getBoundingClientRect();
      const origin = r.width ? { x: (r.left + r.width / 2) / innerWidth, y: Math.min(0.8, (r.top + r.height / 2) / innerHeight) } : null;
      if (kind === 'winner') celebrate({ colors, origin, count: 120 });
      else confetti({ colors, origin, count: 90 });
    } else if (kind === 'reveal') {
      const hold = Number(el.dataset.hold) || 900;
      if (onStage() && !reduced()) sfx.drumroll(hold / 1000);
      setTimeout(() => { if (onStage()) sfx.hit(); haptic('success'); }, reduced() ? 0 : hold);
    } else if (kind === 'countin') {
      const n = Number(el.dataset.n) || 4;
      if (!reduced()) for (let i = 0; i < n; i++) setTimeout(() => { if (onStage()) sfx.count(i === n - 1); else haptic('tap'); }, i * 1000);
    } else if (kind === 'delta') {
      if (onStage()) sfx.up();
    } else if (kind === 'count') {
      countUp(el, Number(el.dataset.countFrom) || 0, Number(el.textContent) || 0);
    }
  }
}
