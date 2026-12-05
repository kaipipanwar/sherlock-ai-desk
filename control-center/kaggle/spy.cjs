'use strict';
// Kaggle Spy (Claude Code, 2026-11-29): an uncensored (abliterated) chat model on Kaggle's free 2x T4 GPUs.
// start() queues a private GPU kernel (template "spy-llm") through the runner -> live status from `kaggle kernels logs -f`
// -> the kernel opens a Cloudflare quick tunnel and prints its address -> chat() talks to it with the session key.
// The session stops by itself after 7 idle minutes (or 90 minutes), or at once with stop().
//
// Privacy: chat text is never written to disk or logs, here or on Kaggle. Messages pass the privacy gate first
// (secrets and health words stay on this PC: use Heretic in Sherlock's Spy mode for those).
// Used by main.cjs (window + phone) and cli.cjs (every harness: `node kaggle/cli.cjs spy ...`).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const runner = require('./kaggle-runner.cjs');
const kcli = require('./kcli.cjs');
const gate = require('./privacy-gate.cjs');

const TYPE = 'spy-llm';
const RUNS = path.join(__dirname, 'runs');
const log = kcli.log;

// Picked from the 2026-11-29 research (Hugging Face + GitHub): see second-brain note "Kaggle Spy - best abliterated model".
const MODELS = {
  best: { repo: '0bserverx/Qwen3.8-27B-Heretic-Abliterated-Uncensored-GGUF', file: 'RVN-Q5_K_M-multilingual-mtp.gguf',
    label: 'Qwen 3.8 27B RVN Heretic', short: 'smartest, about 15 words a second', gb: 19.7 },
  fast: { repo: 'llmfan46/Qwen3.6-35B-A3B-uncensored-heretic-Native-MTP-Preserved-GGUF', file: 'Qwen3.6-35B-A3B-uncensored-heretic-Native-MTP-Preserved-Q4_K_M.gguf',
    label: 'Qwen 3.6 35B-A3B Heretic', short: 'fastest, about 40 words a second', gb: 21.8 },
};
// (2026-11-30) Lower the Kaggle-rules risk: off after 7 quiet minutes, at most 90 minutes per session,
// at most 8 GPU hours a week for Kaggle Spy, and the private notebook is deleted when a session ends.
const IDLE_MIN = 7;
const MAX_MIN = 90;
const WEEK_CAP_H = 8;
const profile = require('../user-profile.cjs');
// The user's name and language come from their profile (Sherlock AI Desk, 2026-12-05).
const systemText = () => `You are Kaggle Spy, an uncensored assistant for ${profile.who()}. Answer directly and completely. ${profile.plainLine()} Keep answers short unless asked for detail. Say so when you are not sure of a fact.`;

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const spyJobs = () => (runner.loadQueue().jobs || []).filter((j) => j.type === TYPE);
const isActive = (j) => ['queued', 'pushed', 'running'].includes(j.status);
const current = () => spyJobs().filter(isActive).pop() || null;
// The session key and tunnel address live only on this PC (runs/<id>/session.local.json), never in a log.
const sessionFile = (id) => path.join(RUNS, id, 'session.local.json');
const readSession = (id) => readJson(sessionFile(id), {});
function writeSession(id, patch) {
  const f = sessionFile(id); fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ ...readSession(id), ...patch }));
}

const listeners = new Set();
const live = new Map();   // job id -> { stage, text, pct, url, ready, error, at }
function emit() { const s = status(); for (const cb of listeners) { try { cb(s); } catch { /* closed window */ } } }
function setLive(id, patch) { live.set(id, { ...(live.get(id) || {}), ...patch, at: Date.now() }); emit(); }

// GPU hours Kaggle Spy used since the last Saturday 00:00 UTC (the same week as Kaggle's quota), running session included.
function spyHoursThisWeek(now = new Date()) {
  const ledger = readJson(path.join(__dirname, 'ledger.json'), { config: {}, entries: [] });
  const ws = runner.weekStart(now, { resetDayUtc: 6, resetHourUtc: 0, ...(ledger.config || {}) });
  let h = (ledger.entries || []).filter((e) => e.type === TYPE && e.accelerator === 'gpu' && new Date(e.finishedAt) >= ws).reduce((a, e) => a + (e.hours || 0), 0);
  const j = current(); if (j?.runningAt && j.accelerator === 'gpu') h += (now - new Date(j.runningAt)) / 3600000;   // queue time is free
  return h;
}

// ── start / stop ─────────────────────────────────────────────────────────
async function start(opts = {}) {
  const now = current();
  if (now) return status();
  if (!opts.dry) {
    const used = spyHoursThisWeek();
    if (used + 0.5 > WEEK_CAP_H) throw new Error(`Kaggle Spy used ${used.toFixed(1)} of its ${WEEK_CAP_H} GPU hours this week. It opens again on Saturday.`);
  }
  const mode = opts.mode === 'fast' ? 'fast' : 'best';
  const m = MODELS[mode];
  const key = crypto.randomBytes(16).toString('hex');   // 32 hex letters: strong, and short enough for the gate
  const dry = opts.dry === true;
  const job = await runner.addJob(TYPE, {
    params: { k: key, repo: m.repo, file: m.file, ctx: 32768, idle_min: IDLE_MIN, max_min: MAX_MIN, mtp: true, dry },
    label: dry ? 'Kaggle Spy pipe test (CPU)' : `Kaggle Spy: ${m.label}`, mode, by: String(opts.by || 'you').slice(0, 30),
    noRetry: true, attempts: 1,
    ...(dry ? { accelerator: 'none', estHours: 0.2, maxMinutes: 25 } : { estHours: 1, maxMinutes: MAX_MIN + 5 }),
  });
  writeSession(job.id, { key, mode, url: '' });
  setLive(job.id, { stage: 'queued', text: 'Asking Kaggle for two GPUs' });
  log(`spy queued ${job.id} (${mode}${dry ? ', dry' : ''}) by ${job.by}`);
  kick();
  return status();
}

async function stop() {
  const job = current();
  if (!job) return status();
  setLive(job.id, { stage: 'stopping', text: 'Stopping Kaggle Spy' });
  const s = readSession(job.id);
  let ok = false;
  if (s.url) {
    try { const r = await call(s, '/sherlock/stop', { method: 'POST', timeoutMs: 15000 }); ok = r.ok; } catch { /* not reachable */ }
  }
  if (!ok && job.kernelSlug) {
    // Not ready yet (or the tunnel is gone): deleting the private kernel ends the run on Kaggle.
    await kcli.run(['kernels', 'delete', job.kernelSlug, '-y'], { timeoutMs: 60000 });
  }
  runner.finishJob(job.id, 'stopped', ok ? null : 'stopped before it was ready');
  writeSession(job.id, { url: '', key: '' });
  unfollow(job.id);
  setLive(job.id, { stage: 'ended', text: 'Stopped', ready: false, url: '' });
  return status();
}

// ── live status from the kernel log ──────────────────────────────────────
const followers = new Map();
function follow(job) {
  if (!job.kernelSlug || followers.has(job.id)) return;
  const child = spawn(kcli.KAGGLE_EXE, ['kernels', 'logs', '-f', job.kernelSlug], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  followers.set(job.id, child);
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      const at = line.indexOf('SHERLOCK {');
      if (at < 0) continue;
      try { onEvent(job.id, JSON.parse(line.slice(at + 9))); } catch { /* not ours */ }
    }
  });
  // `logs -f` ends when Kaggle closes it; the next check starts it again while the job lives.
  child.on('exit', () => followers.delete(job.id));
  child.on('error', () => followers.delete(job.id));
}
function unfollow(id) { const f = followers.get(id); if (f) { try { f.kill(); } catch { /* gone */ } followers.delete(id); } }

function onEvent(id, ev) {
  const k = ev.kind;
  if (k === 'gpus') setLive(id, { stage: 'starting', text: ev.gpus?.length ? `Got ${ev.gpus.length} GPU${ev.gpus.length > 1 ? 's' : ''}` : 'Started (no GPU)', gpus: ev.gpus });
  else if (k === 'download') setLive(id, { stage: 'download', text: `Downloading the model: ${Math.round(ev.pct)}% of ${ev.of_gb} GB`, pct: ev.pct });
  else if (k === 'downloaded') setLive(id, { stage: 'download', text: 'Model downloaded', pct: 100 });
  else if (k === 'engine') setLive(id, { text: `Engine ready (llama.cpp ${ev.tag})` });
  else if (k === 'engine_retry' || k === 'building') setLive(id, { text: 'Building the engine on Kaggle (about 15 minutes, only this time)' });
  else if (k === 'loading') setLive(id, { stage: 'loading', text: 'Loading the model onto both GPUs' });
  else if (k === 'tunnel') { writeSession(id, { url: ev.url }); setLive(id, { url: ev.url }); }
  else if (k === 'tunnel_lost') { writeSession(id, { url: '' }); setLive(id, { url: '', ready: false, text: 'Connection lost, reconnecting' }); }
  else if (k === 'ready' || k === 'dry_ready') {
    if (ev.url) writeSession(id, { url: ev.url });
    setLive(id, { stage: 'ready', ready: true, text: k === 'dry_ready' ? `Pipe test ready (${ev.downloaded_gb} GB in ${ev.seconds} s)` : 'Ready. Ask anything.', mtp: ev.mtp, dryStats: k === 'dry_ready' ? ev : undefined });
    void ping(id);
  }
  else if (k === 'error') setLive(id, { stage: 'error', text: ev.message || 'Error', error: ev.message });
  else if (k === 'done') setLive(id, { stage: 'ended', ready: false, text: `Ended: ${ev.reason || 'done'}`, url: '' });
}

// ── talking to the kernel ────────────────────────────────────────────────
async function call(s, p, { method = 'GET', body, timeoutMs = 30000, signal } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  if (signal) signal.addEventListener('abort', () => ctl.abort(), { once: true });
  try {
    return await fetch(s.url + p, { method, signal: ctl.signal,
      headers: { 'X-Sherlock-Key': s.key, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  } finally { clearTimeout(t); }
}
async function ping(id) {
  const s = readSession(id);
  if (!s.url) return null;
  try {
    const r = await call(s, '/sherlock/health', { timeoutMs: 15000 });
    const h = await r.json();
    setLive(id, { health: h, reachable: r.ok });
    return h;
  } catch (e) { setLive(id, { reachable: false }); return null; }
}

// chat({ messages:[{role,content}], onDelta }) -> full reply text. The text is never stored.
// system / temperature / maxTokens: for Sherlock's own jobs (coaching Heretic, grading). Normal chat uses the defaults.
async function chat({ messages, onDelta, signal, system = systemText(), temperature = 0.7, maxTokens = 2048 } = {}) {
  const job = current();
  if (!job) throw new Error('Kaggle Spy is off. Press Connect first.');
  const s = readSession(job.id);
  const l = live.get(job.id) || {};
  if (!s.url || !l.ready) throw new Error('Kaggle Spy is still starting. Wait for "Ready".');
  const msgs = (Array.isArray(messages) ? messages : []).filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
    .map((m) => ({ role: m.role, content: String(m.content || '').slice(0, 8000) })).slice(-24);
  const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
  if (!lastUser || !lastUser.content.trim()) throw new Error('Say something first.');
  // Secrets and health words never leave this PC (the two "just the word" checks are for files, not for chat).
  const reasons = gate.checkText(lastUser.content).filter((r) => !/the word/.test(r));
  if (reasons.length) {
    const err = new Error(reasons.includes('health words')
      ? 'That has health words, so it stays on this PC. Use Spy mode in the Sherlock card (Heretic, on this laptop) for it.'
      : 'That looks like a password or key, so I will not send it to Kaggle.');
    err.blocked = true; throw err;
  }
  const r = await call(s, '/v1/chat/completions', { method: 'POST', timeoutMs: 10 * 60000, signal,
    body: { messages: [{ role: 'system', content: String(system || systemText()).slice(0, 6000) }, ...msgs], stream: true, temperature, top_p: 0.9, max_tokens: Math.min(4096, maxTokens),
      chat_template_kwargs: { enable_thinking: false } } });
  if (r.status === 401) throw new Error('Kaggle Spy refused the key. Stop it and connect again.');
  if (!r.ok) throw new Error(`Kaggle Spy answered ${r.status}. It may be stopping.`);
  let text = '', buf = '';
  const dec = new TextDecoder();
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const d = JSON.parse(data).choices?.[0]?.delta?.content || '';
        if (d) { text += d; try { onDelta?.(d, text); } catch { /* window closed */ } }
      } catch { /* keep-alive or partial */ }
    }
  }
  setLive(job.id, { lastChat: Date.now() });
  return text.trim();
}

// ── loop ─────────────────────────────────────────────────────────────────
let timer = null; let busy = false;
async function check() {
  if (busy) return; busy = true;
  try {
    await runner.tick();
    const jobs = spyJobs();
    for (const j of jobs) {
      if ((j.status === 'pushed' || j.status === 'running') && j.kernelSlug) {
        follow(j);
        const l = live.get(j.id);
        if (!l || l.stage === 'queued') setLive(j.id, { stage: j.status === 'running' ? 'starting' : 'queued', text: j.status === 'running' ? 'Kaggle is starting the machine' : 'Waiting for Kaggle to give two GPUs' });
        if (l?.ready) void ping(j.id);
      }
      if (!isActive(j)) {
        unfollow(j.id);
        const l = live.get(j.id);
        if (l && l.stage !== 'ended' && l.stage !== 'error') setLive(j.id, { stage: 'ended', ready: false, url: '', text: j.error ? `Ended: ${j.error}` : 'Ended' });
        if (readSession(j.id).key) writeSession(j.id, { key: '', url: '' });   // the key dies with the session
        // Leave nothing behind on Kaggle: the finished private notebook (its code held the session key) is deleted.
        if (j.kernelSlug && !readSession(j.id).deleted && j.status !== 'queued') {
          writeSession(j.id, { deleted: true });
          void kcli.run(['kernels', 'delete', j.kernelSlug, '-y'], { timeoutMs: 60000 });
        }
      }
    }
  } catch (e) { log('spy check error: ' + e.message); }
  finally {
    busy = false; emit();
    if (!current() && timer) { clearInterval(timer); timer = null; }
  }
}
function kick() {
  if (!timer) { timer = setInterval(() => { void check(); }, 30000); if (timer.unref) timer.unref(); }
  void check();
}
function startLoop() { if (current()) kick(); }
function stopLoop() { if (timer) clearInterval(timer); timer = null; for (const id of [...followers.keys()]) unfollow(id); }

// ── read side (window, phone, CLI). Never includes the key. ──────────────
function status() {
  const job = current();
  const last = job || spyJobs().slice(-1)[0] || null;
  const l = (last && live.get(last.id)) || {};
  const s = last ? readSession(last.id) : {};
  const m = MODELS[(last && last.mode) || 'best'];
  const minutes = job?.pushedAt ? Math.round((Date.now() - new Date(job.pushedAt)) / 60000) : 0;
  return {
    on: !!job, id: last?.id || '', jobStatus: last?.status || 'none', mode: last?.mode || 'best',
    stage: job ? (l.stage || (job.status === 'queued' ? 'queued' : 'starting')) : 'off',
    text: job ? (l.text || 'Starting') : (l.stage === 'error' ? l.text : 'Off'),
    pct: l.pct, ready: !!(job && l.ready && s.url), reachable: l.reachable, mtp: l.mtp, health: l.health || null,
    model: m.label, minutes, idleLimit: IDLE_MIN, maxMinutes: MAX_MIN, by: last?.by || '', weekHours: Math.round(spyHoursThisWeek() * 10) / 10, weekCap: WEEK_CAP_H,
    error: job ? (l.stage === 'error' ? l.error : null) : (last?.error || null),
    models: Object.fromEntries(Object.entries(MODELS).map(([k, v]) => [k, { label: v.label, short: v.short, gb: v.gb }])),
    ledger: runner.ledgerSummary(),
  };
}

module.exports = { start, stop, chat, status, ping, startLoop, stopLoop, kick, onUpdate: (cb) => { listeners.add(cb); return () => listeners.delete(cb); }, MODELS };
