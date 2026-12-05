#!/usr/bin/env node
// Sherlock vault backup: commits and pushes the second-brain vault to its PRIVATE GitHub repo.
// No dependencies. Refuses to commit if a changed file looks like it holds a real secret.
// Use: node tools/vault-backup.cjs
'use strict';
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_VAULT = (() => { try { const p = require(path.join(require('./app-dir.cjs')(), 'user-profile.cjs')).get(); return p.vaultDir || path.join(p.homeDir || path.resolve(__dirname, '..'), 'second-brain'); } catch { return path.resolve(__dirname, '..', 'second-brain'); } })();   // from the user's profile (Sherlock AI Desk)
const SECRETS = [
  ['Google key', /AIza[0-9A-Za-z_-]{35}/],
  ['sk- key', /sk-[A-Za-z0-9_-]{20,}/],
  ['GitHub token', /(ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
  ['Groq key', /gsk_[A-Za-z0-9]{20,}/],
  ['Slack token', /xox[bp]-[A-Za-z0-9-]{10,}/],
  ['HuggingFace token', /hf_[A-Za-z0-9]{30,}/],
  ['AWS key', /AKIA[0-9A-Z]{16}/],
  ['key/token/password value', /(key|token|password|secret)\s*[=:]\s*["']?[A-Za-z0-9+\/_-]{24,}/i],
];

function git(vault, args, timeout = 60000) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: vault, timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(stdout || ''), err: String(stderr || '') });
    });
  });
}

function scanFile(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    for (const [name, re] of SECRETS) if (re.test(lines[i])) return `${name} at line ${i + 1}`;
  }
  return null;
}

const pad = (n) => String(n).padStart(2, '0');

async function backupVault({ vault = DEFAULT_VAULT } = {}) {
  const st = await git(vault, ['status', '--porcelain']);
  if (st.code !== 0) return { ok: false, committed: false, pushed: false, message: `git status failed: ${st.err.trim()}` };
  const changed = st.out.split('\n').filter(Boolean).map((l) => l.slice(3).replace(/^"|"$/g, '').replace(/.* -> /, ''));
  let committed = false;
  if (changed.length) {
    for (const rel of changed) {
      const full = path.join(vault, rel);
      if (!/\.(md|json|txt|cjs|js)$/i.test(rel) || !fs.existsSync(full)) continue;
      const hit = scanFile(full);
      if (hit) return { ok: false, committed: false, pushed: false, message: `Refused: possible secret in ${rel} (${hit}). Nothing was committed.` };
    }
    const add = await git(vault, ['add', '-A']);
    if (add.code !== 0) return { ok: false, committed: false, pushed: false, message: `git add failed: ${add.err.trim()}` };
    const d = new Date();
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const c = await git(vault, ['commit', '-q', '-m', `vault backup ${stamp}`]);
    if (c.code !== 0) return { ok: false, committed: false, pushed: false, message: `git commit failed: ${(c.err || c.out).trim()}` };
    committed = true;
  }
  const pull = await git(vault, ['pull', '--rebase', '--autostash'], 120000);
  if (pull.code !== 0) {
    await git(vault, ['rebase', '--abort']);
    return { ok: false, committed, pushed: false, message: `Pull/rebase conflict, rebase aborted, local copy kept: ${(pull.err || pull.out).trim().slice(0, 300)}` };
  }
  const ahead = await git(vault, ['rev-list', '--count', '@{u}..HEAD']);
  const n = ahead.code === 0 ? Number(ahead.out.trim()) : 1;
  if (!committed && n === 0) return { ok: true, committed: false, pushed: false, message: 'Nothing to back up.' };
  const push = await git(vault, ['push'], 120000);
  if (push.code !== 0) return { ok: false, committed, pushed: false, message: `git push failed: ${push.err.trim().slice(0, 300)}` };
  return { ok: true, committed, pushed: true, message: committed ? 'Committed and pushed.' : 'Pushed earlier commits.' };
}

module.exports = { backupVault };

if (require.main === module) {
  backupVault().then((r) => { console.log(JSON.stringify(r)); process.exit(r.ok ? 0 : 1); });
}
