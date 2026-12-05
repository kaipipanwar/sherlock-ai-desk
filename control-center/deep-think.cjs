// Deep Think (2026-12-01; written by Claude Code).
// The Deep Think button sends the user's question to Qwen3.8-27B on this PC (colibri, port 8000). In a hard 31-task test it
// scored 27/31 against MiMo's 20/31 (better at math, logic, code, tools and strict instructions) but it is about 7x
// slower and needs the whole 8 GB graphics card. So for each question: every Ollama model is unloaded, colibri starts
// Qwen (about 20 s), Qwen answers, and colibri stops again so MiMo can have the card back.
// Private by design: nothing leaves this laptop. Refused while another app's GPU job (THINK_STATUS) is running,
// because it needs the same card. Context is 8192 tokens, so only the last few turns are sent.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const COLI = path.join(process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local'), 'colibri', 'runtime', 'colibri-v2.2.0', 'coli.cmd');
const BASE = 'http://127.0.0.1:8000';
const MODEL_ID = 'qwen3.8-27b-colibri';
// Another app's GPU job writes { state, pid } here while it runs; '' = no such app (the public copy).
let THINK_STATUS = '';
const MAX_PROMPT_CHARS = 15000;   // about 4,500 tokens: leaves room in 8192 for Qwen's thinking and answer

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (args, timeout = 120000) => new Promise((resolve) => execFile('cmd.exe', ['/c', COLI, ...args], { windowsHide: true, timeout, cwd: path.dirname(COLI) }, (err, out) => resolve({ err, out })));
const stripThink = (s) => String(s || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*<\/think>/, '').trim();

function tradingThinkRunning() {
  if (!THINK_STATUS) return false;
  try {
    const s = JSON.parse(fs.readFileSync(THINK_STATUS, 'utf8'));
    if (s.state !== 'running' || !s.pid) return false;
    process.kill(s.pid, 0);
    return true;
  } catch { return false; }
}

async function up() {
  try { return (await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; }
}

/** The last turns that fit Qwen's context, newest kept first. */
function fit(messages, system) {
  const out = [];
  let used = system.length;
  for (const m of [...messages].reverse()) {
    const c = String(m.content || '');
    if (used + c.length > MAX_PROMPT_CHARS) { if (!out.length) out.push({ role: m.role, content: c.slice(-(MAX_PROMPT_CHARS - used)) }); break; }
    out.unshift({ role: m.role, content: c }); used += c.length;
  }
  return [{ role: 'system', content: system }, ...out];
}

// (Claude Code, 2026-12-02) gpu = gpu-owner.cjs: Deep Think waits for the graphics card and holds it until Qwen is stopped.
// onDone is called with { secs } when an answer is ready (main.cjs uses it for the desktop notification).
function createDeepThink({ unloadOllama = async () => {}, gpu = null, onDone = () => {} } = {}) {
  let busy = false, startedQwen = false;
  const installed = () => fs.existsSync(COLI);

  async function ensureUp(step) {
    if (await up()) return;
    if (tradingThinkRunning()) throw new Error('Another app (Think) is using the graphics card right now. Try again when it finishes.');
    step('freeing the graphics card');
    await unloadOllama();
    step('starting Qwen 27B (about 20 seconds)');
    await run(['start', '--background']);
    startedQwen = true;
    for (let i = 0; i < 72; i++) { if (await up()) return; await sleep(5000); }
    throw new Error('Qwen 27B did not start in 6 minutes.');
  }

  async function stop() {
    if (!startedQwen) return;
    startedQwen = false;
    await run(['stop'], 60000);
  }

  /** messages: [{role:'user'|'assistant', content}] -> { text, secs, tokens } */
  async function ask(messages, system, step = () => {}) {
    if (!installed()) throw new Error('colibri is not installed (coli.cmd not found).');
    if (busy) throw new Error('Deep Think is already working on a question.');
    busy = true;
    const t0 = Date.now();
    let releaseGpu = null;
    try {
      if (gpu) {
        step('waiting for the graphics card');
        releaseGpu = await gpu.acquire('Deep Think', { wait: 10 * 60 * 1000 });
        if (!releaseGpu) {
          const who = gpu.owner();
          throw new Error(who && /terminal/i.test(who) ? 'Qwen 27B is already running in a terminal tab and has the graphics card. Close that tab or type /stop there.' : `The graphics card is busy with ${who || 'another job'}. Try again in a minute.`);
        }
      }
      await ensureUp(step);
      step('Qwen 27B is thinking');
      const r = await fetch(`${BASE}/v1/chat/completions`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: MODEL_ID, messages: fit(messages, system), max_tokens: 6000 }),
        signal: AbortSignal.timeout(30 * 60 * 1000),
      });
      const j = await r.json();
      if (j.error) throw new Error(typeof j.error === 'string' ? j.error : (j.error.message || 'Qwen error'));
      const text = stripThink(j.choices?.[0]?.message?.content);
      if (!text) throw new Error('Qwen used all its room thinking and gave no answer. Ask a shorter or simpler question.');
      try { onDone({ secs: Math.round((Date.now() - t0) / 1000) }); } catch {}
      return { text, secs: Math.round((Date.now() - t0) / 1000), tokens: j.usage?.completion_tokens || 0 };
    } finally {
      busy = false;
      try { await stop(); } finally { if (releaseGpu) releaseGpu(); }   // give the card back to MiMo
    }
  }

  // stopAny: stop Qwen even if this run did not start it (used by Free GPU, only when no job owns the card).
  // (Claude Code, 2026-12-02, review fix) Never stops Qwen while the other app's Think runs: it may be using that same Qwen.
  async function stopAny() {
    if (tradingThinkRunning()) return false;
    if (!(await up())) return false;
    startedQwen = false;
    await run(['stop'], 60000);
    return true;
  }

  return { ask, stop, stopAny, tradingThinkRunning, installed, isBusy: () => busy, isOn: () => busy || startedQwen };
}

module.exports = { createDeepThink, fit, MAX_PROMPT_CHARS };
