'use strict';

/* ------------------------------------------------------------------ *
 *  RingSpinner — the ball must hit the ring on its own colour.
 * ------------------------------------------------------------------ */

const TAU = Math.PI * 2;
const SEGMENTS = 12;
const SEG_ANGLE = TAU / SEGMENTS;

const COLORS = [
  { name: 'Coral', hex: '#ff5d73' },
  { name: 'Amber', hex: '#ffb020' },
  { name: 'Mint', hex: '#2ee6a8' },
  { name: 'Sky', hex: '#46a6ff' },
  { name: 'Violet', hex: '#b57bff' },
  { name: 'Cream', hex: '#f2ecdf' },
];

const STORE_BEST = 'ringspinner.best.v1';
const STORE_MUTE = 'ringspinner.mute.v1';
const STORE_NAME = 'ringspinner.playerName.v1';
const SCORES_API = 'api/scores.php';

const SCORE_PERIODS = {
  daily: { label: 'Daily', empty: 'No scores in the last 24 hours yet.' },
  weekly: { label: 'Weekly', empty: 'No scores in the last 7 days yet.' },
  monthly: { label: 'Monthly', empty: 'No scores in the last 30 days yet.' },
  alltime: { label: 'All time', empty: 'No high scores yet. Be the first!' },
};
const ROT_PER_PX = TAU / 430;
const KEY_ROT_SPEED = 1.9;
const START_FLIGHT_TIME = 1.9;
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- elements ---------- */

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const stage = document.getElementById('stage');
const pad = document.getElementById('rotatePad');
const padTicks = pad.querySelector('.pad-ticks');
const overlay = document.getElementById('overlay');
const startCard = document.getElementById('startCard');
const overCard = document.getElementById('overCard');
const scoresCard = document.getElementById('scoresCard');
const scoresList = document.getElementById('scoresList');
const scoresStatus = document.getElementById('scoresStatus');
const scoreTabs = [...document.querySelectorAll('.score-tab')];
const winBox = document.getElementById('winBox');
const winSummary = document.getElementById('winSummary');
const winList = document.getElementById('winList');
const nameForm = document.getElementById('nameForm');
const playerNameInput = document.getElementById('playerNameInput');
const saveNameBtn = document.getElementById('saveNameBtn');
const nameStatus = document.getElementById('nameStatus');
const scoreValue = document.getElementById('scoreValue');
const bestValue = document.getElementById('bestValue');
const startBest = document.getElementById('startBest');
const overBest = document.getElementById('overBest');
const finalScore = document.getElementById('finalScore');
const failReason = document.getElementById('failReason');
const newBestLine = document.getElementById('newBestLine');
const playBtn = document.getElementById('playBtn');
const againBtn = document.getElementById('againBtn');
const muteBtn = document.getElementById('muteBtn');

/* ---------- state ---------- */

const view = { w: 0, h: 0, cx: 0, cy: 0, R: 0, ringW: 0, ballR: 10, rp: 0.94 };

const state = {
  mode: 'start', // start | playing | over
  score: 0,
  best: 0,
  beatBest: false,
  ball: { x: 0, y: 0, vx: 0, vy: 0, color: 0, pop: 1 },
  ring: { rotation: 0, layout: [] },
  trail: [],
  particles: [],
  ripples: [],
  floaters: [],
  shake: 0,
  flash: 0,
  fail: null,
  overTimer: null,
  roundId: 0,
  padUsed: false,
  pointer: null,
  pendingClaim: null,
  scores: {},
  scorePeriod: 'alltime',
  scoresReturn: 'start',
};

/* ---------- tiny utils ---------- */

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const normAngle = (a) => ((a % TAU) + TAU) % TAU;
const angleGap = (a, b) => {
  const d = Math.abs(normAngle(a) - normAngle(b));
  return Math.min(d, TAU - d);
};

function readStore(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : raw;
  } catch {
    return fallback;
  }
}

function writeStore(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage may be unavailable */
  }
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/* ---------- sound ---------- */

class Sound {
  constructor() {
    this.ctx = null;
    this.muted = readStore(STORE_MUTE, '0') === '1';
  }

  unlock() {
    if (this.muted) return;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  tone(freq, opts = {}) {
    if (this.muted || !this.ctx) return;
    const {
      to = null,
      dur = 0.16,
      type = 'sine',
      gain = 0.08,
      delay = 0,
    } = opts;
    try {
      const t0 = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const amp = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (to) osc.frequency.exponentialRampToValueAtTime(to, t0 + dur);
      amp.gain.setValueAtTime(0.0001, t0);
      amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
      amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(amp).connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    } catch {
      /* ignore audio hiccups */
    }
  }

  bounce(streak) {
    const scale = [0, 2, 4, 7, 9];
    const step = scale[streak % scale.length];
    const octave = Math.floor(streak / scale.length) % 2;
    const freq = 330 * Math.pow(2, (step + octave * 12) / 12);
    this.tone(freq, { dur: 0.17, type: 'triangle', gain: 0.085 });
    this.tone(freq * 2, { dur: 0.09, type: 'sine', gain: 0.025 });
  }

  fail() {
    this.tone(190, { to: 58, dur: 0.5, type: 'sawtooth', gain: 0.08 });
    this.tone(96, { to: 40, dur: 0.55, type: 'square', gain: 0.035, delay: 0.02 });
  }

  click() {
    this.tone(520, { to: 680, dur: 0.07, type: 'sine', gain: 0.045 });
  }
}

const sfx = new Sound();

/* ---------- layout ---------- */

function playRadius() {
  return view.rp;
}

function resize() {
  const rect = stage.getBoundingClientRect();
  const w = Math.max(1, rect.width);
  const h = Math.max(1, rect.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  view.w = w;
  view.h = h;
  view.cx = w / 2;
  view.cy = h * 0.485;
  view.R = Math.max(58, Math.min(w * 0.36, h * 0.37));
  view.ringW = Math.max(15, view.R * 0.125);
  view.ballR = clamp(view.R * 0.057, 8.5, 19);
  view.rp = 1 - view.ballR / view.R;

  // Keep the ball inside if the viewport changed mid-flight.
  const len = Math.hypot(state.ball.x, state.ball.y);
  const limit = view.rp * 0.995;
  if (len > limit && len > 0) {
    state.ball.x = (state.ball.x / len) * limit;
    state.ball.y = (state.ball.y / len) * limit;
  }
}

window.addEventListener('resize', resize);
if (window.ResizeObserver) {
  new ResizeObserver(resize).observe(stage);
}

/* ---------- round helpers ---------- */

function makeLayout() {
  let layout = [];
  for (let attempt = 0; attempt < 80; attempt++) {
    layout = [];
    for (let c = 0; c < COLORS.length; c++) layout.push(c, c);
    shuffle(layout);
    const clean = layout.every((c, i) => c !== layout[(i + 1) % SEGMENTS]);
    if (clean) break;
  }
  return layout;
}

function setRingRotation(angle) {
  state.ring.rotation = normAngle(angle);
  pad.style.setProperty('--shift', `${state.ring.rotation * 70}px`);
  pad.setAttribute('aria-valuenow', String(Math.round((state.ring.rotation / TAU) * 360) % 360));
}

function segmentIndexAt(angle) {
  let local = angle - state.ring.rotation;
  local = ((local % TAU) + TAU) % TAU;
  return Math.floor(local / SEG_ANGLE) % SEGMENTS;
}

function colorAt(angle) {
  return state.ring.layout[segmentIndexAt(angle)];
}

function paceFor(score) {
  return Math.max(0.72, 2.6 * Math.pow(0.92, Math.max(0, score - 1)));
}

function resetRound() {
  clearTimeout(state.overTimer);
  state.roundId++;
  state.score = 0;
  state.beatBest = false;
  state.fail = null;
  state.mode = 'playing';
  state.trail.length = 0;
  state.particles.length = 0;
  state.ripples.length = 0;
  state.floaters.length = 0;
  state.shake = 0;
  state.flash = 0;
  state.pendingClaim = null;
  state.ball.pop = 1;
  state.ring.layout = makeLayout();
  state.ball.color = Math.floor(Math.random() * COLORS.length);

  const rp = playRadius();
  const alpha0 = Math.random() * TAU;
  const delta = ((70 + Math.random() * 75) * Math.PI) / 180 * (Math.random() < 0.5 ? -1 : 1);

  const qx = Math.cos(alpha0) * rp;
  const qy = Math.sin(alpha0) * rp;
  const q2x = Math.cos(alpha0 + delta) * rp;
  const q2y = Math.sin(alpha0 + delta) * rp;

  let ux = q2x - qx;
  let uy = q2y - qy;
  const ul = Math.hypot(ux, uy) || 1;
  ux /= ul;
  uy /= ul;

  const nx = qx / rp;
  const ny = qy / rp;
  const dot = ux * nx + uy * ny;
  let vinx = ux - 2 * dot * nx;
  let viny = uy - 2 * dot * ny;
  const vl = Math.hypot(vinx, viny) || 1;
  vinx /= vl;
  viny /= vl;

  const dist = rp * (0.3 + Math.random() * 0.32);
  state.ball.x = qx - vinx * dist;
  state.ball.y = qy - viny * dist;
  const speed = dist / START_FLIGHT_TIME;
  state.ball.vx = vinx * speed;
  state.ball.vy = viny * speed;

  // Line the ring up so the very first bounce is a free, guaranteed hit.
  const matching = [];
  state.ring.layout.forEach((c, i) => {
    if (c === state.ball.color) matching.push(i);
  });
  const k = matching[Math.floor(Math.random() * matching.length)];
  setRingRotation(alpha0 - (k + 0.5) * SEG_ANGLE);

  updateScoreUI(false);
  updateBestUI();
}

/* ---------- trajectory prediction ---------- */

function rayHit(ux, uy) {
  const rp = playRadius();
  const b = state.ball;
  const dot = b.x * ux + b.y * uy;
  const c = b.x * b.x + b.y * b.y - rp * rp;
  const disc = dot * dot - c;
  if (disc <= 0) return null;
  const root = Math.sqrt(disc);
  let t = -dot - root;
  if (t <= 1e-6) t = -dot + root;
  if (t <= 0) return null;
  return { t, x: b.x + ux * t, y: b.y + uy * t };
}

function predictAngle() {
  const b = state.ball;
  const speed = Math.hypot(b.vx, b.vy);
  if (speed < 1e-9) return null;
  const hit = rayHit(b.vx / speed, b.vy / speed);
  return hit ? Math.atan2(hit.y, hit.x) : null;
}

function setSpeedToPace(seconds) {
  const b = state.ball;
  const speed = Math.hypot(b.vx, b.vy) || 1;
  const ux = b.vx / speed;
  const uy = b.vy / speed;
  const hit = rayHit(ux, uy);
  const distance = hit ? hit.t : 0.5;
  const next = distance / Math.max(0.1, seconds);
  b.vx = ux * next;
  b.vy = uy * next;
}

function pickNextColor() {
  const target = predictAngle();
  const old = state.ball.color;
  const options = [];

  for (let c = 0; c < COLORS.length; c++) {
    if (c === old) continue;
    let nearest = Infinity;
    for (let i = 0; i < SEGMENTS; i++) {
      if (state.ring.layout[i] !== c) continue;
      const center = state.ring.rotation + (i + 0.5) * SEG_ANGLE;
      nearest = Math.min(nearest, target === null ? 0 : angleGap(center, target));
    }
    options.push({ color: c, nearest });
  }

  // Ease the very first colour change so the player gets a gentle target.
  if (state.score === 1 && target !== null) {
    const close = options.filter((o) => o.nearest < 1.7);
    if (close.length) return close[Math.floor(Math.random() * close.length)].color;
  }
  return options[Math.floor(Math.random() * options.length)].color;
}

/* ---------- effects ---------- */

function spawnBurst(x, y, color, count, power) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * TAU;
    const speed = (0.12 + Math.random() * 0.66) * power;
    state.particles.push({
      x,
      y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      age: 0,
      life: 0.36 + Math.random() * 0.4,
      size: 1.4 + Math.random() * 3,
      color,
    });
  }
}

function addRipple(x, y, color, power) {
  state.ripples.push({ x, y, color, age: 0, life: 0.46, power });
}

function addFloater(x, y, text, color) {
  state.floaters.push({ x, y, text, color, age: 0, life: 0.7 });
}

function updateFx(dt) {
  const b = state.ball;
  b.pop += (1 - b.pop) * Math.min(1, dt * 9);
  state.shake = Math.max(0, state.shake - dt * 3.2);
  state.flash = Math.max(0, state.flash - dt * 3.4);

  const drag = Math.pow(0.02, dt);
  for (const p of state.particles) {
    p.age += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= drag;
    p.vy *= drag;
  }
  state.particles = state.particles.filter((p) => p.age < p.life);

  for (const r of state.ripples) r.age += dt;
  state.ripples = state.ripples.filter((r) => r.age < r.life);

  for (const f of state.floaters) {
    f.age += dt;
    f.y -= dt * 0.09;
  }
  state.floaters = state.floaters.filter((f) => f.age < f.life);
}

/* ---------- collision & progression ---------- */

function timeToWall() {
  const b = state.ball;
  const speed = Math.hypot(b.vx, b.vy);
  if (speed < 1e-9) return Infinity;
  const hit = rayHit(b.vx / speed, b.vy / speed);
  return hit ? hit.t / speed : Infinity;
}

function handleBounce() {
  const b = state.ball;
  const rp = playRadius();
  const len = Math.hypot(b.x, b.y) || 1;
  const nx = b.x / len;
  const ny = b.y / len;
  b.x = nx * rp;
  b.y = ny * rp;

  const angle = Math.atan2(b.y, b.x);
  const ringColor = colorAt(angle);
  const cx = Math.cos(angle);
  const cy = Math.sin(angle);

  if (ringColor === b.color) {
    const hex = COLORS[b.color].hex;
    state.score++;
    updateScoreUI(true);

    if (state.score > state.best) {
      state.best = state.score;
      state.beatBest = true;
      writeStore(STORE_BEST, String(state.best));
      updateBestUI();
    }

    sfx.bounce(state.score);
    b.pop = 1.4;
    spawnBurst(cx, cy, hex, REDUCED_MOTION ? 7 : 15, 0.8);
    addRipple(cx, cy, hex, 1);
    addFloater(cx * 0.92, cy * 0.92, '+1', hex);

    const dot = b.vx * nx + b.vy * ny;
    b.vx -= 2 * dot * nx;
    b.vy -= 2 * dot * ny;

    b.color = pickNextColor();
    setSpeedToPace(paceFor(state.score));
  } else {
    state.mode = 'over';
    state.fail = { ballColor: b.color, ringColor };
    state.shake = REDUCED_MOTION ? 0 : 1;
    state.flash = 1;
    state.pointer = null;
    pad.classList.remove('dragging');
    sfx.fail();
    spawnBurst(cx, cy, COLORS[b.color].hex, 9, 0.65);
    spawnBurst(cx, cy, '#ff5d73', 11, 0.55);
    addRipple(cx, cy, '#ff5d73', 1.35);
    b.pop = 1.25;
    if (navigator.vibrate) {
      try { navigator.vibrate(60); } catch { /* no haptics */ }
    }
    scheduleGameOver();
  }
}

function stepBall(dt) {
  let remaining = dt;
  for (let guard = 0; guard < 6 && remaining > 1e-7; guard++) {
    const t = timeToWall();
    if (!Number.isFinite(t) || t > remaining) {
      state.ball.x += state.ball.vx * remaining;
      state.ball.y += state.ball.vy * remaining;
      remaining = 0;
    } else {
      state.ball.x += state.ball.vx * t;
      state.ball.y += state.ball.vy * t;
      remaining -= t;
      handleBounce();
      if (state.mode !== 'playing') break;
    }
  }
}

function update(dt) {
  updateFx(dt);

  if (state.mode === 'start') {
    setRingRotation(state.ring.rotation + dt * 0.14);
    return;
  }

  if (state.mode === 'playing') {
    applyKeyboardRotation(dt);
    stepBall(dt);
    if (state.mode === 'playing') pushTrail();
  }
}

function pushTrail() {
  const b = state.ball;
  state.trail.push({ x: b.x, y: b.y, color: b.color });
  if (state.trail.length > 18) state.trail.shift();
}

/* ---------- rendering ---------- */

function rgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

function currentAimed() {
  if (state.mode !== 'playing') return false;
  const angle = predictAngle();
  if (angle === null) return false;
  return colorAt(angle) === state.ball.color;
}

function drawAura(aimed) {
  const { cx, cy, R, w, h } = view;
  const hex = COLORS[state.ball.color].hex;
  const strength = aimed ? 0.15 : 0.09;
  const g = ctx.createRadialGradient(cx, cy, R * 0.08, cx, cy, R * 1.85);
  g.addColorStop(0, rgba(hex, strength));
  g.addColorStop(0.45, rgba(hex, strength * 0.35));
  g.addColorStop(1, rgba(hex, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function drawTicks() {
  const { cx, cy, R, ringW } = view;
  const base = R + ringW + Math.max(10, R * 0.075);
  ctx.save();
  ctx.lineWidth = 1;
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * TAU;
    const major = i % 6 === 0;
    const start = base + (major ? 0 : 4);
    const end = base + (major ? 10 : 7);
    ctx.strokeStyle = major ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.07)';
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * start, cy + Math.sin(a) * start);
    ctx.lineTo(cx + Math.cos(a) * end, cy + Math.sin(a) * end);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRing() {
  const { cx, cy, R, ringW } = view;
  const mid = R + ringW / 2;
  const gap = 0.018;

  ctx.save();
  ctx.lineCap = 'butt';

  // Dark track under the coloured segments.
  ctx.beginPath();
  ctx.arc(cx, cy, mid, 0, TAU);
  ctx.strokeStyle = 'rgba(5,8,17,0.9)';
  ctx.lineWidth = ringW + 10;
  ctx.stroke();

  // Soft coloured bleed.
  ctx.lineWidth = ringW + 11;
  for (let i = 0; i < SEGMENTS; i++) {
    const hex = COLORS[state.ring.layout[i]].hex;
    const a0 = state.ring.rotation + i * SEG_ANGLE + gap / 2;
    const a1 = state.ring.rotation + (i + 1) * SEG_ANGLE - gap / 2;
    ctx.strokeStyle = rgba(hex, 0.14);
    ctx.beginPath();
    ctx.arc(cx, cy, mid, a0, a1);
    ctx.stroke();
  }

  // Segments.
  ctx.lineWidth = ringW;
  for (let i = 0; i < SEGMENTS; i++) {
    const hex = COLORS[state.ring.layout[i]].hex;
    const a0 = state.ring.rotation + i * SEG_ANGLE + gap / 2;
    const a1 = state.ring.rotation + (i + 1) * SEG_ANGLE - gap / 2;
    ctx.strokeStyle = hex;
    ctx.beginPath();
    ctx.arc(cx, cy, mid, a0, a1);
    ctx.stroke();
  }

  // Lighting: a soft sheen near the inner edge, shade near the outside.
  ctx.lineWidth = ringW * 0.3;
  ctx.strokeStyle = 'rgba(255,255,255,0.075)';
  ctx.beginPath();
  ctx.arc(cx, cy, R + ringW * 0.24, 0, TAU);
  ctx.stroke();

  ctx.lineWidth = ringW * 0.34;
  ctx.strokeStyle = 'rgba(0,0,0,0.16)';
  ctx.beginPath();
  ctx.arc(cx, cy, R + ringW * 0.84, 0, TAU);
  ctx.stroke();

  // Walls.
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.13)';
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, TAU);
  ctx.stroke();

  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.beginPath();
  ctx.arc(cx, cy, R + ringW, 0, TAU);
  ctx.stroke();

  ctx.restore();
}

function drawPrediction(now) {
  const angle = predictAngle();
  if (angle === null) return;

  const { cx, cy, R, ringW } = view;
  const hex = COLORS[state.ball.color].hex;
  const aimed = colorAt(angle) === state.ball.color;
  const bx = cx + Math.cos(angle) * R;
  const by = cy + Math.sin(angle) * R;
  const px = cx + state.ball.x * R;
  const py = cy + state.ball.y * R;

  ctx.save();

  // Dotted sight line to the next impact.
  ctx.setLineDash([1.5, 8]);
  ctx.lineCap = 'round';
  ctx.lineWidth = 2;
  ctx.strokeStyle = rgba(hex, aimed ? 0.55 : 0.3);
  ctx.beginPath();
  ctx.moveTo(px, py);
  ctx.lineTo(bx, by);
  ctx.stroke();
  ctx.setLineDash([]);

  // Exact contact tick across the ring.
  const nx = Math.cos(angle);
  const ny = Math.sin(angle);
  ctx.strokeStyle = aimed ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.62)';
  ctx.lineWidth = aimed ? 2.4 : 1.8;
  ctx.beginPath();
  ctx.moveTo(cx + nx * (R - 2), cy + ny * (R - 2));
  ctx.lineTo(cx + nx * (R + ringW + 2), cy + ny * (R + ringW + 2));
  ctx.stroke();

  // Marker on the wall.
  const pulse = 1 + Math.sin(now * 0.007) * (aimed ? 0.16 : 0.07);
  const dotR = (aimed ? 5.2 : 4) * pulse;
  ctx.beginPath();
  ctx.arc(bx, by, dotR, 0, TAU);
  ctx.fillStyle = hex;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = aimed ? '#ffffff' : rgba(hex, 0.6);
  ctx.stroke();

  if (aimed) {
    ctx.beginPath();
    ctx.arc(bx, by, dotR + 5 + Math.sin(now * 0.006) * 1.5, 0, TAU);
    ctx.strokeStyle = rgba(hex, 0.5);
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  ctx.restore();
}

function drawTrail() {
  const { cx, cy, R, ballR } = view;
  const pts = state.trail;
  if (pts.length < 2) return;

  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 1; i < pts.length; i++) {
    const t = i / pts.length;
    const p0 = pts[i - 1];
    const p1 = pts[i];
    ctx.lineWidth = Math.max(1, ballR * 1.5 * t);
    ctx.strokeStyle = rgba(COLORS[p1.color].hex, 0.2 * t);
    ctx.beginPath();
    ctx.moveTo(cx + p0.x * R, cy + p0.y * R);
    ctx.lineTo(cx + p1.x * R, cy + p1.y * R);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBall(aimed) {
  const { cx, cy, R, ballR } = view;
  const b = state.ball;
  const hex = COLORS[b.color].hex;
  const px = cx + b.x * R;
  const py = cy + b.y * R;
  const radius = Math.max(1, ballR * b.pop);

  // Glow.
  const glowR = radius * 3.6;
  const glow = ctx.createRadialGradient(px, py, radius * 0.3, px, py, glowR);
  glow.addColorStop(0, rgba(hex, aimed ? 0.42 : 0.3));
  glow.addColorStop(0.45, rgba(hex, 0.11));
  glow.addColorStop(1, rgba(hex, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(px, py, glowR, 0, TAU);
  ctx.fill();

  // Body.
  ctx.beginPath();
  ctx.arc(px, py, radius, 0, TAU);
  ctx.fillStyle = hex;
  ctx.fill();

  // Highlight.
  const spec = ctx.createRadialGradient(
    px - radius * 0.36,
    py - radius * 0.44,
    radius * 0.05,
    px,
    py,
    radius * 1.16
  );
  spec.addColorStop(0, 'rgba(255,255,255,0.9)');
  spec.addColorStop(0.28, 'rgba(255,255,255,0.18)');
  spec.addColorStop(0.72, 'rgba(255,255,255,0)');
  ctx.fillStyle = spec;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(px, py, radius, 0, TAU);
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawFx() {
  const { cx, cy, R } = view;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of state.particles) {
    const life = 1 - p.age / p.life;
    ctx.globalAlpha = Math.max(0, life);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(cx + p.x * R, cy + p.y * R, p.size * (0.4 + life * 0.8), 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  for (const r of state.ripples) {
    const t = r.age / r.life;
    const px = cx + r.x * R;
    const py = cy + r.y * R;
    const radius = (0.06 + t * 0.5) * R * r.power;
    ctx.globalAlpha = Math.max(0, 1 - t) * 0.6;
    ctx.strokeStyle = r.color;
    ctx.lineWidth = Math.max(1, 3 * (1 - t));
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const f of state.floaters) {
    const t = f.age / f.life;
    ctx.globalAlpha = Math.max(0, 1 - t);
    ctx.fillStyle = f.color;
    ctx.font = '800 17px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(f.text, cx + f.x * R, cy + f.y * R - t * 16);
  }
  ctx.restore();
}

function render(now) {
  const { w, h, cx, cy, R } = view;
  ctx.clearRect(0, 0, w, h);

  const aimed = currentAimed();

  ctx.save();
  if (state.shake > 0) {
    const mag = state.shake * 9;
    ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
  }

  drawAura(aimed);
  drawTicks();
  drawRing();
  if (state.mode === 'playing') drawPrediction(now);
  drawTrail();
  drawBall(aimed);
  drawFx();

  ctx.restore();

  if (state.flash > 0) {
    ctx.fillStyle = `rgba(255,70,90,${state.flash * 0.09})`;
    ctx.fillRect(0, 0, w, h);
  }
}

/* ---------- HUD & screens ---------- */

function updateScoreUI(pulse) {
  scoreValue.textContent = String(state.score);
  if (pulse && !REDUCED_MOTION) {
    scoreValue.animate(
      [
        { transform: 'scale(1.3)', color: COLORS[state.ball.color].hex },
        { transform: 'scale(1)', color: '#f4f1e8' },
      ],
      { duration: 280, easing: 'cubic-bezier(.2,1.4,.4,1)' }
    );
  }
}

function updateBestUI() {
  const text = String(state.best);
  bestValue.textContent = text;
  startBest.textContent = text;
  overBest.textContent = text;
}

function openOverlay(which) {
  startCard.classList.toggle('hidden', which !== 'start');
  overCard.classList.toggle('hidden', which !== 'over');
  scoresCard.classList.toggle('hidden', which !== 'scores');
  overlay.classList.add('open');
}

function closeOverlay() {
  overlay.classList.remove('open');
}

/* ---------- online high scores ---------- */

async function scoreRequest(payload) {
  const response = await fetch(SCORES_API, {
    method: payload ? 'POST' : 'GET',
    headers: payload ? { 'Content-Type': 'application/json' } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
    cache: 'no-store',
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || data.ok !== true) {
    throw new Error((data && data.error) || `High-score request failed (${response.status})`);
  }
  return data;
}

function cacheScores(periods) {
  if (periods && typeof periods === 'object') state.scores = periods;
}

function formatScoreDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
  }).format(date);
}

function renderScores() {
  const period = state.scorePeriod;
  const entries = Array.isArray(state.scores[period]) ? state.scores[period] : [];
  scoresList.replaceChildren();

  if (entries.length === 0) {
    const li = document.createElement('li');
    li.className = 'scores-empty';
    li.textContent = SCORE_PERIODS[period].empty;
    scoresList.append(li);
    return;
  }

  for (const entry of entries) {
    const li = document.createElement('li');
    li.className = `score-row${entry.rank === 1 ? ' is-first' : ''}`;

    const rank = document.createElement('span');
    rank.className = 'score-rank';
    rank.textContent = String(entry.rank || '');

    const name = document.createElement('span');
    name.className = 'score-name';
    name.textContent = String(entry.name || 'Anonymous');

    const date = document.createElement('span');
    date.className = 'score-date';
    date.textContent = formatScoreDate(entry.created_at);

    const value = document.createElement('span');
    value.className = 'score-value';
    value.textContent = String(entry.score);

    li.append(rank, name, date, value);
    scoresList.append(li);
  }
}

function setScorePeriod(period) {
  if (!SCORE_PERIODS[period]) return;
  state.scorePeriod = period;
  for (const tab of scoreTabs) {
    const active = tab.dataset.period === period;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  renderScores();
}

async function loadScores() {
  scoresStatus.textContent = 'Loading scores…';
  try {
    const data = await scoreRequest(null);
    cacheScores(data.periods);
    scoresStatus.textContent = '';
    renderScores();
  } catch {
    scoresStatus.textContent = 'High scores are unavailable right now.';
    renderScores();
  }
}

function openScores() {
  state.scoresReturn = state.mode === 'over' ? 'over' : 'start';
  openOverlay('scores');
  loadScores();
}

function setNameStatus(message, isError = false) {
  nameStatus.textContent = message;
  nameStatus.classList.toggle('is-error', isError);
}

function resetWinPrompt() {
  state.pendingClaim = null;
  winBox.classList.add('hidden');
  winList.replaceChildren();
  winSummary.textContent = '';
  setNameStatus('');
  saveNameBtn.disabled = false;
  saveNameBtn.textContent = 'Save';
  // Returning players get their previous name back in the open field; they
  // can edit it before saving, or simply play again without saving.
  playerNameInput.value = readStore(STORE_NAME, '');
}

function showWinPrompt(won, score) {
  winList.replaceChildren();
  for (const item of won) {
    const meta = SCORE_PERIODS[item.period];
    if (!meta) continue;
    const li = document.createElement('li');
    li.textContent = `${meta.label} · #${item.rank}`;
    winList.append(li);
  }

  winSummary.textContent = `You reached a top-10 board with ${score} ${score === 1 ? 'point' : 'points'}.`;
  winBox.classList.remove('hidden');
}

async function submitScoreForBoard() {
  const score = state.score;
  const roundId = state.roundId;
  if (score <= 0) return;

  // Returning players: include the remembered name so the server puts this
  // score straight on the board. Previously the score was only posted as an
  // unnamed pending entry that needed a second Save click — hitting Play
  // again or High scores first discarded it, so a better replay never showed.
  const rememberedName = readStore(STORE_NAME, '').trim().replace(/\s+/g, ' ').slice(0, 24);
  const payload = rememberedName ? { score, name: rememberedName } : { score };

  try {
    const data = await scoreRequest(payload);
    // The score is recorded server-side even if the player already moved on
    // to the next round while the request was in flight; always refresh the
    // cached boards, only the prompt is tied to the round it came from.
    cacheScores(data.periods);
    if (roundId !== state.roundId || score !== state.score) return;
    if (!data.qualified || !data.entry_id || !data.claim_token || !Array.isArray(data.won)) return;

    state.pendingClaim = {
      entryId: data.entry_id,
      token: data.claim_token,
    };
    showWinPrompt(data.won, score);
    if (data.name) {
      saveNameBtn.textContent = 'Update';
      setNameStatus(`Saved as ${data.name} — you are on the board!`);
    }
  } catch {
    // Offline play and local-only hosting still work; the prompt just stays hidden.
  }
}

async function savePlayerName(event) {
  event.preventDefault();
  const claim = state.pendingClaim;
  if (!claim) return;

  const name = playerNameInput.value.trim().replace(/\s+/g, ' ').slice(0, 24);
  if (!name) {
    setNameStatus('Please enter a name.', true);
    playerNameInput.focus();
    return;
  }
  playerNameInput.value = name;

  saveNameBtn.disabled = true;
  setNameStatus('Saving your name…');
  try {
    const data = await scoreRequest({
      entry_id: claim.entryId,
      claim_token: claim.token,
      name,
    });
    writeStore(STORE_NAME, name);
    cacheScores(data.periods);
    saveNameBtn.textContent = 'Update';
    setNameStatus('Saved — you are on the board!');
  } catch (error) {
    setNameStatus(error.message || 'That name could not be saved.', true);
  } finally {
    saveNameBtn.disabled = false;
  }
}

function showGameOver() {
  const fail = state.fail;
  if (fail) {
    const ball = COLORS[fail.ballColor];
    const ring = COLORS[fail.ringColor];
    failReason.innerHTML =
      `The ball was <span class="chip" style="--chip:${ball.hex}">${ball.name}</span>.<br>` +
      `The ring was <span class="chip" style="--chip:${ring.hex}">${ring.name}</span> where it hit.`;
  }
  finalScore.textContent = String(state.score);
  newBestLine.classList.toggle('hidden', !state.beatBest);
  resetWinPrompt();
  openOverlay('over');
  updateBestUI();
  submitScoreForBoard();
}

function scheduleGameOver() {
  clearTimeout(state.overTimer);
  const id = state.roundId;
  state.overTimer = setTimeout(() => {
    if (state.roundId === id && state.mode === 'over') showGameOver();
  }, 620);
}

function startGame() {
  sfx.unlock();
  sfx.click();
  resetRound();
  closeOverlay();
}

/* ---------- rotation input ---------- */

function markPadUsed() {
  pad.classList.add('used');
}

function onPointerDown(e) {
  if (state.mode !== 'playing' || state.pointer !== null) return;
  state.pointer = { id: e.pointerId, x: e.clientX, rotation: state.ring.rotation };
  pad.classList.add('dragging');
  markPadUsed();
  sfx.unlock();
  try {
    pad.setPointerCapture(e.pointerId);
  } catch {
    /* not critical */
  }
  e.preventDefault();
}

function onPointerMove(e) {
  if (!state.pointer || e.pointerId !== state.pointer.id) return;
  const dx = e.clientX - state.pointer.x;
  // Swiping left turns the ring clockwise, swiping right counterclockwise.
  setRingRotation(state.pointer.rotation - dx * ROT_PER_PX);
  e.preventDefault();
}

function onPointerEnd(e) {
  if (!state.pointer || e.pointerId !== state.pointer.id) return;
  state.pointer = null;
  pad.classList.remove('dragging');
}

pad.addEventListener('pointerdown', onPointerDown);
pad.addEventListener('pointermove', onPointerMove);
pad.addEventListener('pointerup', onPointerEnd);
pad.addEventListener('pointercancel', onPointerEnd);
pad.addEventListener('lostpointercapture', onPointerEnd);
pad.addEventListener('contextmenu', (e) => e.preventDefault());

const keys = new Set();

window.addEventListener('keydown', (e) => {
  const key = e.key;
  const rotateKey =
    key === 'ArrowLeft' || key === 'ArrowRight' ||
    key === 'a' || key === 'A' || key === 'd' || key === 'D';
  if (rotateKey && state.mode === 'playing') {
    keys.add(key);
    markPadUsed();
    e.preventDefault();
  }
});

window.addEventListener('keyup', (e) => keys.delete(e.key));
window.addEventListener('blur', () => keys.clear());

function applyKeyboardRotation(dt) {
  let dir = 0;
  // Matches the pad: left turns the ring clockwise, right counterclockwise.
  if (keys.has('ArrowLeft') || keys.has('a') || keys.has('A')) dir += 1;
  if (keys.has('ArrowRight') || keys.has('d') || keys.has('D')) dir -= 1;
  if (dir !== 0) setRingRotation(state.ring.rotation + dir * KEY_ROT_SPEED * dt);
}

/* ---------- mute ---------- */

function updateMuteUI() {
  muteBtn.classList.toggle('muted', sfx.muted);
  muteBtn.setAttribute('aria-pressed', String(sfx.muted));
  muteBtn.setAttribute('aria-label', sfx.muted ? 'Unmute sound' : 'Mute sound');
}

muteBtn.addEventListener('click', () => {
  sfx.muted = !sfx.muted;
  writeStore(STORE_MUTE, sfx.muted ? '1' : '0');
  updateMuteUI();
  if (!sfx.muted) {
    sfx.unlock();
    sfx.click();
  }
});

/* ---------- loop & boot ---------- */

playBtn.addEventListener('click', startGame);
againBtn.addEventListener('click', startGame);

for (const button of document.querySelectorAll('.scores-open-btn')) {
  button.addEventListener('click', openScores);
}
document.getElementById('scoresBackBtn').addEventListener('click', () => {
  openOverlay(state.scoresReturn);
});
for (const tab of scoreTabs) {
  tab.addEventListener('click', () => setScorePeriod(tab.dataset.period));
}
nameForm.addEventListener('submit', savePlayerName);
playerNameInput.addEventListener('input', () => {
  setNameStatus('');
  saveNameBtn.textContent = 'Save';
});

let lastStamp = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - lastStamp) / 1000;
  if (!Number.isFinite(dt) || dt < 0) dt = 0;
  dt = Math.min(dt, 0.05);
  lastStamp = now;
  update(dt);
  render(now);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) lastStamp = performance.now();
});

function boot() {
  playerNameInput.value = readStore(STORE_NAME, '');
  resize();
  const storedBest = parseInt(readStore(STORE_BEST, '0'), 10);
  state.best = Number.isFinite(storedBest) && storedBest > 0 ? storedBest : 0;
  updateBestUI();
  updateMuteUI();

  resetRound();
  state.mode = 'start';
  updateScoreUI(false);
  openOverlay('start');

  requestAnimationFrame(frame);
}

boot();

/* ---------- PWA ---------- */

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {
      /* offline support is a bonus; the game works without it */
    });
  });
}
