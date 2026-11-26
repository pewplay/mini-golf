// ================================================================
//  MINI GOLF — PewPlay
//  @bg #1f5f3a
//  @accent #ffd166
//  9 buche (campo logico 800×500, ruotato in verticale). Tiro a fionda:
//  trascina all'indietro e rilascia. Sabbia, acqua, mulino, pendenza,
//  respingenti. Massimo 8 colpi per buca.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store } = PP;

  const GAME_ID = 'mini-golf';
  const FW = 800, FH = 500, BR = 9, HR = 14, MAXS = 8;
  const R = (x, y, w, h) => ({ x, y, w, h });
  const HOLES = [
    { par: 2, start: [120, 250], hole: [680, 250], walls: [R(380, 160, 40, 180)] },
    { par: 3, start: [680, 420], hole: [140, 100], walls: [R(280, 0, 520, 330)] },
    { par: 3, start: [100, 410], hole: [700, 100], walls: [R(240, 0, 30, 140), R(530, 360, 30, 140)], sand: [R(300, 160, 220, 190)] },
    { par: 2, start: [100, 250], hole: [700, 250], water: [R(330, 0, 140, 205), R(330, 295, 140, 205)] },
    { par: 3, start: [100, 250], hole: [700, 250], walls: [R(390, 0, 20, 160), R(390, 340, 20, 160)], mill: { x: 400, y: 250, len: 92, w: 1.4 } },
    { par: 4, start: [80, 430], hole: [720, 430], walls: [R(200, 0, 36, 360), R(400, 140, 36, 360), R(600, 0, 36, 360)] },
    { par: 3, start: [100, 90], hole: [700, 90], slope: { r: R(250, 0, 300, 500), ax: 0, ay: 260 }, walls: [R(250, 470, 300, 30)] },
    { par: 2, start: [100, 250], hole: [700, 250], bumpers: [[300, 170, 28], [300, 330, 28], [420, 250, 32], [540, 150, 26], [540, 350, 26], [620, 250, 20]] },
    { par: 3, start: [100, 400], hole: [655, 250], water: [R(550, 90, 210, 35), R(550, 375, 210, 35), R(725, 90, 35, 320), R(550, 90, 35, 125), R(550, 285, 35, 125)], walls: [R(300, 0, 30, 300)] },
  ];

  let holeIdx, strokes, card, ball, last, aiming, sunk, sinkT, banner, bannerT, mill;
  let view = { s: 1, x: 0, y: 0, rot: false };
  let kAim = { a: 0, p: 0, charging: false };

  const H = () => HOLES[holeIdx];

  function start() { holeIdx = 0; card = []; loadHole(); }
  function loadHole() {
    const h = H();
    ball = { x: h.start[0], y: h.start[1], vx: 0, vy: 0, moving: false };
    last = { x: ball.x, y: ball.y };
    strokes = 0; sunk = false; sinkT = 0; aiming = null; mill = 0;
    banner = `Hole ${holeIdx + 1} · Par ${h.par}`; bannerT = 1.6;
    kAim = { a: Math.atan2(h.hole[1] - ball.y, h.hole[0] - ball.x), p: 0, charging: false };
  }

  function shoot(dx, dy, power) {
    if (ball.moving || sunk) return;
    const sp = 60 + power * 900;
    const len = Math.hypot(dx, dy) || 1;
    ball.vx = dx / len * sp; ball.vy = dy / len * sp; ball.moving = true;
    last = { x: ball.x, y: ball.y };
    strokes++;
    sfx.tone(300 + power * 300, 0.07, 'triangle', 0.15); sfx.noise(0.05, 0.15, 2500);
  }

  // ── FISICA ──────────────────────────────────────
  function inRect(x, y, r) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }
  function collideRect(r) {
    const cx = clamp(ball.x, r.x, r.x + r.w), cy = clamp(ball.y, r.y, r.y + r.h);
    const dx = ball.x - cx, dy = ball.y - cy, d = Math.hypot(dx, dy);
    if (d >= BR || (dx === 0 && dy === 0 && !inRect(ball.x, ball.y, r))) return;
    let nx, ny;
    if (d > 0) { nx = dx / d; ny = dy / d; }
    else { // centro dentro il rettangolo: esci dal lato più vicino
      const l = ball.x - r.x, rr = r.x + r.w - ball.x, t = ball.y - r.y, b = r.y + r.h - ball.y, m = Math.min(l, rr, t, b);
      nx = m === l ? -1 : m === rr ? 1 : 0; ny = m === t ? -1 : m === b ? 1 : 0;
    }
    bounce(nx, ny, 0.72);
    ball.x = cx + nx * (BR + 0.5); ball.y = cy + ny * (BR + 0.5);
  }
  function bounce(nx, ny, k) {
    const dot = ball.vx * nx + ball.vy * ny;
    if (dot >= 0) return;
    ball.vx -= (1 + k) * dot * nx; ball.vy -= (1 + k) * dot * ny;
    const sp = Math.abs(dot);
    if (sp > 40) sfx.tone(180 + Math.min(sp, 600) * 0.4, 0.04, 'square', Math.min(0.12, sp / 3000));
  }
  function collideSegment(ax, ay, bx, by, k, vx2 = 0, vy2 = 0) {
    const abx = bx - ax, aby = by - ay;
    const t = clamp(((ball.x - ax) * abx + (ball.y - ay) * aby) / (abx * abx + aby * aby), 0, 1);
    const px = ax + abx * t, py = ay + aby * t;
    const dx = ball.x - px, dy = ball.y - py, d = Math.hypot(dx, dy);
    if (d >= BR + 5 || d === 0) return;
    const nx = dx / d, ny = dy / d;
    ball.vx -= vx2; ball.vy -= vy2;
    bounce(nx, ny, k);
    ball.vx += vx2 * 1.1; ball.vy += vy2 * 1.1;
    ball.x = px + nx * (BR + 5.5); ball.y = py + ny * (BR + 5.5);
  }

  function step(dt) {
    const h = H();
    mill += dt * (h.mill ? h.mill.w : 0);
    if (!ball.moving) return;
    let fr = 0.985;
    if ((h.sand || []).some(r => inRect(ball.x, ball.y, r))) fr = 0.93;
    if (h.slope && inRect(ball.x, ball.y, h.slope.r)) { ball.vx += h.slope.ax * dt; ball.vy += h.slope.ay * dt; }
    const f = Math.pow(fr, dt * 60);
    ball.vx *= f; ball.vy *= f;
    ball.x += ball.vx * dt; ball.y += ball.vy * dt;
    // bordi del campo
    if (ball.x < BR) { ball.x = BR; bounce(1, 0, 0.72); }
    if (ball.x > FW - BR) { ball.x = FW - BR; bounce(-1, 0, 0.72); }
    if (ball.y < BR) { ball.y = BR; bounce(0, 1, 0.72); }
    if (ball.y > FH - BR) { ball.y = FH - BR; bounce(0, -1, 0.72); }
    for (const r of h.walls || []) collideRect(r);
    for (const [bx, by, br] of h.bumpers || []) {
      const dx = ball.x - bx, dy = ball.y - by, d = Math.hypot(dx, dy);
      if (d < br + BR && d > 0) { const nx = dx / d, ny = dy / d; bounce(nx, ny, 1.15); ball.x = bx + nx * (br + BR + 0.5); ball.y = by + ny * (br + BR + 0.5); PP.burst(toScreen(bx, by).x, toScreen(bx, by).y, ['#ff5d8f', '#fff'], 6, 120, 2.5, 0.3, 0); }
    }
    if (h.mill) {
      const { x, y, len } = h.mill;
      for (let k = 0; k < 2; k++) {
        const a = mill + k * Math.PI / 2;
        const ax = x - Math.cos(a) * len, ay = y - Math.sin(a) * len, bx = x + Math.cos(a) * len, by = y + Math.sin(a) * len;
        // velocità della pala nel punto più vicino (approssimata)
        const tx = -Math.sin(a) * h.mill.w * 60, ty = Math.cos(a) * h.mill.w * 60;
        collideSegment(ax, ay, bx, by, 0.6, tx, ty);
      }
    }
    // acqua
    if ((h.water || []).some(r => inRect(ball.x, ball.y, r))) {
      const p = toScreen(ball.x, ball.y);
      PP.burst(p.x, p.y, ['#7fd3ff', '#fff'], 16, 120, 3, 0.6, 200);
      sfx.noise(0.3, 0.2, 1500);
      strokes++;
      banner = 'Water! +1 stroke'; bannerT = 1.2;
      ball.x = last.x; ball.y = last.y; ball.vx = ball.vy = 0; ball.moving = false;
      return;
    }
    // buca
    const dh = Math.hypot(ball.x - h.hole[0], ball.y - h.hole[1]), sp = Math.hypot(ball.vx, ball.vy);
    if (dh < HR && sp < 520) { sink(); return; }
    if (dh < HR + 6 && sp >= 520) { ball.vx *= 0.92; ball.vy *= 0.92; }
    if (sp < 6) { ball.vx = ball.vy = 0; ball.moving = false; if (strokes >= MAXS && !sunk) giveUp(); }
  }

  function sink() {
    const h = H();
    sunk = true; ball.moving = false; ball.vx = ball.vy = 0; sinkT = 0;
    ball.x = h.hole[0]; ball.y = h.hole[1];
    const diff = strokes - h.par;
    const name = strokes === 1 ? 'Hole in one!' : diff <= -2 ? 'Eagle!' : diff === -1 ? 'Birdie!' : diff === 0 ? 'Par' : diff === 1 ? 'Bogey' : diff === 2 ? 'Double bogey' : `+${diff}`;
    banner = name; bannerT = 1.8;
    card.push(strokes);
    const p = toScreen(h.hole[0], h.hole[1]);
    sfx.tone(880, 0.08, 'sine', 0.15); sfx.tone(660, 0.12, 'sine', 0.12, null, 0.08);
    if (diff <= 0) { sfx.win(); PP.burst(p.x, p.y, ['#ffd166', '#fff', '#06d6a0', '#ff5d8f'], 40, 300, 4, 1, 200); }
  }
  function giveUp() { strokes = MAXS; sunk = true; card.push(MAXS); banner = `Max ${MAXS} strokes`; bannerT = 1.6; sinkT = 0; }

  function finishRound() {
    const total = card.reduce((a, b) => a + b, 0), par = HOLES.reduce((a, h) => a + h.par, 0);
    const best = store.get('best', 0), rec = !best || total < best;
    if (rec) store.set('best', total);
    const diff = total - par;
    PP.game.overDelay = 300;
    PP.over(rec ? 'New best round!' : 'Round complete', `${total} strokes (${diff === 0 ? 'even par' : diff > 0 ? `+${diff}` : diff} )\n${card.map((s, i) => `${i + 1}:${s}`).join('  ')}\nBest: ${rec ? total : best}`);
  }

  function update(dt) {
    bannerT = Math.max(0, bannerT - dt);
    for (let i = 0; i < 4; i++) step(dt / 4);
    if (!ball.moving && !sunk && kAim.charging) kAim.p = Math.min(1, kAim.p + dt * 0.9);
    const kd = (PP.keys.ArrowRight || PP.keys.KeyD ? 1 : 0) - (PP.keys.ArrowLeft || PP.keys.KeyA ? 1 : 0);
    if (kd) kAim.a += kd * dt * 2;
    if (sunk) {
      sinkT += dt;
      if (sinkT > 1.9) { holeIdx++; if (holeIdx >= HOLES.length) { holeIdx = HOLES.length - 1; sunk = false; sinkT = -999; finishRound(); } else loadHole(); }
    }
  }

  // ── VISTA ───────────────────────────────────────
  function layout() {
    const top = 56, bottom = 12;
    const rot = PP.H > PP.W * 1.1;
    const w = rot ? FH : FW, h = rot ? FW : FH;
    const s = Math.min((PP.W - 44) / w, (PP.H - top - bottom - 28) / h);
    view = { s, rot, x: (PP.W - w * s) / 2, y: top + 14 + (PP.H - top - bottom - 28 - h * s) / 2 };
  }
  function toScreen(x, y) { return view.rot ? { x: view.x + (FH - y) * view.s, y: view.y + x * view.s } : { x: view.x + x * view.s, y: view.y + y * view.s }; }
  function toField(px, py) { return view.rot ? { x: (py - view.y) / view.s, y: FH - (px - view.x) / view.s } : { x: (px - view.x) / view.s, y: (py - view.y) / view.s }; }
  // vettore schermo → campo (senza traslazione)
  function vecToField(dx, dy) { return view.rot ? { x: dy, y: -dx } : { x: dx, y: dy }; }

  function draw(ctx, W, Hh) {
    layout();
    ctx.fillStyle = '#163d27'; ctx.fillRect(0, 0, W, Hh);
    for (let i = 0; i < 40; i++) { ctx.fillStyle = 'rgba(255,255,255,.03)'; ctx.beginPath(); ctx.arc((i * 137) % W, (i * 89) % Hh, 30 + (i % 5) * 10, 0, 7); ctx.fill(); }
    if (holeIdx === undefined) { holeIdx = 0; card = []; loadHole(); }
    const h = H();
    ctx.save();
    if (view.rot) { ctx.translate(view.x + FH * view.s, view.y); ctx.rotate(Math.PI / 2); ctx.scale(view.s, view.s); }
    else { ctx.translate(view.x, view.y); ctx.scale(view.s, view.s); }
    // bordo e prato a scacchi
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    PP.rr(-14, -14, FW + 28, FH + 28, 18); ctx.fillStyle = '#8a5a2b'; ctx.fill(); ctx.restore();
    ctx.fillStyle = '#3fae5a'; ctx.fillRect(0, 0, FW, FH);
    for (let y = 0; y < FH; y += 50) for (let x = 0; x < FW; x += 50) if ((x + y) / 50 % 2) { ctx.fillStyle = '#48b964'; ctx.fillRect(x, y, 50, 50); }
    if (h.slope) { const r = h.slope.r; ctx.fillStyle = 'rgba(0,0,0,.08)'; ctx.fillRect(r.x, r.y, r.w, r.h); ctx.fillStyle = 'rgba(255,255,255,.35)'; for (let yy = r.y + 40; yy < r.y + r.h; yy += 90) for (let xx = r.x + 40; xx < r.x + r.w; xx += 80) { ctx.beginPath(); ctx.moveTo(xx - 10, yy - 6); ctx.lineTo(xx, yy + 6); ctx.lineTo(xx + 10, yy - 6); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.stroke(); } }
    for (const r of h.sand || []) { PP.rr(r.x, r.y, r.w, r.h, 30); ctx.fillStyle = '#ecd59a'; ctx.fill(); ctx.fillStyle = 'rgba(160,120,60,.25)'; for (let i = 0; i < 60; i++) ctx.fillRect(r.x + 10 + (i * 37) % (r.w - 20), r.y + 10 + (i * 53) % (r.h - 20), 3, 3); }
    for (const r of h.water || []) { ctx.fillStyle = '#2f8fd6'; ctx.fillRect(r.x, r.y, r.w, r.h); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2; for (let yy = r.y + 14; yy < r.y + r.h; yy += 22) { ctx.beginPath(); for (let xx = r.x + 6; xx < r.x + r.w - 6; xx += 4) ctx.lineTo(xx, yy + Math.sin(xx * 0.12 + PP.time * 3) * 3); ctx.stroke(); } }
    // buca e bandierina
    ctx.fillStyle = '#123'; ctx.beginPath(); ctx.arc(h.hole[0], h.hole[1], HR, 0, 7); ctx.fill();
    // bandierina sempre dritta sullo schermo, anche col campo ruotato
    const up = view.rot ? [-1, 0] : [0, -1], rt = view.rot ? [0, -1] : [1, 0];
    const P = (a, b) => [h.hole[0] + up[0] * a + rt[0] * b, h.hole[1] + up[1] * a + rt[1] * b];
    ctx.strokeStyle = '#ddd'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(...P(0, 0)); ctx.lineTo(...P(60, 0)); ctx.stroke();
    ctx.fillStyle = '#ff5d5d'; ctx.beginPath(); ctx.moveTo(...P(60, 0)); ctx.lineTo(...P(50, 30 + Math.sin(PP.time * 4) * 3)); ctx.lineTo(...P(40, 0)); ctx.fill();
    for (const r of h.walls || []) { ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.fillRect(r.x + 4, r.y + 5, r.w, r.h); ctx.fillStyle = '#a0682f'; ctx.fillRect(r.x, r.y, r.w, r.h); ctx.fillStyle = 'rgba(255,255,255,.15)'; ctx.fillRect(r.x, r.y, r.w, 4); }
    for (const [bx, by, br] of h.bumpers || []) { PP.circle(bx + 3, by + 4, br, 'rgba(0,0,0,.2)'); PP.circle(bx, by, br, '#ff5d8f'); PP.circle(bx, by, br * 0.6, '#ffc2d6'); }
    if (h.mill) {
      const { x, y, len } = h.mill;
      ctx.lineCap = 'round';
      for (let k = 0; k < 2; k++) { const a = mill + k * Math.PI / 2; ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = 14; ctx.beginPath(); ctx.moveTo(x - Math.cos(a) * len + 4, y - Math.sin(a) * len + 5); ctx.lineTo(x + Math.cos(a) * len + 4, y + Math.sin(a) * len + 5); ctx.stroke(); ctx.strokeStyle = '#f1f1f1'; ctx.lineWidth = 10; ctx.beginPath(); ctx.moveTo(x - Math.cos(a) * len, y - Math.sin(a) * len); ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); ctx.stroke(); }
      PP.circle(x, y, 12, '#c0392b');
    }
    // mira
    if (PP.state === 'playing' && !ball.moving && !sunk) {
      let dir = null, pw = 0;
      if (aiming && aiming.cur) { const d = vecToField(aiming.sx - aiming.cur.x, aiming.sy - aiming.cur.y); const len = Math.hypot(d.x, d.y); if (len > 6) { dir = { x: d.x / len, y: d.y / len }; pw = clamp(len / (170 * view.s), 0, 1); } }
      else if (kAim.charging || PP.keys) { dir = { x: Math.cos(kAim.a), y: Math.sin(kAim.a) }; pw = kAim.charging ? kAim.p : 0.25; if (aiming) dir = null; }
      if (dir) {
        ctx.setLineDash([6, 8]); ctx.lineWidth = 4; ctx.strokeStyle = pw > 0.85 ? '#ff6b6b' : '#fff';
        ctx.beginPath(); ctx.moveTo(ball.x, ball.y); ctx.lineTo(ball.x + dir.x * (40 + pw * 220), ball.y + dir.y * (40 + pw * 220)); ctx.stroke(); ctx.setLineDash([]);
        PP.circle(ball.x + dir.x * (40 + pw * 220), ball.y + dir.y * (40 + pw * 220), 6, pw > 0.85 ? '#ff6b6b' : '#fff');
      }
    }
    // pallina
    let br = BR;
    if (sunk) br = BR * Math.max(0, 1 - sinkT * 2);
    if (br > 0.5) { PP.circle(ball.x + 2, ball.y + 3, br, 'rgba(0,0,0,.25)'); const g = ctx.createRadialGradient(ball.x - 3, ball.y - 3, 1, ball.x, ball.y, br); g.addColorStop(0, '#fff'); g.addColorStop(1, '#d6dbe3'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ball.x, ball.y, br, 0, 7); ctx.fill(); }
    ctx.restore();
    PP.drawFx();
    if (PP.state === 'menu') return;
    // HUD
    const tot = card.reduce((a, b) => a + b, 0) + (sunk ? 0 : strokes), parSoFar = HOLES.slice(0, holeIdx + (sunk ? 1 : 0)).reduce((a, x) => a + x.par, 0);
    PP.text(`Hole ${holeIdx + 1}/9 · Par ${h.par}`, 14, 22, 15, '#fff', 'left', 800);
    PP.text(`Strokes ${strokes} · Total ${tot}${parSoFar ? ` (${tot - parSoFar >= 0 ? '+' : ''}${tot - parSoFar})` : ''}`, 14, 42, 12, 'rgba(255,255,255,.75)', 'left', 600);
    if (bannerT > 0) { ctx.globalAlpha = Math.min(1, bannerT * 2); ctx.font = `900 ${Math.max(26, 40 * view.s)}px ${PP.FONT}`; const tw = ctx.measureText(banner).width + 40; PP.rr(W / 2 - tw / 2, Hh / 2 - 34, tw, 68, 18); ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fill(); PP.text(banner, W / 2, Hh / 2 + 2, Math.max(26, 40 * view.s), '#ffd166', 'center', 900); ctx.globalAlpha = 1; }
  }

  // ── INPUT ───────────────────────────────────────
  function pointerDown(p) { if (ball.moving || sunk) return; aiming = { sx: p.x, sy: p.y, cur: null }; }
  function pointerMove(p) { if (aiming) aiming.cur = p; }
  function pointerUp(p) {
    if (!aiming) return;
    const a = aiming; aiming = null;
    if (!a.cur) return;
    const d = vecToField(a.sx - p.x, a.sy - p.y), len = Math.hypot(d.x, d.y);
    if (len < 8 * 1) return;
    shoot(d.x, d.y, clamp(len / (170 * view.s), 0.05, 1));
  }
  function keyDown(code) { if (code === 'Space' && !ball.moving && !sunk) { kAim.charging = true; } }
  function keyUp(code) { if (code === 'Space' && kAim.charging) { kAim.charging = false; shoot(Math.cos(kAim.a), Math.sin(kAim.a), Math.max(0.08, kAim.p)); kAim.p = 0; } }

  function demo(n) {
    holeIdx = [0, 4, 8, 2][n]; card = [2, 3, 3, 2, 4, 4, 3, 2].slice(0, holeIdx); loadHole(); bannerT = 0;
    if (n === 1) { ball.x = 230; ball.y = 300; strokes = 1; aiming = null; kAim.a = -0.3; mill = 0.6; }
    if (n === 2) { ball.x = 380; ball.y = 330; strokes = 1; aiming = null; kAim.a = -0.55; }
    if (n === 3) { ball.x = 520; ball.y = 200; strokes = 2; banner = 'Birdie!'; bannerT = 99; sunk = false; }
    PP.game.update = () => {};
  }

  function icon(c, S) {
    c.fillStyle = '#3fae5a'; c.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += S / 8) for (let x = 0; x < S; x += S / 8) if (Math.round((x + y) / (S / 8)) % 2) { c.fillStyle = '#48b964'; c.fillRect(x, y, S / 8, S / 8); }
    c.fillStyle = '#123'; c.beginPath(); c.ellipse(S * 0.56, S * 0.66, S * 0.07, S * 0.045, 0, 0, 7); c.fill();
    c.strokeStyle = '#eee'; c.lineWidth = S * 0.015; c.beginPath(); c.moveTo(S * 0.56, S * 0.66); c.lineTo(S * 0.56, S * 0.26); c.stroke();
    c.fillStyle = '#ff5d5d'; c.beginPath(); c.moveTo(S * 0.56, S * 0.26); c.lineTo(S * 0.74, S * 0.32); c.lineTo(S * 0.56, S * 0.38); c.fill();
    const g = c.createRadialGradient(S * 0.36, S * 0.6, 2, S * 0.38, S * 0.62, S * 0.06); g.addColorStop(0, '#fff'); g.addColorStop(1, '#d6dbe3');
    c.fillStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.arc(S * 0.39, S * 0.64, S * 0.05, 0, 7); c.fill();
    c.fillStyle = g; c.beginPath(); c.arc(S * 0.38, S * 0.62, S * 0.05, 0, 7); c.fill();
  }

  const realUpdate = update;
  PP.run({
    id: GAME_ID,
    title: 'Mini Golf',
    intro: 'Nine fun holes with sand, water, a windmill and bumpers.\nDrag back from anywhere and release to putt.',
    bestText: () => { const b = store.get('best', 0); return b ? `Best round: ${b} strokes (par ${HOLES.reduce((a, h) => a + h.par, 0)})` : `Par ${HOLES.reduce((a, h) => a + h.par, 0)}`; },
    pauseText: () => `Hole ${holeIdx + 1} · Total ${card.reduce((a, b) => a + b, 0) + strokes}`,
    start() { PP.game.update = realUpdate; start(); },
    update, draw, pointerDown, pointerMove, pointerUp, keyDown, keyUp, demo, icon,
  });
})();
