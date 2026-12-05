// Sherlock on the phone (2026-11-18).
// A small web server inside Sherlock. The phone opens it in its browser.
//   Home Wi-Fi (192.168.x.x, 10.x, 172.16-31.x) -> full control: Sherlock chat, terminal typing, start an AI.
//   Tailscale (100.64-127.x.x, fd7a:115c:a1e0::)   -> full control too (2026-11-18: The user wants all of Sherlock
//     from the phone when away). Tailscale only joins his own signed-in devices, and the key is still needed.
//   Any other address                               -> refused.
// Every phone also needs the pairing key (in the link Sherlock gives). The key lives in Sherlock's
// userData folder, never in the project or git. "New key" makes old links stop working.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const PORT = 4791;
const BACKLOG = 96 * 1024;  // terminal output kept for a phone that joins late

function ipv4(addr) { const m = String(addr || '').replace(/^::ffff:/, '').match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/); return m ? m.slice(1).map(Number) : null; }
function zoneOf(addr) {
  const a = String(addr || '').replace(/^::ffff:/, '');
  if (a === '::1') return 'full';
  if (/^fd7a:115c:a1e0:/i.test(a)) return 'full';
  const p = ipv4(a);
  if (!p) return '';
  if (p[0] === 127) return 'full';
  if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return 'full';    // Tailscale (CGNAT range): his own devices only
  if (p[0] === 10 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31)) return 'full';
  return '';
}
// The laptop's own addresses: home Wi-Fi first, then Tailscale. Virtual adapters are skipped.
function addresses() {
  const lan = []; const ts = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const x of list || []) {
      if (x.family !== 'IPv4' || x.internal) continue;
      if (/^100\./.test(x.address) && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(x.address)) { ts.push(x.address); continue; }
      if (/vEthernet|VirtualBox|VMware|Hyper-V|WSL|Loopback|Bluetooth/i.test(name) || x.address.endsWith('.56.1')) continue;
      if (zoneOf(x.address) === 'full') lan.push(x.address);
    }
  }
  return { lan, ts };
}

// sherlock (2026-11-18): { summary(), stop(id) } so the phone can see Sherlock HQ numbers and stop a task.
function createMobileServer({ userData, staticDir, xtermDir, onCommand, writeTerminal, resizeTerminal = () => false, pc = null, sherlock = null, spy = null, brainPath = '', status, log = () => {}, planDecide = () => false, openPlans = () => [] }) {
  const keyFile = path.join(userData, 'mobile-key.txt');
  let key = '';
  try { key = fs.readFileSync(keyFile, 'utf8').trim(); } catch {}
  if (!/^[A-Za-z0-9_-]{32,}$/.test(key)) { key = crypto.randomBytes(24).toString('base64url'); fs.mkdirSync(userData, { recursive: true }); fs.writeFileSync(keyFile, key, 'utf8'); }

  const clients = new Set();
  let term = { id: '', profile: '', cwd: '', running: false, backlog: '', cols: 110, rows: 30 };
  let phoneSized = false;   // the terminal is sized for the phone right now
  const chat = [];   // last messages of the desktop Sherlock chat
  const tasks = new Map(); // live Sherlock tasks
  let agent = null;        // the AI at work right now, for a phone that joins late
  let server = null;

  // (2026-11-28) review fix 11: compare byte lengths, so non-ASCII input cannot make timingSafeEqual throw (500).
  const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  const cookieKey = (req) => (String(req.headers.cookie || '').match(/(?:^|;\s*)sherlock_k=([A-Za-z0-9_-]+)/) || [])[1] || '';
  // Only plain IPs, localhost or Tailscale names as Host: blocks DNS-rebinding tricks from web pages.
  const goodHost = (h) => /^(\[[0-9a-f:]+\]|\d+\.\d+\.\d+\.\d+|localhost|[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net)(:\d+)?$/i.test(String(h || ''));

  function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...extra });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  }
  function broadcast(type, data) {
    const line = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of clients) { try { c.write(line); } catch { clients.delete(c); } }
  }
  function body(req, max = 40000) {
    return new Promise((resolve, reject) => {
      let size = 0; const parts = [];
      req.on('data', (d) => { size += d.length; if (size > max) { reject(new Error('too big')); req.destroy(); } else parts.push(d); });
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { reject(new Error('bad json')); } });
    });
  }
  const files = {
    '/': [path.join(staticDir, 'mobile.html'), 'text/html; charset=utf-8'],
    '/xterm.js': [path.join(xtermDir, 'xterm', 'lib', 'xterm.js'), 'text/javascript'],
    '/xterm.css': [path.join(xtermDir, 'xterm', 'css', 'xterm.css'), 'text/css'],
    '/fit.js': [path.join(xtermDir, 'addon-fit', 'lib', 'addon-fit.js'), 'text/javascript'],
  };

  async function handle(req, res) {
    const zone = zoneOf(req.socket.remoteAddress);
    if (!zone || !goodHost(req.headers.host)) return send(res, 403, 'Not allowed from this network.', 'text/plain');
    const url = new URL(req.url, 'http://x');
    // Pairing: the link carries ?k=KEY once; it becomes a cookie and the key leaves the address bar.
    const q = url.searchParams.get('k') || '';
    if (q && same(q, key)) return send(res, 302, '', 'text/plain', { location: '/', 'set-cookie': `sherlock_k=${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000` });
    const ck = cookieKey(req);
    if (!ck || !same(ck, key)) return send(res, 401, '<!doctype html><meta name=viewport content="width=device-width"><body style="font:16px system-ui;background:#05070d;color:#cfe;padding:24px">Open the pairing link from Sherlock on your laptop (Network page &gt; Phone).</body>', 'text/html; charset=utf-8');

    if (url.pathname === '/favicon.ico') return send(res, 204, '');
    if (req.method === 'GET' && files[url.pathname]) {
      const [file, type] = files[url.pathname];
      try { return send(res, 200, fs.readFileSync(file), type, url.pathname === '/' ? { 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:" } : {}); } catch { return send(res, 404, 'Missing file.', 'text/plain'); }
    }
    // A fresh picture of the laptop screen (JPEG). Only for a paired phone; never stored.
    if (req.method === 'GET' && url.pathname === '/api/screen') {
      if (!pc) return send(res, 404, 'No screen.', 'text/plain');
      try { return send(res, 200, await pc.screenshot(Math.min(2400, Math.max(600, Number(url.searchParams.get('w')) || 1600))), 'image/jpeg'); }
      catch (e) { return send(res, 500, e.message, 'text/plain'); }
    }
    // Sherlock HQ in short for the phone: numbers and which helpers are ready (no task text).
    // (2026-12-05) The quick-action buttons: apps, sites and the user's own folders (pc-actions.cjs lists).
    if (req.method === 'GET' && url.pathname === '/api/pc-lists') return pc ? send(res, 200, pc.lists()) : send(res, 404, { error: 'No PC actions.' });
    if (req.method === 'GET' && url.pathname === '/api/sherlock') {
      if (!sherlock) return send(res, 404, { error: 'No Sherlock.' });
      try { return send(res, 200, await sherlock.summary()); } catch (e) { return send(res, 500, { error: e.message }); }
    }
    // (2026-11-22) Obsidian phone vault: the laptop's core notes and newest memory notes, for "From laptop/" on the phone.
    if (req.method === 'GET' && url.pathname === '/api/vault/pull') {
      if (!brainPath) return send(res, 404, { error: 'No second brain.' });
      return send(res, 200, { notes: vaultPull() });
    }
    // (2026-11-30) Kaggle Spy: status for the phone (never the key or the address).
    if (req.method === 'GET' && url.pathname === '/api/kaggle-spy') {
      if (!spy) return send(res, 404, { error: 'No Kaggle Spy.' });
      try { return send(res, 200, phoneSpy(spy.status())); } catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write(`event: hello\ndata: ${JSON.stringify({ zone, term: { ...term, backlog: undefined }, backlog: term.backlog, chat, tasks: [...tasks.values()], agent, status: safeStatus(), plans: openPlans() })}\n\n`);
      clients.add(res);
      const ping = setInterval(() => { try { res.write(`event: status\ndata: ${JSON.stringify(safeStatus())}\n\n`); } catch {} }, 5000);
      req.on('close', () => {
        clearInterval(ping); clients.delete(res);
        // The last phone left while the terminal was phone-sized: give it back to the laptop.
        if (!clients.size && phoneSized) { phoneSized = false; onCommand({ type: 'refit' }); }
      });
      return;
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
      // Watch-only away from home: the server refuses, whatever the page tries.
      if (zone !== 'full') return send(res, 403, { error: 'Watch only: you are not on the home network.' });
      if (req.headers['x-sherlock'] !== '1') return send(res, 403, { error: 'Bad request.' });
      let b; try { b = await body(req, url.pathname === '/api/vault/push' ? 700000 : url.pathname === '/api/kaggle-spy/chat' ? 120000 : 40000); } catch (e) { return send(res, 400, { error: e.message }); }
      // (2026-11-22) A changed note from the Obsidian phone vault. Written ONLY into second-brain/Phone/.
      if (url.pathname === '/api/vault/push') {
        if (!brainPath || typeof b.name !== 'string' || typeof b.text !== 'string' || b.text.length > 300000) return send(res, 400, { error: 'Bad note.' });
        return send(res, 200, vaultPush(b.name, b.text));
      }
      if (url.pathname === '/api/term') {
        if (typeof b.data !== 'string' || b.data.length > 4000) return send(res, 400, { error: 'Bad input.' });
        return send(res, 200, { ok: writeTerminal(b.data) });
      }
      if (url.pathname === '/api/chat') {
        const text = String(b.text || '').trim().slice(0, 4000);
        if (!text) return send(res, 400, { error: 'Empty.' });
        onCommand({ type: 'chat', text, voice: b.voice === true }); return send(res, 200, { ok: true });
      }
      // Quick laptop actions (pc-actions.cjs): only names from its fixed lists can run.
      if (url.pathname === '/api/pc') {
        if (!pc || typeof b.action !== 'string' || b.action.length > 20 || String(b.arg || '').length > 200) return send(res, 400, { error: 'Bad input.' });
        try { return send(res, 200, await pc.run(b.action, String(b.arg || ''))); } catch (e) { return send(res, 200, { ok: false, reply: e.message }); }
      }
      // Size the terminal for the phone (Claude Code redraws to fit), or give it back to the laptop.
      if (url.pathname === '/api/term-size') {
        if (b.laptop) { phoneSized = false; onCommand({ type: 'refit' }); return send(res, 200, { ok: true }); }
        const cols = Math.round(Number(b.cols)), rows = Math.round(Number(b.rows));
        if (!(cols >= 30 && cols <= 240 && rows >= 8 && rows <= 80)) return send(res, 400, { error: 'Bad size.' });
        phoneSized = true; return send(res, 200, { ok: resizeTerminal(cols, rows) });
      }
      if (url.pathname === '/api/start') {
        if (!['claude', 'codex', 'hermes', 'shell'].includes(b.profile)) return send(res, 400, { error: 'Unknown AI.' });
        onCommand({ type: 'start', profile: b.profile }); return send(res, 200, { ok: true });
      }
      if (url.pathname === '/api/task-stop') {
        const id = String(b.id || '');
        if (!sherlock || !id || id.length > 80) return send(res, 400, { error: 'Bad input.' });
        return send(res, 200, { ok: !!sherlock.stop(id) });
      }
      // (2026-12-05) Plan approval gate: The user answers a Claude Code plan from the phone (claude-hooks.cjs).
      if (url.pathname === '/api/plan') {
        const choice = String(b.choice || '');
        if (typeof b.pid !== 'string' || b.pid.length > 40 || !['approve', 'approveEdits', 'revise', 'terminal'].includes(choice)) return send(res, 400, { error: 'Bad input.' });
        return send(res, 200, { ok: planDecide(b.pid, choice, String(b.comment || '').slice(0, 4000)) });
      }
      if (url.pathname === '/api/stop') { onCommand({ type: 'stop-terminal' }); return send(res, 200, { ok: true }); }
      // (2026-11-30) Kaggle Spy from the phone: start, stop, and chat. The whole reply comes back at once; nothing is stored.
      if (url.pathname.startsWith('/api/kaggle-spy/')) {
        if (!spy) return send(res, 404, { error: 'No Kaggle Spy.' });
        const what = url.pathname.slice('/api/kaggle-spy/'.length);
        try {
          if (what === 'start') return send(res, 200, phoneSpy(await spy.start(b.mode === 'fast' ? 'fast' : 'best')));
          if (what === 'stop') return send(res, 200, phoneSpy(await spy.stop()));
          if (what === 'chat') {
            const messages = (Array.isArray(b.messages) ? b.messages : []).slice(-16)
              .map((m) => ({ role: m?.role === 'assistant' ? 'assistant' : 'user', content: String(m?.content || '').slice(0, 6000) }));
            return send(res, 200, { ok: true, text: await spy.chat(messages) });
          }
        } catch (e) { return send(res, 200, { ok: false, error: e.message, blocked: !!e.blocked }); }
        return send(res, 404, { error: 'Unknown.' });
      }
      return send(res, 404, { error: 'Unknown.' });
    }
    return send(res, 404, 'Not found.', 'text/plain');
  }

  // ---- Obsidian phone vault (2026-11-22) ----
  const PHONE_DIR = 'Phone';
  const core = () => ['Sherlock Core', require('./user-profile.cjs').aboutNote(), 'Rules for every AI', 'Sherlock Master', 'Projects', 'Repos', 'Inbox'];
  function vaultPush(name, text) {
    // "Daily/2026-11-22.md" -> "Daily - 2026-11-22.md": one flat folder, safe file names, no way out of Phone/.
    const flat = String(name).replace(/\.md$/i, '').split(/[\\/]+/).filter((x) => x && x !== '.' && x !== '..').join(' - ')
      .replace(/[<>:"|?*\x00-\x1f]/g, '-').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 120);
    if (!flat) return { ok: false };
    const dir = path.join(brainPath, PHONE_DIR);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, flat + '.md');
    if (path.dirname(file) !== dir) return { ok: false };
    let old = null; try { old = fs.readFileSync(file, 'utf8'); } catch {}
    if (old !== text) { fs.writeFileSync(file, text, 'utf8'); log(`Phone vault: ${flat}.md`); }
    // The hub note links every phone note, so none is a lost note in the graph.
    const hub = path.join(brainPath, 'Phone vault.md');
    let h = ''; try { h = fs.readFileSync(hub, 'utf8'); } catch {
      h = '# Phone vault\n\nNotes written in Obsidian on the phone. The Sherlock app copies them into `Phone/` when the phone finds the laptop on the home Wi-Fi.\nWritten by the Sherlock phone app ([[Claude Code]] built it). Part of [[Sherlock Master]]. See [[Sherlock Core]].\n\n## Notes\n';
    }
    if (!h.includes(`[[${flat}]]`)) fs.writeFileSync(hub, h.replace(/\s*$/, '\n') + `- [[${flat}]]\n`, 'utf8');
    return { ok: true, changed: old !== text };
  }
  function vaultPull() {
    const out = [];
    const add = (file, name) => { try { const t = fs.readFileSync(file, 'utf8'); if (t.length <= 120000) out.push({ name, text: t }); } catch {} };
    for (const n of core()) add(path.join(brainPath, n + '.md'), n);
    try {
      const mem = path.join(brainPath, 'Memory');
      fs.readdirSync(mem).filter((f) => f.endsWith('.md')).map((f) => ({ f, t: fs.statSync(path.join(mem, f)).mtimeMs }))
        .sort((a, b) => b.t - a.t).slice(0, 20).forEach(({ f }) => add(path.join(mem, f), f.slice(0, -3)));
    } catch {}
    return out;
  }

  // What the phone may see about Kaggle Spy: no key, no address.
  function phoneSpy(s) { return { on: !!s?.on, ready: !!s?.ready, stage: s?.stage || 'off', text: s?.text || 'Off', pct: s?.pct, mode: s?.mode || 'best', model: s?.model || '', minutes: s?.minutes || 0, idleLimit: s?.idleLimit || 20, error: s?.error || null }; }
  function safeStatus() { try { return status(); } catch { return {}; } }

  return {
    start() {
      if (server) return;
      server = http.createServer((req, res) => { handle(req, res).catch(() => { try { send(res, 500, { error: 'Server error.' }); } catch {} }); });
      server.on('error', (e) => { log(`Phone server: ${e.message}`); server = null; });
      server.listen(PORT, '0.0.0.0', () => log(`Phone server on port ${PORT}`));
    },
    stop() { try { server?.close(); } catch {} server = null; for (const c of clients) { try { c.end(); } catch {} } clients.clear(); },
    info() { const a = addresses(); return { port: PORT, running: !!server, phones: clients.size, home: a.lan.map((ip) => `http://${ip}:${PORT}/?k=${key}`), away: a.ts.map((ip) => `http://${ip}:${PORT}/?k=${key}`) }; },
    newKey() { key = crypto.randomBytes(24).toString('base64url'); fs.writeFileSync(keyFile, key, 'utf8'); for (const c of clients) { try { c.end(); } catch {} } clients.clear(); return this.info(); },
    // Events from the main process.
    terminalStarted({ id, profile, cwd, cols, rows }) { term = { id, profile, cwd, running: true, backlog: '', cols: cols || 110, rows: rows || 30 }; phoneSized = false; broadcast('term-start', { id, profile, cwd, cols: term.cols, rows: term.rows }); },
    terminalSize({ id, cols, rows }) { if (id !== term.id) return; term.cols = cols; term.rows = rows; broadcast('term-size', { cols, rows }); },
    showScreen() { broadcast('screen', { at: Date.now() }); },
    terminalData({ id, data }) { if (id !== term.id) return; term.backlog = (term.backlog + data).slice(-BACKLOG); if (clients.size) broadcast('term', data); },
    terminalExit({ id }) { if (id !== term.id) return; term.running = false; broadcast('term-exit', { id }); },
    chatLine(role, content) { const m = { role: String(role).slice(0, 12), content: String(content || '').slice(0, 4000) }; chat.push(m); if (chat.length > 40) chat.shift(); broadcast('chat', m); },
    taskEvent(ev) {
      if (!ev?.id) return;
      const t = tasks.get(ev.id) || { id: ev.id, label: '', text: '', state: 'running', at: Date.now() };
      if (ev.label) t.label = ev.label;
      if (ev.type === 'progress' && ev.text) t.text = String(ev.text).slice(-300);
      if (ev.type === 'done' || ev.type === 'error') { t.state = ev.type; setTimeout(() => tasks.delete(ev.id), 10 * 60000); }
      t.at = Date.now(); tasks.set(ev.id, t); broadcast('task', t);
    },
    agentUse(d) { agent = d?.state === 'start' ? d : null; broadcast('agent', d); },
    planShow(p) { broadcast('plan', p); },
    planClosed(pid) { broadcast('plan-closed', { pid }); },
    spyStatus(s) { if (clients.size) broadcast('kspy', phoneSpy(s)); },
  };
}

module.exports = { createMobileServer, zoneOf };
