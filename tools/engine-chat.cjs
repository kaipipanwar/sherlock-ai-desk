'use strict';
// Engine chat for a Sherlock terminal tab.  node engine-chat.cjs qwen|spy [--dry]
//   qwen : Qwen 27B on this PC (colibri, port 8000). Private. Loads on the first question, stops after 5 idle minutes.
//   spy  : Kaggle Spy (uncensored Qwen 27B on Kaggle GPUs). Not for private words.
//   --dry: fake engine that echoes after 2 s (tests the screen only; nothing is started).
// Reuses control-center/deep-think.cjs (fit, MAX_PROMPT_CHARS) and control-center/kaggle/spy.cjs + privacy-gate.cjs.
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { execFile } = require('child_process');

const ROOT = require('./app-dir.cjs')();   // the app's code: next to tools, or where the installed app says it is
const args = process.argv.slice(2);
const ENGINE = args.find((a) => a === 'qwen' || a === 'spy');
const DRY = args.includes('--dry');
if (!ENGINE) { console.log('Use: node engine-chat.cjs qwen   or   node engine-chat.cjs spy   (add --dry to test)'); process.exit(0); }

// ---------- look ----------
const c = (n, s) => `\x1b[38;5;${n}m${s}\x1b[0m`;
const say = (s = '') => process.stdout.write(s + '\n');
const red = (s) => say(c(203, s));
const dim = (s) => say(c(244, s));
const plain = (e) => String(e && e.message ? e.message : e).split('\n')[0].slice(0, 220);
const YOU = c(114, 'you › ');
const TAG = ENGINE === 'qwen' ? c(75, 'qwen › ') : c(213, 'spy › ');
const BANNER = ENGINE === 'qwen'
  ? c(75, 'Qwen 27B · this PC · private · slow (1-10 min per answer)')
  : c(213, 'Kaggle Spy · Qwen 27B uncensored on Kaggle GPUs · not for private words');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_TURNS = 6;            // last 6 turns = 12 messages
let history = [];               // [{role, content}]
const trimHistory = () => { if (history.length > MAX_TURNS * 2) history = history.slice(-MAX_TURNS * 2); };

// ---------- waiting line ----------
let waitTimer = null, waitStart = 0, waitLabel = '';
function waitOn(label) {
  waitOff(); waitStart = Date.now(); waitLabel = label;
  const draw = () => process.stdout.write(`\r\x1b[K${c(244, `  ${waitLabel}… ${Math.round((Date.now() - waitStart) / 1000)} s`)}`);
  draw(); waitTimer = setInterval(draw, 1000);
}
function waitOff() { if (waitTimer) { clearInterval(waitTimer); waitTimer = null; process.stdout.write('\r\x1b[K'); } }

// ---------- streaming helpers ----------
// Qwen may print its thinking before the answer ("...</think>answer"). Hide the thinking, show only the answer.
function makeThinkFilter(emit) {
  let buf = '', mode = 'probe', total = '';
  return {
    push(d) {
      total += d;
      if (mode === 'answer') { emit(d); return; }
      buf += d;
      const end = buf.indexOf('</think>');
      if (end >= 0) { mode = 'answer'; const rest = buf.slice(end + 8).replace(/^\s+/, ''); buf = ''; if (rest) emit(rest); return; }
      if (mode === 'probe' && !/^\s*<think>/.test(buf) && buf.length > 400) { mode = 'answer'; const out = buf; buf = ''; emit(out); }
    },
    end() { if (mode !== 'answer' && buf && !/^\s*<think>/.test(buf)) emit(buf); return total; },
  };
}
async function readSse(res, onDelta, signal) {
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of res.body) {
    if (signal && signal.aborted) break;
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      try { const d = JSON.parse(data).choices?.[0]?.delta?.content || ''; if (d) onDelta(d); } catch { /* partial */ }
    }
  }
}

// ---------- engines ----------
let busyCtl = null;     // AbortController of the running question

// Each engine: ask(history, onText) -> full answer text (printed through onText as it streams); stop(); note()
function dryEngine() {
  return {
    async ask(msgs, onText, ctl) {
      const last = msgs[msgs.length - 1].content;
      await new Promise((res, rej) => { const t = setTimeout(res, 2000); ctl.signal.addEventListener('abort', () => { clearTimeout(t); rej(new Error('Stopped.')); }, { once: true }); });
      const text = `(dry test) you said: ${last}`;
      process.stdout.write(TAG); onText(text); return text;
    },
    async stop() { if (ENGINE === 'qwen') dim('(dry) engine stopped.'); },
    idleMs: 5 * 60000,
  };
}

function qwenEngine() {
  const BASE = 'http://127.0.0.1:8000', MODEL_ID = 'qwen3.8-27b-colibri';
  const COLI = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'colibri', 'runtime', 'colibri-v2.2.0', 'coli.cmd');
  let THINK_STATUS = '';   // another app's GPU job status, same file deep-think.cjs uses; '' = none
  const LOCK_DIR = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Sherlock');
  const LOCK = path.join(LOCK_DIR, 'gpu-owner.json');
  const who = require(path.join(ROOT, 'user-profile.cjs'));   // the user's name and language (Sherlock AI Desk)
  const SYSTEM = `You are Qwen 27B running only on ${who.whose()} own PC. Think carefully and answer correctly and completely. ${who.plainLine().replace(/\.$/, '')}, no markdown marks. Give the answer first, then the reason.`;
  const deep = require(path.join(ROOT, 'deep-think.cjs'));   // fit(), MAX_PROMPT_CHARS (same limits as the Deep Think button)
  let startedByMe = false;

  const coli = (a, timeout) => new Promise((resolve) => execFile('cmd.exe', ['/c', COLI, ...a], { windowsHide: true, timeout, cwd: path.dirname(COLI) }, (err, out) => resolve({ err, out })));
  const up = async () => { try { return (await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; } };
  const tradeThinking = () => { if (!THINK_STATUS) return false; try { const s = JSON.parse(fs.readFileSync(THINK_STATUS, 'utf8')); if (s.state !== 'running' || !s.pid) return false; process.kill(s.pid, 0); return true; } catch { return false; } };
  const writeLock = () => { try { fs.mkdirSync(LOCK_DIR, { recursive: true }); fs.writeFileSync(LOCK, JSON.stringify({ owner: 'qwen-terminal', pid: process.pid, at: new Date().toISOString() })); } catch { /* not vital */ } };
  const removeLock = () => { try { const j = JSON.parse(fs.readFileSync(LOCK, 'utf8')); if (j.pid === process.pid) fs.unlinkSync(LOCK); } catch { /* none */ } };

  // Ollama keeps models in the graphics card. Ask it (politely, no restart) to let go of each loaded model.
  async function unloadOllama() {
    try {
      const ps = await (await fetch('http://127.0.0.1:11434/api/ps', { signal: AbortSignal.timeout(3000) })).json();
      for (const m of ps.models || []) {
        await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: m.name, keep_alive: 0 }), signal: AbortSignal.timeout(15000) }).catch(() => {});
      }
    } catch { /* Ollama not running: nothing to free */ }
  }

  // (Claude Code, 2026-12-02, review fix) Sherlock's main program mirrors its own exclusive GPU owner (Deep Think, Free GPU...)
  // to gpu-owner-main.json { owner, pid, at }. A file whose pid is dead is stale.
  const MAIN_LOCK = path.join(LOCK_DIR, 'gpu-owner-main.json');
  const mainOwner = () => {
    try {
      const j = JSON.parse(fs.readFileSync(MAIN_LOCK, 'utf8'));
      const pid = Number(j.pid);
      if (!Number.isInteger(pid) || pid <= 0) return null;
      try { process.kill(pid, 0); } catch (e) { if (!e || e.code !== 'EPERM') return null; }
      return String(j.owner || 'another job');
    } catch { return null; }
  };

  async function ensureUp(ctl) {
    // Another job in Sherlock holds the card: never share it. Deep Think usually finishes soon, so wait for it; refuse for others.
    let who = mainOwner();
    if (who && !/deep think/i.test(who)) throw new Error(`Sherlock is using the graphics card for "${who}". Try again in a minute.`);
    if (who) {
      say(c(244, 'Deep Think is using Qwen, waiting…'));
      for (let i = 0; i < 200 && (who = mainOwner()); i++) {   // up to about 10 minutes
        if (ctl.signal.aborted) throw new Error('Stopped.');
        if (!/deep think/i.test(who)) throw new Error(`Sherlock is using the graphics card for "${who}". Try again in a minute.`);
        await sleep(3000);
      }
      if (who) throw new Error('Deep Think was still using Qwen after 10 minutes. Try again later.');
    }
    if (await up()) return;
    if (tradeThinking()) throw new Error('Another app (Think) is using the graphics card right now. Try again when it finishes.');
    if (!fs.existsSync(COLI)) throw new Error('Qwen is not installed here (coli.cmd not found).');
    // Lock first: Sherlock must see the card as taken before we unload Ollama and start Qwen.
    writeLock();
    try {
      say(c(244, 'Freeing the graphics card…'));
      await unloadOllama();
      say(c(244, 'Starting Qwen (about 20 s)…'));
      await coli(['start', '--background'], 120000);
      startedByMe = true;
      for (let i = 0; i < 72; i++) { if (ctl.signal.aborted) throw new Error('Stopped.'); if (await up()) return; await sleep(5000); }
      throw new Error('Qwen did not start in 6 minutes.');
    } catch (e) { if (!startedByMe) removeLock(); throw e; }
  }

  return {
    async ask(msgs, onText, ctl) {
      waitOn('Waking Qwen');
      try { await ensureUp(ctl); } finally { waitOff(); }
      const body = { model: MODEL_ID, messages: deep.fit(msgs, SYSTEM), max_tokens: 6000 };
      waitOn('Qwen is thinking');
      let shown = false;
      const show = (t) => { if (!shown) { waitOff(); shown = true; process.stdout.write(TAG); } onText(t); };
      try {
        const sig = AbortSignal.any([ctl.signal, AbortSignal.timeout(30 * 60 * 1000)]);
        // 1) try streaming
        let text = '';
        try {
          const r = await fetch(`${BASE}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, stream: true }), signal: sig });
          if (r.ok && r.body && /event-stream/.test(r.headers.get('content-type') || '')) {
            const f = makeThinkFilter(show);
            await readSse(r, (d) => f.push(d), sig);
            text = f.end();
            const clean = text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*<\/think>/, '').trim();
            if (clean) return clean;
            if (shown) return text;
          }
        } catch (e) { if (ctl.signal.aborted) throw new Error('Stopped.'); /* fall back to a whole answer */ }
        // 2) whole answer
        const r2 = await fetch(`${BASE}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: sig });
        const j = await r2.json();
        if (j.error) throw new Error(typeof j.error === 'string' ? j.error : (j.error.message || 'Qwen error'));
        const clean = String(j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*<\/think>/, '').trim();
        if (!clean) throw new Error('Qwen used all its room thinking and gave no answer. Ask a shorter question.');
        show(clean); return clean;
      } finally { waitOff(); }
    },
    async stop() {
      if (!startedByMe) { removeLock(); return; }   // never stop a Qwen that someone else started
      startedByMe = false;
      say(c(244, 'Stopping Qwen so MiMo gets the graphics card back…'));
      await coli(['stop'], 60000);
      removeLock();
    },
    idleMs: 5 * 60000,
  };
}

function spyEngine(question) {
  const FALLBACK_WORDS = /\b(health|doctor|medicine|medication|diagnosis|bank|password|address|phone number|passport|salary)\b/i;
  let spy = null, gate = null;
  try { spy = require(path.join(ROOT, 'kaggle', 'spy.cjs')); gate = require(path.join(ROOT, 'kaggle', 'privacy-gate.cjs')); } catch (e) { throw new Error('Kaggle Spy code could not load: ' + plain(e)); }
  const BLOCK = 'Private words stay on this PC. Use Qwen 27B or MiMo for this.';

  const isPrivate = (t) => {
    if (FALLBACK_WORDS.test(t)) return true;
    try { return gate.checkText(t).filter((r) => !/the word/.test(r)).length > 0; } catch { return false; }
  };
  return {
    isPrivate, BLOCK,
    async begin() {
      spy.kick(); await sleep(3000);
      let s = spy.status();
      say(c(244, `Status: ${s.on ? 'ON' : 'OFF'} - ${s.text}${s.ready ? ' (ready)' : ''}`));
      if (!s.on) {
        const a = String(await question('Start Kaggle Spy? It takes 5-10 min and uses GPU hours. (y/n) ')).trim().toLowerCase();
        if (a !== 'y' && a !== 'yes') { say('OK. Not started.'); return false; }
        s = await spy.start({ mode: 'best', by: process.env.SHERLOCK_AGENT || 'terminal' });
      }
      let last = '';
      for (let i = 0; i < 300 && !s.ready; i++) {          // up to 25 min
        if (!s.on && i > 0) throw new Error(s.error || 'Kaggle Spy stopped before it was ready.');
        if (s.text !== last) { say(c(244, `  ${s.text}${s.pct ? ` (${s.pct}%)` : ''}`)); last = s.text; }
        await sleep(5000); s = spy.status();
      }
      if (!s.ready) throw new Error('Kaggle Spy was not ready in 25 minutes.');
      say(c(244, 'Kaggle Spy is ready.')); return true;
    },
    async ask(msgs, onText, ctl) {
      waitOn('Spy is thinking');
      let shown = false;
      try {
        const text = await spy.chat({ messages: msgs, signal: ctl.signal, onDelta: (d) => { if (!shown) { waitOff(); shown = true; process.stdout.write(TAG); } onText(d); } });
        if (!text) throw new Error('Spy gave no answer.');
        if (!shown) { waitOff(); process.stdout.write(TAG); onText(text); }
        return text;
      } finally { waitOff(); }
    },
    async stop() { try { spy.stopLoop(); } catch { /* ok */ } },   // leaves the Kaggle session running on purpose
    idleMs: 0,
  };
}

// ---------- main loop ----------
let engine = null, spyEng = null, idleTimer = null, closing = false, ready = false;
const queue = [];
let waiter = null;     // resolves the next typed line (for y/n questions)
let rl = null, working = false;

const question = (q) => new Promise((resolve) => { process.stdout.write(q); waiter = resolve; if (rl) rl.resume(); });
const prompt = () => { if (!closing) process.stdout.write(YOU); };

function armIdle() {
  if (idleTimer) clearTimeout(idleTimer); idleTimer = null;
  if (engine && engine.idleMs) idleTimer = setTimeout(async () => { say(''); say(c(244, 'Quiet for 5 minutes.')); try { await engine.stop(); } catch (e) { red(plain(e)); } prompt(); }, engine.idleMs);
  if (idleTimer && idleTimer.unref) idleTimer.unref();
}

let cleaned = false;
async function cleanup(code = 0) {
  if (cleaned) return; cleaned = true; closing = true;
  if (idleTimer) clearTimeout(idleTimer);
  try { busyCtl && busyCtl.abort(); } catch { /* ok */ }
  waitOff();
  try {
    if (ENGINE === 'spy') say(c(244, 'Kaggle Spy keeps running and stops itself after 7 quiet minutes. Use /stop to stop it now.'));
    if (engine) await engine.stop();
  } catch (e) { red(plain(e)); }
  try { rl && rl.close(); } catch { /* ok */ }
  process.exit(code);
}

function help() {
  say('Type a question and press Enter.');
  say('  /help   this list');
  say('  /clear  forget the conversation');
  say(ENGINE === 'qwen' ? '  /stop   stop Qwen now (MiMo gets the graphics card back)' : '  /stop   stop Kaggle Spy now');
  say('  exit    leave');
}

async function handle(line) {
  const t = line.trim();
  if (!t) return;
  if (t === 'exit' || t === 'quit' || t === '/exit') { await cleanup(0); return; }
  if (t === '/help') return help();
  if (t === '/clear') { history = []; say('Conversation forgotten.'); return; }
  if (t === '/stop') {
    if (ENGINE === 'spy' && !DRY) { try { const s = await require(path.join(ROOT, 'kaggle', 'spy.cjs')).stop(); say(`Spy: ${s.text}`); } catch (e) { red(plain(e)); } }
    else await engine.stop();
    return;
  }
  if (t.startsWith('/')) { say('Unknown command. Type /help.'); return; }

  if (ENGINE === 'spy' && !DRY && spyEng.isPrivate(t)) { say(c(214, spyEng.BLOCK)); return; }
  if (ENGINE === 'spy' && DRY && /\b(health|doctor|medicine|diagnosis|bank|password|address|phone number|passport|salary)\b/i.test(t)) { say(c(214, 'Private words stay on this PC. Use Qwen 27B or MiMo for this.')); return; }

  if (idleTimer) clearTimeout(idleTimer);
  history.push({ role: 'user', content: t.slice(0, 8000) }); trimHistory();
  busyCtl = new AbortController();
  let wrote = false;
  try {
    const text = await engine.ask(history, (d) => { wrote = true; process.stdout.write(d); }, busyCtl);
    if (wrote) say('');
    history.push({ role: 'assistant', content: text }); trimHistory();
  } catch (e) {
    waitOff(); if (wrote) say('');
    red(/abort/i.test(String(e && e.name)) ? 'Stopped.' : plain(e));
    history.pop();   // forget the question that failed
  } finally { busyCtl = null; armIdle(); }
}

async function drain() {
  if (working) return; working = true;
  try {
    while (queue.length) {
      const line = queue.shift();
      if (waiter) { const w = waiter; waiter = null; w(line); continue; }
      await handle(line);
      if (!closing) prompt();
    }
  } finally { working = false; }
  if (rl && rl._inputEnded) await cleanup(0);
}

async function main() {
  say(BANNER);
  dim('Type /help for commands.');
  if (DRY) dim('(dry test mode: nothing real is started)');
  try {
    if (DRY) engine = dryEngine();
    else if (ENGINE === 'qwen') engine = qwenEngine();
    else { spyEng = spyEngine(question); engine = spyEng; }
  } catch (e) { red(plain(e)); process.exit(0); }

  rl = readline.createInterface({ input: process.stdin, terminal: !!process.stdin.isTTY, historySize: 50 });
  rl.on('line', (l) => { queue.push(l); void drain(); });
  rl.on('SIGINT', () => { if (busyCtl) { busyCtl.abort(); } else void cleanup(0); });
  rl.on('close', () => { rl._inputEnded = true; if (!working) void cleanup(0); });

  if (ENGINE === 'spy' && !DRY) {
    working = true;
    try { const ok = await spyEng.begin(); if (!ok) { working = false; await cleanup(0); return; } }
    catch (e) { red(plain(e)); }
    working = false;
  }
  if (DRY && ENGINE === 'spy') say(c(244, 'Status: OFF - Off (dry). Spy would ask to start here.'));
  ready = true; prompt(); void drain();
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, () => { void cleanup(0); });
process.on('uncaughtException', (e) => { red(plain(e)); });
process.on('unhandledRejection', (e) => { red(plain(e)); });
process.stdin.on('end', () => { if (!working && ready) void cleanup(0); });
main().catch((e) => { red(plain(e)); void cleanup(0); });
