'use strict';
// Impostor en la casa — servidor único, sin base de datos.
// Correr con:  node server.js   (opcional: PORT=3000)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'partida.json');
const PUBLIC = path.join(__dirname, 'public');

let webpush = null;
try { webpush = require('web-push'); } catch (e) { /* push opcional */ }

// ---------------------------------------------------------------- defaults
const ANY_ROOM = 'Cualquier cuarto';
const ANY_PLACE = 'Cualquier lugar';

const DEFAULT_PLACES = [
  'Cuarto Jota/Stefa', 'Cuarto Ducu/Titi/Bicho', 'Cuarto Mate/Juani', 'Cuarto Vito/Tute',
  'Cocina', 'Living', 'Cochera', 'Quincho', 'Pileta', 'Altillo', 'Jardín', 'Ping Pong', 'Entrada',
];

const DEFAULT_BANK = {
  common: [
    { text: 'Llevá un vaso a la cocina', place: 'Cocina' },
    { text: 'Doblá una prenda tuya', place: 'Tu cuarto' },
    { text: 'Ordená los juegos de mesa', place: 'Altillo' },
    { text: 'Acomodá las sillas', place: 'Living' },
  ],
  specific: [
    { text: 'Lavá 5 platos', place: 'Cocina' },
    { text: 'Lavá los vasos', place: 'Cocina' },
    { text: 'Lavá las ollas y sartenes', place: 'Cocina' },
    { text: 'Lavá los cubiertos', place: 'Cocina' },
    { text: 'Lavá las tazas', place: 'Cocina' },
    { text: 'Lavá las tablas y los cuchillos', place: 'Cocina' },
    { text: 'Lavá los tápers y recipientes', place: 'Cocina' },
    { text: 'Pasá un trapo a la mesada', place: 'Cocina' },
    { text: 'Barré la cocina', place: 'Cocina' },
    { text: 'Sacá la basura (una sola vez)', place: 'Cocina' },
    { text: 'Secá y guardá los platos', place: 'Cocina' },
    { text: 'Acomodá los almohadones', place: 'Living' },
    { text: 'Barré el living', place: 'Living' },
    { text: 'Limpiá un poco la parrilla (no hace falta toda)', place: 'Quincho' },
    { text: 'Pasá un trapo a la mesa del quincho', place: 'Quincho' },
    { text: 'Acomodá las reposeras', place: 'Pileta' },
    { text: 'Regá las plantas', place: 'Jardín' },
    { text: 'Meté tres bochas de pool', place: 'Altillo' },
    { text: 'Hacé la cama de un cuarto vacío', place: ANY_ROOM },
    { text: 'Embocá 1 vaso en el beer pong', place: 'Ping Pong' },
    { text: 'Ordená 7 cartas de un mismo palo y dejalas arriba de la mesa de truco', place: 'Altillo' },
    { text: 'Tirá un dardo', place: 'Altillo' },
    { text: 'Tocá el cartel de Costita', place: 'Entrada' },
  ],
};

const DEFAULT_CONFIG = {
  impostors: 2,
  commonCount: 3,
  specificCount: 2,
  killCooldown: 45,       // seg entre muertes (por impostor)
  discussionSec: 180,     // discusión
  votingSec: 60,          // votación
  resultSec: 10,          // cuánto se muestra el resultado
  sabotageSec: 60,        // tiempo para desactivar
  sabotageCooldown: 75,   // espera entre sabotajes
  fixSec: 10,             // segundos que hay que mantener
  fixPlayers: 2,          // jugadores necesarios
  revealRoleOnEject: false,
  ghostsDoTasks: true,    // los muertos (ya descubiertos) siguen haciendo tareas
  emergencyPerPlayer: 1,
  sabotagePlaces: ['Quincho', 'Altillo', 'Cocina'],
};

// ---------------------------------------------------------------- state
let S = {
  config: { ...DEFAULT_CONFIG },
  places: [...DEFAULT_PLACES],
  bank: JSON.parse(JSON.stringify(DEFAULT_BANK)),
  players: [],      // {id, token, name, host, joinedAt}
  round: null,
  roundNo: 0,
  history: [],
  vapid: null,
  subs: {},         // playerId -> push subscription
  lastEvent: null,  // {id, text, kind, at}
};

function load() {
  try {
    const d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    S = { ...S, ...d, config: { ...DEFAULT_CONFIG, ...(d.config || {}) } };
    if (S.round && S.round.sabotage) S.round.sabotage.holds = {};
    console.log('Partida recuperada de', DATA_FILE);
  } catch (e) { /* primera vez */ }
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFile(DATA_FILE, JSON.stringify(S), () => {});
  }, 400);
}
load();

if (webpush) {
  if (!S.vapid) { S.vapid = webpush.generateVAPIDKeys(); save(); }
  webpush.setVapidDetails('mailto:among-us-casa@example.com', S.vapid.publicKey, S.vapid.privateKey);
}

// ---------------------------------------------------------------- helpers
const now = () => Date.now();
const uid = (n = 8) => crypto.randomBytes(n).toString('hex');
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (a) => a[crypto.randomInt(a.length)];
const P = (id) => S.players.find((p) => p.id === id);
const nameOf = (id) => (P(id) ? P(id).name : '¿?');
const clampNum = (v, lo, hi, def) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : def; };

function event(text, kind = 'info') {
  S.lastEvent = { id: uid(4), text, kind, at: now() };
}

// ---------------------------------------------------------------- tasks
function bedrooms() {
  const b = S.places.filter((p) => /^cuarto/i.test(p));
  return b.length ? b : S.places;
}

function resolvePlace(raw, load, avoid) {
  let options = null;
  if (raw === ANY_ROOM) options = bedrooms();
  else if (raw === ANY_PLACE) options = S.places;
  if (!options) return raw;
  // elegir el lugar menos cargado (y que el jugador no tenga ya), para esparcir gente
  const score = (pl) => (load[pl] || 0) * 10 + (avoid.has(pl) ? 5 : 0) + Math.random();
  return [...options].sort((a, b) => score(a) - score(b))[0];
}

function makeTask(tpl, load, avoid, kind, fake) {
  const place = resolvePlace(tpl.place, load, avoid);
  load[place] = (load[place] || 0) + 1;
  avoid.add(place);
  return { id: uid(4), text: tpl.text.replace(/\{lugar\}/g, place), place, kind, done: false, fake: !!fake };
}

function dealTasks(crewIds, impIds) {
  const c = S.config;
  const load = {};
  const tasks = {};
  const specifics = shuffle(S.bank.specific);
  const used = new Set();

  // Específicas: únicas por ronda. Se intenta que cada jugador no tenga dos en el mismo lugar.
  const crew = shuffle(crewIds);
  for (const pid of crew) { tasks[pid] = []; }
  for (let k = 0; k < c.specificCount; k++) {
    for (const pid of crew) {
      const mine = new Set(tasks[pid].map((t) => t.place));
      let idx = specifics.findIndex((t, i) => !used.has(i) && !mine.has(t.place));
      if (idx < 0) idx = specifics.findIndex((t, i) => !used.has(i));
      if (idx < 0) break; // no alcanzan: se completa con comunes
      used.add(idx);
      const avoid = new Set(tasks[pid].map((t) => t.place));
      tasks[pid].push(makeTask(specifics[idx], load, avoid, 'específica'));
    }
  }
  // Comunes: se pueden repetir entre jugadores; no se repiten dentro del mismo jugador si hay suficientes.
  const total = c.commonCount + c.specificCount;
  // Se elige siempre la común cuyo lugar esté menos cargado, así no van todos al mismo lado.
  const placeLoad = (tpl) => {
    if (tpl.place === ANY_ROOM) return Math.min(...bedrooms().map((p) => load[p] || 0));
    if (tpl.place === ANY_PLACE) return Math.min(...S.places.map((p) => load[p] || 0));
    return load[tpl.place] || 0;
  };
  for (const pid of crew) {
    const avoid = new Set(tasks[pid].map((t) => t.place));
    let pool = [...S.bank.common];
    while (tasks[pid].length < total && S.bank.common.length) {
      if (!pool.length) pool = [...S.bank.common];
      pool.sort((a, b) => (placeLoad(a) + Math.random() * 1.5) - (placeLoad(b) + Math.random() * 1.5));
      tasks[pid].push(makeTask(pool.shift(), load, avoid, 'común'));
    }
  }
  // Impostores: tareas falsas con el mismo formato. Prioriza específicas sobrantes.
  const leftovers = shuffle(specifics.filter((_, i) => !used.has(i)));
  for (const pid of impIds) {
    tasks[pid] = [];
    const avoid = new Set();
    for (let k = 0; k < c.specificCount; k++) {
      const tpl = leftovers.pop() || pick(S.bank.specific.length ? S.bank.specific : S.bank.common);
      if (tpl) tasks[pid].push(makeTask(tpl, load, avoid, 'específica', true));
    }
    let pool = shuffle(S.bank.common);
    while (tasks[pid].length < total && S.bank.common.length) {
      if (!pool.length) pool = shuffle(S.bank.common);
      tasks[pid].push(makeTask(pool.pop(), load, avoid, 'común', true));
    }
  }
  // Mezclar el orden para que las específicas no queden siempre arriba
  for (const pid in tasks) tasks[pid] = shuffle(tasks[pid]);
  return tasks;
}

// ---------------------------------------------------------------- round
function startRound() {
  const ids = S.players.map((p) => p.id);
  const nImp = Math.min(S.config.impostors, Math.max(1, ids.length - 1));
  if (ids.length < 2) throw new Error('Hacen falta al menos 2 jugadores');
  const prev = S.round ? S.round.ids.filter((id) => S.round.roles[id] === 'impostor').sort().join() : '';
  let order = shuffle(ids);
  for (let k = 0; k < 30 && ids.length > nImp + 1 && order.slice(0, nImp).sort().join() === prev; k++) order = shuffle(ids);
  const impIds = order.slice(0, nImp);
  const crewIds = order.slice(nImp);
  const roles = {}; const alive = {};
  for (const id of impIds) roles[id] = 'impostor';
  for (const id of crewIds) roles[id] = 'crew';
  for (const id of ids) alive[id] = true;
  const t = now();
  const killReadyAt = {};
  for (const id of impIds) killReadyAt[id] = t; // al arrancar se puede matar enseguida
  S.roundNo += 1;
  S.round = {
    id: uid(6), n: S.roundNo, startedAt: t, phase: 'playing',
    ids, roles, alive, revealed: {}, ejected: {},
    tasks: dealTasks(crewIds, impIds),
    killReadyAt, emergencyUsed: {},
    sabotage: null, sabotageReadyAt: t, // y sabotear enseguida
    meeting: null, meetings: 0, winner: null,
  };
  S.lastEvent = null;
}

function progress(r) {
  let done = 0, total = 0;
  for (const id of r.ids) {
    if (r.roles[id] !== 'crew') continue;
    for (const t of r.tasks[id] || []) { total++; if (t.done) done++; }
  }
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
}

function counts(r) {
  let crew = 0, imp = 0;
  for (const id of r.ids) {
    if (!r.alive[id]) continue;
    if (r.roles[id] === 'impostor') imp++; else crew++;
  }
  return { crew, imp };
}

function endRound(team, reason) {
  const r = S.round;
  if (!r || r.phase === 'over') return;
  r.phase = 'over';
  r.sabotage = null;
  r.winner = { team, reason, at: now() };
  S.history.unshift({
    n: r.n, team, reason, at: now(),
    impostors: r.ids.filter((id) => r.roles[id] === 'impostor').map(nameOf),
  });
  S.history = S.history.slice(0, 50);
  const txt = team === 'crew' ? '¡Ganaron los tripulantes!' : '¡Ganaron los impostores!';
  push(r.ids, { title: txt, body: reason, tag: 'fin' });
}

function checkWin() {
  const r = S.round;
  if (!r || r.phase === 'over') return;
  const c = counts(r);
  if (c.imp === 0) return endRound('crew', 'Expulsaron a todos los impostores');
  if (c.imp >= c.crew) return endRound('impostor', 'Los impostores igualaron a los tripulantes vivos');
  const pr = progress(r);
  if (pr.total > 0 && pr.done >= pr.total) return endRound('crew', 'Completaron el 100% de las tareas');
}

function kill(victim) {
  const r = S.round;
  r.alive[victim] = false;
}

function startMeeting(type, by, body) {
  const r = S.round;
  const t = now();
  r.sabotage = null; // una reunión desactiva el sabotaje
  r.sabotageReadyAt = Math.max(r.sabotageReadyAt, t + 30000);
  // todos los muertos quedan a la vista en la reunión
  for (const id of r.ids) if (!r.alive[id]) r.revealed[id] = true;
  r.meetings += 1;
  r.meeting = {
    id: uid(6), type, by, body: body || null,
    phase: 'gathering', startedAt: t, endsAt: null,
    votes: {}, result: null,
  };
  const who = nameOf(by);
  const txt = type === 'report' ? `${who} encontró el cuerpo de ${nameOf(body)}` : `${who} tocó el botón de emergencia`;
  push(r.ids, { title: '🚨 REUNIÓN DE EMERGENCIA – Todos a la cocina', body: txt, tag: 'reunion', urgent: true });
}

function startVoting() {
  const m = S.round.meeting;
  m.phase = 'voting';
  m.endsAt = now() + S.config.votingSec * 1000;
}

function tallyVotes() {
  const r = S.round; const m = r.meeting;
  const tally = { skip: 0 };
  for (const id of r.ids) {
    if (!r.alive[id]) continue;
    const v = m.votes[id] || 'skip';
    tally[v] = (tally[v] || 0) + 1;
  }
  let best = null, bestN = -1, tie = false;
  for (const [k, n] of Object.entries(tally)) {
    if (n > bestN) { best = k; bestN = n; tie = false; } else if (n === bestN) tie = true;
  }
  let ejected = null;
  if (!tie && best !== 'skip' && r.alive[best]) ejected = best;
  if (ejected) { r.alive[ejected] = false; r.ejected[ejected] = true; r.revealed[ejected] = true; }
  m.result = {
    ejected, tie, tally,
    wasImpostor: ejected ? r.roles[ejected] === 'impostor' : null,
  };
  m.phase = 'result';
  m.endsAt = now() + S.config.resultSec * 1000;
}

function closeMeeting() {
  const r = S.round; const t = now();
  r.meeting = null;
  for (const id of r.ids) if (r.roles[id] === 'impostor') r.killReadyAt[id] = t + S.config.killCooldown * 1000;
  checkWin();
}

// ---------------------------------------------------------------- tick
const HOLD_STALE = 3500;
function tick() {
  const r = S.round;
  if (!r || r.phase === 'over') return;
  const t = now();
  let changed = false;

  if (r.meeting) {
    const m = r.meeting;
    if (m.phase === 'discussion' && t >= m.endsAt) { startVoting(); changed = true; }
    else if (m.phase === 'voting' && t >= m.endsAt) { tallyVotes(); changed = true; }
    else if (m.phase === 'result' && t >= m.endsAt) { closeMeeting(); changed = true; }
  }

  const s = r.sabotage;
  if (s) {
    for (const [pid, h] of Object.entries(s.holds)) {
      if (t - h.seen > HOLD_STALE || !r.alive[pid]) { delete s.holds[pid]; changed = true; }
    }
    const starts = Object.values(s.holds).map((h) => h.since).sort((a, b) => a - b);
    const need = S.config.fixPlayers;
    if (starts.length >= need && t - starts[need - 1] >= S.config.fixSec * 1000) {
      r.sabotage = null;
      r.sabotageReadyAt = t + S.config.sabotageCooldown * 1000;
      event(`Sabotaje en el ${s.place} desactivado`, 'ok');
      changed = true;
    } else if (t >= s.endsAt) {
      endRound('impostor', `No desactivaron el sabotaje en el ${s.place} a tiempo`);
      changed = true;
    }
  }
  if (changed) { save(); broadcast(); }
}
setInterval(tick, 250);

// ---------------------------------------------------------------- views
function view(me) {
  const r = S.round;
  const t = now();
  const inRound = !!(r && r.ids.includes(me.id));
  const myRole = inRound ? r.roles[me.id] : null;
  const isImp = myRole === 'impostor';
  const over = r && r.phase === 'over';

  const players = S.players.map((p) => {
    let status = 'alive';
    if (r && r.ids.includes(p.id)) {
      const dead = !r.alive[p.id];
      const visible = over || isImp || p.id === me.id || r.revealed[p.id];
      if (dead && visible) status = r.ejected[p.id] ? 'ejected' : 'dead';
    } else if (r) status = 'spectator';
    return { id: p.id, name: p.name, host: !!p.host, online: online(p.id), status };
  });

  const v = {
    now: t,
    me: { id: me.id, name: me.name, host: !!me.host },
    players,
    history: S.history,
    lastEvent: S.lastEvent,
    pushKey: S.vapid ? S.vapid.publicKey : null,
    hasPush: !!S.subs[me.id],
    config: S.config,
    roundNo: S.roundNo,
    round: null,
  };
  if (me.host) { v.bank = S.bank; v.places = S.places; }
  else v.places = S.places;

  if (r) {
    const m = r.meeting;
    const rv = {
      id: r.id, n: r.n, phase: r.phase, startedAt: r.startedAt,
      inRound, progress: progress(r),
      role: myRole,
      alive: inRound ? !!r.alive[me.id] : false,
      revealed: inRound ? !!r.revealed[me.id] : false,
      ejected: inRound ? !!r.ejected[me.id] : false,
      tasks: inRound ? r.tasks[me.id] : [],
      emergencyLeft: inRound ? S.config.emergencyPerPlayer - (r.emergencyUsed[me.id] || 0) : 0,
      sabotage: r.sabotage ? {
        id: r.sabotage.id, place: r.sabotage.place, endsAt: r.sabotage.endsAt,
        holders: Object.keys(r.sabotage.holds).map(nameOf),
        iHold: !!r.sabotage.holds[me.id],
        fixSince: (() => {
          const st = Object.values(r.sabotage.holds).map((h) => h.since).sort((a, b) => a - b);
          return st.length >= S.config.fixPlayers ? st[S.config.fixPlayers - 1] : null;
        })(),
      } : null,
      meeting: m ? {
        id: m.id, type: m.type, by: nameOf(m.by), body: m.body ? nameOf(m.body) : null,
        phase: m.phase, endsAt: m.endsAt,
        myVote: m.votes[me.id] || null,
        voted: Object.keys(m.votes),
        result: m.result ? {
          ejected: m.result.ejected ? nameOf(m.result.ejected) : null,
          tie: m.result.tie,
          wasImpostor: S.config.revealRoleOnEject ? m.result.wasImpostor : null,
          tally: Object.fromEntries(Object.entries(m.result.tally).map(([k, n]) => [k === 'skip' ? 'skip' : nameOf(k), n])),
          impostorsLeft: S.config.revealRoleOnEject ? counts(r).imp : null,
        } : null,
      } : null,
      winner: r.winner,
    };
    if (isImp) {
      rv.partners = r.ids.filter((id) => id !== me.id && r.roles[id] === 'impostor').map(nameOf);
      rv.killReadyAt = r.killReadyAt[me.id];
      rv.sabotageReadyAt = r.sabotageReadyAt;
      rv.victims = r.ids.filter((id) => r.alive[id] && r.roles[id] === 'crew').map((id) => ({ id, name: nameOf(id) }));
    }
    if (over) {
      rv.roles = r.ids.map((id) => ({
        name: nameOf(id), role: r.roles[id], alive: !!r.alive[id], ejected: !!r.ejected[id],
        done: (r.tasks[id] || []).filter((x) => x.done).length, total: (r.tasks[id] || []).length,
      }));
    }
    v.round = rv;
  }
  return v;
}

// ---------------------------------------------------------------- SSE
const streams = new Map(); // playerId -> Set(res)
function online(pid) { const s = streams.get(pid); return !!(s && s.size); }
function send(res, data) { try { res.write(`data: ${JSON.stringify(data)}\n\n`); } catch (e) { /* ignore */ } }
let bTimer = null;
function broadcast() {
  if (bTimer) return;
  bTimer = setTimeout(() => {
    bTimer = null;
    for (const [pid, set] of streams) {
      const p = P(pid);
      if (!p) { for (const res of set) { send(res, { kicked: true }); res.end(); } streams.delete(pid); continue; }
      const v = view(p);
      for (const res of set) send(res, v);
    }
  }, 30);
}
setInterval(() => { for (const set of streams.values()) for (const res of set) { try { res.write(': ping\n\n'); } catch (e) {} } }, 15000);

// ---------------------------------------------------------------- push
function push(ids, payload) {
  if (!webpush) return;
  for (const id of ids) {
    const sub = S.subs[id];
    if (!sub) continue;
    webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 120, urgency: 'high' })
      .catch((err) => { if (err && (err.statusCode === 404 || err.statusCode === 410)) { delete S.subs[id]; save(); } });
  }
}

// ---------------------------------------------------------------- actions
function fail(msg) { const e = new Error(msg); e.user = true; throw e; }

function act(me, a) {
  const r = S.round;
  const c = S.config;
  const t = now();
  const needHost = () => { if (!me.host) fail('Solo el host puede hacer eso'); };
  const needPlaying = () => {
    if (!r || !r.ids.includes(me.id)) fail('No estás en esta ronda');
    if (r.phase === 'over') fail('La ronda terminó');
    if (r.meeting) fail('Hay una reunión en curso');
  };

  switch (a.type) {
    // ---- host
    case 'startRound':
      needHost();
      if (r && r.phase !== 'over' && !a.force) fail('Hay una ronda en curso');
      startRound();
      break;
    case 'abortRound':
      needHost();
      if (r && r.phase !== 'over') { r.phase = 'over'; r.sabotage = null; r.meeting = null; r.winner = { team: 'none', reason: 'El host cortó la ronda', at: t }; }
      break;
    case 'toLobby':
      needHost();
      if (r && r.phase !== 'over') fail('Primero terminá la ronda');
      S.round = null;
      break;
    case 'kick': {
      needHost();
      if (a.id === me.id) fail('No te podés echar a vos');
      S.players = S.players.filter((p) => p.id !== a.id);
      delete S.subs[a.id];
      if (r && r.ids.includes(a.id) && r.phase !== 'over') { r.alive[a.id] = false; r.revealed[a.id] = true; checkWin(); }
      break;
    }
    case 'makeHost': {
      needHost();
      const p = P(a.id); if (!p) fail('No existe');
      for (const x of S.players) x.host = false;
      p.host = true;
      break;
    }
    case 'claimHost': {
      const h = S.players.find((x) => x.host);
      if (h && online(h.id)) fail('El host está conectado');
      for (const x of S.players) x.host = false;
      me.host = true;
      break;
    }
    case 'saveConfig': {
      needHost();
      const n = a.config || {};
      const cfg = { ...c };
      cfg.impostors = clampNum(n.impostors, 1, 4, c.impostors);
      cfg.commonCount = clampNum(n.commonCount, 0, 10, c.commonCount);
      cfg.specificCount = clampNum(n.specificCount, 0, 10, c.specificCount);
      for (const k of ['killCooldown', 'discussionSec', 'votingSec', 'resultSec', 'sabotageSec', 'sabotageCooldown', 'fixSec']) cfg[k] = clampNum(n[k], 0, 3600, c[k]);
      cfg.fixPlayers = clampNum(n.fixPlayers, 1, 9, c.fixPlayers);
      cfg.emergencyPerPlayer = clampNum(n.emergencyPerPlayer, 0, 9, c.emergencyPerPlayer);
      cfg.revealRoleOnEject = !!n.revealRoleOnEject;
      cfg.ghostsDoTasks = !!n.ghostsDoTasks;
      if (Array.isArray(a.places)) {
        const pl = [...new Set(a.places.map((x) => String(x).trim().slice(0, 40)).filter(Boolean))];
        if (pl.length) S.places = pl;
      }
      if (Array.isArray(n.sabotagePlaces)) cfg.sabotagePlaces = n.sabotagePlaces.map(String).filter((x) => S.places.includes(x));
      if (!cfg.sabotagePlaces.length) cfg.sabotagePlaces = [S.places[0]];
      const clean = (list) => (Array.isArray(list) ? list : [])
        .map((x) => ({ text: String(x.text || '').trim().slice(0, 120), place: String(x.place || '').trim().slice(0, 40) || ANY_PLACE }))
        .filter((x) => x.text);
      if (a.bank) S.bank = { common: clean(a.bank.common), specific: clean(a.bank.specific) };
      S.config = cfg;
      break;
    }
    case 'resetBank':
      needHost();
      S.bank = JSON.parse(JSON.stringify(DEFAULT_BANK));
      S.places = [...DEFAULT_PLACES];
      S.config = { ...DEFAULT_CONFIG };
      break;
    case 'clearHistory':
      needHost();
      S.history = [];
      break;

    // ---- juego
    case 'task': {
      needPlaying();
      const list = r.tasks[me.id] || [];
      const task = list.find((x) => x.id === a.id);
      if (!task) fail('Tarea inexistente');
      if (!r.alive[me.id] && !(c.ghostsDoTasks && r.revealed[me.id])) fail('Estás muerto: quedate en el piso hasta que te encuentren');
      task.done = a.done !== false;
      if (!task.fake) checkWin();
      break;
    }
    case 'kill': {
      needPlaying();
      if (r.roles[me.id] !== 'impostor') fail('No sos impostor');
      if (!r.alive[me.id]) fail('Estás muerto');
      if (t < r.killReadyAt[me.id]) fail('Todavía no podés matar');
      if (a.victim) {
        if (!r.ids.includes(a.victim)) fail('Jugador inválido');
        if (r.roles[a.victim] === 'impostor') fail('No podés matar a otro impostor');
        if (r.alive[a.victim]) kill(a.victim); // si ya tocó "Me mataron", solo arranca el cooldown
      }
      r.killReadyAt[me.id] = t + c.killCooldown * 1000;
      checkWin();
      break;
    }
    case 'iDied': {
      needPlaying();
      if (!r.alive[me.id]) fail('Ya figurás muerto');
      if (r.roles[me.id] === 'impostor') fail('Los impostores no mueren así');
      kill(me.id);
      checkWin();
      break;
    }
    case 'report': {
      needPlaying();
      if (!r.alive[me.id]) fail('Los muertos no pueden reportar');
      const b = a.body;
      if (!r.ids.includes(b) || b === me.id) fail('Elegí a quién encontraste');
      if (r.alive[b]) fail(`${nameOf(b)} no figura como muerto. Si lo mataron, que toque "Me mataron".`);
      if (r.revealed[b]) fail('Ese cuerpo ya fue reportado');
      startMeeting('report', me.id, b);
      break;
    }
    case 'emergency': {
      needPlaying();
      if (!r.alive[me.id]) fail('Los muertos no pueden llamar reuniones');
      if (r.sabotage) fail('No se puede durante un sabotaje');
      if ((r.emergencyUsed[me.id] || 0) >= c.emergencyPerPlayer) fail('Ya usaste tu botón de emergencia esta ronda');
      r.emergencyUsed[me.id] = (r.emergencyUsed[me.id] || 0) + 1;
      startMeeting('emergency', me.id);
      break;
    }
    case 'sabotage': {
      needPlaying();
      if (r.roles[me.id] !== 'impostor') fail('No sos impostor');
      if (r.sabotage) fail('Ya hay un sabotaje activo');
      if (t < r.sabotageReadyAt) fail('Todavía no se puede sabotear');
      if (!c.sabotagePlaces.includes(a.place)) fail('Lugar inválido');
      r.sabotage = { id: uid(6), place: a.place, by: me.id, startedAt: t, endsAt: t + c.sabotageSec * 1000, holds: {} };
      push(r.ids.filter((id) => r.alive[id]), {
        title: `⚠️ SABOTAJE en el ${a.place}`, body: `Tienen ${c.sabotageSec} segundos para desactivarlo`, tag: 'sabotaje', urgent: true,
      });
      break;
    }
    case 'hold': {
      if (!r || !r.sabotage || r.phase === 'over' || !r.ids.includes(me.id)) return; // silencioso
      if (!r.alive[me.id]) fail('Los muertos no pueden desactivar');
      const h = r.sabotage.holds;
      if (a.on) { if (h[me.id]) h[me.id].seen = t; else h[me.id] = { since: t, seen: t }; }
      else delete h[me.id];
      tick();
      break;
    }
    case 'vote': {
      if (!r || !r.meeting || r.meeting.phase !== 'voting') fail('No es momento de votar');
      if (!r.ids.includes(me.id) || !r.alive[me.id]) fail('Solo votan los vivos');
      if (r.meeting.votes[me.id]) fail('Ya votaste');
      if (a.target !== 'skip' && !(r.ids.includes(a.target) && r.alive[a.target])) fail('Voto inválido');
      r.meeting.votes[me.id] = a.target;
      const aliveIds = r.ids.filter((id) => r.alive[id]);
      if (aliveIds.every((id) => r.meeting.votes[id])) tallyVotes();
      break;
    }
    case 'startDiscussion': {
      needHost();
      if (r && r.meeting && r.meeting.phase === 'gathering') { r.meeting.phase = 'discussion'; r.meeting.endsAt = now() + S.config.discussionSec * 1000; }
      break;
    }
    case 'skipDiscussion': {
      needHost();
      if (r && r.meeting && r.meeting.phase === 'discussion') startVoting();
      break;
    }
    case 'pushSub': {
      if (a.sub && a.sub.endpoint) S.subs[me.id] = a.sub; else delete S.subs[me.id];
      break;
    }
    case 'leave': {
      S.players = S.players.filter((p) => p.id !== me.id);
      if (me.host && S.players[0]) S.players[0].host = true;
      if (r && r.ids.includes(me.id) && r.phase !== 'over') { r.alive[me.id] = false; r.revealed[me.id] = true; checkWin(); }
      break;
    }
    case 'noop': break;
    default: fail('Acción desconocida');
  }
}

function join(name) {
  name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
  if (!name) fail('Poné tu nombre');
  const existing = S.players.find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    if (online(existing.id)) fail('Ya hay alguien conectado con ese nombre');
    return existing; // recupera su sesión (cambió de navegador, borró datos, etc.)
  }
  const p = { id: uid(5), token: uid(16), name, host: !S.players.some((x) => x.host), joinedAt: now() };
  S.players.push(p);
  return p;
}

// ---------------------------------------------------------------- http
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.mp4': 'video/mp4', '.ico': 'image/x-icon',
};

function readBody(req) {
  return new Promise((res, rej) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > 2e5) { rej(new Error('too big')); req.destroy(); } });
    req.on('end', () => { try { res(d ? JSON.parse(d) : {}); } catch (e) { rej(e); } });
  });
}
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
const byToken = (tok) => S.players.find((p) => p.token === tok);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/stream') {
      const me = byToken(url.searchParams.get('token'));
      if (!me) { res.writeHead(401); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 1500\n\n');
      if (!streams.has(me.id)) streams.set(me.id, new Set());
      streams.get(me.id).add(res);
      send(res, view(me));
      broadcast();
      req.on('close', () => { const s = streams.get(me.id); if (s) { s.delete(res); if (!s.size) streams.delete(me.id); } broadcast(); });
      return;
    }
    if (url.pathname === '/api/join' && req.method === 'POST') {
      const b = await readBody(req);
      const p = join(b.name);
      save(); broadcast();
      return json(res, 200, { token: p.token, id: p.id });
    }
    if (url.pathname === '/api/action' && req.method === 'POST') {
      const b = await readBody(req);
      const me = byToken(b.token);
      if (!me) return json(res, 401, { error: 'Sesión vencida, volvé a entrar' });
      act(me, b);
      save(); broadcast();
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/info') {
      return json(res, 200, { places: S.places, sabotagePlaces: S.config.sabotagePlaces, fixSec: S.config.fixSec, fixPlayers: S.config.fixPlayers, emergencyPerPlayer: S.config.emergencyPerPlayer, lan: lanUrls() });
    }
    // estáticos
    let file = decodeURIComponent(url.pathname);
    if (file === '/') file = '/index.html';
    const full = path.normalize(path.join(PUBLIC, file));
    if (!full.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
    fs.readFile(full, (err, data) => {
      if (err) { res.writeHead(404); return res.end('No encontrado'); }
      const ext = path.extname(full);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.mp4' || ext === '.png' ? 'max-age=86400' : 'no-cache' });
      res.end(data);
    });
  } catch (e) {
    if (e.user) return json(res, 400, { error: e.message });
    console.error(e);
    return json(res, 500, { error: 'Error del servidor' });
  }
});

function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(`http://${i.address}:${PORT}`);
  }
  return out;
}

server.listen(PORT, () => {
  console.log('\n  Impostor en la casa — servidor listo');
  console.log(`  En esta compu:  http://localhost:${PORT}`);
  for (const u of lanUrls()) console.log(`  En los celus (mismo WiFi):  ${u}`);
  console.log(webpush ? '  Notificaciones push: activadas (requieren HTTPS)' : '  Notificaciones push: desactivadas (opcional: npm install)');
  console.log('');
});
