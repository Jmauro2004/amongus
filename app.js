'use strict';
{
// ============================================================ utilidades
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
};
const fmt = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

const ICON = {
  check: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l5 5L20 6"/></svg>',
  siren: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 18v-6a6 6 0 0112 0v6"/><path d="M4 21h16M12 2v2M3.5 6.5l1.4 1.4M20.5 6.5l-1.4 1.4"/></svg>',
  body: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>',
  knife: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M20 4L8 16l-2-2L18 2z"/><path d="M8 16l-4 4M6 14l-3 3"/></svg>',
  bolt: '<svg class="i" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
  down: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 18h18M7 18c0-3 2-5 5-5s5 2 5 5M12 9a2 2 0 100-4 2 2 0 000 4z"/></svg>',
  gear: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-2.7 1.1V21a2 2 0 11-4 0v-.1a1.6 1.6 0 00-2.7-1.1l-.1.1a2 2 0 11-2.8-2.8l.1-.1A1.6 1.6 0 003 15.6H3a2 2 0 110-4h.1a1.6 1.6 0 001.1-2.7l-.1-.1a2 2 0 112.8-2.8l.1.1A1.6 1.6 0 009.6 3H9.7a2 2 0 114 0v.1a1.6 1.6 0 002.7 1.1l.1-.1a2 2 0 112.8 2.8l-.1.1a1.6 1.6 0 001.1 2.7h.1a2 2 0 110 4h-.1a1.6 1.6 0 00-1.5 1z"/></svg>',
  dice: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/><circle cx="16" cy="16" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/></svg>',
};
const HERO = '<img class="esc" src="/escudo.webp" alt="Escudo"><img class="pel" src="/peluche.webp" alt="Peluche con cuchillo">';

// ============================================================ estado
let token = ls.get('token');
let st = null;          // vista que manda el servidor
let skew = 0;           // diferencia de reloj con el servidor
let es = null;
let connected = false;
const ui = { cfg: false, lastHtml: '', lastTop: '', sabId: null, holding: false, holdTimer: null, voteSel: null, lastWinner: null };
const seen = new Set(JSON.parse(ls.get('seen') || '[]'));
const markSeen = (k) => { seen.add(k); ls.set('seen', JSON.stringify([...seen].slice(-80))); };
const sNow = () => Date.now() + skew;

// ============================================================ red
async function api(type, extra = {}) {
  try {
    const r = await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, type, ...extra }) });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { logout(); return false; }
    if (!r.ok) { toast(d.error || 'Error', 'err'); return false; }
    return true;
  } catch (e) { toast('Sin conexión con el servidor', 'err'); return false; }
}

function connect() {
  if (es) es.close();
  if (!token) { render(); return; }
  es = new EventSource('/api/stream?token=' + encodeURIComponent(token));
  es.onmessage = (ev) => {
    const d = JSON.parse(ev.data);
    if (d.kicked) { logout(); return; }
    connected = true;
    skew = d.now - Date.now();
    st = d;
    onState();
  };
  es.onerror = async () => {
    connected = false; renderTop();
    // ¿el token sigue siendo válido?
    try {
      const r = await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, type: 'noop' }) });
      if (r.status === 401) logout();
    } catch (e) {}
  };
}

function logout() {
  if (es) es.close();
  es = null; token = null; st = null;
  ls.del('token');
  render();
}

// ============================================================ sonido, vibración, pantalla
let actx = null;
function audio() {
  if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} }
  if (actx && actx.state === 'suspended') actx.resume();
  return actx;
}
const SND = {};
function makeWav(kind) {
  const sr = 22050, n = Math.floor(sr * (kind === 'meet' ? 2.4 : 1.4));
  const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr; let s;
    if (kind === 'meet') { ph += (520 + 730 * ((t % 0.6) / 0.6)) / sr; s = 2 * (ph % 1) - 1; }
    else { ph += (Math.floor(t / 0.35) % 2 ? 660 : 880) / sr; s = (ph % 1) < 0.5 ? 1 : -1; }
    v.setInt16(44 + i * 2, s * 0.6 * 32767, true);
  }
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
function sndEl(kind) { if (!SND[kind]) { const a = new Audio(makeWav(kind)); a.loop = true; a.preload = 'auto'; SND[kind] = a; } return SND[kind]; }
let unlocked = false; let sounding = false;
function unlockAudio() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
  audio();
  if (unlocked || sounding) return;
  for (const k of ['meet', 'sab']) {
    const a = sndEl(k); a.muted = true;
    a.play().then(() => { if (!sounding) { a.pause(); a.currentTime = 0; } a.muted = false; unlocked = true; }).catch(() => { a.muted = false; });
  }
}
function siren(sec = 6, kind = 'meet') {
  const a = sndEl(kind === 'meet' ? 'meet' : 'sab');
  let stopped = false; let fallback = null;
  sounding = true; a.muted = false; try { a.currentTime = 0; } catch (e) {}
  a.play().catch(() => { if (!stopped) fallback = webSiren(sec, kind); });
  const tm = setTimeout(stop, sec * 1000);
  function stop() { stopped = true; sounding = false; clearTimeout(tm); try { a.pause(); a.currentTime = 0; } catch (e) {} if (fallback) fallback(); }
  return stop;
}
function webSiren(sec = 6, kind = 'meet') {
  const a = audio(); if (!a) return () => {};
  const g = a.createGain(); g.gain.value = 0.0001; g.connect(a.destination);
  const o = a.createOscillator(); o.type = kind === 'meet' ? 'sawtooth' : 'square'; o.connect(g);
  const t0 = a.currentTime;
  g.gain.exponentialRampToValueAtTime(0.7, t0 + 0.05);
  const step = kind === 'meet' ? 0.6 : 0.35;
  for (let t = 0; t < sec; t += step) {
    if (kind === 'meet') { o.frequency.setValueAtTime(520, t0 + t); o.frequency.linearRampToValueAtTime(1250, t0 + t + step); }
    else { o.frequency.setValueAtTime(t / step % 2 < 1 ? 880 : 660, t0 + t); }
  }
  o.start(); o.stop(t0 + sec);
  return () => { try { g.gain.setTargetAtTime(0.0001, a.currentTime, 0.02); o.stop(a.currentTime + 0.1); } catch (e) {} };
}
function chime(up = true) {
  const a = audio(); if (!a) return;
  const notes = up ? [523, 659, 784, 1046] : [784, 622, 523, 392];
  notes.forEach((f, i) => {
    const o = a.createOscillator(), g = a.createGain(); o.type = 'triangle'; o.frequency.value = f;
    o.connect(g); g.connect(a.destination);
    const t = a.currentTime + i * 0.14; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.4, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.start(t); o.stop(t + 0.32);
  });
}
const vibrate = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} };

let wakeLock = null;
async function keepAwake() {
  if ('wakeLock' in navigator && window.isSecureContext) {
    try { if (!wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } return; } catch (e) {}
  }
  // Plan B (sin HTTPS): un video mudo en loop evita que se apague la pantalla
  const v = $('#nosleep'); if (v && v.paused) v.play().catch(() => {});
}
for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) document.addEventListener(ev, () => { unlockAudio(); keepAwake(); }, { capture: true });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); if (!connected && token) connect(); } });

// ============================================================ toast, modal
let toastT = null;
function toast(msg, kind = '') {
  const t = $('#toast'); t.textContent = msg; t.className = kind; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200);
}
function modal(html) { const m = $('#modal'); m.innerHTML = `<div class="sheet">${html}</div>`; m.hidden = false; }
function closeModal() { $('#modal').hidden = true; $('#modal').innerHTML = ''; }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

// ============================================================ alertas
let stopSound = null;
function showAlert(kind, html, sound) {
  const a = $('#alert');
  a.className = kind; a.innerHTML = html; a.hidden = false;
  if (stopSound) stopSound();
  stopSound = siren(sound, kind === 'meet' ? 'meet' : 'sab');
  vibrate(kind === 'meet' ? [600, 200, 600, 200, 600, 200, 1000, 300, 600, 200, 600] : [300, 120, 300, 120, 300, 120, 300, 120, 800]);
}
function hideAlert() { $('#alert').hidden = true; if (stopSound) stopSound(); stopSound = null; }
$('#alert').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) hideAlert(); });

function onState() {
  const r = st.round;
  if (r && r.inRound) {
    // reunión nueva
    if (r.meeting && !seen.has('m' + r.meeting.id)) {
      markSeen('m' + r.meeting.id);
      const m = r.meeting;
      const why = m.type === 'report' ? `<b>${esc(m.by)}</b> encontró el cuerpo de <b>${esc(m.body)}</b>` : `<b>${esc(m.by)}</b> tocó el botón de emergencia`;
      showAlert('meet', `<h1>🚨 REUNIÓN DE EMERGENCIA</h1><h2>Todos a la cocina</h2><p style="font-size:19px">${why}</p><button class="big" data-close>Voy para allá</button>`, 12);
    }
    // sabotaje nuevo
    if (r.sabotage && !r.meeting && !seen.has('s' + r.sabotage.id)) {
      markSeen('s' + r.sabotage.id);
      const s = r.sabotage;
      const tot = st.config.sabotageSec;
      showAlert('sab', `<h1>⚠️ SABOTAJE en el ${esc(s.place)}</h1><p style="font-size:19px">Tienen ${tot >= 60 && tot % 60 === 0 ? (tot / 60 === 1 ? '1 minuto' : tot / 60 + ' minutos') : tot + ' segundos'} para desactivarlo</p>
        <div class="timer" data-ends="${s.endsAt}">${fmt(s.endsAt - sNow())}</div>
        <p>${st.config.fixPlayers} jugadores tienen que mantener apretado el botón en el ${esc(s.place)} durante ${st.config.fixSec} segundos.</p>
        <button class="big" data-close>Entendido</button>`, 8);
    }
    if (!r.sabotage && $('#alert').classList.contains('sab')) hideAlert();
    if (r.meeting && $('#alert').classList.contains('sab')) hideAlert();
    // fin de ronda
    if (r.phase === 'over' && r.winner && ui.lastWinner !== r.id) {
      ui.lastWinner = r.id;
      if (!seen.has('w' + r.id)) { markSeen('w' + r.id); hideAlert(); chime(r.role === r.winner.team); vibrate([200, 100, 200]); }
    }
  }
  if (st.lastEvent && !seen.has('e' + st.lastEvent.id)) {
    markSeen('e' + st.lastEvent.id);
    if (sNow() - st.lastEvent.at < 15000) { toast(st.lastEvent.text, st.lastEvent.kind === 'ok' ? 'ok' : ''); if (st.lastEvent.kind === 'ok') chime(true); }
  }
  render();
}

// ============================================================ render
function renderTop() {
  const t = $('#top');
  const round = st && st.round ? `<span class="pill">Ronda ${st.round.n}</span>` : '';
  const html = `<div class="in"><span class="brand"><img src="/escudo.webp" alt="">Among Costitas</span><span class="grow"></span>${st && st.me.host && st.round ? '<button class="small ghost" data-act="restart" style="min-height:34px;padding:4px 10px;font-size:13px">Reiniciar</button>' : ''}${round}
    ${st ? `<span class="dot ${connected ? '' : 'off'}" title="${connected ? 'Conectado' : 'Reconectando…'}"></span><b>${esc(st.me.name)}</b>` : ''}</div>`;
  if (html !== ui.lastTop) { t.innerHTML = html; ui.lastTop = html; }
}

function render() {
  renderTop();
  document.body.classList.toggle('has-sab', false);
  if (!token) return patch(viewJoin());
  if (!st) return patch('<p class="muted center pad">Conectando…</p>');
  if (ui.cfg && st.me.host) { renderSab(); if (!$('#cfg')) { $('#app').innerHTML = viewConfig(); ui.lastHtml = ''; } return; }
  ui.cfg = false;
  const r = st.round;
  let html;
  if (!r) html = viewLobby();
  else if (!r.inRound) html = viewSpectator();
  else if (r.phase === 'over') html = viewOver();
  else if (r.meeting) html = viewMeeting();
  else if (!seen.has('r' + r.id)) html = viewReveal();
  else html = viewGame();
  patch(html);
  renderSong();
  renderSab();
}
function patch(html) {
  if (html !== ui.lastHtml) { $('#app').innerHTML = html; ui.lastHtml = html; }
  timers();
}

const progressBar = (p) => `<div class="prog"><div class="lab"><span>Tareas de la tripulación</span><b>${p.pct}%</b></div><div class="bar"><i style="width:${p.pct}%"></i></div></div>`;

function playerList(opts = {}) {
  return `<ul class="plist">${st.players.map((p) => {
    const dead = p.status === 'dead' || p.status === 'ejected';
    const tag = p.status === 'dead' ? '<span class="pill imp">Muerto</span>' : p.status === 'ejected' ? '<span class="pill imp">Expulsado</span>' : p.status === 'spectator' ? '<span class="pill">Espera</span>' : '';
    return `<li class="${dead ? 'dead' : ''}"><span class="dot ${p.online ? '' : 'off'}"></span><span class="nm">${esc(p.name)}${p.id === st.me.id ? ' (vos)' : ''}</span>
      ${p.host ? '<span class="pill crew">Host</span>' : ''}${tag}
      ${opts.manage && st.me.host && p.id !== st.me.id ? `<button class="small ghost" data-act="pmenu" data-id="${esc(p.id)}" aria-label="Opciones">···</button>` : ''}</li>`;
  }).join('')}</ul>`;
}

function historyBlock() {
  if (!st.history.length) return '';
  return `<div class="card"><h3>Historial</h3><ul class="plist">${st.history.map((h) => `<li><span class="pill ${h.team === 'crew' ? 'crew' : h.team === 'impostor' ? 'imp' : ''}">R${h.n}</span>
    <span class="nm" style="white-space:normal">${h.team === 'crew' ? 'Tripulantes' : h.team === 'impostor' ? 'Impostores' : 'Cortada'} <span class="muted" style="font-weight:400">· ${esc(h.reason)}${h.impostors && h.impostors.length ? ' · Imp: ' + h.impostors.map(esc).join(', ') : ''}</span></span></li>`).join('')}</ul></div>`;
}

// ---------- entrar
function viewJoin() {
  return `<section><div class="hero">${HERO}</div>
    <h1 class="center club">Among Costitas</h1>
    <p class="center" style="color:var(--gold);font-weight:800;letter-spacing:.08em;text-transform:uppercase;margin-top:-6px">La Banda del Pelú</p>
    <p class="center muted">Escribí tu nombre para entrar. Si se te cerró la app, entrá con el mismo nombre y recuperás tu rol.</p>
    <form id="joinForm" class="stack card"><input id="nameIn" maxlength="20" autocomplete="nickname" placeholder="Tu nombre" required>
    <button class="big primary">Entrar</button></form></section>`;
}

// ---------- sala
function viewLobby() {
  const n = st.players.length;
  const host = st.players.find((p) => p.host);
  const hostOnline = host && host.online;
  return `<section>
    <h2>Sala de espera</h2><p class="muted">${n} jugador${n === 1 ? '' : 'es'} conectado${n === 1 ? '' : 's'} · ${st.config.impostors} impostor${st.config.impostors === 1 ? '' : 'es'}</p>
    ${st.me.host ? `<button class="big primary" data-act="start" ${n < 2 ? 'disabled' : ''}>${ICON.dice}Sortear ronda</button>
      <div class="grid2" style="margin-top:10px"><button data-act="cfg">${ICON.gear}Configuración</button><a class="btn" href="/carteles.html" target="_blank">Carteles</a></div>`
      : `<div class="card center"><b>Esperando que ${esc(host ? host.name : 'el host')} sortee la ronda…</b>${!hostOnline ? '<p class="muted">El host está desconectado.</p><button class="small" data-act="claimHost">Ser host</button>' : ''}</div>`}
    <div class="card">${playerList({ manage: true })}</div>
    ${rulesBlock()}
    ${historyBlock()}
    ${extrasBlock()}
  </section>`;
}
function rulesBlock() {
  const c = st.config;
  return `<details class="card"><summary>Cómo se juega</summary><ul class="rules muted">
    <li>Tripulantes: hacen sus ${c.commonCount + c.specificCount} tareas y marcan cada una. Ganan con la barra al 100% o expulsando a los impostores.</li>
    <li>Impostores: matan tocando el hombro (y lo marcan en la app, ${c.killCooldown} s entre muertes). Tienen tareas falsas para disimular.</li>
    <li>Si te matan: tocá "Me mataron" y quedate tirado en el piso, sin hablar, hasta que te encuentren.</li>
    <li>El que encuentra un cuerpo toca "Reportar cuerpo". El botón de emergencia se usa solo desde la Cocina, ${c.emergencyPerPlayer} vez por ronda.</li>
    <li>Reunión: ${fmt(c.discussionSec * 1000)} de discusión y después votación secreta. Empate o "Saltar" = nadie se va.</li>
    <li>Sabotaje (${c.sabotagePlaces.map(esc).join(', ')}): ${c.fixPlayers} jugadores mantienen apretado el botón en ese lugar ${c.fixSec} s. Si se acaba el tiempo, ganan los impostores.</li>
  </ul></details>`;
}
function extrasBlock() {
  const canPush = st.pushKey && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window;
  return `<div class="grid2" style="margin-top:12px">
    ${canPush ? `<button class="small" data-act="push">${st.hasPush ? 'Notificaciones ✓' : 'Activar notificaciones'}</button>` : ''}
    <button class="small" data-act="testSound">Probar sonido</button>
    <button class="small" data-act="fs">Pantalla completa</button>
    <button class="small ghost" data-act="leave">Salir del juego</button></div>
    ${!window.isSecureContext ? '<p class="muted" style="font-size:13px">Sin HTTPS no hay notificaciones en segundo plano: dejá la app abierta en pantalla.</p>' : ''}`;
}

function viewSpectator() {
  const r = st.round;
  return `<section><h2>Ronda en curso</h2><p class="muted">Entraste después del sorteo: jugás en la próxima ronda.</p>
    ${progressBar(r.progress)}<div class="card">${playerList({ manage: true })}</div>
    ${st.me.host ? `<button class="danger" data-act="abort">Cortar ronda</button>` : ''}${historyBlock()}</section>`;
}

// ---------- revelación
function roleSecret(r, big = true) {
  if (r.role === 'impostor') {
    const p = r.partners && r.partners.length ? `Tu compañero${r.partners.length > 1 ? 's' : ''}: <b>${r.partners.map(esc).join(', ')}</b>` : 'Estás solo en esto';
    return `${big ? '<img class="art" src="/peluche.webp" alt="">' : ''}<div class="role-name">IMPOSTOR</div>${big ? `<p>${p}</p><p class="muted">Matá sin que te vean, sabotea y hacé como que hacés tareas.</p>` : `<span>${p}</span>`}`;
  }
  return `${big ? '<img class="art" src="/escudo.webp" alt="">' : ''}<div class="role-name">TRIPULANTE</div>${big ? '<p>Hacé tus tareas y descubrí a los impostores.</p>' : ''}`;
}
function viewReveal() {
  const r = st.round;
  return `<section class="center"><p class="pill">Ronda ${r.n}</p><h2 style="margin-top:12px">Tu rol secreto</h2>
    <div class="holdcard ${r.role === 'impostor' ? 'r-imp' : 'r-crew'}" data-hold="reveal">
      <div class="cover"><svg viewBox="0 0 24 24" width="64" height="64" fill="none" stroke="#8e95bd" stroke-width="1.6"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/></svg>
      <h3 style="margin-top:12px">Mantené apretado para ver</h3><p class="muted">Tapá la pantalla. Que nadie espíe.</p></div>
      <div class="secret">${roleSecret(r)}</div></div>
    <button class="big primary" data-act="revealDone">Listo, a jugar</button></section>`;
}

// ---------- juego
function viewGame() {
  const r = st.round; const c = st.config;
  const imp = r.role === 'impostor';
  const ghost = !r.alive && r.revealed;
  if (!r.alive && !r.revealed) {
    return `<section class="deadscreen">
      <svg viewBox="0 0 24 24" fill="none" stroke="#ff4757" stroke-width="1.6" stroke-linecap="round"><path d="M3 19h18M6 19c0-3 2.5-5 6-5s6 2 6 5"/><circle cx="12" cy="8" r="3"/><path d="M10.5 7l1 1M12.5 7l1 1M11.5 8l-1 1M13.5 8l-1 1"/></svg>
      <h1 style="color:var(--imp)">Te mataron</h1><p style="font-size:19px">Tirate al piso donde estás y no hables.</p>
      <p class="muted">Cuando alguien te encuentre va a llamar a una reunión. Después vas a poder seguir haciendo tareas como fantasma.</p></section>`;
  }
  const tasks = r.tasks.map((t) => `<li class="task ${t.done ? 'done' : ''}"><div class="tx"><b>${esc(t.text)}</b><span>${esc(t.place)}</span></div>
      <button data-act="task" data-id="${esc(t.id)}" data-done="${t.done ? 0 : 1}" ${!r.alive && !(ghost && c.ghostsDoTasks) ? 'disabled' : ''}>${t.done ? ICON.check + 'Hecha' : 'Hecho'}</button></li>`).join('');
  const done = r.tasks.filter((t) => t.done).length;
  const actions = r.alive ? `<div class="grid2">
      <button class="big danger" data-act="report">${ICON.body}Reportar cuerpo</button>
      <button class="big" data-act="emergency" ${r.emergencyLeft <= 0 || r.sabotage ? 'disabled' : ''}>${ICON.siren}${r.emergencyLeft <= 0 ? 'Emergencia usada' : 'Emergencia'}</button></div>
      <p class="muted center" style="font-size:13px;margin-top:6px">El botón de emergencia se usa solo estando en la Cocina.</p>
      <div class="grid2" style="margin-top:8px"><button class="ghost" data-act="secret">Mi rol</button><button class="ghost" data-act="died">${ICON.down}Me mataron</button></div>` : '<button class="ghost" data-act="secret">Mi rol</button>';
  return `<section>
    ${progressBar(r.progress)}
    ${ghost ? `<div class="banner ghost">${r.ejected ? 'Te expulsaron.' : 'Estás muerto.'} Seguí en silencio${c.ghostsDoTasks ? ' y podés seguir haciendo tus tareas' : ''}.</div>` : ''}
    ${actions}
    <div class="row" style="margin-top:18px"><h3 class="grow" style="margin:0">Tus tareas</h3><span class="pill">${done}/${r.tasks.length}</span></div>
    <ul class="tasks">${tasks}</ul>
  </section>`;
}

// ---------- reunión
function viewMeeting() {
  const r = st.round; const m = r.meeting;
  const why = m.type === 'report' ? `${esc(m.by)} encontró el cuerpo de <b>${esc(m.body)}</b>` : `${esc(m.by)} tocó el botón de emergencia`;
  const alivePlayers = st.players.filter((p) => p.status === 'alive');
  let body = '';
  if (m.phase === 'gathering') {
    body = `<div class="card center"><h2 style="margin:0">Todos a la cocina</h2><p class="muted">La discusión arranca cuando ${st.me.host ? 'toques el botón' : 'el host avise que están todos'}.</p></div>
      ${st.me.host ? '<button class="big primary" data-act="startDisc">Ya estamos todos: arrancar discusión</button>' : '<p class="center muted">Esperando que lleguen todos…</p>'}
      <div class="card">${playerList()}</div>`;
  } else if (m.phase === 'discussion') {
    body = `<p class="center muted">Discusión</p><div class="timer" data-ends="${m.endsAt}">${fmt(m.endsAt - sNow())}</div>
      <p class="center">Todos a la cocina. Hablen, acusen, defiéndanse.</p>
      ${st.me.host ? '<button data-act="skipDisc">Pasar a votación ya</button>' : ''}
      <div class="card">${playerList()}</div>`;
  } else if (m.phase === 'voting') {
    const aliveCount = alivePlayers.length;
    if (!r.alive) body = `<p class="center muted">Votación</p><div class="timer" data-ends="${m.endsAt}"></div><div class="card center">Los muertos no votan. Mirá en silencio.</div>`;
    else if (m.myVote) body = `<p class="center muted">Votación</p><div class="timer" data-ends="${m.endsAt}"></div><div class="card center"><h3>Ya votaste</h3><p class="muted">${m.voted.length} de ${aliveCount} votaron. Esperando al resto…</p></div>`;
    else {
      const opts = alivePlayers.map((p) => `<button class="vote ${ui.voteSel === p.id ? 'sel' : ''}" data-act="sel" data-id="${esc(p.id)}"><span class="dot ${p.online ? '' : 'off'}"></span><span class="n">${esc(p.name)}${p.id === st.me.id ? ' (vos)' : ''}</span>${ui.voteSel === p.id ? ICON.check : ''}</button>`).join('');
      body = `<p class="center muted">Votación secreta · ${m.voted.length}/${aliveCount} votaron</p><div class="timer" data-ends="${m.endsAt}"></div>
        ${opts}<button class="vote ${ui.voteSel === 'skip' ? 'sel' : ''}" data-act="sel" data-id="skip"><span class="n">Saltar (no expulsar a nadie)</span></button>
        <button class="big primary" data-act="vote" ${ui.voteSel ? '' : 'disabled'} style="margin-top:12px">Confirmar voto</button>`;
    }
  } else if (m.phase === 'result') {
    const res = m.result;
    let line;
    if (!res.ejected) line = res.tie ? 'Empate: nadie fue expulsado' : 'Saltaron: nadie fue expulsado';
    else line = `Expulsaron a ${esc(res.ejected)}`;
    let role = '';
    if (res.ejected && res.wasImpostor !== null) role = `<p class="center" style="font-size:20px">${esc(res.ejected)} <b style="color:${res.wasImpostor ? 'var(--imp)' : 'var(--crew)'}">${res.wasImpostor ? 'ERA impostor' : 'NO era impostor'}</b></p>`;
    const left = res.impostorsLeft !== null ? `<p class="center muted">Queda${res.impostorsLeft === 1 ? '' : 'n'} ${res.impostorsLeft} impostor${res.impostorsLeft === 1 ? '' : 'es'}</p>` : '';
    const tally = Object.entries(res.tally).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `<li><span>${k === 'skip' ? 'Saltar / no votó' : esc(k)}</span><b>${n}</b></li>`).join('');
    body = `<div class="result">${line}</div>${role}${left}<div class="card"><h3>Votos</h3><ul class="plist tally">${tally}</ul></div>
      <p class="center muted">Se vuelve al juego en <span data-ends="${m.endsAt}"></span></p>`;
  }
  return `<section><div class="banner imp center"><h2 style="margin:0">🚨 Reunión de emergencia</h2><p style="margin:6px 0 0">${why}</p></div>${body}</section>`;
}

// ---------- fin
function viewOver() {
  const r = st.round; const w = r.winner;
  const title = w.team === 'crew' ? 'Ganaron los tripulantes' : w.team === 'impostor' ? 'Ganaron los impostores' : 'Ronda cortada';
  const mine = r.role && (w.team === r.role) ? '<p><b>¡Ganaste!</b></p>' : w.team !== 'none' ? '<p class="muted">Perdiste esta.</p>' : '';
  const roles = (r.roles || []).sort((a, b) => (a.role === 'impostor' ? -1 : 1) - (b.role === 'impostor' ? -1 : 1)).map((x) => `<li class="${x.alive ? '' : 'dead'}">
      <span class="nm">${esc(x.name)}</span>${x.role === 'impostor' ? '<span class="pill imp">Impostor</span>' : `<span class="pill crew">Tripulante · ${x.done}/${x.total}</span>`}
      ${x.ejected ? '<span class="pill">Expulsado</span>' : !x.alive ? '<span class="pill">Muerto</span>' : ''}</li>`).join('');
  return `<section><div class="win ${w.team}">${w.team === 'impostor' ? '<img src="/peluche.webp" alt="">' : w.team === 'crew' ? '<img src="/escudo.webp" alt="">' : ''}<p class="pill">Ronda ${r.n}</p><h1 style="margin-top:12px">${title}</h1><p>${esc(w.reason)}</p>${mine}</div>
    ${progressBar(r.progress)}
    <div class="card"><h3>Roles</h3><ul class="plist">${roles}</ul></div>
    ${st.me.host ? `<button class="big primary" data-act="start">${ICON.dice}Sortear otra ronda</button>
      <div class="grid2" style="margin-top:10px"><button data-act="lobby">Volver a la sala</button><button data-act="cfg">${ICON.gear}Configuración</button></div>` : '<p class="center muted">Esperando que el host sortee otra ronda…</p>'}
    ${historyBlock()}</section>`;
}

// ---------- configuración (host)
function viewConfig() {
  const c = st.config;
  const num = (k, lab) => `<div><label for="c_${k}">${lab}</label><input id="c_${k}" type="number" inputmode="numeric" min="0" value="${esc(c[k])}"></div>`;
  const brow = (t) => `<div class="brow"><input class="bt" value="${esc(t.text)}" placeholder="Descripción"><input class="bp" list="plist" value="${esc(t.place)}" placeholder="Lugar"><button type="button" data-del aria-label="Borrar">✕</button></div>`;
  const places = st.places || [];
  return `<section id="cfg"><div class="row"><h2 class="grow" style="margin:0">Configuración</h2><button class="small" data-act="cfgClose">Cerrar</button></div>
    <datalist id="plist">${[...places, 'Cualquier cuarto', 'Cualquier lugar', 'Tu cuarto'].map((p) => `<option value="${esc(p)}">`).join('')}</datalist>
    <div class="card"><h3>Partida</h3><div class="nums">${num('impostors', 'Impostores')}${num('emergencyPerPlayer', 'Emergencias por jugador')}${num('commonCount', 'Tareas comunes c/u')}${num('specificCount', 'Tareas específicas c/u')}</div>
      <label class="chk"><input type="checkbox" id="c_revealRoleOnEject" ${c.revealRoleOnEject ? 'checked' : ''}>Mostrar el rol del expulsado</label>
      <label class="chk"><input type="checkbox" id="c_ghostsDoTasks" ${c.ghostsDoTasks ? 'checked' : ''}>Los muertos siguen haciendo tareas (después de ser encontrados)</label></div>
    <div class="card"><h3>Tiempos (segundos)</h3><div class="nums">${num('discussionSec', 'Discusión')}${num('votingSec', 'Votación')}${num('killCooldown', 'Entre muertes')}${num('sabotageSec', 'Para desactivar sabotaje')}${num('sabotageCooldown', 'Espera entre sabotajes')}${num('fixSec', 'Mantener para desactivar')}${num('fixPlayers', 'Jugadores para desactivar')}${num('resultSec', 'Mostrar resultado')}</div></div>
    <div class="card"><h3>Lugares de sabotaje</h3><div class="chips" id="sabPlaces">${places.map((p) => `<label><input type="checkbox" value="${esc(p)}" ${c.sabotagePlaces.includes(p) ? 'checked' : ''}>${esc(p)}</label>`).join('')}</div></div>
    <div class="card bank"><h3>Tareas comunes</h3><p class="muted" style="font-size:14px">Se pueden repetir entre jugadores. Usá <b>{lugar}</b> en el texto y "Cualquier cuarto" o "Cualquier lugar" como lugar: la app reparte a la gente por la casa.</p>
      <div id="bankCommon">${st.bank.common.map(brow).join('')}</div><button class="small" type="button" data-add="bankCommon">+ Agregar común</button></div>
    <div class="card bank"><h3>Tareas específicas</h3><p class="muted" style="font-size:14px">Únicas por ronda. Hacen falta al menos (tripulantes × específicas c/u) = <b id="needSpec"></b>.</p>
      <div id="bankSpecific">${st.bank.specific.map(brow).join('')}</div><button class="small" type="button" data-add="bankSpecific">+ Agregar específica</button></div>
    <div class="card"><h3>Lugares de la casa</h3><label for="c_places">Uno por renglón</label><textarea id="c_places" rows="8">${esc(places.join('\n'))}</textarea></div>
    <button class="big primary" data-act="cfgSave">Guardar</button>
    <div class="grid2" style="margin-top:10px"><a class="btn" href="/carteles.html" target="_blank">Carteles para imprimir</a><button data-act="cfgReset">Restaurar originales</button></div>
    <button class="ghost" data-act="clearHist" style="margin-top:10px">Borrar historial</button>
    <template id="browTpl">${brow({ text: '', place: '' })}</template>
  </section>`;
}
function updateNeedSpec() {
  const el = $('#needSpec'); if (!el) return;
  const imps = Number($('#c_impostors').value) || 0, spc = Number($('#c_specificCount').value) || 0;
  const need = Math.max(0, st.players.length - imps) * spc;
  const have = $('#bankSpecific').children.length;
  el.textContent = `${need} (hay ${have})`;
  el.style.color = have < need ? 'var(--warn)' : '';
}
function readConfig() {
  const c = {};
  for (const el of document.querySelectorAll('#cfg input[id^="c_"]')) {
    const k = el.id.slice(2);
    c[k] = el.type === 'checkbox' ? el.checked : Number(el.value);
  }
  c.sabotagePlaces = [...document.querySelectorAll('#sabPlaces input:checked')].map((x) => x.value);
  const rows = (id) => [...document.querySelectorAll(`#${id} .brow`)].map((r) => ({ text: $('.bt', r).value, place: $('.bp', r).value })).filter((x) => x.text.trim());
  const places = $('#c_places').value.split('\n').map((x) => x.trim()).filter(Boolean);
  return { config: c, bank: { common: rows('bankCommon'), specific: rows('bankSpecific') }, places };
}

// ---------- barra de sabotaje
function renderSong() {
  const el = $('#song');
  const r = st && st.round;
  const want = r && r.phase === 'over' && r.winner && r.winner.team !== 'none' && ui.songClosed !== r.id;
  if (!want) { if (el.dataset.id) { el.innerHTML = ''; el.dataset.id = ''; } el.hidden = true; document.body.classList.remove('has-song'); return; }
  if (el.dataset.id === r.id) return;
  el.dataset.id = r.id; el.hidden = false; document.body.classList.add('has-song');
  el.innerHTML = `<div class="in"><div class="row"><b class="grow">Dame hombro</b><button class="small ghost" data-act="songClose">Cerrar</button></div>
    <div class="yt"><iframe src="https://www.youtube.com/embed/JMK5WqkDXVg?autoplay=1&playsinline=1&rel=0" title="Dame hombro" allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>
    <p class="muted" style="font-size:13px;margin:6px 0 0">Si no arranca solo, tocá play.</p></div>`;
}
function renderSab() {
  const bar = $('#sabbar');
  const r = st && st.round;
  const s = r && r.inRound && r.phase === 'playing' && !r.meeting ? r.sabotage : null;
  if (!s) { bar.hidden = true; ui.sabId = null; stopHold(); document.body.classList.remove('has-sab'); return; }
  document.body.classList.add('has-sab');
  bar.hidden = false;
  if (ui.sabId !== s.id || ui.sabAlive !== r.alive) {
    ui.sabId = s.id; ui.sabAlive = r.alive;
    bar.innerHTML = `<div class="in"><div class="hd"><span>⚠️ Sabotaje en el ${esc(s.place)}</span><span class="cd" id="sabCd"></span></div>
      ${r.alive ? `<button class="holdfix" id="holdBtn" data-hold="fix"><span>Mantené apretado</span><small id="holdLbl">Estoy en el ${esc(s.place)}</small></button>` : '<p>Los muertos no pueden desactivar.</p>'}
      <div class="row" style="margin-top:8px;font-size:14px"><span class="grow" id="sabWho"></span></div>
      <div class="bar" style="margin-top:6px"><i id="sabFix" style="width:0"></i></div></div>`;
  }
  sabInfo();
}
function sabInfo() {
  const r = st && st.round; const s = r && r.sabotage;
  if (!s || $('#sabbar').hidden) return;
  const cd = $('#sabCd'); if (cd) cd.textContent = fmt(s.endsAt - sNow());
  const who = $('#sabWho');
  if (who) who.textContent = `${s.holders.length}/${st.config.fixPlayers} manteniendo${s.holders.length ? ': ' + s.holders.join(', ') : ''}`;
  const f = $('#sabFix');
  if (f) f.style.width = s.fixSince ? Math.min(100, (sNow() - s.fixSince) / (st.config.fixSec * 10)) + '%' : '0';
}

// ============================================================ timers
function timers() {
  const t = sNow();
  for (const el of document.querySelectorAll('[data-ends]')) el.textContent = fmt(Number(el.dataset.ends) - t);
  for (const b of document.querySelectorAll('[data-ready]')) {
    const left = Number(b.dataset.ready) - t;
    const cd = $('.cd', b);
    const blocked = b.dataset.act === 'sabotage' && st && st.round && st.round.sabotage;
    b.disabled = left > 0 || !!blocked;
    if (cd) cd.textContent = blocked ? 'activo' : left > 0 ? fmt(left) : '';
  }
  sabInfo();
}
setInterval(timers, 250);

// ============================================================ mantener apretado
function startHold(kind, el) {
  if (kind === 'reveal' || kind === 'peek') { el.classList.add('show'); vibrate(30); return; }
  if (kind === 'fix') {
    if (ui.holding) return;
    ui.holding = true; el.classList.add('on'); vibrate(40);
    const lbl = $('#holdLbl'); if (lbl) lbl.textContent = 'No sueltes…';
    api('hold', { on: true });
    ui.holdTimer = setInterval(() => api('hold', { on: true }), 1200);
  }
}
function stopHold() {
  for (const el of document.querySelectorAll('[data-hold].show')) el.classList.remove('show');
  if (ui.holding) {
    ui.holding = false; clearInterval(ui.holdTimer);
    const b = $('#holdBtn'); if (b) b.classList.remove('on');
    const lbl = $('#holdLbl'); if (lbl && st && st.round && st.round.sabotage) lbl.textContent = `Estoy en el ${st.round.sabotage.place}`;
    api('hold', { on: false });
  }
}
document.addEventListener('pointerdown', (e) => { const h = e.target.closest('[data-hold]'); if (h) { e.preventDefault(); startHold(h.dataset.hold, h); } });
for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, stopHold);
document.addEventListener('pointerleave', (e) => { if (e.target.closest && e.target.closest('[data-hold]')) stopHold(); }, true);
document.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-hold]')) e.preventDefault(); });
window.addEventListener('blur', stopHold);

// ============================================================ clicks
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'joinForm') return;
  e.preventDefault();
  const name = $('#nameIn').value.trim(); if (!name) return;
  audio(); keepAwake();
  try {
    const r = await fetch('/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    const d = await r.json();
    if (!r.ok) return toast(d.error || 'Error', 'err');
    token = d.token; ls.set('token', token); connect();
  } catch (err) { toast('No se pudo conectar', 'err'); }
});

document.addEventListener('click', async (e) => {
  const add = e.target.closest('[data-add]');
  if (add) { $('#' + add.dataset.add).insertAdjacentHTML('beforeend', $('#browTpl').innerHTML); updateNeedSpec(); return; }
  const del = e.target.closest('[data-del]');
  if (del) { del.closest('.brow').remove(); updateNeedSpec(); return; }
  const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
  const r = st && st.round;
  const id = b.dataset.id;
  switch (b.dataset.act) {
    case 'start': if (await api('startRound', { force: r && r.phase === 'over' })) { ui.voteSel = null; } break;
    case 'abort': modal(`<h3>¿Cortar la ronda?</h3><p class="muted">No se cuenta en el historial como victoria.</p><div class="grid2"><button data-act="x">Cancelar</button><button class="danger" data-act="abortOk">Cortar</button></div>`); break;
    case 'abortOk': closeModal(); api('abortRound'); break;
    case 'lobby': api('toLobby'); break;
    case 'claimHost': api('claimHost'); break;
    case 'cfg': ui.cfg = true; render(); updateNeedSpec(); window.scrollTo(0, 0); break;
    case 'cfgClose': ui.cfg = false; ui.lastHtml = ''; render(); break;
    case 'cfgSave': { const d = readConfig(); if (await api('saveConfig', d)) { toast('Configuración guardada', 'ok'); ui.cfg = false; ui.lastHtml = ''; render(); } break; }
    case 'cfgReset': modal(`<h3>¿Restaurar todo a los valores originales?</h3><p class="muted">Banco de tareas, lugares y tiempos.</p><div class="grid2"><button data-act="x">Cancelar</button><button class="danger" data-act="cfgResetOk">Restaurar</button></div>`); break;
    case 'cfgResetOk': closeModal(); if (await api('resetBank')) { $('#cfg') && $('#cfg').remove(); ui.lastHtml = ''; setTimeout(() => { render(); updateNeedSpec(); }, 300); } break;
    case 'clearHist': api('clearHistory'); toast('Historial borrado'); break;
    case 'pmenu': {
      const p = st.players.find((x) => x.id === id); if (!p) break;
      modal(`<h3>${esc(p.name)}</h3><div class="stack"><button data-act="mkHost" data-id="${esc(id)}">Hacerlo host</button><button class="danger" data-act="kick" data-id="${esc(id)}">Echar del juego</button><button class="ghost" data-act="x">Cancelar</button></div>`);
      break;
    }
    case 'mkHost': closeModal(); api('makeHost', { id }); break;
    case 'kick': closeModal(); api('kick', { id }); break;
    case 'x': closeModal(); break;
    case 'revealDone': markSeen('r' + r.id); render(); window.scrollTo(0, 0); break;
    case 'task': api('task', { id, done: b.dataset.done === '1' }); vibrate(25); break;
    case 'died':
      modal(`<h3>¿Te mataron?</h3><p class="muted">Vas a quedar muerto. Tirate al piso y esperá a que te encuentren.</p><div class="grid2"><button data-act="x">No</button><button class="danger" data-act="diedOk">Sí, me mataron</button></div>`); break;
    case 'diedOk': closeModal(); if (r.role !== 'impostor') api('iDied'); break;
    case 'report': {
      const others = st.players.filter((p) => p.id !== st.me.id && p.status !== 'spectator' && p.status !== 'ejected');
      modal(`<h3>¿A quién encontraste?</h3><div class="stack">${others.map((p) => `<button data-act="reportOk" data-id="${esc(p.id)}">${esc(p.name)}</button>`).join('')}<button class="ghost" data-act="x">Cancelar</button></div>`);
      break;
    }
    case 'reportOk': closeModal(); api('report', { body: id }); break;
    case 'emergency':
      modal(`<h3>Botón de emergencia</h3><p>¿Estás en la <b>Cocina</b>? Solo se puede tocar desde ahí. Te queda${r.emergencyLeft === 1 ? '' : 'n'} ${r.emergencyLeft} esta ronda.</p><div class="grid2"><button data-act="x">Cancelar</button><button class="danger" data-act="emergencyOk">Llamar reunión</button></div>`); break;
    case 'emergencyOk': closeModal(); api('emergency'); break;
    case 'kill':
      modal(`<h3>¿A quién mataste?</h3><p class="muted">Arranca tu espera de ${st.config.killCooldown} s.</p><div class="stack">${(r.victims || []).map((v) => `<button class="danger" data-act="killOk" data-id="${esc(v.id)}">${esc(v.name)}</button>`).join('')}
        <button data-act="killOk" data-id="">Ya tocó "Me mataron" / no elegir</button><button class="ghost" data-act="x">Cancelar</button></div>`); break;
    case 'killOk': closeModal(); api('kill', { victim: id || null }); break;
    case 'sabotage':
      modal(`<h3>Sabotear</h3><div class="stack">${st.config.sabotagePlaces.map((p) => `<button class="warnb" data-act="sabOk" data-id="${esc(p)}">${ICON.bolt}${esc(p)}</button>`).join('')}<button class="ghost" data-act="x">Cancelar</button></div>`); break;
    case 'sabOk': closeModal(); api('sabotage', { place: id }); break;
    case 'startDisc': api('startDiscussion'); break;
    case 'skipDisc': api('skipDiscussion'); break;
    case 'sel': ui.voteSel = id; ui.lastHtml = ''; render(); break;
    case 'vote': if (ui.voteSel && await api('vote', { target: ui.voteSel })) ui.voteSel = null; break;
    case 'songClose': ui.songClosed = r && r.id; renderSong(); break;
    case 'secret': {
      const isImp = r.role === 'impostor';
      let h = `<div class="center ${isImp ? 'r-imp' : 'r-crew'}">${roleSecret(r, false)}</div>`;
      if (isImp && r.alive) h += `<div class="grid2" style="margin-top:14px"><button class="danger" data-act="kill" data-ready="${r.killReadyAt}"><span>${ICON.knife}Maté</span><span class="cd"></span></button><button class="warnb" data-act="sabotage" data-ready="${r.sabotageReadyAt}"><span>${ICON.bolt}Sabotear</span><span class="cd"></span></button></div><p class="muted" style="font-size:13px">Tus tareas son falsas: marcarlas no suma a la barra.</p>`;
      else if (!isImp) h += '<p class="muted center">Hacé tus tareas y descubrí a los impostores.</p>';
      modal(h + '<button class="ghost" data-act="x" style="margin-top:10px">Cerrar</button>'); timers(); break;
    }
    case 'restart': modal(`<h3>¿Reiniciar la ronda?</h3><p class="muted">Se sortean de nuevo roles y tareas. Esta ronda no cuenta en el historial.</p><div class="grid2"><button data-act="x">Cancelar</button><button class="danger" data-act="restartOk">Reiniciar</button></div>`); break;
    case 'restartOk': closeModal(); ui.voteSel = null; api('startRound', { force: true }); break;
    case 'testSound': { const s = siren(2, 'meet'); vibrate(300); setTimeout(s, 2000); break; }
    case 'push': enablePush(); break;
    case 'fs': try { await document.documentElement.requestFullscreen(); } catch (err) { toast('Tu navegador no deja pantalla completa'); } break;
    case 'leave': modal(`<h3>¿Salir del juego?</h3><p class="muted">Vas a desaparecer de la lista.</p><div class="grid2"><button data-act="x">Cancelar</button><button class="danger" data-act="leaveOk">Salir</button></div>`); break;
    case 'leaveOk': closeModal(); await api('leave'); logout(); break;
  }
});
document.addEventListener('input', (e) => { if (e.target.id === 'c_impostors' || e.target.id === 'c_specificCount') updateNeedSpec(); });

// ============================================================ push (PWA)
const b64 = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...raw].map((c) => c.charCodeAt(0))); };
async function enablePush() {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return toast('Sin permiso para notificaciones', 'err');
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(st.pushKey) });
    if (await api('pushSub', { sub: sub.toJSON() })) toast('Notificaciones activadas', 'ok');
  } catch (e) { toast('No se pudieron activar (en iPhone: agregá la app a la pantalla de inicio)', 'err'); }
}
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});

connect();
render();
}
