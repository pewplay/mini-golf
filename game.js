/* ================================================================
   MINI GOLF — PewPlay original
   Nine hand-built holes (par 25) with sand, water, a spinning
   windmill, a slope and bumpers. Drag back and release to putt,
   slingshot style; at most eight strokes per hole.

   Modes: Solo round against par (best round saved, as in the
   original), vs Computer (Casual / Club / Pro), 2 players on one
   device and Online. In a duel the two balls share the hole and
   the players alternate putts, the first to play swapping every
   hole; lowest total over nine holes wins.

   Turn-based multiplayer: no pewplay-net.js / latency rule 4a and
   no lag-test, because nothing is shared in real time. A putt is
   an intent { a, p, m } (angle, power, windmill phase at the
   moment of the putt) and the physics runs on a fixed step
   (120/s), so the host re-simulates the guest's putt exactly and
   broadcasts the authoritative state; the rival watches a replay
   of the same putt. Every relay payload carries k: tipo.
   Graphics and sounds are all drawn/synthesised in code.
   Zero-bar HUD in the DOM: mode top-left, big totals top-centre, red
   fullscreen top-right (also in the menu), mini ping bottom-left
   online only (ping/pong over the same channel; older clients ignore
   it), cream scorecard strip along the bottom of the canvas.
   ================================================================ */
(function () {
  'use strict';
  var GAME_ID = 'mini-golf';
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var startEl = document.getElementById('start');
  var overlayEl = document.getElementById('overlay');
  var modeEl = document.getElementById('hud-mode');
  var scoreEl = document.getElementById('scoreboard');
  var pingEl = document.getElementById('ping'), pingMs = document.getElementById('ping-ms');
  var btnFs = document.getElementById('btn-fullscreen');
  function $(id) { return document.getElementById(id); }
  var recordEl = document.getElementById('record');
  var srEl = document.getElementById('sr-status');
  var continueBtn = document.getElementById('btn-continue');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* course measures and holes exactly as in the original PewPlay game */
  var FW = 800, FH = 500, BR = 9, HR = 14, MAXS = 8;
  var STEP = 1 / 120, MAX_STEPS = 120 * 25;
  function R(x, y, w, h) { return { x: x, y: y, w: w, h: h }; }
  var HOLES = [
    { par: 2, start: [120, 250], hole: [680, 250], walls: [R(380, 160, 40, 180)] },
    { par: 3, start: [680, 420], hole: [140, 100], walls: [R(280, 0, 520, 330)] },
    { par: 3, start: [100, 410], hole: [700, 100], walls: [R(240, 0, 30, 140), R(530, 360, 30, 140)], sand: [R(300, 160, 220, 190)] },
    { par: 2, start: [100, 250], hole: [700, 250], water: [R(330, 0, 140, 205), R(330, 295, 140, 205)] },
    { par: 3, start: [100, 250], hole: [700, 250], walls: [R(390, 0, 20, 160), R(390, 340, 20, 160)], mill: { x: 400, y: 250, len: 92, w: 1.4 } },
    { par: 4, start: [80, 430], hole: [720, 430], walls: [R(200, 0, 36, 360), R(400, 140, 36, 360), R(600, 0, 36, 360)] },
    { par: 3, start: [100, 90], hole: [700, 90], slope: { r: R(250, 0, 300, 500), ax: 0, ay: 260 }, walls: [R(250, 470, 300, 30)] },
    { par: 2, start: [100, 250], hole: [700, 250], bumpers: [[300, 170, 28], [300, 330, 28], [420, 250, 32], [540, 150, 26], [540, 350, 26], [620, 250, 20]] },
    { par: 3, start: [100, 400], hole: [655, 250], water: [R(550, 90, 210, 35), R(550, 375, 210, 35), R(725, 90, 35, 320), R(550, 90, 35, 125), R(550, 285, 35, 125)], walls: [R(300, 0, 30, 300)] }
  ];
  var PAR = HOLES.reduce(function (a, h) { return a + h.par; }, 0);
  /* CPU route waypoints per hole (last point is the hole) */
  var ROUTES = [
    [[400, 85], [680, 250]],
    [[200, 430], [140, 100]],
    [[400, 110], [700, 100]],
    [[700, 250]],
    [[700, 250]],
    [[318, 430], [318, 80], [518, 80], [518, 430], [720, 430]],
    [[700, 90]],
    [[700, 250]],
    [[315, 400], [465, 250], [655, 250]]
  ];
  var LEVELS = [
    { label: 'Casual', aSig: 0.20, pSig: 0.26 },
    { label: 'Club', aSig: 0.11, pSig: 0.15 },
    { label: 'Pro', aSig: 0.055, pSig: 0.08 }
  ];
  var BALLCOL = [
    { col: '#ff6b5d', mark: '●', name: 'Coral' },
    { col: '#19b3a6', mark: '■', name: 'Teal' }
  ];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
  function announce(t) { srEl.textContent = t; }
  function gauss() { return (Math.random() + Math.random() + Math.random() - 1.5) * 0.8165; }

  /* old keys kept: mini-golf:best / muted (added: level, played, wins, save) */
  function store(k, v) {
    try {
      if (v === undefined) {
        var s = localStorage.getItem(GAME_ID + ':' + k);
        return s === null ? null : JSON.parse(s);
      }
      if (v === null) localStorage.removeItem(GAME_ID + ':' + k);
      else localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { /* storage full or blocked */ }
    return null;
  }

  /* ---------- sound, synthesised ---------- */
  var audio = null, muted = store('muted') === true;
  function ac() {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    return audio;
  }
  function beep(freq, dur, type, vol, slideTo, delay) {
    if (muted) return;
    try {
      var a = ac(), o = a.createOscillator(), g = a.createGain(), t = a.currentTime + (delay || 0);
      o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* no audio */ }
  }
  function noiseS(dur, vol, freq) {
    if (muted) return;
    try {
      var a = ac(), n = Math.max(1, (a.sampleRate * dur) | 0);
      var buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
      var src = a.createBufferSource(); src.buffer = buf;
      var f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 800; f.Q.value = 0.8;
      var g = a.createGain(); g.gain.value = vol || 0.1;
      src.connect(f); f.connect(g); g.connect(a.destination); src.start();
    } catch (e) { /* no audio */ }
  }
  var sClick = function () { beep(520, 0.06, 'triangle', 0.06); };
  var sPutt = function (p) { beep(300 + p * 300, 0.07, 'triangle', 0.14); noiseS(0.05, 0.12, 2500); };
  var sBounce = function (sp) { if (sp > 40) beep(180 + Math.min(sp, 600) * 0.4, 0.04, 'square', Math.min(0.1, sp / 3200)); };
  var sBumper = function () { beep(720, 0.09, 'sine', 0.12, 980); };
  var sSplash = function () { noiseS(0.3, 0.18, 1500); };
  var sSink = function () { beep(880, 0.08, 'sine', 0.14); beep(660, 0.12, 'sine', 0.11, null, 0.08); };
  var sWin = function () { [523, 659, 784, 1047].forEach(function (f, i) { beep(f, 0.22, 'triangle', 0.09, null, i * 0.11); }); };
  var sLose = function () { beep(330, 0.32, 'triangle', 0.09, 196); };

  /* ---------- physics: fixed step, deterministic ---------- */
  function inRect(x, y, r) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }
  function createSim(holeIdx, sx, sy, intent) {
    var sp = 60 + clamp(intent.p, 0, 1) * 900;
    return {
      holeIdx: holeIdx, x: sx, y: sy, sx: sx, sy: sy,
      vx: Math.cos(intent.a) * sp, vy: Math.sin(intent.a) * sp,
      mill: intent.m || 0, steps: 0, done: false, sunk: false, water: false
    };
  }
  function bounce(sim, nx, ny, k, fx) {
    var dot = sim.vx * nx + sim.vy * ny;
    if (dot >= 0) return;
    sim.vx -= (1 + k) * dot * nx; sim.vy -= (1 + k) * dot * ny;
    if (fx) fx('bounce', Math.abs(dot), sim.x, sim.y);
  }
  function collideRect(sim, r, fx) {
    var cx = clamp(sim.x, r.x, r.x + r.w), cy = clamp(sim.y, r.y, r.y + r.h);
    var dx = sim.x - cx, dy = sim.y - cy, d = Math.hypot(dx, dy);
    if (d >= BR || (dx === 0 && dy === 0 && !inRect(sim.x, sim.y, r))) return;
    var nx, ny;
    if (d > 0) { nx = dx / d; ny = dy / d; }
    else {
      var l = sim.x - r.x, rr2 = r.x + r.w - sim.x, t = sim.y - r.y, b = r.y + r.h - sim.y;
      var m = Math.min(l, rr2, t, b);
      nx = m === l ? -1 : m === rr2 ? 1 : 0; ny = m === t ? -1 : m === b ? 1 : 0;
    }
    bounce(sim, nx, ny, 0.72, fx);
    sim.x = cx + nx * (BR + 0.5); sim.y = cy + ny * (BR + 0.5);
  }
  function collideSegment(sim, ax, ay, bx, by, k, vx2, vy2, fx) {
    var abx = bx - ax, aby = by - ay;
    var t = clamp(((sim.x - ax) * abx + (sim.y - ay) * aby) / (abx * abx + aby * aby), 0, 1);
    var px = ax + abx * t, py = ay + aby * t;
    var dx = sim.x - px, dy = sim.y - py, d = Math.hypot(dx, dy);
    if (d >= BR + 5 || d === 0) return;
    var nx = dx / d, ny = dy / d;
    sim.vx -= vx2; sim.vy -= vy2;
    bounce(sim, nx, ny, k, fx);
    sim.vx += vx2 * 1.1; sim.vy += vy2 * 1.1;
    sim.x = px + nx * (BR + 5.5); sim.y = py + ny * (BR + 5.5);
  }
  function stepSim(sim, fx) {
    if (sim.done) return;
    var h = HOLES[sim.holeIdx];
    sim.mill += STEP * (h.mill ? h.mill.w : 0);
    sim.steps++;
    var fr = 0.985;
    if ((h.sand || []).some(function (r) { return inRect(sim.x, sim.y, r); })) fr = 0.93;
    if (h.slope && inRect(sim.x, sim.y, h.slope.r)) { sim.vx += h.slope.ax * STEP; sim.vy += h.slope.ay * STEP; }
    var f = Math.pow(fr, STEP * 60);
    sim.vx *= f; sim.vy *= f;
    sim.x += sim.vx * STEP; sim.y += sim.vy * STEP;
    if (sim.x < BR) { sim.x = BR; bounce(sim, 1, 0, 0.72, fx); }
    if (sim.x > FW - BR) { sim.x = FW - BR; bounce(sim, -1, 0, 0.72, fx); }
    if (sim.y < BR) { sim.y = BR; bounce(sim, 0, 1, 0.72, fx); }
    if (sim.y > FH - BR) { sim.y = FH - BR; bounce(sim, 0, -1, 0.72, fx); }
    (h.walls || []).forEach(function (r) { collideRect(sim, r, fx); });
    (h.bumpers || []).forEach(function (bp) {
      var dx = sim.x - bp[0], dy = sim.y - bp[1], d = Math.hypot(dx, dy);
      if (d < bp[2] + BR && d > 0) {
        var nx = dx / d, ny = dy / d;
        bounce(sim, nx, ny, 1.15, null);
        sim.x = bp[0] + nx * (bp[2] + BR + 0.5); sim.y = bp[1] + ny * (bp[2] + BR + 0.5);
        if (fx) fx('bumper', 0, bp[0], bp[1]);
      }
    });
    if (h.mill) {
      for (var k = 0; k < 2; k++) {
        var a = sim.mill + k * Math.PI / 2;
        var tx = -Math.sin(a) * h.mill.w * 60, ty = Math.cos(a) * h.mill.w * 60;
        collideSegment(sim,
          h.mill.x - Math.cos(a) * h.mill.len, h.mill.y - Math.sin(a) * h.mill.len,
          h.mill.x + Math.cos(a) * h.mill.len, h.mill.y + Math.sin(a) * h.mill.len,
          0.6, tx, ty, fx);
      }
    }
    if ((h.water || []).some(function (r) { return inRect(sim.x, sim.y, r); })) {
      sim.water = true; sim.done = true;
      if (fx) fx('splash', 0, sim.x, sim.y);
      sim.x = sim.sx; sim.y = sim.sy; sim.vx = sim.vy = 0;
      return;
    }
    var dh = Math.hypot(sim.x - h.hole[0], sim.y - h.hole[1]);
    var sp = Math.hypot(sim.vx, sim.vy);
    if (dh < HR && sp < 520) {
      sim.sunk = true; sim.done = true;
      sim.x = h.hole[0]; sim.y = h.hole[1]; sim.vx = sim.vy = 0;
      if (fx) fx('sink', 0, sim.x, sim.y);
      return;
    }
    if (dh < HR + 6 && sp >= 520) { sim.vx *= 0.92; sim.vy *= 0.92; }
    if (sp < 6 || sim.steps >= MAX_STEPS) { sim.vx = sim.vy = 0; sim.done = true; }
  }
  function simulate(holeIdx, sx, sy, intent) {
    var sim = createSim(holeIdx, sx, sy, intent);
    while (!sim.done) stepSim(sim, null);
    return sim;
  }

  /* ---------- CPU: search the putt in simulation, then add error ---------- */
  function segClear(x1, y1, x2, y2, walls) {
    var n = Math.max(2, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 10));
    for (var i = 1; i < n; i++) {
      var x = x1 + (x2 - x1) * i / n, y = y1 + (y2 - y1) * i / n;
      for (var j = 0; j < walls.length; j++) {
        var r = walls[j];
        if (x > r.x - BR && x < r.x + r.w + BR && y > r.y - BR && y < r.y + r.h + BR) return false;
      }
    }
    return true;
  }
  function cpuTarget(holeIdx, x, y) {
    var h = HOLES[holeIdx];
    var dh = Math.hypot(x - h.hole[0], y - h.hole[1]);
    if (dh < 180 || segClear(x, y, h.hole[0], h.hole[1], h.walls || [])) return { x: h.hole[0], y: h.hole[1], rest: 0 };
    var route = ROUTES[holeIdx], best = null, bestScore = 1e9;
    for (var i = 0; i < route.length; i++) {
      var rest = 0;
      for (var j = i; j < route.length - 1; j++) rest += Math.hypot(route[j + 1][0] - route[j][0], route[j + 1][1] - route[j][1]);
      var score = Math.hypot(x - route[i][0], y - route[i][1]) + rest;
      if (score < bestScore) { bestScore = score; best = { x: route[i][0], y: route[i][1], rest: rest }; }
    }
    return best;
  }
  function cpuScore(holeIdx, sim, target) {
    if (sim.sunk) return -1000;
    var h = HOLES[holeIdx];
    var s = Math.hypot(sim.x - target.x, sim.y - target.y) + target.rest * 0.92;
    if (sim.water) s += 420;
    if ((h.sand || []).some(function (r) { return inRect(sim.x, sim.y, r); })) s += 18;
    return s;
  }
  function cpuPlan(holeIdx, x, y, mill) {
    var target = cpuTarget(holeIdx, x, y);
    var baseA = Math.atan2(target.y - y, target.x - x);
    var best = null, bestScore = 1e18;
    function tryShot(a, p) {
      var sim = simulate(holeIdx, x, y, { a: a, p: p, m: mill });
      var s = cpuScore(holeIdx, sim, target);
      if (s < bestScore) { bestScore = s; best = { a: a, p: p }; }
    }
    var ai, pi;
    for (ai = -15; ai <= 15; ai++) for (pi = 0; pi <= 15; pi++) tryShot(baseA + ai * 0.06, 0.06 + pi * 0.062);
    var ca = best.a, cp = best.p;
    for (ai = -4; ai <= 4; ai++) for (pi = -4; pi <= 4; pi++)
      tryShot(ca + ai * 0.015, clamp(cp + pi * 0.015, 0.03, 1));
    return best;
  }
  function cpuIntent(holeIdx, x, y, mill, lvl) {
    var plan = cpuPlan(holeIdx, x, y, mill);
    var L = LEVELS[lvl];
    return {
      a: plan.a + gauss() * L.aSig,
      p: clamp(plan.p + gauss() * L.pSig, 0.03, 1),
      m: mill
    };
  }
  /* whole CPU round in simulation (calibration / tests) */
  function cpuRound(lvl) {
    var total = 0, card = [];
    for (var hi = 0; hi < HOLES.length; hi++) {
      var x = HOLES[hi].start[0], y = HOLES[hi].start[1], strokes = 0, mill = hi * 0.7;
      while (strokes < MAXS) {
        var intent = cpuIntent(hi, x, y, mill, lvl);
        var sim = simulate(hi, x, y, intent);
        strokes += sim.water ? 2 : 1;
        mill += sim.steps * STEP * (HOLES[hi].mill ? HOLES[hi].mill.w : 0) + 0.8;
        x = sim.x; y = sim.y;
        if (sim.sunk) break;
      }
      strokes = Math.min(strokes, MAXS);
      card.push(strokes); total += strokes;
    }
    return { total: total, card: card };
  }

  /* ---------- match state ---------- */
  var mode = 'solo';           /* solo | cpu | duo | online */
  var playing = false, paused = false, panelOpen = false, panelKind = '';
  var level = clamp(store('level') === null ? 1 : store('level'), 0, 2);
  var G = null;
  var room = null, mySlot = 0;
  var stateSeq = 0, appliedSeq = 0, replayedKey = '', pendingSnap = null;
  var againMe = false, againPeer = false, counted = false;
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  var fxParts = [];

  function nPlayers() { return mode === 'solo' ? 1 : 2; }
  function slotName(slot) {
    if (mode === 'solo') return 'You';
    if (mode === 'cpu') return slot === 0 ? 'You' : 'CPU';
    if (mode === 'duo') return 'Player ' + (slot + 1);
    return slot === mySlot ? 'You' : 'Rival';
  }
  function isCpuTurn() { return mode === 'cpu' && G && G.cur === 1 && G.phase === 'aim'; }
  function isMyTurn() {
    if (!G || G.phase !== 'aim') return false;
    if (mode === 'online') return G.cur === mySlot;
    if (mode === 'cpu') return G.cur === 0;
    return true;
  }
  function totalOf(slot) {
    var t = 0;
    for (var i = 0; i < HOLES.length; i++) if (G.card[slot][i]) t += G.card[slot][i];
    if (G.hole < HOLES.length && !G.balls[slot].done) t += G.balls[slot].strokes;
    return t;
  }
  function newMatch(firstMatch) {
    G = {
      hole: 0, card: [[], []], balls: [], cur: firstMatch, firstMatch: firstMatch,
      phase: 'aim', msg: '', msgT: 0, msgCol: '#fff', cpuT: 1, waitT: 0,
      roll: null, viewBalls: null, mill: 0, aim: null,
      kAim: { a: 0, p: 0, charging: false }, over: false, winner: -1, sinkAnim: 0
    };
    counted = false;
    loadHole();
  }
  function loadHole() {
    var h = HOLES[G.hole];
    var dx = h.hole[0] - h.start[0], dy = h.hole[1] - h.start[1];
    var len = Math.hypot(dx, dy) || 1;
    var px = -dy / len, py = dx / len;
    G.balls = [];
    for (var i = 0; i < 2; i++) {
      var off = nPlayers() === 2 ? (i === 0 ? -15 : 15) : 0;
      G.balls.push({
        x: clamp(h.start[0] + px * off, BR + 2, FW - BR - 2),
        y: clamp(h.start[1] + py * off, BR + 2, FH - BR - 2),
        strokes: 0, sunk: false, done: false
      });
    }
    G.cur = G.hole % 2 === 0 ? G.firstMatch : 1 - G.firstMatch;
    if (nPlayers() === 1) G.cur = 0;
    G.phase = (mode === 'online' && G.cur !== mySlot) ? 'waitpeer' : 'aim'; G.roll = null; G.viewBalls = null; G.aim = null; G.sinkAnim = 0;
    resetKAim();
    say('Hole ' + (G.hole + 1) + ' · Par ' + h.par, '#ffd166', 1.6);
    announceTurn();
    autosave();
  }
  function resetKAim() {
    var h = HOLES[G.hole], b = G.balls[G.cur];
    G.kAim = { a: Math.atan2(h.hole[1] - b.y, h.hole[0] - b.x), p: 0, charging: false };
  }
  function say(t, c, d) { G.msg = t; G.msgT = d || 1.6; G.msgCol = c || '#fff'; }
  function announceTurn() {
    if (!G || G.over) return;
    var h = HOLES[G.hole];
    var t = 'Hole ' + (G.hole + 1) + ' of 9, par ' + h.par + '. ';
    if (nPlayers() === 2) t += slotName(0) + ' ' + totalOf(0) + ', ' + slotName(1) + ' ' + totalOf(1) + '. ';
    t += slotName(G.cur) + ' to putt, stroke ' + (G.balls[G.cur].strokes + 1) + '.';
    announce(t);
  }
  function autosave() {
    if (mode === 'online' || !playing || !G || G.over) return;
    store('save', {
      mode: mode, level: level, hole: G.hole, card: G.card,
      balls: G.balls, cur: G.cur, firstMatch: G.firstMatch
    });
    syncContinue();
  }
  function syncContinue() {
    var s = store('save');
    if (s && s.mode && s.hole < HOLES.length) {
      continueBtn.textContent = 'Continue round — hole ' + (s.hole + 1) +
        (s.mode === 'solo' ? '' : s.mode === 'cpu' ? ' vs Computer' : ', 2 players');
      continueBtn.classList.remove('hidden');
    } else continueBtn.classList.add('hidden');
  }

  /* ---------- shot flow ---------- */
  function cloneBalls(list) {
    return list.map(function (b) {
      return { x: b.x, y: b.y, strokes: b.strokes, sunk: b.sunk, done: b.done };
    });
  }
  function shotKey(slot) {
    return G.hole + '-' + (G.balls[0].strokes + G.balls[1].strokes) + '-' + slot;
  }
  function fxEvent(kind, sp, x, y) {
    if (kind === 'bounce') sBounce(sp);
    else if (kind === 'bumper') { sBumper(); burst(x, y, ['#ff5d8f', '#fff'], 6); }
    else if (kind === 'splash') { sSplash(); burst(x, y, ['#7fd3ff', '#fff'], 16); }
    else if (kind === 'sink') sSink();
  }
  function burst(x, y, cols, n) {
    if (reduced) return;
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, v = 40 + Math.random() * 160;
      fxParts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, t: 0, life: 0.7, col: cols[i % cols.length] });
    }
  }
  /* apply a resolved sim to the authoritative state; returns banner */
  function applyOutcome(slot, sim) {
    var b = G.balls[slot], h = HOLES[G.hole];
    b.strokes += sim.water ? 2 : 1;
    b.x = sim.x; b.y = sim.y;
    var banner = null;
    if (sim.water) banner = 'Water! +1 stroke';
    if (sim.sunk) {
      b.sunk = true; b.done = true;
      var diff = b.strokes - h.par;
      banner = b.strokes === 1 ? 'Hole in one!' : diff <= -2 ? 'Eagle!' : diff === -1 ? 'Birdie!'
        : diff === 0 ? 'Par' : diff === 1 ? 'Bogey' : diff === 2 ? 'Double bogey' : '+' + diff;
      if (diff <= 0) burst(h.hole[0], h.hole[1], ['#ffd166', '#fff', '#06d6a0', '#ff5d8f'], 36);
    } else if (b.strokes >= MAXS) {
      b.strokes = MAXS; b.done = true;
      banner = 'Max ' + MAXS + ' strokes';
    }
    if (b.done) G.card[slot][G.hole] = b.strokes;
    if (banner) say((nPlayers() === 2 ? slotName(slot) + ': ' : '') + banner,
      sim.water ? '#7fd3ff' : '#ffd166', 1.8);
    return banner;
  }
  function allDone() {
    return G.balls.slice(0, nPlayers()).every(function (b) { return b.done; });
  }
  /* decide what happens after a resolved shot (authoritative) */
  function advanceAfterShot(slot) {
    if (allDone()) {
      G.phase = 'holeEnd'; G.waitT = 2.4;
      var h = HOLES[G.hole];
      if (nPlayers() === 2) {
        say('Hole ' + (G.hole + 1) + ': ' + slotName(0) + ' ' + G.card[0][G.hole] +
          ' — ' + G.card[1][G.hole] + ' ' + slotName(1), '#fff', 2.4);
      }
      announce('Hole ' + (G.hole + 1) + ' complete. ' +
        (nPlayers() === 2 ? slotName(0) + ' ' + totalOf(0) + ', ' + slotName(1) + ' ' + totalOf(1) + '.' : 'Total ' + totalOf(0) + '.'));
      if (h.par === 0) return;
    } else {
      var other = 1 - slot;
      G.cur = (nPlayers() === 2 && !G.balls[other].done) ? other : slot;
      G.phase = (mode === 'online' && G.cur !== mySlot) ? 'waitpeer' : 'aim'; G.cpuT = 0.9;
      resetKAim();
      announceTurn();
    }
    autosave();
  }
  function beginRollVisual(slot, intent, preBalls, replay) {
    var b = preBalls[slot];
    G.viewBalls = cloneBalls(preBalls);
    G.roll = {
      slot: slot, intent: intent, replay: replay, fast: false, acc: 0,
      sim: createSim(G.hole, b.x, b.y, intent)
    };
    G.phase = replay ? 'replay' : 'roll';
    sPutt(intent.p);
  }
  function shootLive(intent) {
    var slot = G.cur;
    if (mode === 'online' && !room.isHost) {
      /* guest: host re-simulates and broadcasts; we watch the replay */
      G.phase = 'waitpeer';
      sendToHost({ k: 'putt', hole: G.hole, intent: intent });
      announce('Putt sent. Waiting for the result…');
      return;
    }
    var pre = cloneBalls(G.balls);
    G.rollPre = pre; G.rollKey = shotKey(slot);
    beginRollVisual(slot, intent, pre, false);
  }
  function finishRoll() {
    var roll = G.roll, sim = roll.sim, slot = roll.slot;
    G.roll = null; G.viewBalls = null;
    if (roll.replay) { afterReplay(); return; }
    applyOutcome(slot, sim);
    advanceAfterShot(slot);
    if (mode === 'online' && room && room.isHost) {
      broadcast({ slot: slot, key: G.rollKey, intent: roll.intent, pre: G.rollPre });
    }
    if (G.phase === 'holeEnd' && G.hole >= HOLES.length - 1) { /* finish after banner */ }
  }
  function afterReplay() {
    if (pendingSnap) { var s = pendingSnap; pendingSnap = null; applySnapshot(s, true); return; }
    if (G.over) { G.phase = 'over'; gameOverPanel(); return; }
    if (G.authPhase === 'holeEnd') { G.phase = 'holeEnd'; G.waitT = Math.max(G.waitT || 0, 1.8); return; }
    G.phase = (mode === 'online' && G.cur !== mySlot) ? 'waitpeer' : 'aim';
    resetKAim();
    announceTurn();
  }
  function stepRoll(dt) {
    var roll = G.roll;
    if (!roll) return;
    roll.acc += dt * (roll.fast ? 6 : 1);
    var steps = Math.floor(roll.acc / STEP);
    roll.acc -= steps * STEP;
    for (var i = 0; i < steps && !roll.sim.done; i++) stepSim(roll.sim, fxEvent);
    if (roll.sim.done) finishRoll();
  }
  function nextHole() {
    if (G.hole >= HOLES.length - 1) { finishMatch(); return; }
    G.hole++;
    loadHole();
    if (mode === 'online' && room && room.isHost) broadcast(null);
  }
  function finishMatch() {
    G.over = true; G.phase = 'over';
    if (nPlayers() === 2) {
      var t0 = totalOf(0), t1 = totalOf(1);
      G.winner = t0 < t1 ? 0 : t1 < t0 ? 1 : -1;
    }
    if (!counted) {
      counted = true;
      if (mode === 'solo') {
        var total = totalOf(0), best = store('best');
        if (!best || total < best) store('best', total);
      }
      if (mode === 'cpu' && G.winner === 0) store('wins', (store('wins') || 0) + 1);
      if (mode !== 'online') store('save', null);
      syncContinue();
    }
    if (mode === 'online' && room && room.isHost) broadcast(null);
    gameOverPanel();
  }
  function cardText(slot) {
    return HOLES.map(function (h, i) { return (i + 1) + ':' + (G.card[slot][i] || '–'); }).join('  ');
  }
  function gameOverPanel() {
    var title, text;
    if (mode === 'solo') {
      var total = totalOf(0), best = store('best') || total;
      var diff = total - PAR;
      title = total <= best ? 'New best round!' : 'Round complete';
      text = total + ' strokes (' + (diff === 0 ? 'even par' : diff > 0 ? '+' + diff : diff) + ')\n' +
        cardText(0) + '\nBest: ' + best + ' · Par ' + PAR;
      if (total <= PAR) sWin();
    } else {
      var t0 = totalOf(0), t1 = totalOf(1);
      if (G.winner < 0) { title = 'All square!'; text = 'Both finish on ' + t0 + ' strokes.'; }
      else {
        title = slotName(G.winner) + (mode === 'duo' || G.winner === mySlot || (mode === 'cpu' && G.winner === 0) ? ' win!' : ' wins!');
        if (mode === 'cpu') title = G.winner === 0 ? 'You win!' : 'CPU wins';
        if (mode === 'online') title = G.winner === mySlot ? 'You win!' : 'Rival wins';
        text = slotName(0) + ' ' + t0 + ' — ' + t1 + ' ' + slotName(1) + ' (par ' + PAR + ')';
      }
      text += '\n' + BALLCOL[0].mark + ' ' + cardText(0) + '\n' + BALLCOL[1].mark + ' ' + cardText(1);
      var iWon = (mode === 'cpu' && G.winner === 0) || (mode === 'online' && G.winner === mySlot) || mode === 'duo';
      if (G.winner >= 0) { if (iWon) sWin(); else sLose(); }
    }
    announce(title + ' ' + text.replace(/\n/g, ' '));
    if (mode === 'online') {
      showPanel('Match over', title, text, 'Rematch', requestRematch, 'Leave match', openMenu, 'over');
    } else {
      showPanel('Round over', title, text, 'Play again', function () { startLocal(mode); }, 'Main menu', openMenu, 'over');
    }
  }

  /* ---------- online: host arbitrates, turn-based ---------- */
  function sendToHost(msg) {
    if (!room.sendDirect(msg, { reliable: true })) room.send(msg.k, msg);
  }
  function snapshot(lastShot) {
    return {
      seq: ++stateSeq, hole: G.hole, card: G.card, balls: cloneBalls(G.balls),
      cur: G.cur, firstMatch: G.firstMatch,
      phase: G.over ? 'over' : G.phase === 'holeEnd' ? 'holeEnd' : 'aim',
      over: G.over, winner: G.winner, lastShot: lastShot || null
    };
  }
  function broadcast(lastShot) { if (room) room.replaceState(snapshot(lastShot)); }
  /* RTDB relay: null and empty arrays/objects are deleted, arrays may
     arrive as numeric-keyed objects; normalize every received snapshot. */
  function asArray(v) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      var out = [];
      Object.keys(v).forEach(function (k) { if (/^\d+$/.test(k)) out[+k] = v[k]; });
      return out;
    }
    return [];
  }
  function asBalls(v) {
    var list = asArray(v), out = [];
    for (var i = 0; i < 2; i++) {
      var b = list[i] || {}, cur = G && G.balls[i];
      out.push({
        x: isFinite(b.x) ? b.x : cur ? cur.x : 0,
        y: isFinite(b.y) ? b.y : cur ? cur.y : 0,
        strokes: isFinite(b.strokes) ? Math.max(0, Math.min(MAXS, b.strokes | 0)) : 0,
        sunk: !!b.sunk, done: !!b.done
      });
    }
    return out;
  }
  function normalizeSnapshot(snap) {
    var cardIn = asArray(snap.card), card = [];
    for (var s = 0; s < 2; s++) {
      var rowIn = asArray(cardIn[s]), row = [], last = -1;
      for (var i = 0; i < HOLES.length; i++) if (isFinite(rowIn[i])) last = i;
      for (i = 0; i <= last; i++) row.push(isFinite(rowIn[i]) ? rowIn[i] : undefined);
      card.push(row);
    }
    var lt = snap.lastShot, lastShot = null;
    if (lt && (lt.slot === 0 || lt.slot === 1) && lt.intent &&
        isFinite(lt.intent.a) && isFinite(lt.intent.p) && isFinite(lt.intent.m)) {
      lastShot = {
        slot: lt.slot, key: String(lt.key || ''),
        intent: { a: lt.intent.a, p: lt.intent.p, m: lt.intent.m },
        pre: asBalls(lt.pre)
      };
    }
    return {
      seq: isFinite(snap.seq) ? snap.seq : 0,
      hole: isFinite(snap.hole) ? Math.max(0, Math.min(HOLES.length - 1, snap.hole | 0)) : 0,
      card: card, balls: asBalls(snap.balls),
      cur: snap.cur === 1 ? 1 : 0,
      firstMatch: snap.firstMatch === 1 ? 1 : 0,
      phase: snap.phase === 'holeEnd' || snap.phase === 'over' ? snap.phase : 'aim',
      over: !!snap.over,
      winner: snap.winner === 0 || snap.winner === 1 ? snap.winner : -1,
      lastShot: lastShot
    };
  }
  function validIntent(it) {
    if (!it || !isFinite(it.a) || !isFinite(it.p) || !isFinite(it.m)) return null;
    if (it.p < 0.02 || it.p > 1) return null;
    return { a: it.a, p: it.p, m: it.m };
  }
  /* ---------- mini ping (online only) ---------- */
  var pingRtt = null, pingTimer = null;
  function updatePing() {
    var show = playing && mode === 'online' && pingRtt != null;
    pingEl.classList.toggle('hidden', !show);
    if (show) {
      var ms = Math.round(pingRtt);
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 150 ? '' : ms <= 400 ? 'warn' : 'bad';
    }
  }
  function pingSend(m) { if (room && !room.sendDirect(m, { reliable: true })) room.send(m.k, m); }
  function pingProbe() { pingSend({ k: 'ping', t: performance.now() }); }
  function pingReceive(m) {
    if (!m) return false;
    if (m.k === 'ping') { pingSend({ k: 'pong', t: m.t }); return true; }
    if (m.k === 'pong') {
      if (m.t) { var r = performance.now() - m.t; pingRtt = pingRtt == null ? r : pingRtt + (r - pingRtt) * 0.4; updatePing(); }
      return true;
    }
    return false;
  }
  function hostReceive(msg) {
    if (!room || !room.isHost || !G) return;
    if (msg.k === 'putt') {
      if (G.over || G.cur !== 1 || G.phase !== 'waitpeer' || msg.hole !== G.hole) return;
      var intent = validIntent(msg.intent);
      if (!intent) return;
      var pre = cloneBalls(G.balls), key = shotKey(1);
      var sim = simulate(G.hole, pre[1].x, pre[1].y, intent); /* host re-simulates exactly */
      applyOutcome(1, sim);
      advanceAfterShot(1);
      G.authPhase = G.phase;
      broadcast({ slot: 1, key: key, intent: intent, pre: pre });
      beginRollVisual(1, intent, pre, true);   /* watch the rival's putt */
    } else if (msg.k === 'again') { againPeer = true; checkRematch(); }
  }
  function guestReceive(msg) {
    if (!room || room.isHost || !G) return;
    if (msg.k === 'again') { againPeer = true; checkRematch(); }
  }
  function applySnapshot(rawSnap, force) {
    if (!rawSnap) return;
    var snap = normalizeSnapshot(rawSnap);
    if (snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }
    if (G && G.phase === 'replay' && !force) { pendingSnap = snap; return; }
    appliedSeq = snap.seq;
    if (!G) newMatch(snap.firstMatch);
    G.hole = snap.hole; G.card = snap.card; G.balls = cloneBalls(snap.balls);
    G.cur = snap.cur; G.firstMatch = snap.firstMatch;
    G.over = snap.over; G.winner = snap.winner; G.authPhase = snap.phase;
    var lt = snap.lastShot;
    if (lt && replayedKey !== lt.key) {
      replayedKey = lt.key;
      beginRollVisual(lt.slot, lt.intent, lt.pre, true);
      return;
    }
    if (panelKind === 'again-wait') hidePanel();
    againMe = false; againPeer = false;
    if (G.over) { G.phase = 'over'; gameOverPanel(); }
    else if (snap.phase === 'holeEnd') { G.phase = 'holeEnd'; G.waitT = 2.4; }
    else {
      G.phase = G.cur === mySlot ? 'aim' : 'waitpeer';
      resetKAim();
      announceTurn();
    }
  }
  function requestRematch() {
    againMe = true;
    if (room) { if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' }); }
    showPanel('Match over', 'Waiting for your rival', 'Waiting for your rival to accept the rematch…',
      'Waiting…', function () {}, 'Leave match', openMenu, 'again-wait');
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel();
    store('played', (store('played') || 0) + 1);
    newMatch(1 - G.firstMatch);   /* first to play swaps */
    replayedKey = ''; pendingSnap = null;
    G.phase = G.cur === mySlot ? 'aim' : 'waitpeer';
    broadcast(null);
  }
  function startOnline(r) {
    room = r; mode = 'online'; mySlot = r.isHost ? 0 : 1;
    playing = true; paused = false; againMe = false; againPeer = false;
    stateSeq = 0; appliedSeq = 0; waitingShown = false; replayedKey = ''; pendingSnap = null;
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    store('played', (store('played') || 0) + 1);
    pingRtt = null; updatePing();
    startEl.classList.add('hidden');
    $('btn-pause').classList.remove('hidden');
    hidePanel();
    newMatch(0);                  /* host plays first on hole 1 */
    G.phase = G.cur === mySlot ? 'aim' : 'waitpeer';
    if (r.isHost) broadcast(null);
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    r.on('event', function (e) {
      if (e.mine) return;
      lastPeerSeen = performance.now();
      var msg = e.d || {}; msg.k = msg.k || e.type;
      if (pingReceive(msg)) return; // older clients simply ignore ping/pong
      if (r.isHost) hostReceive(msg); else guestReceive(msg);
    });
    r.on('direct-message', function (msg) {
      lastPeerSeen = performance.now();
      if (pingReceive(msg)) return;
      if (r.isHost) hostReceive(msg); else guestReceive(msg);
    });
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    pingProbe();
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(pingProbe, 2000);
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', 'Match ended', text, 'Main menu', openMenu, 'Main menu', openMenu, 'left');
  }
  function leaveOnline() {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    pingRtt = null; updatePing();
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- view / drawing ---------- */
  var view = { w: 0, h: 0, dpr: 1, s: 1, x: 0, y: 0, rot: false };
  function resize() {
    view.dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.w = canvas.clientWidth; view.h = canvas.clientHeight;
    canvas.width = Math.round(view.w * view.dpr);
    canvas.height = Math.round(view.h * view.dpr);
    layout();
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () { setTimeout(resize, 120); });
  function layout() {
    /* room for the DOM HUD above and the scorecard strip below */
    var top = view.w <= 640 ? 162 : view.h <= 520 ? 88 : 120;
    var bottom = view.w <= 640 ? 52 : 50;
    view.rot = view.h > view.w * 1.1;
    var w = view.rot ? FH : FW, h = view.rot ? FW : FH;
    view.s = Math.min((view.w - 44) / w, (view.h - top - bottom - 16) / h);
    view.x = (view.w - w * view.s) / 2;
    view.y = top + 8 + (view.h - top - bottom - 16 - h * view.s) / 2;
  }
  function vecToField(dx, dy) { return view.rot ? { x: dy, y: -dx } : { x: dx, y: dy }; }
  function rr(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function text(t, x, y, size, col, align, weight) {
    ctx.font = (weight || 700) + ' ' + size + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = col; ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(t, x, y);
  }
  function circle(x, y, r, col) {
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  }
  function palette() {
    return isDark()
      ? { bg: '#0f2c1c', lawn: '#143d26', grassA: '#2c7a45', grassB: '#35924f', wood: '#7a4e24', sand: '#d9c084', water: '#1f6fa8' }
      : { bg: '#bfe6f2', lawn: '#8fd0a0', grassA: '#3fae5a', grassB: '#48b964', wood: '#8a5a2b', sand: '#ecd59a', water: '#2f8fd6' };
  }
  /* deterministic bushes and flowers on the lawn around the course */
  function drawSurroundings(pal) {
    ctx.fillStyle = pal.lawn;
    ctx.fillRect(0, 0, view.w, view.h);
    ctx.fillStyle = isDark() ? 'rgba(255,255,255,.04)' : 'rgba(255,255,255,.16)';
    for (var x = 0; x < view.w; x += 96) if ((x / 96) % 2) ctx.fillRect(x, 0, 96, view.h);
    var cols = ['#ff8fab', '#ffd166', '#ffffff', '#ff6b5d'];
    for (var i = 0; i < 46; i++) {
      var fx = (i * 173 + 41) % Math.max(1, view.w), fy = (i * 271 + 97) % Math.max(1, view.h);
      if (fx > view.x - 34 && fx < view.x + (view.rot ? FH : FW) * view.s + 34 &&
          fy > view.y - 34 && fy < view.y + (view.rot ? FW : FH) * view.s + 34) continue;
      circle(fx, fy, 3, cols[i % 4]);
      circle(fx + 5, fy + 3, 2, cols[(i + 1) % 4]);
    }
    for (var j = 0; j < 14; j++) {
      var bx = (j * 311 + 60) % Math.max(1, view.w), by = (j * 197 + 130) % Math.max(1, view.h);
      if (bx > view.x - 60 && bx < view.x + (view.rot ? FH : FW) * view.s + 60 &&
          by > view.y - 60 && by < view.y + (view.rot ? FW : FH) * view.s + 60) continue;
      circle(bx, by, 17, isDark() ? '#1d5c33' : '#2c8a4a');
      circle(bx + 14, by + 6, 12, isDark() ? '#256b3c' : '#35924f');
      circle(bx - 13, by + 7, 11, isDark() ? '#174a29' : '#277a40');
    }
  }
  function drawBall(b, slot, tNow) {
    var r = BR;
    if (b.sunk) r = BR * Math.max(0.25, 1 - G.sinkAnim * 1.5);
    circle(b.x + 2, b.y + 3, r, 'rgba(0,0,0,.25)');
    if (mode === 'solo') {
      var g = ctx.createRadialGradient(b.x - 3, b.y - 3, 1, b.x, b.y, r);
      g.addColorStop(0, '#fff'); g.addColorStop(1, '#d6dbe3');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(b.x, b.y, r, 0, 7); ctx.fill();
    } else {
      circle(b.x, b.y, r, BALLCOL[slot].col);
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(b.x, b.y, r - 0.8, 0, 7); ctx.stroke();
      if (slot === 0) circle(b.x, b.y, 3, '#fff');
      else { ctx.fillStyle = '#fff'; ctx.fillRect(b.x - 3, b.y - 3, 6, 6); }
    }
    if (playing && G.phase === 'aim' && G.cur === slot && !b.done) {
      ctx.strokeStyle = 'rgba(255,209,102,' + (0.65 + 0.35 * Math.sin(tNow * 4)) + ')';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(b.x, b.y, BR + 6, 0, 7); ctx.stroke();
    }
  }
  function draw(tNow) {
    layout();
    var pal = palette();
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, view.w, view.h);
    layout();
    drawSurroundings(pal);
    if (!G) return;
    var h = HOLES[G.hole];
    ctx.save();
    if (view.rot) { ctx.translate(view.x + FH * view.s, view.y); ctx.rotate(Math.PI / 2); ctx.scale(view.s, view.s); }
    else { ctx.translate(view.x, view.y); ctx.scale(view.s, view.s); }
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 22; ctx.shadowOffsetY = 7;
    rr(-14, -14, FW + 28, FH + 28, 18); ctx.fillStyle = pal.wood; ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(58,32,16,.35)'; ctx.lineWidth = 2;
    for (var px = 60; px < FW; px += 80) {
      ctx.beginPath(); ctx.moveTo(px, -14); ctx.lineTo(px, 0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(px, FH); ctx.lineTo(px, FH + 14); ctx.stroke();
    }
    for (var py = 60; py < FH; py += 80) {
      ctx.beginPath(); ctx.moveTo(-14, py); ctx.lineTo(0, py); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(FW, py); ctx.lineTo(FW + 14, py); ctx.stroke();
    }
    ctx.fillStyle = pal.grassA; ctx.fillRect(0, 0, FW, FH);
    for (var y = 0; y < FH; y += 50) for (var x = 0; x < FW; x += 50)
      if ((x + y) / 50 % 2) { ctx.fillStyle = pal.grassB; ctx.fillRect(x, y, 50, 50); }
    ctx.fillStyle = 'rgba(20,80,40,.18)';
    for (var gi = 0; gi < 130; gi++) ctx.fillRect((gi * 61 + 17) % FW, (gi * 113 + 29) % FH, 3, 6);
    if (h.slope) {
      var sr = h.slope.r;
      ctx.fillStyle = 'rgba(0,0,0,.10)'; ctx.fillRect(sr.x, sr.y, sr.w, sr.h);
      ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 3;
      for (var yy = sr.y + 40; yy < sr.y + sr.h; yy += 90) for (var xx = sr.x + 40; xx < sr.x + sr.w; xx += 80) {
        ctx.beginPath(); ctx.moveTo(xx - 10, yy - 6); ctx.lineTo(xx, yy + 6); ctx.lineTo(xx + 10, yy - 6); ctx.stroke();
      }
    }
    (h.sand || []).forEach(function (r) {
      rr(r.x, r.y, r.w, r.h, 30); ctx.fillStyle = pal.sand; ctx.fill();
      ctx.fillStyle = 'rgba(160,120,60,.3)';
      for (var i = 0; i < 60; i++) ctx.fillRect(r.x + 10 + (i * 37) % (r.w - 20), r.y + 10 + (i * 53) % (r.h - 20), 3, 3);
    });
    (h.water || []).forEach(function (r) {
      ctx.fillStyle = pal.water; ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2;
      for (var wy = r.y + 14; wy < r.y + r.h; wy += 22) {
        ctx.beginPath();
        for (var wx = r.x + 6; wx < r.x + r.w - 6; wx += 4)
          ctx.lineTo(wx, wy + Math.sin(wx * 0.12 + (reduced ? 0 : tNow * 3)) * 3);
        ctx.stroke();
      }
    });
    /* tee marker + hole + flag */
    circle(h.start[0], h.start[1], 5, 'rgba(255,255,255,.55)');
    circle(h.hole[0], h.hole[1], HR, '#10222e');
    ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(h.hole[0], h.hole[1], HR, 0, 7); ctx.stroke();
    var up = view.rot ? [-1, 0] : [0, -1], rt = view.rot ? [0, -1] : [1, 0];
    function P(a, b) { return [h.hole[0] + up[0] * a + rt[0] * b, h.hole[1] + up[1] * a + rt[1] * b]; }
    ctx.strokeStyle = '#e8edf2'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(P(0, 0)[0], P(0, 0)[1]); ctx.lineTo(P(60, 0)[0], P(60, 0)[1]); ctx.stroke();
    ctx.fillStyle = '#ff5d5d';
    ctx.beginPath();
    ctx.moveTo(P(60, 0)[0], P(60, 0)[1]);
    ctx.lineTo(P(50, 30 + (reduced ? 0 : Math.sin(tNow * 4) * 3))[0], P(50, 30 + (reduced ? 0 : Math.sin(tNow * 4) * 3))[1]);
    ctx.lineTo(P(40, 0)[0], P(40, 0)[1]);
    ctx.fill();
    (h.walls || []).forEach(function (r) {
      ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.fillRect(r.x + 4, r.y + 5, r.w, r.h);
      ctx.fillStyle = pal.wood; ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = 'rgba(58,32,16,.4)'; ctx.lineWidth = 2;
      ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
      ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fillRect(r.x, r.y, r.w, 4);
    });
    (h.bumpers || []).forEach(function (bp) {
      circle(bp[0] + 3, bp[1] + 4, bp[2], 'rgba(0,0,0,.2)');
      circle(bp[0], bp[1], bp[2], '#ff5d8f');
      circle(bp[0], bp[1], bp[2] * 0.6, '#ffc2d6');
      text('★', bp[0], bp[1] + 1, bp[2] * 0.8, '#a4133c', 'center', 900);
    });
    var millAngle = G.roll && HOLES[G.hole].mill ? G.roll.sim.mill : G.mill;
    if (h.mill) {
      /* little tower behind the sails (visual only; physics unchanged) */
      ctx.fillStyle = 'rgba(0,0,0,.18)';
      ctx.beginPath();
      ctx.moveTo(h.mill.x - 20, h.mill.y + 96); ctx.lineTo(h.mill.x + 24, h.mill.y + 96);
      ctx.lineTo(h.mill.x + 16, h.mill.y - 6); ctx.lineTo(h.mill.x - 12, h.mill.y - 6);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#a86b35';
      ctx.beginPath();
      ctx.moveTo(h.mill.x - 24, h.mill.y + 92); ctx.lineTo(h.mill.x + 20, h.mill.y + 92);
      ctx.lineTo(h.mill.x + 9, h.mill.y - 10); ctx.lineTo(h.mill.x - 13, h.mill.y - 10);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#5a3a20';
      rr(h.mill.x - 7, h.mill.y + 56, 14, 36, 7); ctx.fill();
      ctx.lineCap = 'round';
      for (var k = 0; k < 4; k++) {
        var a = millAngle + k * Math.PI / 2;
        var ex = h.mill.x + Math.cos(a) * h.mill.len, ey = h.mill.y + Math.sin(a) * h.mill.len;
        var nx = -Math.sin(a), ny = Math.cos(a);
        ctx.fillStyle = 'rgba(0,0,0,.2)';
        ctx.beginPath();
        ctx.moveTo(h.mill.x + 4, h.mill.y + 5);
        ctx.lineTo(ex + nx * 22 + 4, ey + ny * 22 + 5);
        ctx.lineTo(ex - nx * 4 + 4, ey - ny * 4 + 5);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#fff8e8';
        ctx.beginPath();
        ctx.moveTo(h.mill.x, h.mill.y);
        ctx.lineTo(ex + nx * 22, ey + ny * 22);
        ctx.lineTo(ex - nx * 4, ey - ny * 4);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(h.mill.x, h.mill.y); ctx.lineTo(ex, ey); ctx.stroke();
      }
      circle(h.mill.x, h.mill.y, 12, '#c0392b');
      circle(h.mill.x, h.mill.y, 4, '#fff');
    }
    /* balls (visual copy while rolling / replaying) */
    var balls = G.viewBalls ? cloneBalls(G.viewBalls) : G.balls;
    if (G.roll) { balls[G.roll.slot].x = G.roll.sim.x; balls[G.roll.slot].y = G.roll.sim.y; }
    /* aim guide */
    if (playing && G.phase === 'aim' && isMyTurn()) {
      var b = balls[G.cur], dir = null, pw = 0;
      if (G.aim && G.aim.cur) {
        var d = vecToField(G.aim.sx - G.aim.cur.x, G.aim.sy - G.aim.cur.y);
        var len = Math.hypot(d.x, d.y);
        if (len > 6) { dir = { x: d.x / len, y: d.y / len }; pw = dragPower(len); }
      } else if (!G.aim) {
        dir = { x: Math.cos(G.kAim.a), y: Math.sin(G.kAim.a) };
        pw = G.kAim.charging ? G.kAim.p : 0.22;
      }
      if (dir) {
        ctx.setLineDash([6, 8]); ctx.lineWidth = 4;
        ctx.strokeStyle = pw > 0.85 ? '#ff6b6b' : '#ffffff';
        ctx.beginPath(); ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x + dir.x * (40 + pw * 220), b.y + dir.y * (40 + pw * 220)); ctx.stroke();
        ctx.setLineDash([]);
        circle(b.x + dir.x * (40 + pw * 220), b.y + dir.y * (40 + pw * 220), 6, pw > 0.85 ? '#ff6b6b' : '#ffffff');
      }
    }
    for (var i = nPlayers() - 1; i >= 0; i--) drawBall(balls[i], i, tNow);
    fxParts.forEach(function (f) {
      ctx.globalAlpha = Math.max(0, 1 - f.t / f.life);
      circle(f.x, f.y, 3.5, f.col);
      ctx.globalAlpha = 1;
    });
    ctx.restore();
    syncHud();
    if (playing) drawHud(tNow);
  }
  /* HUD in the DOM: mode top-left, big totals top-centre. */
  var hudCache = '';
  function syncHud() {
    var inGame = playing && !!G;
    modeEl.classList.toggle('hidden', !inGame);
    scoreEl.classList.toggle('hidden', !inGame);
    if (!inGame) { hudCache = ''; return; }
    var h = HOLES[G.hole];
    var key = [mode, level, mySlot, G.hole, G.cur, G.phase, G.over,
      totalOf(0), totalOf(1), G.balls[0].strokes, G.balls[1].strokes,
      G.balls[0].done, G.balls[1].done].join('|');
    if (key === hudCache) return;
    hudCache = key;
    $('hud-mode-name').textContent = mode === 'solo' ? 'Solo round'
      : mode === 'cpu' ? 'vs Computer' : mode === 'duo' ? '2 players' : 'Online';
    $('hud-mode-sub').textContent = mode === 'solo' ? 'Nine holes · par ' + PAR + ' · max 8 a hole'
      : mode === 'cpu' ? LEVELS[level].label + ' · lowest total wins'
      : mode === 'duo' ? 'Coral vs Teal · lowest total wins'
      : 'You are ' + BALLCOL[mySlot].name.toLowerCase() + ' · lowest total wins';
    $('sb-hole').textContent = 'HOLE ' + (G.hole + 1) + '/9';
    $('sb-par').textContent = 'PAR ' + h.par;
    $('sb-turn').textContent = G.over ? 'round over'
      : G.phase === 'roll' || G.phase === 'replay' ? 'rolling…'
      : G.phase === 'holeEnd' ? 'hole done'
      : slotName(G.cur) + ' to putt';
    if (nPlayers() === 1) {
      var tot = totalOf(0);
      var parSoFar = HOLES.slice(0, G.hole + (G.balls[0].done ? 1 : 0))
        .reduce(function (acc, x) { return acc + x.par; }, 0);
      var diff = tot - parSoFar;
      $('sb-name-0').textContent = '● You';
      $('sb-score-0').textContent = tot;
      $('sb-sub-0').textContent = G.balls[0].done ? 'hole done' : 'stroke ' + (G.balls[0].strokes + 1) + ' of 8';
      $('sb-name-1').textContent = 'Par';
      $('sb-score-1').textContent = diff === 0 ? 'E' : (diff > 0 ? '+' + diff : String(diff));
      $('sb-sub-1').textContent = 'par so far ' + parSoFar + ' of ' + PAR;
      $('sb-side-0').classList.add('turn');
      $('sb-side-1').classList.remove('turn');
    } else {
      [0, 1].forEach(function (slot) {
        $('sb-name-' + slot).textContent = BALLCOL[slot].mark + ' ' + slotName(slot);
        $('sb-score-' + slot).textContent = totalOf(slot);
        $('sb-sub-' + slot).textContent = BALLCOL[slot].name + (G.balls[slot].done ? ' · hole done'
          : slot === G.cur ? ' · stroke ' + (G.balls[slot].strokes + 1) + ' of 8' : ' · waiting');
        $('sb-side-' + slot).classList.toggle('turn', !G.over && G.cur === slot);
      });
    }
  }
  function drawHud(tNow) {
    /* cream scorecard strip along the bottom */
    var cw = Math.min(52, (view.w - 60) / 9), x0 = (view.w - cw * 9) / 2, y0 = view.h - 42;
    ctx.fillStyle = isDark() ? 'rgba(15,44,28,.92)' : 'rgba(255,252,240,.94)';
    rr(x0 - 4, y0 - 4, cw * 9 + 8, 38, 8); ctx.fill();
    ctx.strokeStyle = isDark() ? 'rgba(238,247,238,.25)' : 'rgba(20,48,31,.2)';
    ctx.lineWidth = 1; rr(x0 - 4, y0 - 4, cw * 9 + 8, 38, 8); ctx.stroke();
    for (var i = 0; i < 9; i++) {
      var cx = x0 + i * cw;
      if (i === G.hole) { ctx.fillStyle = 'rgba(255,209,102,.9)'; rr(cx + 2, y0, cw - 4, 30, 6); ctx.fill(); }
      else if (i > 0) {
        ctx.strokeStyle = isDark() ? 'rgba(238,247,238,.16)' : 'rgba(20,48,31,.14)';
        ctx.beginPath(); ctx.moveTo(cx, y0 + 3); ctx.lineTo(cx, y0 + 27); ctx.stroke();
      }
      var cellInk = isDark() && i !== G.hole ? '#eef7ee' : '#14301f';
      text(String(i + 1), cx + cw / 2, y0 + 9, 10, cellInk, 'center', 800);
      var s = nPlayers() === 1 ? (G.card[0][i] || '–')
        : (G.card[0][i] || '–') + '/' + (G.card[1][i] || '–');
      text(s, cx + cw / 2, y0 + 22, 11, cellInk, 'center', 700);
    }
    if (G.msgT > 0 && G.msg) {
      ctx.globalAlpha = Math.min(1, G.msgT * 2);
      var size = Math.max(22, Math.min(38, view.w / 22));
      ctx.font = '900 ' + size + 'px system-ui, sans-serif';
      var tw = ctx.measureText(G.msg).width + 44;
      rr(view.w / 2 - tw / 2, view.h / 2 - 32, tw, 64, 8);
      ctx.fillStyle = isDark() ? 'rgba(15,44,28,.92)' : 'rgba(255,252,240,.94)'; ctx.fill();
      ctx.strokeStyle = 'rgba(20,48,31,.25)'; ctx.lineWidth = 1;
      rr(view.w / 2 - tw / 2, view.h / 2 - 32, tw, 64, 8); ctx.stroke();
      var msgInk = G.msgCol === '#fff' ? (isDark() ? '#eef7ee' : '#14301f') : G.msgCol;
      text(G.msg, view.w / 2, view.h / 2 + 2, size, msgInk, 'center', 900);
      ctx.globalAlpha = 1;
    }
  }
  function dragPower(lenField) {
    var full = Math.min(280, Math.max(150, Math.min(view.w, view.h) * 0.42));
    return clamp(lenField * view.s / full, 0, 1);
  }

  /* ---------- panels / menu ---------- */
  var primaryFn = null, secondaryFn = null;
  function showPanel(eyebrow, title, body, pLabel, pFn, sLabel, sFn, kind) {
    document.getElementById('ov-title').textContent = eyebrow;
    document.getElementById('ov-name').textContent = title;
    document.getElementById('ov-text').textContent = body;
    var p = document.getElementById('ov-primary'), s = document.getElementById('ov-secondary');
    p.textContent = pLabel; s.textContent = sLabel;
    primaryFn = pFn; secondaryFn = sFn;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!sLabel || sLabel === pLabel) ? 'none' : '';
    overlayEl.classList.remove('hidden');
    panelOpen = true; panelKind = kind || '';
  }
  function hidePanel() {
    overlayEl.classList.add('hidden'); panelOpen = false; panelKind = ''; paused = false;
  }
  document.getElementById('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  document.getElementById('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function startLocal(m, resume) {
    leaveOnline();
    mode = m; playing = true; paused = false;
    store('level', level);
    if (!resume) store('played', (store('played') || 0) + 1);
    startEl.classList.add('hidden');
    $('btn-pause').classList.remove('hidden');
    hidePanel();
    if (resume) {
      newMatch(resume.firstMatch || 0);
      G.hole = resume.hole; G.card = resume.card; G.balls = cloneBalls(resume.balls);
      G.cur = resume.cur;
      G.phase = 'aim'; resetKAim();
      say('Hole ' + (G.hole + 1) + ' · Par ' + HOLES[G.hole].par, '#ffd166', 1.6);
      announceTurn();
    } else newMatch(0);
    autosave();
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; updatePing();
    hidePanel();
    $('btn-pause').classList.add('hidden');
    startEl.classList.remove('hidden');
    updateRecord(); syncContinue();
  }
  function updateRecord() {
    var parts = [];
    var best = store('best'), played = store('played') || 0, wins = store('wins') || 0;
    parts.push(best ? 'Best round: ' + best + ' strokes (par ' + PAR + ')' : 'Par ' + PAR + ' for the round');
    if (played) parts.push(played + ' rounds played');
    if (wins) parts.push(wins + ' wins vs Computer');
    recordEl.textContent = parts.join('  ·  ');
  }
  function pauseGame() {
    if (!playing || panelOpen || (G && G.over)) return;
    if (mode === 'online') {
      showPanel('Paused', 'Mini Golf', 'Online matches keep going — your rival will not wait for you.',
        'Resume', hidePanel, 'Leave game', openMenu, 'pause');
    } else {
      paused = true;
      showPanel('Paused', 'Mini Golf',
        'Hole ' + (G.hole + 1) + ' of 9 · ' +
        (nPlayers() === 1 ? 'Total ' + totalOf(0) : slotName(0) + ' ' + totalOf(0) + ' — ' + totalOf(1) + ' ' + slotName(1)) +
        ' · ' + slotName(G.cur) + ' to putt.',
        'Resume', hidePanel, 'Main menu', openMenu, 'pause');
    }
  }

  /* ---------- input ---------- */
  var dragId = null;
  canvas.addEventListener('pointerdown', function (e) {
    if (!playing || !G || panelOpen || paused) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    if (G.phase === 'roll' || G.phase === 'replay') {
      if (G.roll) G.roll.fast = true;
      return;
    }
    if (G.phase !== 'aim') return;
    if (!isMyTurn()) { say(mode === 'cpu' ? 'CPU is putting…' : 'Wait for your rival…', '#fff', 1.1); return; }
    dragId = e.pointerId;
    G.aim = { sx: e.clientX, sy: e.clientY, cur: null };
  });
  canvas.addEventListener('pointermove', function (e) {
    if (dragId !== e.pointerId || !G || !G.aim) return;
    G.aim.cur = { x: e.clientX, y: e.clientY };
  });
  function pointerEnd(e, cancelled) {
    if (dragId !== e.pointerId) return;
    dragId = null;
    if (!G || !G.aim) return;
    var a = G.aim; G.aim = null;
    if (cancelled || !a.cur) return;
    var d = vecToField(a.sx - e.clientX, a.sy - e.clientY);
    var len = Math.hypot(d.x, d.y);
    if (len * view.s < 14) { say('Drag further back to putt', '#fff', 1.1); return; }
    if (G.phase !== 'aim' || !isMyTurn()) return;
    shootLive({ a: Math.atan2(d.y, d.x), p: Math.max(0.05, dragPower(len)), m: G.mill });
  }
  canvas.addEventListener('pointerup', function (e) { pointerEnd(e, false); });
  canvas.addEventListener('pointercancel', function (e) { pointerEnd(e, true); });

  var keys = {};
  document.addEventListener('keydown', function (e) {
    var k = e.key.toLowerCase();
    if (e.key === 'Escape' && fsElement()) return; // Esc leaves fullscreen, no pause
    if (e.key === 'Escape' || k === 'p') {
      if (panelOpen && panelKind === 'pause') { hidePanel(); e.preventDefault(); return; }
      if (playing && !panelOpen) { pauseGame(); e.preventDefault(); }
      return;
    }
    if (k === 'm' && playing) { toggleSound(); return; }
    if (!playing || !G || panelOpen || paused) return;
    keys[e.key] = true;
    if (e.key === ' ') {
      e.preventDefault();
      if ((G.phase === 'roll' || G.phase === 'replay') && G.roll) G.roll.fast = true;
      else if (G.phase === 'aim' && isMyTurn() && !e.repeat) { G.kAim.charging = true; G.kAim.p = 0; }
    }
  });
  document.addEventListener('keyup', function (e) {
    keys[e.key] = false;
    if (e.key === ' ' && G && G.kAim.charging) {
      G.kAim.charging = false;
      if (G.phase === 'aim' && isMyTurn())
        shootLive({ a: G.kAim.a, p: Math.max(0.08, G.kAim.p), m: G.mill });
      G.kAim.p = 0;
    }
  });

  function segGroup(selector, attr, current, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      var val = +b.dataset[attr];
      b.setAttribute('aria-pressed', String(val === current));
      b.classList.toggle('on', val === current);
      b.addEventListener('click', function () {
        apply(val); sClick();
        document.querySelectorAll(selector).forEach(function (x) {
          var xv = +x.dataset[attr];
          x.classList.toggle('on', xv === val);
          x.setAttribute('aria-pressed', String(xv === val));
        });
        b.blur();
      });
    });
  }
  segGroup('.seg-btn.lvl', 'level', level, function (v) { level = v; store('level', v); });
  document.getElementById('btn-solo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('solo'); });
  document.getElementById('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  document.getElementById('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  continueBtn.addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    var s = store('save');
    if (s) startLocal(s.mode, s);
  });
  document.getElementById('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Mini Golf', onReady: startOnline, onCancel: openMenu });
  });
  document.getElementById('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  var soundBtn = document.getElementById('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  function toggleSound() {
    muted = !muted; store('muted', muted); syncSound();
    if (!muted) sClick();
  }
  soundBtn.addEventListener('click', function (e) { e.currentTarget.blur(); toggleSound(); });
  syncSound(); updateRecord(); syncContinue();

  // fullscreen: red button inside the game, menu included.
  // iPhone Safari has no element fullscreen: the button stays hidden.
  // If the request is refused (iframe without allowfullscreen) it hides.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen && !(G && G.over)) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* ---------- update loop ---------- */
  function update(dt) {
    if (!G) return;
    G.msgT -= dt;
    fxParts = fxParts.filter(function (f) {
      f.t += dt; f.x += f.vx * dt; f.y += f.vy * dt; f.vy += 260 * dt;
      return f.t < f.life;
    });
    var h = HOLES[G.hole];
    if (h.mill && G.phase !== 'roll' && G.phase !== 'replay') G.mill += dt * h.mill.w;
    if (G.balls[G.cur] && G.balls[G.cur].sunk) G.sinkAnim += dt;
    if (G.phase === 'roll' || G.phase === 'replay') { stepRoll(dt); return; }
    if (G.phase === 'holeEnd') {
      G.waitT -= dt;
      if (G.waitT <= 0 && !(mode === 'online' && room && !room.isHost)) nextHole();
      return;
    }
    if (G.phase === 'aim') {
      if (isCpuTurn()) {
        G.cpuT -= dt;
        if (G.cpuT <= 0) {
          var b = G.balls[1];
          shootLive(cpuIntent(G.hole, b.x, b.y, G.mill, level));
        }
        return;
      }
      if (isMyTurn()) {
        var kd = ((keys.ArrowRight || keys.d || keys.D) ? 1 : 0) - ((keys.ArrowLeft || keys.a || keys.A) ? 1 : 0);
        if (kd) G.kAim.a += kd * dt * 2;
        if (G.kAim.charging) G.kAim.p = Math.min(1, G.kAim.p + dt * 0.9);
      }
    }
  }
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online') && (!panelOpen || mode === 'online')) update(dt);
    if (mode === 'online' && room && playing) {
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} }
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && G && !G.over) { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && G && !G.over && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting…', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu, 'waiting');
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
    draw(now / 1000);
  }

  /* Screenshot/test hook: arrange(n) puts a live scene on screen
     (0 solo windmill aim, 1 duo island green, 2 cpu sand hole). */
  function arrange(n) {
    var keepSave = store('save');
    mode = n === 0 ? 'solo' : n === 1 ? 'duo' : 'cpu';
    playing = true; paused = false;
    startEl.classList.add('hidden');
    $('btn-pause').classList.remove('hidden');
    hidePanel();
    newMatch(0);
    if (n === 0) {
      G.hole = 4; G.card = [[2, 3, 3, 2], []]; loadHole();
      G.balls[0].x = 230; G.balls[0].y = 300; G.balls[0].strokes = 1;
      G.mill = 0.6; G.kAim.a = -0.28; G.msgT = 0;
    } else if (n === 1) {
      G.hole = 8; G.card = [[2, 3, 4, 2, 3, 4, 3, 2], [3, 3, 3, 3, 2, 4, 4, 2]]; loadHole();
      G.balls[0].x = 380; G.balls[0].y = 330; G.balls[0].strokes = 1;
      G.balls[1].x = 455; G.balls[1].y = 215; G.balls[1].strokes = 1;
      G.cur = 0; G.kAim.a = -0.35; G.msgT = 0;
    } else {
      G.hole = 2; G.card = [[2, 4], [3, 3]]; loadHole();
      G.balls[0].x = 410; G.balls[0].y = 255; G.balls[0].strokes = 2;
      G.balls[1].x = 300; G.balls[1].y = 390; G.balls[1].strokes = 1;
      G.cur = 0; G.kAim.a = -0.5;
      say('Birdie!', '#ffd166', 99);
    }
    if (keepSave) store('save', keepSave); else store('save', null);
    syncContinue();
    draw(performance.now() / 1000);
  }
  window.__minigolf = {
    arrange: arrange,
    state: function () {
      return G ? {
        mode: mode, phase: G.phase, hole: G.hole, cur: G.cur, over: G.over, winner: G.winner,
        card: G.card.map(function (c) { return c.slice(); }),
        balls: cloneBalls(G.balls), totals: [totalOf(0), totalOf(1)],
        panel: panelKind, mySlot: mySlot, msg: G.msg
      } : null;
    },
    shoot: function (a, p) {
      if (!G || G.phase !== 'aim') return false;
      shootLive({ a: a, p: p, m: G.mill });
      return true;
    },
    aimAtHole: function (p) {
      if (!G || G.phase !== 'aim') return false;
      var h = HOLES[G.hole], b = G.balls[G.cur];
      shootLive({ a: Math.atan2(h.hole[1] - b.y, h.hole[0] - b.x), p: p, m: G.mill });
      return true;
    },
    cpuNow: function () {
      if (!isCpuTurn()) return false;
      var b = G.balls[1];
      shootLive(cpuIntent(G.hole, b.x, b.y, G.mill, level));
      return true;
    },
    fastForward: function () {
      var guard = 0;
      while (G && (G.phase === 'roll' || G.phase === 'replay') && guard++ < 4000) stepRoll(0.25);
      if (G && G.phase === 'holeEnd' && !(mode === 'online' && room && !room.isHost)) { G.waitT = 0; update(0.01); }
      return guard;
    },
    simulate: simulate,
    cpuRound: cpuRound,
    cpuPlan: cpuPlan,
    setLevel: function (v) { level = v; },
    debugSet: function (o) {
      if (!G) return;
      if (o.hole !== undefined) { G.hole = o.hole; loadHole(); }
      if (o.balls) o.balls.forEach(function (b, i) {
        if (b.x !== undefined) G.balls[i].x = b.x;
        if (b.y !== undefined) G.balls[i].y = b.y;
        if (b.strokes !== undefined) G.balls[i].strokes = b.strokes;
        if (b.done !== undefined) G.balls[i].done = b.done;
        if (b.sunk !== undefined) G.balls[i].sunk = b.sunk;
      });
      if (o.card) G.card = o.card;
      if (o.cur !== undefined) G.cur = o.cur;
      if (o.mill !== undefined) G.mill = o.mill;
      G.phase = 'aim'; resetKAim();
    }
  };

  resize();
  newMatch(0);
  playing = false;
  G.hole = 4; loadHole();
  G.balls[0].x = 230; G.balls[0].y = 300; G.mill = 0.6; G.msgT = 0;
  requestAnimationFrame(frame);
})();
