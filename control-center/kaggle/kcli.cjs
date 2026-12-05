'use strict';
// Tiny wrapper around the Kaggle CLI. Uses execFile with an args array (no shell).
// Never reads or logs the token. Output is redacted before logging.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

// KAGGLE_EXE env, else the newest Python's user Scripts folder (pip install --user kaggle), else 'kaggle' on PATH.
function findKaggle() {
  if (process.env.KAGGLE_EXE) return process.env.KAGGLE_EXE;
  const py = path.join(process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming'), 'Python');
  try {
    for (const v of fs.readdirSync(py).filter((d) => /^Python\d+$/.test(d)).sort((a, b) => Number(b.slice(6)) - Number(a.slice(6)))) {
      const exe = path.join(py, v, 'Scripts', 'kaggle.exe');
      if (fs.existsSync(exe)) return exe;
    }
  } catch {}
  return 'kaggle';
}
const KAGGLE_EXE = findKaggle();
const LOG = path.join(__dirname, 'runner.log');

function redact(s) {
  return String(s)
    .replace(/KGAT_[A-Za-z0-9_-]+/g, 'KGAT_***')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***')
    .replace(/ghp_[A-Za-z0-9]{8,}/g, 'ghp_***');
}
function log(msg) {
  try {
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${redact(msg)}\n`);
  } catch (_) { /* logging must never crash the runner */ }
}

// run(args, {timeoutMs}) -> {code, stdout, stderr}
function run(args, opts = {}) {
  const timeout = opts.timeoutMs || 120000;
  return new Promise((resolve) => {
    execFile(KAGGLE_EXE, args, { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
    (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
      const res = { code, stdout: String(stdout || ''), stderr: String(stderr || '') };
      if (err && err.killed) res.stderr += '\n[timeout]';
      log(`kaggle ${args.join(' ')} -> code ${code}${code ? ' ' + res.stderr.slice(0, 300).replace(/\s+/g, ' ') : ''}`);
      resolve(res);
    });
  });
}

let _user = null;
async function username() {
  if (_user) return _user;
  if (process.env.KAGGLE_USERNAME_OVERRIDE) return (_user = process.env.KAGGLE_USERNAME_OVERRIDE);
  const r = await run(['config', 'view'], { timeoutMs: 30000 });
  const m = /username:\s*(\S+)/.exec(r.stdout);
  if (!m) throw new Error('Could not read Kaggle username (kaggle config view)');
  return (_user = m[1]);
}

module.exports = { run, username, log, redact, KAGGLE_EXE };
