// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// mini-golf online relay, finto Firebase semantica RTDB vera, diretto off.
// Partita completa 9 buche + rivincita doppio consenso (ospite accetta per primo, primo scambiato) giocata fino in fondo.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 640 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => {
    delete window.RTCPeerConnection;
    try { localStorage.setItem('mini-golf:muted', 'true'); } catch (e) {}
  });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logs.push(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logs.push(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');
  await sleep(2500);

  const dom = p => p.evaluate(() => {
    let st = null, stErr = null;
    try { st = window.__minigolf ? window.__minigolf.state() : null; } catch (e) { stErr = e.message; }
    return {
      sr: document.getElementById('sr-status').textContent,
      panel: !document.getElementById('overlay').classList.contains('hidden'),
      panelName: document.getElementById('ov-name').textContent,
      panelText: document.getElementById('ov-text').textContent,
      st, stErr,
    };
  });
  console.log('join HOST', JSON.stringify(await dom(host)));
  console.log('join GUEST', JSON.stringify(await dom(guest)));
  console.log('errors at join', logs.length); logs.slice(0, 5).forEach(l => console.log(l));

  async function playMatch(label, timeoutMs) {
    const t0 = Date.now();
    let putts = 0, firstPutter = null, stuck = 0, lastSig = '';
    while (Date.now() - t0 < timeoutMs) {
      await host.evaluate(() => window.__minigolf.fastForward()).catch(() => {});
      await guest.evaluate(() => window.__minigolf.fastForward()).catch(() => {});
      const h = await dom(host), g = await dom(guest);
      if (h.st && g.st && h.st.over && g.st.over && h.panel && g.panel) {
        console.log(label, 'ms', Date.now() - t0, 'putts', putts, 'firstPutter slot', firstPutter);
        console.log(label, 'HOST totals', JSON.stringify(h.st.totals), 'card', JSON.stringify(h.st.card), 'winner', h.st.winner, '|', h.panelName, '|', h.sr);
        console.log(label, 'GUEST totals', JSON.stringify(g.st.totals), 'card', JSON.stringify(g.st.card), 'winner', g.st.winner, '|', g.panelName, '|', g.sr);
        return { h, g, putts, firstPutter };
      }
      const hAim = h.st && !h.st.over && h.st.phase === 'aim' && h.st.cur === h.st.mySlot && !h.panel;
      const gAim = g.st && !g.st.over && g.st.phase === 'aim' && g.st.cur === g.st.mySlot && !g.panel;
      if (hAim || gAim) {
        const page = hAim ? host : guest;
        const ok = await page.evaluate(() => window.__minigolf.aimAtHole(0.42)).catch(() => false);
        if (ok) {
          if (firstPutter === null) firstPutter = hAim ? 0 : 1;
          putts++;
          if (putts % 20 === 0) console.log(label, 'putt', putts, 'hole', (h.st.hole + 1), 'HOST sr:', h.sr, '|| GUEST sr:', g.sr, 'errors', logs.length);
        }
      }
      const sig = JSON.stringify([h.st && [h.st.hole, h.st.phase, h.st.cur, h.st.balls], g.st && [g.st.hole, g.st.phase, g.st.cur], h.panel, g.panel]);
      if (sig === lastSig) { if (++stuck > 80) { console.log(label, 'STUCK putts', putts, JSON.stringify(h), JSON.stringify(g)); return null; } }
      else { stuck = 0; lastSig = sig; }
      await sleep(150);
    }
    console.log(label, 'TIMEOUT putts', putts, JSON.stringify(await dom(host)), JSON.stringify(await dom(guest)));
    return null;
  }

  const m1 = await playMatch('match1', 300000);
  let m2 = null, rematchStarted = false;
  if (m1) {
    await guest.click('#ov-primary'); // guest accepts first
    await sleep(800);
    const gWait = await dom(guest);
    console.log('rematch guest waiting panel:', gWait.panel, '|', gWait.panelName);
    await host.click('#ov-primary');
    for (let i = 0; i < 80 && !rematchStarted; i++) {
      const h = await dom(host), g = await dom(guest);
      rematchStarted = !h.panel && !g.panel && h.st && g.st && !h.st.over && !g.st.over
        && h.st.hole === 0 && g.st.hole === 0 && g.st.cur === 1 && g.st.phase === 'aim'
        && JSON.stringify(g.st.totals) === '[0,0]';
      if (!rematchStarted) await sleep(300);
    }
    console.log('rematch started (hole1, 0-0, guest putts first):', rematchStarted,
      JSON.stringify(await dom(host)), JSON.stringify(await dom(guest)));
    if (rematchStarted) m2 = await playMatch('match2', 300000);
  }

  const mirrored = m => m && JSON.stringify(m.h.st.card) === JSON.stringify(m.g.st.card)
    && JSON.stringify(m.h.st.totals) === JSON.stringify(m.g.st.totals)
    && m.h.st.winner === m.g.st.winner
    && m.h.st.card[0].filter(Boolean).length === 9 && m.h.st.card[1].filter(Boolean).length === 9;
  const ok = !!(m1 && m2 && rematchStarted && mirrored(m1) && mirrored(m2)
    && m1.firstPutter === 0 && m2.firstPutter === 1);
  console.log('mirrored complete:', ok,
    'm1 totals', m1 && JSON.stringify(m1.h.st.totals), 'winner', m1 && m1.h.st.winner, 'putts', m1 && m1.putts,
    'm2 totals', m2 && JSON.stringify(m2.h.st.totals), 'winner', m2 && m2.h.st.winner, 'putts', m2 && m2.putts);
  console.log('ERRORS', logs.length);
  logs.slice(0, 20).forEach(l => console.log(l));
  await browser.close();
  server.close();
  process.exit(ok && logs.length === 0 ? 0 : 1);
})().catch(e => { console.error('FATAL', e); logs.slice(0, 20).forEach(l => console.log(l)); process.exit(2); });
