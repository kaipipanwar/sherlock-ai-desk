// Sherlock checks the work itself (Claude Code, 2026-12-05; idea from vibestack: "done" means the checks pass,
// not that the AI says so). After an AI changed files in a task:
//   1. Syntax of every changed code file: .js/.cjs/.mjs (node --check), .json (parse), .py (Python's own parser).
//   2. The project's own scripts in the nearest package.json: check, typecheck, test, build (those that exist),
//      in that order, stopping at the first failure (as vibestack's pipeline does). CI=1, so test tools run once.
// Fairness: a script counts as a hard fail only if it passed the last time Sherlock ran it before this task
// (the task keeps that first "before" in `baseline`, so a retry is judged the same way). Never passed = a note.
// A folder shared with another task never gives a hard fail (the other task's half-done files are in it too).
// Sherlock's own app folder: no scripts (a build there would empty `dist` while the window runs from it).
// Script names come from a fixed list, so nothing the AI wrote can choose what runs here.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SCRIPTS = ['check', 'typecheck', 'test', 'build'];
const NPM_DEFAULT_TEST = /no test specified/i;
const SCRIPT_TIMEOUT = 4 * 60 * 1000;
const TOTAL_BUDGET = 8 * 60 * 1000;
const MAX_FILES = 40;
// Build and test output can print keys; hide the common kinds before anything goes to a cloud grader.
const KEYS = /(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|gsk_[A-Za-z0-9]{30,}|hf_[A-Za-z0-9]{30,}|nvapi-[A-Za-z0-9_-]{30,}|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|\d{8,10}:AA[A-Za-z0-9_-]{30,}|tskey-[A-Za-z0-9-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/g;

const clean = (s) => String(s || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '').replace(KEYS, '[key hidden]');
const tail = (s, n = 1200) => { const t = clean(s).trim(); return t.length > n ? `…${t.slice(-n)}` : t; };
const inside = (dir, root) => { const r = path.relative(root, dir); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

// Run one command; kills the whole process tree on timeout or when the task is stopped (Windows).
function run(file, args, { cwd, env, timeout, shell = false, signal }) {
  return new Promise((resolve) => {
    const started = Date.now();
    let out = '';
    let child;
    if (signal?.aborted) { resolve({ code: -1, out: 'stopped', secs: 0 }); return; }
    try { child = spawn(file, args, { cwd, env, shell, windowsHide: true }); } catch (e) { resolve({ code: -1, out: e.message, secs: 0 }); return; }
    const add = (d) => { out += d; if (out.length > 200000) out = out.slice(-100000); };
    child.stdout?.on('data', add); child.stderr?.on('data', add);
    const kill = (why) => {
      out += `\n(${why})`;
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => {});
      else child.kill('SIGKILL');
    };
    const timer = setTimeout(() => kill(`stopped after ${Math.round(timeout / 1000)} s`), Math.max(1000, timeout));
    const onAbort = () => kill('stopped by you');
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (e) => { out += e.message; });
    child.on('close', (code) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve({ code: code ?? -1, out, secs: Math.round((Date.now() - started) / 100) / 10 }); });
  });
}

function createChecks({ userData, nodePath = 'node', pythonPath = 'python', skipDirs = [] }) {
  const histFile = path.join(userData, 'check-history.json');
  const readHist = () => { try { return JSON.parse(fs.readFileSync(histFile, 'utf8')); } catch { return {}; } };
  const writeHist = (h) => { try { fs.writeFileSync(histFile, JSON.stringify(h, null, 1), 'utf8'); } catch {} };
  const skip = skipDirs.map((d) => path.resolve(d));
  let pythonOk = null;

  async function syntax(cwd, rel, signal, left = 20000) {
    const file = path.join(cwd, rel);
    const ext = path.extname(rel).toLowerCase();
    if (ext === '.json') {
      try { JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); return { ok: true }; } catch (e) { return { ok: false, out: e.message }; }
    }
    if (['.js', '.cjs', '.mjs'].includes(ext)) {
      const r = await run(nodePath, ['--check', file], { cwd, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: Math.min(20000, left), signal });
      return { ok: r.code === 0, out: r.out };
    }
    if (ext === '.py') {
      if (pythonOk === false) return null;
      const r = await run(pythonPath, ['-c', 'import ast,sys; ast.parse(open(sys.argv[1],encoding="utf-8").read(), sys.argv[1])', file], { cwd, env: process.env, timeout: Math.min(20000, left), signal });
      if (pythonOk === null) pythonOk = r.code === 0 || !/not recognized|ENOENT|not found/i.test(r.out);
      if (!pythonOk) return null;
      return { ok: r.code === 0, out: r.out };
    }
    return null;   // a kind of file Sherlock does not check
  }

  // The nearest package.json at or above each changed (or deleted) file, never above the task folder.
  function projectsFor(cwd, files) {
    const root = path.resolve(cwd);
    const found = new Set();
    for (const rel of files) {
      let dir = path.dirname(path.resolve(root, rel));
      while (inside(dir, root)) {
        if (fs.existsSync(path.join(dir, 'package.json'))) { found.add(dir); break; }
        if (dir === root) break;
        dir = path.dirname(dir);
      }
      if (found.size >= 2) break;
    }
    return [...found];
  }

  // changed: lines like "src/a.js (changed, +3 -1)" or "old.js (deleted)".
  // baseline: an object the caller keeps for the whole task (first "before" of each script).
  // shared: true/false, or a function asked at the moment a failure is judged (another task may start meanwhile).
  async function runChecks(cwd, changed, { shared = false, baseline = {}, signal } = {}) {
    const isShared = () => (typeof shared === 'function' ? !!shared() : !!shared);
    const list = (changed || []).map((c) => ({ f: String(c).split(' (')[0], gone: /\(deleted/.test(String(c)) })).filter((x) => x.f && inside(path.resolve(cwd, x.f), path.resolve(cwd))).slice(0, MAX_FILES);
    const present = list.filter((x) => !x.gone && fs.existsSync(path.join(cwd, x.f))).map((x) => x.f);
    const ran = []; const hard = []; const soft = [];
    const out = () => ({
      ran, hard: hard[0] || '', soft: soft[0] || '',
      evidence: ran.map((r) => `${r.ok === true ? 'PASSED' : r.ok === false ? 'FAILED' : 'NOTE'} ${r.what}${r.out ? `\n${r.out}` : ''}`).join('\n'),
      summary: ran.map((r) => `${r.ok === true ? 'PASSED' : r.ok === false ? 'FAILED' : 'NOTE'} ${r.what}`).join('\n'),   // no output: safe for private tasks
    });
    if (!list.length) return out();
    const deadline = Date.now() + TOTAL_BUDGET;
    const fail = (line) => { const sh = isShared(); (sh ? soft : hard).push(sh ? `${line} (another task works in this folder too, so this may not be this task's fault)` : line); };
    for (const rel of present) {
      if (signal?.aborted || deadline - Date.now() < 2000) break;
      const r = await syntax(cwd, rel, signal, deadline - Date.now());
      if (!r) continue;
      ran.push({ what: `syntax of ${rel}`, ok: r.ok, out: r.ok ? '' : tail(r.out, 600) });
      if (!r.ok) fail(`${rel} has a syntax error: ${tail(r.out, 300)}`);
    }
    if (hard.length || soft.length || signal?.aborted) return out();
    // Only notes or docs changed: they cannot break a build, so the project's scripts are not run.
    if (list.every((x) => /\.(md|txt|markdown|rst)$/i.test(x.f))) return out();
    const hist = readHist();
    for (const dir of projectsFor(cwd, list.map((x) => x.f))) {
      const where = path.relative(cwd, dir) || '.';
      if (skip.some((s) => inside(dir, s) || inside(s, dir))) { ran.push({ what: `${where}: scripts skipped (Sherlock's own app runs from this folder; a build would break the open window)`, ok: null }); continue; }
      let pkg; try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { continue; }
      if (!fs.existsSync(path.join(dir, 'node_modules'))) { ran.push({ what: `${where}: scripts skipped (dependencies not installed)`, ok: null }); continue; }
      for (const s of SCRIPTS) {
        const cmd = pkg.scripts?.[s];
        if (typeof cmd !== 'string' || !cmd.trim() || (s === 'test' && NPM_DEFAULT_TEST.test(cmd))) continue;
        const left = deadline - Date.now();
        if (left < 5000 || signal?.aborted) { ran.push({ what: `npm run ${s} in ${where}: not run (${signal?.aborted ? 'stopped' : 'time budget used'})`, ok: null }); break; }
        // One command string: `s` is from the fixed SCRIPTS list, never from the project.
        const r = await run(`npm run ${s}`, [], { cwd: dir, env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' }, timeout: Math.min(SCRIPT_TIMEOUT, left), shell: true, signal });
        if (signal?.aborted) break;
        const ok = r.code === 0;
        const key = `${path.resolve(dir).toLowerCase()}|${s}`;
        if (!(key in baseline)) baseline[key] = hist[key]?.ok;   // what it was before this task began
        const before = baseline[key];
        hist[key] = { ok, at: new Date().toISOString() };
        ran.push({ what: `npm run ${s} in ${where} (${r.secs} s)`, ok, out: ok ? '' : tail(r.out) });
        if (!ok) {
          const line = `npm run ${s} in ${where} fails: ${tail(r.out, 400)}`;
          if (before === true) fail(line); else soft.push(`${line}${before === undefined ? ' (first time Sherlock ran it here, so it may have failed before this task)' : ' (it also failed before this task)'}`);
          break;   // later stages wait for this one, as in vibestack
        }
      }
    }
    writeHist(hist);
    return out();
  }

  return { runChecks };
}

module.exports = { createChecks };
