/* =========================================================================
   CHRISTMAS MOVIE ROULETTE — DI & BE
   Aplicação web em JavaScript puro, com persistência em localStorage.
   ========================================================================= */

'use strict';

/* =========================================================================
   1. CONSTANTES E ESTADO
   ========================================================================= */

const STORAGE_KEY = 'cmr_dibe_v1';

const DEFAULT_STATE = {
  version: 1,
  movies: [],
  draws: [],
  achievements: {},
  cards: {},
  settings: {
    sound: true,
    volume: 0.5,
    theme: 'dark',
    snow: true
  },
  meta: {
    spins: 0,
    lastSpinAt: null,
    createdAt: new Date().toISOString(),
    exportedAt: null
  }
};

let state = loadState();
let spinning = false;
let currentRotation = 0;
let wheelMovies = [];
let pendingUnlocks = [];
let unlockModalOpen = false;
let activeView = 'roulette';

/* =========================================================================
   2. UTILITÁRIOS
   ========================================================================= */

const $  = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

function uid() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
}

function escapeHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(iso, withTime = false) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  const opts = { day: '2-digit', month: 'long', year: 'numeric' };
  if (withTime) { opts.hour = '2-digit'; opts.minute = '2-digit'; }
  return d.toLocaleDateString('pt-BR', opts);
}

function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

function round1(n) { return Math.round(n * 10) / 10; }

function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

function toast(message, ms = 2600) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), ms);
}

/* =========================================================================
   3. PERSISTÊNCIA
   ========================================================================= */

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return clone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return migrate(parsed);
  } catch (err) {
    console.error('Falha ao carregar dados:', err);
    return clone(DEFAULT_STATE);
  }
}

function migrate(data) {
  const base = clone(DEFAULT_STATE);
  const out = Object.assign(base, data || {});
  out.settings = Object.assign(clone(DEFAULT_STATE.settings), data?.settings || {});
  out.meta = Object.assign(clone(DEFAULT_STATE.meta), data?.meta || {});
  out.movies = Array.isArray(out.movies) ? out.movies : [];
  out.draws = Array.isArray(out.draws) ? out.draws : [];
  out.achievements = out.achievements && typeof out.achievements === 'object' ? out.achievements : {};
  out.cards = out.cards && typeof out.cards === 'object' ? out.cards : {};

  out.movies.forEach(m => {
    m.reviews = m.reviews || {};
    m.reviews.di = Object.assign({ score: null, comment: '' }, m.reviews.di || {});
    m.reviews.be = Object.assign({ score: null, comment: '' }, m.reviews.be || {});
    m.reviews.couple = Object.assign({ stars: null, comment: '' }, m.reviews.couple || {});
    if (!m.status) m.status = 'available';
  });

  return out;
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.error('Falha ao salvar:', err);
    toast('⚠️ Não foi possível salvar os dados.');
  }
}

/* =========================================================================
   4. SOM (Web Audio API — sem arquivos externos)
   ========================================================================= */

const Sound = {
  ctx: null,

  init() {
    if (this.ctx) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    } catch (e) { /* silencioso */ }
  },

  enabled() {
    return state.settings.sound && state.settings.volume > 0;
  },

  tone(freq, duration, type = 'sine', gainValue = 0.12, delay = 0) {
    if (!this.enabled()) return;
    this.init();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();

    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);

    const vol = gainValue * state.settings.volume;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.05);
  },

  tick() { this.tone(880 + Math.random() * 260, 0.045, 'square', 0.05); },

  spinStart() {
    if (!this.enabled()) return;
    this.init();
    if (!this.ctx) return;
    let i = 0;
    const total = 26;
    const schedule = () => {
      if (i >= total) return;
      this.tick();
      i++;
      const progress = i / total;
      const next = 40 + Math.pow(progress, 2.2) * 260;
      setTimeout(schedule, next);
    };
    schedule();
  },

  win() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => this.tone(n, 0.5, 'triangle', 0.14, i * 0.1));
  },

  achievement() {
    const notes = [659.25, 830.61, 987.77, 1318.5, 1567.98];
    notes.forEach((n, i) => this.tone(n, 0.6, 'sine', 0.13, i * 0.09));
  },

  click() { this.tone(440, 0.07, 'sine', 0.07); }
};

/* =========================================================================
   5. NEVE
   ========================================================================= */

const Snow = {
  canvas: null,
  ctx: null,
  flakes: [],
  raf: null,

  start() {
    this.canvas = $('#snow');
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext('2d');
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.build();
    this.loop();
  },

  resize() {
    if (!this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = window.innerWidth * dpr;
    this.canvas.height = window.innerHeight * dpr;
    this.canvas.style.width = window.innerWidth + 'px';
    this.canvas.style.height = window.innerHeight + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  },

  build() {
    const count = Math.min(70, Math.floor(window.innerWidth / 20));
    this.flakes = Array.from({ length: count }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r: 0.7 + Math.random() * 2.2,
      vy: 0.25 + Math.random() * 0.85,
      vx: -0.35 + Math.random() * 0.7,
      a: 0.25 + Math.random() * 0.55,
      phase: Math.random() * Math.PI * 2
    }));
  },

  loop() {
    if (!this.ctx) return;
    const w = window.innerWidth, h = window.innerHeight;
    this.ctx.clearRect(0, 0, w, h);

    const light = document.body.classList.contains('light');
    this.ctx.fillStyle = light ? 'rgba(107,31,42,0.55)' : 'rgba(245,236,215,0.9)';

    for (const f of this.flakes) {
      f.phase += 0.012;
      f.x += f.vx + Math.sin(f.phase) * 0.35;
      f.y += f.vy;

      if (f.y > h + 6) { f.y = -6; f.x = Math.random() * w; }
      if (f.x > w + 6) f.x = -6;
      if (f.x < -6) f.x = w + 6;

      this.ctx.globalAlpha = f.a;
      this.ctx.beginPath();
      this.ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      this.ctx.fill();
    }
    this.ctx.globalAlpha = 1;
    this.raf = requestAnimationFrame(() => this.loop());
  }
};

/* =========================================================================
   6. CONQUISTAS
   ========================================================================= */

const countWatched     = s => s.movies.filter(m => m.status === 'watched').length;
const countDrawn       = s => s.draws.length;
const countRated       = s => s.movies.filter(m => m.reviews.couple.stars !== null).length;
const countRatedByAll  = s => s.movies.filter(m =>
  m.reviews.di.score !== null && m.reviews.be.score !== null).length;
const countCards       = s => Object.keys(s.cards).length;

function hasBigDivergence(s) {
  return s.movies.some(m => {
    const di = m.reviews.di.score, be = m.reviews.be.score;
    return di !== null && be !== null && Math.abs(di - be) >= 4;
  });
}

function hasPerfectFromBoth(s) {
  return s.movies.some(m => m.reviews.di.score === 10 && m.reviews.be.score === 10);
}

function hasPerfectCouple(s) {
  return s.movies.some(m => m.reviews.couple.stars === 5);
}

const ACHIEVEMENTS = [
  {
    id: 'first_session',
    name: 'Primeira Sessão',
    desc: 'Assistir ao primeiro filme da coleção.',
    category: 'Filmes',
    rarity: 'comum',
    icon: '🎬',
    secret: false,
    check: s => countWatched(s) >= 1
  },
  {
    id: 'first_consensus',
    name: 'Primeiro Consenso',
    desc: 'Definir a primeira nota conjunta do casal.',
    category: 'Avaliações',
    rarity: 'comum',
    icon: '🤝',
    secret: false,
    check: s => countRated(s) >= 1
  },
  {
    id: 'first_draw',
    name: 'A Sorte Foi Lançada',
    desc: 'Realizar o primeiro sorteio na roleta.',
    category: 'Roleta',
    rarity: 'comum',
    icon: '🎡',
    secret: false,
    check: s => countDrawn(s) >= 1
  },
  {
    id: 'marathoners',
    name: 'Maratonistas',
    desc: 'Assistir a 5 filmes juntos.',
    category: 'Filmes',
    rarity: 'rara',
    icon: '🍿',
    secret: false,
    check: s => countWatched(s) >= 5
  },
  {
    id: 'divided',
    name: 'Opiniões Divididas',
    desc: 'Registrar avaliações individuais com diferença de 4 pontos ou mais.',
    category: 'Avaliações',
    rarity: 'rara',
    icon: '⚖️',
    secret: false,
    check: hasBigDivergence
  },
  {
    id: 'critics',
    name: 'Críticos de Cinema',
    desc: 'Avaliar 5 filmes (notas individuais de DI e BE).',
    category: 'Avaliações',
    rarity: 'rara',
    icon: '📝',
    secret: false,
    check: s => countRatedByAll(s) >= 5
  },
  {
    id: 'masterpiece',
    name: 'Obra-Prima',
    desc: 'DI e BE atribuírem nota 10 ao mesmo filme.',
    category: 'Avaliações',
    rarity: 'epica',
    icon: '🏆',
    secret: false,
    check: hasPerfectFromBoth
  },
  {
    id: 'collectors',
    name: 'Colecionadores',
    desc: 'Desbloquear 6 cartas colecionáveis.',
    category: 'Coleção',
    rarity: 'epica',
    icon: '🃏',
    secret: false,
    check: s => countCards(s) >= 6
  },
  {
    id: 'christmas_spirit',
    name: 'Espírito Natalino',
    desc: 'Assistir a 10 filmes da coleção.',
    category: 'Filmes',
    rarity: 'lendaria',
    icon: '🎄',
    secret: false,
    check: s => countWatched(s) >= 10
  },
  {
    id: 'roulette_addict',
    name: 'Viciados na Roleta',
    desc: 'Girar a roleta 15 vezes.',
    category: 'Roleta',
    rarity: 'rara',
    icon: '🎯',
    secret: true,
    check: s => (s.meta.spins || 0) >= 15
  },
  {
    id: 'perfect_match',
    name: 'Combinação Perfeita',
    desc: 'Atribuir 5 estrelas na nota conjunta.',
    category: 'Avaliações',
    rarity: 'lendaria',
    icon: '💫',
    secret: true,
    check: hasPerfectCouple
  },
  {
    id: 'archivist',
    name: 'Guardiões da Memória',
    desc: 'Exportar um backup dos dados.',
    category: 'Coleção',
    rarity: 'comum',
    icon: '🗄️',
    secret: true,
    check: s => !!s.meta.exportedAt
  }
];

const ACH_BY_ID = Object.fromEntries(ACHIEVEMENTS.map(a => [a.id, a]));

const RARITY_LABEL = { comum: 'Comum', rara: 'Rara', epica: 'Épica', lendaria: 'Lendária' };

/* =========================================================================
   7. ARTE DAS CARTAS (SVG gerado — substituível por imagens reais)
   ========================================================================= */

const CARD_THEMES = {
  first_session:    { a: '#2b0c11', b: '#6b1f2a', motif: '🎬', glow: '#e8cf8b', stars: 24 },
  first_consensus:  { a: '#0f2b22', b: '#1d5241', motif: '🤝', glow: '#c9a227', stars: 18 },
  first_draw:       { a: '#141a33', b: '#3b2a5e', motif: '🎡', glow: '#e8cf8b', stars: 30 },
  marathoners:      { a: '#3a1d08', b: '#8a4a12', motif: '🍿', glow: '#ffd28a', stars: 22 },
  divided:          { a: '#1b1b2e', b: '#4a2440', motif: '⚖️', glow: '#d7b6ff', stars: 20 },
  critics:          { a: '#0d1f2b', b: '#1f4a63', motif: '📝', glow: '#a8dcff', stars: 26 },
  masterpiece:      { a: '#2a1503', b: '#8a6410', motif: '🏆', glow: '#ffe9a8', stars: 40 },
  collectors:       { a: '#231033', b: '#5a2a7a', motif: '🃏', glow: '#dcb6ff', stars: 32 },
  christmas_spirit: { a: '#0b2418', b: '#1f6b3f', motif: '🎄', glow: '#b8ffcf', stars: 36 },
  roulette_addict:  { a: '#2b0a1e', b: '#7a1f4a', motif: '🎯', glow: '#ffb6d7', stars: 28 },
  perfect_match:    { a: '#2a1a05', b: '#a8791a', motif: '💫', glow: '#fff0b8', stars: 44 },
  archivist:        { a: '#1c1a14', b: '#4a4030', motif: '🗄️', glow: '#e0d0a8', stars: 16 }
};

function cardArtSVG(achId, unlocked) {
  const t = CARD_THEMES[achId] || { a: '#1a1a1a', b: '#444', motif: '✦', glow: '#ccc', stars: 18 };
  const stars = Array.from({ length: t.stars }, () => {
    const x = (Math.random() * 300).toFixed(1);
    const y = (Math.random() * 300).toFixed(1);
    const r = (Math.random() * 1.3 + 0.3).toFixed(2);
    const o = (Math.random() * 0.6 + 0.25).toFixed(2);
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" opacity="${o}"/>`;
  }).join('');

  return `
<svg viewBox="0 0 300 420" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="bg-${achId}" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0" stop-color="${t.a}"/>
      <stop offset="1" stop-color="${t.b}"/>
    </linearGradient>
    <radialGradient id="glow-${achId}" cx="50%" cy="42%" r="55%">
      <stop offset="0" stop-color="${t.glow}" stop-opacity="0.42"/>
      <stop offset="1" stop-color="${t.glow}" stop-opacity="0"/>
    </radialGradient>
  </defs>

  <rect width="300" height="420" fill="url(#bg-${achId})"/>
  <rect width="300" height="420" fill="url(#glow-${achId})"/>
  ${stars}

  <rect x="9" y="9" width="282" height="402" rx="10" fill="none" stroke="#c9a227" stroke-width="1.4" opacity="0.85"/>
  <rect x="15" y="15" width="270" height="390" rx="7" fill="none" stroke="#c9a227" stroke-width="0.6" opacity="0.45"/>

  <path d="M50 330 L50 170 A100 100 0 0 1 250 170 L250 330 Z"
        fill="none" stroke="#c9a227" stroke-width="1.2" opacity="0.35"/>

  <g opacity="0.92">
    <ellipse cx="128" cy="356" rx="17" ry="17" fill="#0d0a08" opacity="0.75"/>
    <path d="M104 400 C104 372 116 362 128 362 C140 362 152 372 152 400 Z" fill="#0d0a08" opacity="0.75"/>
    <ellipse cx="172" cy="356" rx="17" ry="17" fill="#0d0a08" opacity="0.75"/>
    <path d="M148 400 C148 372 160 362 172 362 C184 362 196 372 196 400 Z" fill="#0d0a08" opacity="0.75"/>
  </g>

  <text x="150" y="215" text-anchor="middle" font-size="86"
        font-family="Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, sans-serif"
        ${unlocked ? '' : 'opacity="0.25"'}>${t.motif}</text>

  <text x="40" y="60" font-size="15" fill="#c9a227" opacity="0.7">✦</text>
  <text x="252" y="60" font-size="15" fill="#c9a227" opacity="0.7">✦</text>
  <text x="40" y="378" font-size="15" fill="#c9a227" opacity="0.7">✦</text>
  <text x="252" y="378" font-size="15" fill="#c9a227" opacity="0.7">✦</text>
</svg>`;
}
/* =========================================================================
   8. ROLETA
   ========================================================================= */

const SLICE_COLORS = ['#6b1f2a', '#1d5241', '#8a6410', '#3b2a5e', '#4a121b', '#12372a'];

function polar(r, deg) {
  const rad = (deg - 90) * Math.PI / 180;
  return { x: +(r * Math.cos(rad)).toFixed(3), y: +(r * Math.sin(rad)).toFixed(3) };
}

function slicePath(startDeg, endDeg, r = 103) {
  const s = polar(r, startDeg);
  const e = polar(r, endDeg);
  const large = (endDeg - startDeg) > 180 ? 1 : 0;
  return `M 0 0 L ${s.x} ${s.y} A ${r} ${r} 0 ${large} 1 ${e.x} ${e.y} Z`;
}

function renderWheel() {
  const g = $('#wheel-slices');
  const empty = $('#wheel-empty');
  if (!g) return;

  wheelMovies = state.movies.filter(m => m.status === 'available');
  const n = wheelMovies.length;

  g.innerHTML = '';

  if (n === 0) {
    empty.hidden = false;
    $('#btn-spin').disabled = true;
    $('#spin-hint').textContent = 'Adicione filmes na Biblioteca para poder girar.';
    return;
  }

  empty.hidden = true;
  $('#btn-spin').disabled = spinning;
  $('#spin-hint').textContent = 'Gire quantas vezes quiser — o filme sorteado sai da roleta.';

  const step = 360 / n;

  wheelMovies.forEach((movie, i) => {
    const start = i * step;
    const end = (i + 1) * step;
    const color = SLICE_COLORS[i % SLICE_COLORS.length];

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', slicePath(start, end));
    path.setAttribute('fill', color);
    path.setAttribute('stroke', 'rgba(201,162,39,0.35)');
    path.setAttribute('stroke-width', '0.6');
    g.appendChild(path);

    if (n <= 20) {
      const mid = start + step / 2;
      const pos = polar(70, mid);
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('x', pos.x);
      text.setAttribute('y', pos.y);
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('dominant-baseline', 'middle');
      text.setAttribute('font-size', n > 14 ? '4.4' : n > 10 ? '5.2' : '6.2');
      text.setAttribute('fill', '#f5ecd7');
      text.setAttribute('font-family', 'Georgia, serif');
      text.setAttribute('transform', `rotate(${mid} ${pos.x} ${pos.y})`);

      const label = movie.title.length > 16 ? movie.title.slice(0, 15) + '…' : movie.title;
      text.textContent = label;
      g.appendChild(text);
    }
  });
}

function spinWheel() {
  if (spinning) return;

  const available = state.movies.filter(m => m.status === 'available');
  if (available.length === 0) {
    toast('A roleta está vazia. Adicione filmes na Biblioteca.');
    return;
  }

  spinning = true;
  $('#btn-spin').disabled = true;
  Sound.spinStart();

  const n = wheelMovies.length;
  const step = 360 / n;
  const winnerIndex = Math.floor(Math.random() * n);
  const winner = wheelMovies[winnerIndex];

  const jitter = (Math.random() - 0.5) * step * 0.6;
  const sliceCenter = (winnerIndex + 0.5) * step + jitter;

  const desired = ((-sliceCenter) % 360 + 360) % 360;
  const currentMod = ((currentRotation % 360) + 360) % 360;
  let delta = ((desired - currentMod) + 360) % 360;

  const extraTurns = 5 + Math.floor(Math.random() * 3);
  const finalRotation = currentRotation + delta + 360 * extraTurns;

  const wheelEl = $('#wheel');
  wheelEl.style.transition = 'transform 5.6s cubic-bezier(.16, .84, .28, 1)';
  wheelEl.style.transform = `rotate(${finalRotation}deg)`;
  currentRotation = finalRotation;

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    wheelEl.removeEventListener('transitionend', finish);
    spinning = false;

    const draw = {
      id: uid(),
      number: state.draws.length + 1,
      movieId: winner.id,
      movieTitle: winner.title,
      movieYear: winner.year || '',
      moviePoster: winner.poster || '',
      date: new Date().toISOString(),
      watched: false
    };

    state.draws.push(draw);
    winner.status = 'drawn';
    winner.drawId = draw.id;
    state.meta.spins = (state.meta.spins || 0) + 1;
    state.meta.lastSpinAt = draw.date;

    saveState();
    Sound.win();
    renderAll();
    showResultModal(winner, draw);
    checkAchievements();
  };

  wheelEl.addEventListener('transitionend', finish, { once: true });
  setTimeout(() => { if (spinning) finish(); }, 6200);
}

/* =========================================================================
   9. RENDERIZAÇÃO GERAL
   ========================================================================= */

function renderAll() {
  renderCounters();
  renderWheel();
  renderLibrary();
  renderAchievements();
  renderAlbum();
  renderStats();
  renderHistory();
  renderSettings();
  renderLastResult();
}

function renderCounters() {
  const available = state.movies.filter(m => m.status === 'available').length;
  const watched = state.movies.filter(m => m.status === 'watched').length;
  $('#c-available').textContent = available;
  $('#c-drawn').textContent = state.draws.length;
  $('#c-watched').textContent = watched;
}

function posterHTML(movie, extraClass = '') {
  if (movie && movie.poster) {
    const title = escapeHTML(movie.title || 'filme');
    return `<img class="poster ${extraClass}" src="${escapeHTML(movie.poster)}" alt="Pôster de ${title}"
      onerror="this.outerHTML='<div class=\\'poster-fallback ${extraClass}\\'>${title.replace(/'/g, '')}</div>'">`;
  }
  const label = (movie && movie.title) ? movie.title : '?';
  return `<div class="poster-fallback ${extraClass}">${escapeHTML(label)}</div>`;
}

function renderLastResult() {
  const box = $('#last-result');
  if (!state.draws.length) { box.hidden = true; return; }

  const last = state.draws[state.draws.length - 1];
  const movie = state.movies.find(m => m.id === last.movieId);

  box.hidden = false;
  box.innerHTML = `
    ${posterHTML(movie || { title: last.movieTitle, poster: last.moviePoster }, 'lr-poster')}
    <div class="lr-info">
      <h3>${escapeHTML(last.movieTitle)}</h3>
      <p>Sorteio #${last.number} · ${formatDate(last.date, true)}</p>
      <p style="margin-top:.4rem">
        <button class="btn btn-ghost" style="padding:.35rem .9rem;font-size:.82rem"
                data-open-movie="${movie ? movie.id : ''}">Ver detalhes</button>
      </p>
    </div>
  `;
}

/* =========================================================================
   10. BIBLIOTECA
   ========================================================================= */

function renderLibrary() {
  const grid = $('#movie-grid');
  const empty = $('#library-empty');

  const genreSelect = $('#f-genre');
  const genres = [...new Set(state.movies.map(m => (m.genre || '').trim()).filter(Boolean))].sort();
  const currentGenre = genreSelect.value;
  genreSelect.innerHTML = '<option value="">Todos os gêneros</option>' +
    genres.map(g => `<option value="${escapeHTML(g)}">${escapeHTML(g)}</option>`).join('');
  genreSelect.value = genres.includes(currentGenre) ? currentGenre : '';

  const q = ($('#f-search').value || '').toLowerCase().trim();
  const fStatus = $('#f-status').value;
  const fGenre = $('#f-genre').value;
  const fRating = $('#f-rating').value;
  const fFav = $('#f-fav').checked;

  let list = state.movies.slice();

  if (q) {
    list = list.filter(m =>
      (m.title || '').toLowerCase().includes(q) ||
      (m.originalTitle || '').toLowerCase().includes(q) ||
      (m.director || '').toLowerCase().includes(q) ||
      (m.genre || '').toLowerCase().includes(q)
    );
  }
  if (fStatus) list = list.filter(m => m.status === fStatus);
  if (fGenre) list = list.filter(m => (m.genre || '') === fGenre);
  if (fFav) list = list.filter(m => m.favorite);

  if (fRating === 'rated') list = list.filter(m => m.reviews.couple.stars !== null);
  else if (fRating === 'unrated') list = list.filter(m => m.reviews.couple.stars === null);
  else if (fRating) {
    const min = Number(fRating);
    list = list.filter(m => m.reviews.couple.stars !== null && m.reviews.couple.stars >= min);
  }

  if (!state.movies.length) {
    grid.innerHTML = '';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  if (!list.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">
      <p>🔍</p><strong>Nenhum filme encontrado</strong>
      <span>Ajuste os filtros para ver outros resultados.</span></div>`;
    return;
  }

  grid.innerHTML = list.map(m => {
    const statusLabel = { available: 'Disponível', drawn: 'Sorteado', watched: 'Assistido' }[m.status] || m.status;
    const stars = m.reviews.couple.stars;
    const starsTxt = stars !== null ? `★ ${stars.toFixed(1)}` : '';
    return `
      <article class="movie-card" data-open-movie="${m.id}">
        ${m.favorite ? '<span class="card-fav">⭐</span>' : ''}
        ${posterHTML(m)}
        <div class="movie-body">
          <h3 class="movie-title">${escapeHTML(m.title)}</h3>
          <span class="movie-meta">${escapeHTML(String(m.year || '—'))}${m.genre ? ' · ' + escapeHTML(m.genre) : ''}</span>
          <div style="display:flex;gap:.4rem;flex-wrap:wrap;margin-top:.4rem">
            <span class="badge ${m.status}">${statusLabel}</span>
            ${starsTxt ? `<span class="badge" style="color:var(--gold-light)">${starsTxt}</span>` : ''}
          </div>
        </div>
      </article>`;
  }).join('');
}

/* =========================================================================
   11. CONQUISTAS
   ========================================================================= */

function renderAchievements() {
  const grid = $('#ach-grid');
  const unlockedCount = Object.keys(state.achievements).length;
  $('#ach-counter').textContent = `${unlockedCount} / ${ACHIEVEMENTS.length}`;

  grid.innerHTML = ACHIEVEMENTS.map(a => {
    const unlocked = !!state.achievements[a.id];
    const hidden = a.secret && !unlocked;

    const name = hidden ? '???' : a.name;
    const desc = hidden ? 'Conquista secreta — continue jogando para descobrir.' : a.desc;

    return `
      <div class="ach-card ${unlocked ? '' : 'locked'} ${a.secret ? 'secret' : ''}">
        <div class="ach-icon">${unlocked ? a.icon : (hidden ? '❔' : '🔒')}</div>
        <div class="ach-info">
          <h3 class="ach-name">${escapeHTML(name)}</h3>
          <p class="ach-desc">${escapeHTML(desc)}</p>
          <div class="ach-tags">
            <span class="tag">${escapeHTML(a.category)}</span>
            <span class="tag rar-${a.rarity}">${RARITY_LABEL[a.rarity]}</span>
            ${unlocked ? `<span class="tag unlocked">✓ ${formatShortDate(state.achievements[a.id])}</span>` : ''}
          </div>
        </div>
      </div>`;
  }).join('');
}

/* =========================================================================
   12. ÁLBUM
   ========================================================================= */

function renderAlbum() {
  const grid = $('#album-grid');
  const unlocked = Object.keys(state.cards).length;
  $('#album-counter').textContent = `${unlocked} / ${ACHIEVEMENTS.length}`;

  grid.innerHTML = ACHIEVEMENTS.map((a, index) => {
    const isUnlocked = !!state.cards[a.id];
    const num = String(index + 1).padStart(3, '0');

    return `
      <div class="album-card ${isUnlocked ? '' : 'locked'} rar-${a.rarity}"
           data-open-card="${a.id}" title="${isUnlocked ? escapeHTML(a.name) : 'Carta bloqueada'}">
        ${cardArtSVG(a.id, isUnlocked)}
        ${isUnlocked ? '' : '<div class="lock-overlay">🔒</div>'}
        <div style="position:absolute;bottom:6px;left:0;right:0;text-align:center;
                    font-size:.62rem;letter-spacing:.16em;color:#f5ecd7;opacity:.9;
                    text-shadow:0 1px 4px #000">Nº ${num}</div>
      </div>`;
  }).join('');
}

/* =========================================================================
   13. ESTATÍSTICAS
   ========================================================================= */

function renderStats() {
  const grid = $('#stats-grid');

  const total = state.movies.length;
  const drawn = state.draws.length;
  const watched = state.movies.filter(m => m.status === 'watched').length;
  const pending = state.movies.filter(m => m.status === 'drawn').length;

  const avg = arr => arr.length ? round1(arr.reduce((a, b) => a + b, 0) / arr.length) : null;
  const avgDI = avg(state.movies.map(m => m.reviews.di.score).filter(v => v !== null));
  const avgBE = avg(state.movies.map(m => m.reviews.be.score).filter(v => v !== null));
  const avgCouple = avg(state.movies.map(m => m.reviews.couple.stars).filter(v => v !== null));

  let best = null;
  state.movies.forEach(m => {
    const s = m.reviews.couple.stars;
    if (s !== null && (!best || s > best.reviews.couple.stars)) best = m;
  });

  let divergent = null;
  let maxDiff = -1;
  state.movies.forEach(m => {
    const di = m.reviews.di.score, be = m.reviews.be.score;
    if (di !== null && be !== null) {
      const d = Math.abs(di - be);
      if (d > maxDiff) { maxDiff = d; divergent = m; }
    }
  });

  const achCount = Object.keys(state.achievements).length;
  const cardCount = Object.keys(state.cards).length;

  const cards = [
    { label: 'Filmes cadastrados', value: total },
    { label: 'Filmes sorteados', value: drawn },
    { label: 'Filmes assistidos', value: watched },
    { label: 'Filmes pendentes', value: pending, sub: 'sorteados, não assistidos' },
    { label: 'Média de DI', value: avgDI !== null ? `${avgDI.toFixed(1)} / 10` : '—' },
    { label: 'Média de BE', value: avgBE !== null ? `${avgBE.toFixed(1)} / 10` : '—' },
    { label: 'Média do casal', value: avgCouple !== null ? `★ ${avgCouple.toFixed(1)}` : '—' },
    {
      label: 'Mais bem avaliado',
      value: best ? escapeHTML(best.title) : '—',
      raw: true,
      sub: best ? `★ ${best.reviews.couple.stars.toFixed(1)}` : ''
    },
    {
      label: 'Maior divergência',
      value: divergent ? escapeHTML(divergent.title) : '—',
      raw: true,
      sub: divergent ? `${maxDiff.toFixed(1)} pontos de diferença` : ''
    },
    { label: 'Conquistas', value: `${achCount} / ${ACHIEVEMENTS.length}` },
    { label: 'Cartas colecionadas', value: `${cardCount} / ${ACHIEVEMENTS.length}` }
  ];

  grid.innerHTML = cards.map(c => `
    <div class="stat-card">
      <span class="stat-label">${c.label}</span>
      <span class="stat-value" style="${c.raw ? 'font-size:1.05rem' : ''}">${c.value}</span>
      ${c.sub ? `<div class="stat-sub">${c.sub}</div>` : ''}
    </div>`).join('');

  const favs = state.movies.filter(m => m.favorite);
  const favList = $('#fav-list');
  if (!favs.length) {
    favList.innerHTML = `<div class="empty-state" style="grid-column:1/-1">
      <p>⭐</p><strong>Nenhum favorito ainda</strong>
      <span>Marque filmes como favoritos na página de detalhes.</span></div>`;
  } else {
    favList.innerHTML = favs.map(m => `
      <div class="fav-item" data-open-movie="${m.id}" style="cursor:pointer">
        ${posterHTML(m)}
        <div>
          <h4>${escapeHTML(m.title)}</h4>
          <span>${m.reviews.couple.stars !== null ? `★ ${m.reviews.couple.stars.toFixed(1)}` : 'Sem nota do casal'}</span>
        </div>
      </div>`).join('');
  }
}

/* =========================================================================
   14. HISTÓRICO
   ========================================================================= */

function renderHistory() {
  const list = $('#history-list');
  const empty = $('#history-empty');

  if (!state.draws.length) {
    list.innerHTML = '';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  const ordered = state.draws.slice().sort((a, b) => new Date(b.date) - new Date(a.date));

  list.innerHTML = ordered.map(d => {
    const movie = state.movies.find(m => m.id === d.movieId);
    const status = movie
      ? { available: 'Disponível', drawn: 'Sorteado', watched: 'Assistido' }[movie.status]
      : 'Filme removido';

    const rating = movie && movie.reviews.couple.stars !== null
      ? `★ ${movie.reviews.couple.stars.toFixed(1)}`
      : '—';

    return `
      <div class="history-item">
        <div class="h-num">#${d.number}</div>
        ${posterHTML(movie || { title: d.movieTitle, poster: d.moviePoster })}
        <div class="h-info">
          <h4>${escapeHTML(d.movieTitle)}</h4>
          <span>${formatDate(d.date, true)} · ${escapeHTML(status)} · Nota do casal: ${rating}</span>
        </div>
        <div class="h-actions">
          <button class="btn btn-ghost" style="padding:.35rem .8rem;font-size:.78rem"
                  data-open-ticket="${d.id}">Ingresso</button>
          ${movie ? `<button class="btn btn-ghost" style="padding:.35rem .8rem;font-size:.78rem"
                  data-open-movie="${movie.id}">Detalhes</button>` : ''}
        </div>
      </div>`;
  }).join('');
}

/* =========================================================================
   15. CONFIGURAÇÕES
   ========================================================================= */

function renderSettings() {
  $('#s-sound').checked = !!state.settings.sound;
  $('#s-volume').value = Math.round(state.settings.volume * 100);
  $('#s-snow').checked = state.settings.snow !== false;
  $('#s-theme').checked = state.settings.theme === 'light';
}

function applySettings() {
  document.body.classList.toggle('light', state.settings.theme === 'light');
  document.body.classList.toggle('no-snow', state.settings.snow === false);
}

/* =========================================================================
   16. MODAL GENÉRICO
   ========================================================================= */

function openModal(html) {
  const root = $('#modal-root');
  $('#modal-body').innerHTML = html;
  root.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeModal() {
  const root = $('#modal-root');
  root.hidden = true;
  $('#modal-body').innerHTML = '';
  document.body.style.overflow = '';
}

/* =========================================================================
   17. RESULTADO DO SORTEIO
   ========================================================================= */

function showResultModal(movie, draw) {
  const html = `
    <div style="text-align:center">
      <p style="letter-spacing:.3em;font-size:.75rem;text-transform:uppercase;color:var(--muted);margin:0">O filme sorteado foi</p>
      <h2 style="font-family:var(--font-display);font-size:clamp(1.5rem,4vw,2.2rem);margin:.5rem 0 .3rem;color:var(--gold-light)">
        ${escapeHTML(movie.title)}
      </h2>
      ${movie.originalTitle ? `<p style="color:var(--muted);font-style:italic;margin:0 0 1rem">${escapeHTML(movie.originalTitle)}</p>` : ''}
      <div style="max-width:180px;margin:1rem auto">${posterHTML(movie)}</div>
      <p style="color:var(--muted);font-size:.9rem;margin:.5rem 0 1.3rem">
        Sorteio #${draw.number} · ${formatDate(draw.date, true)}
      </p>
      <div class="btn-row" style="justify-content:center">
        <button class="btn btn-gold" data-open-movie="${movie.id}">Ver detalhes do filme</button>
        <button class="btn btn-ghost" data-open-ticket="${draw.id}">🎟️ Ver ingresso</button>
        <button class="btn btn-ghost" data-close>Fechar</button>
      </div>
    </div>
  `;
  openModal(html);
}

/* =========================================================================
   18. DETALHES DO FILME
   ========================================================================= */

function openMovieDetail(movieId) {
  const m = state.movies.find(x => x.id === movieId);
  if (!m) { toast('Filme não encontrado.'); return; }

  const draw = m.drawId ? state.draws.find(d => d.id === m.drawId) : null;
  const statusLabel = { available: 'Disponível', drawn: 'Sorteado', watched: 'Assistido' }[m.status];

  const html = `
    <div class="detail-top">
      <div>${posterHTML(m)}</div>
      <div>
        <h2>${escapeHTML(m.title)}</h2>
        ${m.originalTitle ? `<p class="detail-sub">${escapeHTML(m.originalTitle)}</p>` : ''}
        <div class="detail-meta">
          <span class="tag">${escapeHTML(String(m.year || '—'))}</span>
          ${m.genre ? `<span class="tag">${escapeHTML(m.genre)}</span>` : ''}
          ${m.director ? `<span class="tag">Dir. ${escapeHTML(m.director)}</span>` : ''}
          <span class="badge ${m.status}" style="align-self:center">${statusLabel}</span>
        </div>
        ${draw ? `<p class="muted" style="margin:0 0 .8rem">🎟️ Sorteado em ${formatDate(draw.date, true)} — Sorteio #${draw.number}</p>` : ''}
        <p class="detail-synopsis">${escapeHTML(m.synopsis || 'Sem sinopse cadastrada.')}</p>

        <div class="btn-row" style="margin-top:1.2rem">
          <button class="btn ${m.status === 'watched' ? 'btn-ghost' : 'btn-gold'}" id="btn-toggle-watched">
            ${m.status === 'watched' ? '↩ Desmarcar como assistido' : '✓ Marcar como assistido'}
          </button>
          <button class="btn btn-ghost" id="btn-toggle-fav">${m.favorite ? '★ Remover favorito' : '☆ Favoritar'}</button>
          <button class="btn btn-ghost" id="btn-edit-movie">✎ Editar</button>
          ${draw ? `<button class="btn btn-ghost" id="btn-open-ticket">🎟️ Ver ingresso</button>` : ''}
          <button class="btn btn-danger" id="btn-delete-movie" style="padding:.5rem 1rem;font-size:.82rem">Excluir</button>
        </div>
      </div>
    </div>

    <div class="review-block">
      <h3>Avaliações</h3>
      <div class="review-cols">
        <div class="review-card">
          <h4>DI</h4>
          <div class="score-input">
            <input type="number" id="score-di" min="0" max="10" step="0.1"
                   value="${m.reviews.di.score !== null ? m.reviews.di.score : ''}" placeholder="—">
            <span>/ 10</span>
          </div>
          <textarea class="input" id="comment-di" placeholder="Comentário de DI...">${escapeHTML(m.reviews.di.comment || '')}</textarea>
        </div>

        <div class="review-card">
          <h4>BE</h4>
          <div class="score-input">
            <input type="number" id="score-be" min="0" max="10" step="0.1"
                   value="${m.reviews.be.score !== null ? m.reviews.be.score : ''}" placeholder="—">
            <span>/ 10</span>
          </div>
          <textarea class="input" id="comment-be" placeholder="Comentário de BE...">${escapeHTML(m.reviews.be.comment || '')}</textarea>
        </div>
      </div>

      <div class="couple-card">
        <h4>★ Nota Oficial do Casal</h4>
        <p class="muted" style="margin:0 0 .7rem;font-size:.88rem">
          Definida por consenso — não é calculada a partir das notas individuais.
        </p>
        <div class="stars" id="couple-stars">
          ${[1,2,3,4,5].map(i => `
            <span class="star ${m.reviews.couple.stars !== null && i <= Math.round(m.reviews.couple.stars) ? 'on' : ''}"
                  data-star="${i}">★</span>`).join('')}
        </div>
        <div class="score-input" style="margin-top:.8rem">
          <input type="number" id="couple-stars-input" min="0" max="5" step="0.5"
                 value="${m.reviews.couple.stars !== null ? m.reviews.couple.stars : ''}" placeholder="—">
          <span>de 5 estrelas (aceita meias estrelas)</span>
        </div>
        <textarea class="input" id="comment-couple" placeholder="Observação conjunta sobre o filme...">${escapeHTML(m.reviews.couple.comment || '')}</textarea>
      </div>

      <div class="btn-row">
        <button class="btn btn-gold" id="btn-save-reviews">Salvar Avaliações</button>
      </div>
    </div>
  `;

  openModal(html);

  $('#btn-toggle-watched').addEventListener('click', () => {
    toggleWatched(m.id);
    openMovieDetail(m.id);
  });

  $('#btn-toggle-fav').addEventListener('click', () => {
    m.favorite = !m.favorite;
    saveState();
    renderAll();
    Sound.click();
    openMovieDetail(m.id);
  });

  $('#btn-edit-movie').addEventListener('click', () => openMovieForm(m.id));

  $('#btn-delete-movie').addEventListener('click', () => {
    if (!confirm(`Excluir "${m.title}" da biblioteca?\n\nO histórico de sorteios será mantido.`)) return;
    state.movies = state.movies.filter(x => x.id !== m.id);
    saveState();
    renderAll();
    closeModal();
    toast('Filme removido da biblioteca.');
  });

  const ticketBtn = $('#btn-open-ticket');
  if (ticketBtn && draw) {
    ticketBtn.addEventListener('click', () => openTicketModal(draw.id));
  }

  let selectedStars = m.reviews.couple.stars;
  $$('#couple-stars .star').forEach(star => {
    star.addEventListener('click', () => {
      const val = Number(star.dataset.star);
      selectedStars = selectedStars === val ? null : val;
      updateStarsUI();
      Sound.click();
    });
  });

  function updateStarsUI() {
    $$('#couple-stars .star').forEach(s => {
      const v = Number(s.dataset.star);
      s.classList.toggle('on', selectedStars !== null && v <= Math.round(selectedStars));
    });
    $('#couple-stars-input').value = selectedStars !== null ? selectedStars : '';
  }

  $('#couple-stars-input').addEventListener('input', e => {
    const v = e.target.value === '' ? null : clamp(Number(e.target.value), 0, 5);
    selectedStars = v;
    $$('#couple-stars .star').forEach(s => {
      const sv = Number(s.dataset.star);
      s.classList.toggle('on', v !== null && sv <= Math.round(v));
    });
  });

  $('#btn-save-reviews').addEventListener('click', () => {
    const diVal = $('#score-di').value.trim();
    const beVal = $('#score-be').value.trim();
    const coupleVal = $('#couple-stars-input').value.trim();

    m.reviews.di.score = diVal === '' ? null : clamp(Number(diVal), 0, 10);
    m.reviews.be.score = beVal === '' ? null : clamp(Number(beVal), 0, 10);
    m.reviews.couple.stars = coupleVal === '' ? null : clamp(Number(coupleVal), 0, 5);

    m.reviews.di.comment = $('#comment-di').value.trim();
    m.reviews.be.comment = $('#comment-be').value.trim();
    m.reviews.couple.comment = $('#comment-couple').value.trim();

    saveState();
    renderAll();
    Sound.achievement();
    toast('Avaliações salvas! 🎬');
    checkAchievements();
  });
}

function toggleWatched(movieId) {
  const m = state.movies.find(x => x.id === movieId);
  if (!m) return;

  if (m.status === 'watched') {
    m.status = m.drawId ? 'drawn' : 'available';
    delete m.watchedAt;
    const d = state.draws.find(x => x.id === m.drawId);
    if (d) d.watched = false;
  } else {
    m.status = 'watched';
    m.watchedAt = new Date().toISOString();
    const d = state.draws.find(x => x.id === m.drawId);
    if (d) d.watched = true;
    Sound.win();
  }

  saveState();
  renderAll();
  checkAchievements();
}

/* =========================================================================
   19. FORMULÁRIO DE FILME
   ========================================================================= */

function openMovieForm(movieId = null) {
  const editing = !!movieId;
  const m = editing ? state.movies.find(x => x.id === movieId) : null;
  if (editing && !m) return;

  const v = (key, fallback = '') => m ? (m[key] ?? fallback) : fallback;

  const html = `
    <h2 style="font-family:var(--font-display);margin:0 0 1.2rem;color:var(--gold-light)">
      ${editing ? 'Editar Filme' : 'Adicionar Filme'}
    </h2>
    <form id="movie-form">
      <div class="form-grid">
        <div class="field full">
          <label>Título *</label>
          <input class="input" name="title" required value="${escapeHTML(v('title'))}" placeholder="Ex.: Simplesmente Amor">
        </div>
        <div class="field">
          <label>Título original</label>
          <input class="input" name="originalTitle" value="${escapeHTML(v('originalTitle'))}" placeholder="Love Actually">
        </div>
        <div class="field">
          <label>Ano</label>
          <input class="input" name="year" type="number" min="1888" max="2100" value="${escapeHTML(String(v('year')))}" placeholder="2003">
        </div>
        <div class="field">
          <label>Diretor</label>
          <input class="input" name="director" value="${escapeHTML(v('director'))}" placeholder="Richard Curtis">
        </div>
        <div class="field">
          <label>Gênero</label>
          <input class="input" name="genre" value="${escapeHTML(v('genre'))}" placeholder="Romance / Comédia">
        </div>
        <div class="field full">
          <label>URL do Pôster</label>
          <input class="input" name="poster" value="${escapeHTML(v('poster'))}" placeholder="https://...">
        </div>
        <div class="field full">
          <label>Sinopse</label>
          <textarea class="input" name="synopsis" placeholder="Sobre o que é o filme...">${escapeHTML(v('synopsis'))}</textarea>
        </div>
      </div>
      <div class="btn-row" style="margin-top:1.3rem">
        <button type="submit" class="btn btn-gold">${editing ? 'Salvar Alterações' : 'Adicionar à Biblioteca'}</button>
        <button type="button" class="btn btn-ghost" data-close>Cancelar</button>
      </div>
    </form>
  `;

  openModal(html);

  $('#movie-form').addEventListener('submit', e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = {
      title: String(fd.get('title') || '').trim(),
      originalTitle: String(fd.get('originalTitle') || '').trim(),
      year: fd.get('year') ? Number(fd.get('year')) : '',
      director: String(fd.get('director') || '').trim(),
      genre: String(fd.get('genre') || '').trim(),
      poster: String(fd.get('poster') || '').trim(),
      synopsis: String(fd.get('synopsis') || '').trim()
    };

    if (!data.title) { toast('O título é obrigatório.'); return; }

    if (editing) {
      Object.assign(m, data);
      toast('Filme atualizado!');
    } else {
      state.movies.push({
        id: uid(),
        ...data,
        status: 'available',
        favorite: false,
        drawId: null,
        reviews: {
          di: { score: null, comment: '' },
          be: { score: null, comment: '' },
          couple: { stars: null, comment: '' }
        },
        createdAt: new Date().toISOString()
      });
      toast('Filme adicionado à biblioteca! 🎬');
    }

    saveState();
    renderAll();
    closeModal();
    checkAchievements();
  });
}

/* =========================================================================
   20. INGRESSO
   ========================================================================= */

function openTicketModal(drawId) {
  const d = state.draws.find(x => x.id === drawId);
  if (!d) return;
  const movie = state.movies.find(m => m.id === d.movieId);

  const html = `
    <div style="text-align:center">
      <div class="ticket" id="ticket-el">
        <div class="ticket-head">Christmas Movie Roulette</div>
        <div class="ticket-num">Nº ${String(d.number).padStart(3, '0')}</div>
        <hr class="ticket-divider">
        <div class="ticket-title">${escapeHTML(d.movieTitle)}</div>
        ${movie && movie.originalTitle ? `<p class="ticket-orig">${escapeHTML(movie.originalTitle)}</p>` : ''}
        <hr class="ticket-divider">
        <div class="ticket-row"><strong>DATA</strong><span>${formatDate(d.date, true)}</span></div>
        ${movie && movie.year ? `<div class="ticket-row"><strong>ANO</strong><span>${escapeHTML(String(movie.year))}</span></div>` : ''}
        ${movie && movie.director ? `<div class="ticket-row"><strong>DIREÇÃO</strong><span>${escapeHTML(movie.director)}</span></div>` : ''}
        ${movie && movie.genre ? `<div class="ticket-row"><strong>GÊNERO</strong><span>${escapeHTML(movie.genre)}</span></div>` : ''}
        <div class="ticket-row"><strong>ASSISTIDO</strong><span>${d.watched ? 'Sim' : 'Ainda não'}</span></div>
        <hr class="ticket-divider">
        <div class="ticket-foot">DI &amp; BE · Apresentação única · Sessão da Lareira</div>
      </div>

      <div class="btn-row" style="justify-content:center;margin-top:1.4rem">
        <button class="btn btn-gold" id="btn-save-ticket">⬇ Salvar como Imagem</button>
        <button class="btn btn-ghost" data-close>Fechar</button>
      </div>
    </div>
  `;

  openModal(html);

  $('#btn-save-ticket').addEventListener('click', () => saveTicketImage(d, movie));
}

function saveTicketImage(draw, movie) {
  const W = 900, H = 470;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#f7efdc');
  grad.addColorStop(1, '#e2d3b0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  ctx.globalAlpha = 0.05;
  ctx.fillStyle = '#6b1f2a';
  for (let i = 0; i < 900; i++) {
    ctx.fillRect(Math.random() * W, Math.random() * H, 2, 2);
  }
  ctx.globalAlpha = 1;

  ctx.strokeStyle = '#c9a227';
  ctx.lineWidth = 5;
  ctx.strokeRect(16, 16, W - 32, H - 32);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(30, 30, W - 60, H - 60);

  ctx.fillStyle = '#c9a227';
  ctx.font = '22px Georgia';
  ctx.textAlign = 'center';
  ctx.fillText('✦', 60, 62);
  ctx.fillText('✦', W - 60, 62);
  ctx.fillText('✦', 60, H - 42);
  ctx.fillText('✦', W - 60, H - 42);

  ctx.fillStyle = '#8a6b2c';
  ctx.font = 'bold 15px Georgia';
  ctx.letterSpacing = '4px';
  ctx.fillText('CHRISTMAS MOVIE ROULETTE', W / 2, 85);

  ctx.fillStyle = '#6b1f2a';
  ctx.font = 'bold 34px Georgia';
  ctx.fillText(`Nº ${String(draw.number).padStart(3, '0')}`, W / 2, 130);

  ctx.strokeStyle = 'rgba(107,31,42,0.35)';
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(70, 155);
  ctx.lineTo(W - 70, 155);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#43121a';
  ctx.font = 'bold 38px Georgia';
  const title = draw.movieTitle.length > 30 ? draw.movieTitle.slice(0, 29) + '…' : draw.movieTitle;
  ctx.fillText(title, W / 2, 210);

  if (movie && movie.originalTitle) {
    ctx.fillStyle = '#6d5a3a';
    ctx.font = 'italic 20px Georgia';
    ctx.fillText(movie.originalTitle, W / 2, 240);
  }

  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = 'rgba(107,31,42,0.35)';
  ctx.beginPath();
  ctx.moveTo(70, 265);
  ctx.lineTo(W - 70, 265);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.textAlign = 'left';
  const left = 90;
  const right = W - 90;
  const rows = [
    ['DATA', formatDate(draw.date, true)],
    ['ANO', movie && movie.year ? String(movie.year) : '—'],
    ['DIREÇÃO', movie && movie.director ? movie.director : '—'],
    ['GÊNERO', movie && movie.genre ? movie.genre : '—'],
    ['ASSISTIDO', draw.watched ? 'Sim' : 'Ainda não']
  ];
  ctx.font = '16px Georgia';
  let y = 300;
  rows.forEach(([k, val]) => {
    ctx.fillStyle = '#4a3a24';
    ctx.font = 'bold 14px Georgia';
    ctx.fillText(k, left, y);
    ctx.fillStyle = '#241c14';
    ctx.font = '17px Georgia';
    ctx.textAlign = 'right';
    const safe = String(val).length > 40 ? String(val).slice(0, 39) + '…' : String(val);
    ctx.fillText(safe, right, y);
    ctx.textAlign = 'left';
    y += 28;
  });

  ctx.textAlign = 'center';
  ctx.fillStyle = '#8a6b2c';
  ctx.font = 'bold 13px Georgia';
  ctx.fillText('DI & BE · APRESENTAÇÃO ÚNICA · SESSÃO DA LAREIRA', W / 2, H - 55);

  const link = document.createElement('a');
  const safeName = (draw.movieTitle || 'ingresso').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  link.download = `ingresso-${String(draw.number).padStart(3, '0')}-${safeName}.png`;
  link.href = c.toDataURL('image/png');
  link.click();
  toast('Ingresso salvo como imagem! 🎟️');
}

/* =========================================================================
   21. CARTA GRANDE / DESBLOQUEIO
   ========================================================================= */

function openCardModal(achId) {
  const a = ACH_BY_ID[achId];
  if (!a) return;
  const isUnlocked = !!state.cards[achId];
  const date = state.cards[achId];

  const index = ACHIEVEMENTS.findIndex(x => x.id === achId);
  const num = String(index + 1).padStart(3, '0');

  const html = `
    <div class="card-view">
      <div class="album-card ${isUnlocked ? '' : 'locked'} rar-${a.rarity}" style="cursor:default">
        ${cardArtSVG(a.id, isUnlocked)}
        ${isUnlocked ? '' : '<div class="lock-overlay">🔒</div>'}
      </div>
      <div>
        <p style="letter-spacing:.24em;font-size:.72rem;text-transform:uppercase;color:var(--muted);margin:0">
          Carta Nº ${num} · ${RARITY_LABEL[a.rarity]}
        </p>
        <h2>${isUnlocked ? escapeHTML(a.name) : '???'}</h2>
        <p class="card-sub">${isUnlocked ? escapeHTML(a.desc) : 'Conquista secreta — continue jogando para descobrir.'}</p>
        <div class="detail-meta">
          <span class="tag">${escapeHTML(a.category)}</span>
          <span class="tag rar-${a.rarity}">${RARITY_LABEL[a.rarity]}</span>
        </div>
        ${isUnlocked
          ? `<p class="muted">Desbloqueada em ${formatDate(date, true)}.</p>`
          : `<p class="muted">Esta carta ainda não foi desbloqueada.</p>`}
        <div class="btn-row">
          <button class="btn btn-ghost" data-close>Fechar</button>
        </div>
      </div>
    </div>
  `;
  openModal(html);
}

function checkAchievements() {
  const newlyUnlocked = [];

  for (const a of ACHIEVEMENTS) {
    if (state.achievements[a.id]) continue;
    let ok = false;
    try { ok = !!a.check(state); } catch (e) { ok = false; }
    if (ok) {
      const now = new Date().toISOString();
      state.achievements[a.id] = now;
      if (!state.cards[a.id]) state.cards[a.id] = now;
      newlyUnlocked.push(a.id);
    }
  }

  if (newlyUnlocked.length) {
    saveState();
    renderAchievements();
    renderAlbum();
    newlyUnlocked.forEach(id => pendingUnlocks.push(id));
    if (!unlockModalOpen) showNextUnlock();
  }
}

function showNextUnlock() {
  if (!pendingUnlocks.length) { unlockModalOpen = false; return; }
  unlockModalOpen = true;
  const id = pendingUnlocks.shift();
  const a = ACH_BY_ID[id];
  if (!a) { showNextUnlock(); return; }

  Sound.achievement();

  const html = `
    <div class="unlock-hero">
      <p style="letter-spacing:.3em;font-size:.72rem;text-transform:uppercase;color:var(--gold);margin:0">
        ✦ Nova carta conquistada ✦
      </p>
      <h2>${escapeHTML(a.name)}</h2>
      <p>${escapeHTML(a.desc)}</p>
      <div class="unlock-card-wrap">
        <div class="sparkle-ring"></div>
        <div class="album-card rar-${a.rarity}" style="cursor:default">
          ${cardArtSVG(a.id, true)}
        </div>
      </div>
      <div class="btn-row" style="justify-content:center">
        <button class="btn btn-gold" data-close>Continuar</button>
      </div>
    </div>
  `;
  openModal(html);

  const modalBody = $('#modal-body');
  const btn = modalBody.querySelector('[data-close]');
  if (btn) {
    btn.addEventListener('click', () => {
      closeModal();
      unlockModalOpen = false;
      setTimeout(() => showNextUnlock(), 250);
    }, { once: true });
  }
}

/* =========================================================================
   22. NAVEGAÇÃO
   ========================================================================= */

function switchView(view) {
  activeView = view;

  $$('.view').forEach(v => v.classList.remove('active'));
  const target = $('#view-' + view);
  if (target) target.classList.add('active');

  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));

  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (view === 'library') renderLibrary();
  if (view === 'achievements') renderAchievements();
  if (view === 'album') renderAlbum();
  if (view === 'stats') renderStats();
  if (view === 'history') renderHistory();
  if (view === 'settings') renderSettings();
  if (view === 'roulette') renderWheel();
}

/* =========================================================================
   23. EASTER EGGS
   ========================================================================= */

const EASTER_MESSAGES = [
  '🎄 "O melhor do Natal é estar com você."',
  '✨ "Todo filme fica melhor com pipoca e companhia."',
  '🎬 "Dica: o filme favorito de vocês ainda está por vir."',
  '🕯️ "Sessão da lareira: a melhor sala de cinema."',
  '❄️ "Lembrem-se: não precisa assistir tudo hoje."',
  '🌟 "DI & BE — a melhor dupla do cinema."',
  '🍿 "Pausa para o chocolate quente? A roleta espera."'
];

const brandStar = $('#brand .brand-star');
if (brandStar) {
  let clicks = 0;
  brandStar.addEventListener('click', () => {
    clicks++;
    Sound.click();
    if (clicks % 5 === 0) {
      toast(EASTER_MESSAGES[Math.floor(Math.random() * EASTER_MESSAGES.length)], 4000);
    } else {
      toast('✦', 700);
    }
  });
}

/* =========================================================================
   24. EVENTOS GLOBAIS
   ========================================================================= */

function bindGlobalEvents() {
  // Navegação
  $$('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      Sound.click();
      switchView(btn.dataset.view);
    });
  });

  document.addEventListener('click', e => {
    const goto = e.target.closest('[data-goto]');
    if (goto) { switchView(goto.dataset.goto); return; }

    const closeBtn = e.target.closest('[data-close]');
    if (closeBtn) { closeModal(); return; }

    const openMovie = e.target.closest('[data-open-movie]');
    if (openMovie) {
      const id = openMovie.dataset.openMovie;
      if (id) openMovieDetail(id);
      return;
    }

    const openTicket = e.target.closest('[data-open-ticket]');
    if (openTicket) {
      openTicketModal(openTicket.dataset.openTicket);
      return;
    }

    const openCard = e.target.closest('[data-open-card]');
    if (openCard) {
      openCardModal(openCard.dataset.openCard);
      return;
    }
  });

  // ESC fecha modal
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('#modal-root').hidden) closeModal();
  });

  // Botão girar
  $('#btn-spin').addEventListener('click', spinWheel);

  // Adicionar filme
  $('#btn-add-movie').addEventListener('click', () => openMovieForm());

  // Filtros da biblioteca
  ['#f-search', '#f-status', '#f-genre', '#f-rating', '#f-fav'].forEach(sel => {
    const el = $(sel);
    if (el) el.addEventListener('input', renderLibrary);
    if (el) el.addEventListener('change', renderLibrary);
  });

  // Configurações
  const sSound = $('#s-sound');
  const sVolume = $('#s-volume');
  const sSnow = $('#s-snow');
  const sTheme = $('#s-theme');

  if (sSound) sSound.addEventListener('change', () => {
    state.settings.sound = sSound.checked;
    saveState();
    Sound.click();
  });

  if (sVolume) sVolume.addEventListener('input', () => {
    state.settings.volume = Number(sVolume.value) / 100;
    saveState();
    Sound.click();
  });

  if (sSnow) sSnow.addEventListener('change', () => {
    state.settings.snow = sSnow.checked;
    applySettings();
    saveState();
  });

  if (sTheme) sTheme.addEventListener('change', () => {
    state.settings.theme = sTheme.checked ? 'light' : 'dark';
    applySettings();
    saveState();
  });

  // Exportar
  $('#btn-export').addEventListener('click', () => {
    state.meta.exportedAt = new Date().toISOString();
    saveState();
    checkAchievements();

    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `christmas-movie-roulette-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Backup exportado! ⬇️');
  });

  // Importar
  $('#btn-import').addEventListener('click', () => $('#file-import').click());

  $('#file-import').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!confirm('Importar este backup substituirá todos os dados atuais. Continuar?')) return;
        state = migrate(parsed);
        saveState();
        applySettings();
        renderAll();
        toast('Backup importado com sucesso! ⬆️');
      } catch (err) {
        console.error(err);
        toast('⚠️ Arquivo inválido.');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  });

  // Reset
  $('#btn-reset').addEventListener('click', () => {
    if (!confirm('Reiniciar a experiência?\n\nTodos os filmes, sorteios, avaliações, conquistas e cartas serão apagados.')) return;
    if (!confirm('Tem certeza absoluta? Esta ação não pode ser desfeita.')) return;
    localStorage.removeItem(STORAGE_KEY);
    state = clone(DEFAULT_STATE);
    saveState();
    currentRotation = 0;
    const w = $('#wheel');
    if (w) { w.style.transition = 'none'; w.style.transform = 'rotate(0deg)'; }
    applySettings();
    renderAll();
    closeModal();
    toast('Experiência reiniciada. 🎄');
  });
}

/* =========================================================================
   25. INICIALIZAÇÃO
   ========================================================================= */

function init() {
  applySettings();
  Snow.start();
  renderAll();
  bindGlobalEvents();

  // Áudio só pode iniciar com interação do usuário
  const unlockAudio = () => {
    Sound.init();
    if (Sound.ctx && Sound.ctx.state === 'suspended') Sound.ctx.resume();
    document.removeEventListener('click', unlockAudio);
    document.removeEventListener('keydown', unlockAudio);
  };
  document.addEventListener('click', unlockAudio, { once: true });
  document.addEventListener('keydown', unlockAudio, { once: true });

  console.log('🎄 Christmas Movie Roulette — DI & BE pronta!');
}

document.addEventListener('DOMContentLoaded', init);