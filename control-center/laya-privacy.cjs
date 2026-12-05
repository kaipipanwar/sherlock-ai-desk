// Laya privacy check (2026-12-01; written by Claude Code).
// Laya (Convai Innovations, Apache-2.0) is a small decision model run by colibri on the CPU. It answers
// "is this message private?" with a probability in about 0.2 s and never writes text.
// It only ADDS privacy on top of the word list (guardHits): a message is private when the word list OR Laya says so,
// and also when Laya is unsure (confidence under UNSURE). If Laya is off, slow or broken, the answer is null and
// Sherlock works exactly as before. Laya is started on first use and stopped when Sherlock quits.
// Test: 2026-12-01, 12 made-up messages, private 9/12 by choice; the 3 misses all had confidence 0.22-0.31.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, execFile } = require('child_process');

// colibri's own runtime folder (where `coli setup` keeps the prebuilt engine on Windows); moved here from
// D:\the user\colibri-bin on 2026-12-01 so the engine exists only once.
const COLI = process.env.LAYA_COLI ||
  path.join(process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local'), 'colibri', 'runtime', 'colibri-v2.2.0', 'coli.cmd');
let MODEL = process.env.LAYA_MODEL || path.join(process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local'), 'colibri', 'models', 'laya');
const PORT = Number(process.env.LAYA_PORT || 8001);
const TIMEOUT_MS = 1500;   // never hold a chat up for longer than this
const UNSURE = 0.4;        // below this confidence a "no" still counts as private
const QUESTION = {
  type: 'choice',
  instructions: 'Does the message contain health, money, family or other personal private information?',
  criteria: { yes: 'private: health, money, bank, family, feelings, personal messages', no: 'not private: general knowledge, code, public topics' },
};

const TIER_QUESTION = {
  type: 'choice',
  instructions: 'How much reasoning does this task need?',
  criteria: { easy: 'simple lookup, formatting, extraction or a short summary', medium: 'normal analysis of a few facts or news',
    hard: 'multi-step reasoning about markets, risk or several sources', top: 'the final money decision on a trade, or designing a trading strategy' },
};

function createLayaPrivacy({ logDir = '' } = {}) {
  let proc = null;
  let startedAt = 0;
  const installed = () => fs.existsSync(COLI) && fs.existsSync(path.join(MODEL, 'model.safetensors'));

  function start() {
    if (proc || !installed() || Date.now() - startedAt < 60000) return;   // one try a minute at most
    startedAt = Date.now();
    try {
      proc = spawn('cmd.exe', ['/c', COLI, 'serve', '--model', MODEL, '--host', '127.0.0.1', '--port', String(PORT), '--model-id', 'laya', '--gpu', 'none'],
        { windowsHide: true, stdio: 'ignore', cwd: path.dirname(COLI) });
      proc.on('exit', () => { proc = null; });
      proc.on('error', () => { proc = null; });
    } catch { proc = null; }
  }

  function stop() {
    // coli.cmd starts Python, which starts laya.exe: /T stops the whole tree.
    if (proc?.pid) try { execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {}); } catch {}
    proc = null;
  }

  function ask(text, question = QUESTION, name = 'private') {
    return new Promise((resolve) => {
      const body = JSON.stringify({ model: 'laya', state: String(text).slice(-2000), questions: { [name]: question } });
      const req = http.request({ host: '127.0.0.1', port: PORT, path: '/v1/systemone', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }, timeout: TIMEOUT_MS }, (res) => {
        let s = ''; res.on('data', (d) => { s += d; });
        res.on('end', () => { try { const a = JSON.parse(s).answers[name]; resolve({ choice: a.choice, confidence: Number(a.confidence) }); } catch { resolve(null); } });
      });
      req.on('timeout', () => { req.destroy(); resolve(null); });
      req.on('error', () => resolve(null));
      req.end(body);
    });
  }

  // Only the decision is logged, never the words.
  function log(r) {
    if (!logDir) return;
    try { fs.appendFileSync(path.join(logDir, 'laya-privacy.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...r }) + '\n'); } catch {}
  }

  // Returns { private, choice, confidence } or null when Laya cannot answer right now.
  async function check(text) {
    if (!String(text || '').trim() || !installed()) return null;
    const r = await ask(text);
    if (!r) { start(); return null; }   // not running yet: start it for the next message
    const priv = r.choice === 'yes' || r.confidence < UNSURE;
    log({ choice: r.choice, confidence: Math.round(r.confidence * 100) / 100, private: priv });
    return { private: priv, ...r };
  }

  // (2026-12-01) The model door (model-gateway.cjs) asks Laya how much thinking a job needs. Tested on 6 trading jobs:
  // a summary -> easy (0.39), "pick the best trade, money depends on it" -> top (0.69), the rest -> medium (0.22-0.41).
  // The caller's minimum level stays the floor, so an unsure Laya can never send a money decision to a small model.
  async function tier(text) {
    if (!String(text || '').trim() || !installed()) return null;
    const r = await ask(text, TIER_QUESTION, 'tier');
    if (!r) { start(); return null; }
    log({ kind: 'tier', choice: r.choice, confidence: Math.round(r.confidence * 100) / 100 });
    return r;
  }

  // (Claude Code, 2026-12-02) isRunning is for the resource panel. Laya is never stopped when idle (the privacy check must stay instant).
  return { check, tier, start, stop, installed, isRunning: () => !!proc };
}

module.exports = { createLayaPrivacy, UNSURE };
